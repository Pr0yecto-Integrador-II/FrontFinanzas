import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { AuthService } from '../../../core/auth.service';
import { Clock } from '../../../core/clock';
import { SyncService } from '../../../core/sync.service';
import { VISION_TEXT, visionMessage } from '../../../core/vision/vision-errors';
import { VisionService } from '../../../core/vision/vision.service';
import { Toast } from '../../../shared/toast.service';
import { CategoryRepo } from '../../categorias/data/category.repo';
import { BudgetRepo } from '../../presupuestos/data/budget.repo';
import { TransactionRepo } from '../data/transaction.repo';
import { NotebookDraft, parseNotebook } from '../domain/notebook';
import { ConfirmedNotebookDraft, NotebookDraftRow } from './notebook-draft-row';

export const NOTEBOOK_TEXT = {
  analyzing: VISION_TEXT.analyzing,
  nothing:
    'No encontramos gastos con monto en la libreta. Intenta con otra foto o regístralos a mano',
  review: 'Revisa cada gasto y confírmalo. Nada se guarda hasta que lo confirmes',
} as const;

/**
 * HU23: fotografiar una libreta manuscrita y obtener varios borradores de gasto.
 * La foto y el texto leído viven solo en memoria. Nada se guarda sin confirmar de a uno (D3-06);
 * el guardado pasa por `TransactionRepo` (Dexie + outbox en la misma transacción).
 */
@Component({
  selector: 'app-notebook-drafts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NotebookDraftRow],
  templateUrl: './notebook-drafts.html',
  styleUrl: './notebook-drafts.scss',
})
export class NotebookDrafts {
  private readonly vision = inject(VisionService);
  private readonly repo = inject(TransactionRepo);
  private readonly cats = inject(CategoryRepo);
  private readonly budgets = inject(BudgetRepo);
  private readonly auth = inject(AuthService);
  private readonly sync = inject(SyncService);
  private readonly toast = inject(Toast);
  private readonly clock = inject(Clock);

  protected readonly text = NOTEBOOK_TEXT;
  protected readonly today = this.clock.today();
  protected readonly offline = this.sync.offline;
  protected readonly analyzing = signal(false);
  protected readonly message = signal<string | null>(null);
  protected readonly drafts = signal<NotebookDraft[]>([]);
  protected readonly discarded = signal<string[]>([]);
  /** Línea del borrador que se está guardando (evita el doble toque). */
  protected readonly savingLine = signal<number | null>(null);
  protected readonly expenseCategories = this.cats.expense;
  protected readonly currencySymbol = computed(() => {
    try {
      return (
        new Intl.NumberFormat('es-CO', { style: 'currency', currency: this.auth.currency() })
          .formatToParts(0)
          .find((p) => p.type === 'currency')?.value ?? '$'
      );
    } catch {
      return '$';
    }
  });

  private readonly button = viewChild<ElementRef<HTMLButtonElement>>('notebookButton');
  private readonly heading = viewChild<ElementRef<HTMLElement>>('resultsHeading');

  /** Sin conexión no se abre la cámara (D3-07): el registro manual sigue disponible. */
  protected pick(input: HTMLInputElement): void {
    this.message.set(null);
    if (this.offline()) {
      this.message.set(VISION_TEXT.offline);
      return;
    }
    input.click();
  }

  protected async onPhoto(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // permite elegir la misma foto otra vez
    if (!file) return;
    this.message.set(null);
    this.drafts.set([]);
    this.discarded.set([]);
    this.analyzing.set(true);
    try {
      const analysis = await this.vision.analyze(file);
      const result = parseNotebook(
        analysis,
        this.cats.active(),
        this.today,
        this.repo.lastUsedCategory('expense'),
      );
      this.drafts.set(result.drafts);
      this.discarded.set(result.discarded);
      if (result.drafts.length === 0) {
        this.message.set(
          result.discarded.length > 0
            ? `${NOTEBOOK_TEXT.nothing}. Estas líneas no tienen un monto válido`
            : VISION_TEXT.nothingDetected,
        );
      } else {
        const n = result.drafts.length;
        this.message.set(
          `Se detectaron ${n} ${n === 1 ? 'borrador' : 'borradores'}. ${NOTEBOOK_TEXT.review}`,
        );
        this.focusSoon(() => this.heading());
      }
    } catch (e) {
      this.message.set(visionMessage(e));
    } finally {
      this.analyzing.set(false);
    }
  }

  protected async confirm(draft: NotebookDraft, value: ConfirmedNotebookDraft): Promise<void> {
    if (this.savingLine() !== null) return;
    this.savingLine.set(draft.lineIndex);
    try {
      const saved = await this.repo.save({
        type: 'expense',
        amountMinor: value.amountMinor,
        categoryId: value.categoryId,
        occurredOn: value.occurredOn,
        description: value.description,
        note: '',
        tags: [],
      });
      const catName = this.cats.byId().get(saved.categoryId)?.name ?? 'esta categoría';
      const alerts = await this.budgets.alertsAfterSave(saved, 0, this.auth.currency(), catName);
      this.toast.show('Gasto guardado');
      for (const a of alerts) this.toast.alert(a);
      void this.sync.sync();
      this.remove(draft);
    } finally {
      this.savingLine.set(null);
    }
  }

  protected skip(draft: NotebookDraft): void {
    this.remove(draft);
  }

  private remove(draft: NotebookDraft): void {
    this.drafts.update((list) => list.filter((d) => d.lineIndex !== draft.lineIndex));
    if (this.drafts().length > 0) {
      this.focusSoon(() => this.heading());
    } else {
      this.message.set('Terminaste con los borradores de la libreta');
      this.focusSoon(() => this.button());
    }
  }

  private focusSoon(target: () => ElementRef<HTMLElement> | undefined): void {
    setTimeout(() => target()?.nativeElement.focus());
  }
}
