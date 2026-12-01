import { Location } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth.service';
import { Clock } from '../../../core/clock';
import { addDays, longDate } from '../../../core/dates';
import { formatPlain, parseMoney } from '../../../core/money';
import { Transaction, TxType } from '../../../core/models';
import { SPEECH_TEXT, speechMessage } from '../../../core/speech/speech-errors';
import { SpeechRecognitionService } from '../../../core/speech/speech-recognition.service';
import { SpeechSynthesisService } from '../../../core/speech/speech-synthesis.service';
import { SyncService } from '../../../core/sync.service';
import { VISION_TEXT, visionMessage } from '../../../core/vision/vision-errors';
import { VisionService } from '../../../core/vision/vision.service';
import { Dialogs } from '../../../shared/confirm-dialog';
import { Toast } from '../../../shared/toast.service';
import { CategoryRepo } from '../../categorias/data/category.repo';
import { DEFAULT_EXPENSE_NAME } from '../../categorias/domain/catalog';
import { BudgetRepo } from '../../presupuestos/data/budget.repo';
import { RuleRepo } from '../../recurrentes/data/rule.repo';
import { NotebookDrafts } from '../components/notebook-drafts';
import { TxAttachments } from '../components/tx-attachments';
import { TransactionRepo } from '../data/transaction.repo';
import {
  MAX_DESCRIPTION,
  MAX_NOTE,
  MAX_TAGS,
  TAG_ERROR_TEXT,
  addTag,
  hasErrors,
  validateTx,
} from '../domain/rules';
import { QuickFocus, parseQuickStart } from '../domain/quick-start';
import { ReceiptDraft, buildReceiptDraft, describeReceipt } from '../domain/receipt';
import {
  VoiceDraft,
  formatTransactionForSpeech,
  parseVoiceTransactionDraft,
} from '../domain/voice';

/** Identificador de la lectura de lo detectado en la foto (HU25). */
const RECEIPT_SPEECH_ID = 'receipt-draft';

const DICTATION_LABEL = { idle: 'Listo', listening: 'Escuchando...', processing: 'Procesando...' };

@Component({
  selector: 'app-transaction-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, NotebookDrafts, TxAttachments],
  templateUrl: './transaction-form.page.html',
  styleUrl: './transaction-form.page.scss',
})
export class TransactionFormPage {
  /** `:id` de la ruta; ausente al crear. */
  readonly id = input<string | undefined>();

  private readonly repo = inject(TransactionRepo);
  private readonly cats = inject(CategoryRepo);
  private readonly rules = inject(RuleRepo);
  private readonly budgets = inject(BudgetRepo);
  private readonly auth = inject(AuthService);
  private readonly sync = inject(SyncService);
  private readonly clock = inject(Clock);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly toast = inject(Toast);
  private readonly dialogs = inject(Dialogs);
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly recognition = inject(SpeechRecognitionService);
  private readonly synthesis = inject(SpeechSynthesisService);
  private readonly vision = inject(VisionService);

  // --- Voz (MVP 2): dictado al crear (HU17) y lectura al consultar (HU18) ---
  protected readonly offline = this.sync.offline;
  protected readonly dictation = this.recognition.state;
  protected readonly dictationLabel = computed(() => DICTATION_LABEL[this.dictation()]);
  protected readonly voiceMessage = signal<string | null>(null);
  protected readonly reading = computed(
    () =>
      this.synthesis.mode() === 'single' &&
      this.synthesis.active() &&
      this.synthesis.activeId() === this.existing()?.id,
  );

  // --- Fotos (MVP 3): compra o recibo → borrador (HU21) y lectura de lo detectado (HU25) ---
  protected readonly analyzing = signal(false);
  protected readonly receipt = signal<ReceiptDraft | null>(null);
  protected readonly readingReceipt = computed(
    () =>
      this.synthesis.mode() === 'single' &&
      this.synthesis.active() &&
      this.synthesis.activeId() === RECEIPT_SPEECH_ID,
  );

  protected readonly today = this.clock.today();
  protected readonly yesterday = addDays(this.today, -1);
  protected readonly maxDescription = MAX_DESCRIPTION;
  protected readonly maxNote = MAX_NOTE;
  protected readonly maxTags = MAX_TAGS;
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

  protected readonly form = this.fb.group({
    amount: [''],
    occurredOn: [this.today],
    description: [''],
    note: [''],
  });

  protected readonly type = signal<TxType>('expense');
  protected readonly categoryId = signal<string | null>(null);
  protected readonly tags = signal<string[]>([]);
  protected readonly tagInput = signal('');
  protected readonly tagError = signal<string | null>(null);
  protected readonly showMore = signal(false);
  protected readonly attempted = signal(false);
  protected readonly saving = signal(false);
  protected readonly existing = signal<Transaction | null>(null);
  protected readonly missing = signal(false);

  private readonly amountText = signal('');
  private readonly dateValue = signal(this.today);
  private readonly descLength = signal(0);
  protected readonly noteLength = signal(0);
  protected readonly descCount = this.descLength.asReadonly();

  protected readonly isEdit = computed(() => !!this.id());
  protected readonly isIncome = computed(() => this.type() === 'income');
  protected readonly categories = computed(() => this.cats.ofType(this.type()));
  protected readonly amountMinor = computed(() => parseMoney(this.amountText()));
  /** Hay dígitos, pero el número es tan grande que no se puede representar. */
  private readonly amountTooLarge = computed(
    () => this.amountMinor() === null && /\d/.test(this.amountText()),
  );
  protected readonly errors = computed(() =>
    validateTx(
      {
        amountMinor: this.amountMinor(),
        amountTooLarge: this.amountTooLarge(),
        occurredOn: this.dateValue(),
        description: this.form.controls.description.value,
        note: this.form.controls.note.value,
      },
      this.categoryId(),
      this.today,
    ),
  );
  protected readonly valid = computed(() => !hasErrors(this.errors()));
  protected readonly suggestions = computed(() => {
    const q = this.tagInput().trim().toLowerCase().replace(/^#+/, '');
    return this.repo
      .knownTags()
      .filter((t) => !this.tags().includes(t) && (!q || t.includes(q)))
      .slice(0, 6);
  });
  protected readonly title = computed(() => {
    if (this.isEdit()) return this.isIncome() ? 'Editar ingreso' : 'Editar gasto';
    return 'Nuevo movimiento';
  });
  protected readonly dateLabel = computed(() => longDate(this.dateValue()));
  protected readonly rule = computed(() => {
    const rid = this.existing()?.recurringRuleId;
    return rid ? this.rules.byId().get(rid) : undefined;
  });

  private readonly amountInput = viewChild<ElementRef<HTMLInputElement>>('amountInput');
  private readonly dictateButton = viewChild<ElementRef<HTMLButtonElement>>('dictateButton');
  private readonly photoButton = viewChild<ElementRef<HTMLButtonElement>>('photoButton');
  private readonly notebook = viewChild(NotebookDrafts, { read: ElementRef });
  private readonly quick = parseQuickStart(inject(ActivatedRoute).snapshot.queryParamMap);

  constructor() {
    // Salir de la pantalla libera el micrófono y corta la lectura en curso
    inject(DestroyRef).onDestroy(() => {
      this.recognition.cancel();
      if (this.reading()) this.synthesis.stop();
    });

    // Atajos de Inicio (`?tipo=`): solo marcan el tipo; la acción real siempre es del usuario
    if (this.quick.type) this.type.set(this.quick.type);

    // Al crear, el cursor ya está en el monto: "+" → escribir → "Guardar".
    // Con `?accion=` el foco va al botón correspondiente (un toque más abre cámara o micrófono).
    afterNextRender(() => {
      if (this.id()) return;
      const target = this.quick.focus ? this.quickTarget(this.quick.focus) : null;
      (target ?? this.amountInput()?.nativeElement)?.focus();
    });

    this.form.controls.amount.valueChanges.subscribe((v) => this.amountText.set(v));
    this.form.controls.occurredOn.valueChanges.subscribe((v) => this.dateValue.set(v));
    this.form.controls.description.valueChanges.subscribe((v) => this.descLength.set(v.length));
    this.form.controls.note.valueChanges.subscribe((v) => this.noteLength.set(v.length));

    // Carga del movimiento al editar
    effect(() => {
      const id = this.id();
      if (!id) return;
      void this.load(id);
    });

    // Preselección de categoría: la última usada de ese tipo (HU04)
    effect(() => {
      const list = this.categories();
      const type = this.type();
      untracked(() => {
        if (this.isEdit() && this.existing()) return;
        const current = this.categoryId();
        if (current && list.some((c) => c.id === current)) return;
        const last = this.repo.lastUsedCategory(type);
        const fallback =
          type === 'expense' ? list.find((c) => c.name === DEFAULT_EXPENSE_NAME) : undefined;
        const pick = list.find((c) => c.id === last) ?? fallback ?? list[0];
        this.categoryId.set(pick?.id ?? null);
      });
    });
  }

  private quickTarget(focus: QuickFocus): HTMLElement | null {
    if (focus === 'foto') return this.photoButton()?.nativeElement ?? null;
    if (focus === 'voz') return this.dictateButton()?.nativeElement ?? null;
    return this.notebook()?.nativeElement.querySelector('button') ?? null;
  }

  private async load(id: string): Promise<void> {
    const t = await this.repo.get(id);
    if (!t || t.deletedAt) {
      this.missing.set(true);
      return;
    }
    this.existing.set(t);
    this.type.set(t.type);
    this.categoryId.set(t.categoryId);
    this.tags.set(t.tags);
    this.form.setValue({
      amount: formatPlain(t.amountMinor),
      occurredOn: t.occurredOn,
      description: t.description ?? '',
      note: t.note ?? '',
    });
    this.showMore.set(!!t.note || t.tags.length > 0);
  }

  protected setType(t: TxType): void {
    if (this.isEdit() || this.type() === t) return;
    this.type.set(t);
    this.categoryId.set(null);
  }

  protected pickDate(iso: string): void {
    this.form.controls.occurredOn.setValue(iso);
  }

  protected addTag(): void {
    const res = addTag(this.tags(), this.tagInput());
    if (res.error) {
      this.tagError.set(TAG_ERROR_TEXT[res.error]);
      return;
    }
    this.tagError.set(null);
    this.tags.set(res.tags);
    this.tagInput.set('');
  }

  protected useSuggestion(tag: string): void {
    const res = addTag(this.tags(), tag);
    this.tagError.set(res.error ? TAG_ERROR_TEXT[res.error] : null);
    if (!res.error) this.tags.set(res.tags);
    this.tagInput.set('');
  }

  protected removeTag(tag: string): void {
    this.tags.update((t) => t.filter((x) => x !== tag));
    this.tagError.set(null);
  }

  protected onTagKey(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      this.addTag();
    }
  }

  protected async save(): Promise<void> {
    this.attempted.set(true);
    if (!this.valid() || this.saving()) return; // doble toque: un solo movimiento
    this.saving.set(true);
    try {
      const prev = this.existing();
      const v = this.form.getRawValue();
      const saved = await this.repo.save({
        id: prev?.id,
        type: this.type(),
        amountMinor: this.amountMinor() as number,
        categoryId: this.categoryId() as string,
        occurredOn: v.occurredOn,
        description: v.description,
        note: v.note,
        tags: this.tags(),
      });
      const catName = this.cats.byId().get(saved.categoryId)?.name ?? 'esta categoría';
      const alerts = await this.budgets.alertsAfterSave(
        saved,
        prev?.status === 'confirmed' ? prev.amountMinor : 0,
        this.auth.currency(),
        catName,
      );
      this.toast.show(
        prev
          ? 'Cambios guardados'
          : saved.type === 'income'
            ? 'Ingreso guardado'
            : 'Gasto guardado',
      );
      for (const a of alerts) this.toast.alert(a);
      void this.sync.sync();
      this.close();
    } finally {
      this.saving.set(false);
    }
  }

  protected async remove(): Promise<void> {
    const t = this.existing();
    if (!t) return;
    await this.repo.remove(t);
    this.toast.undo('Movimiento eliminado', () => void this.repo.restore(t));
    void this.sync.sync();
    this.close('/movimientos');
  }

  protected async discardRejected(): Promise<void> {
    const t = this.existing();
    if (!t) return;
    const r = await this.dialogs.confirm({
      title: '¿Descartar este cambio?',
      message:
        'El movimiento vuelve a como está en el servidor, o se quita si nunca llegó a guardarse allí.',
      confirmText: 'Descartar',
      danger: true,
    });
    if (r !== 'confirm') return;
    await this.sync.discardRejected('transaction', t.id);
    this.close('/movimientos');
  }

  /** HU17: escucha, interpreta y prellena. Nunca guarda sin que el usuario presione "Guardar". */
  protected async dictate(): Promise<void> {
    this.voiceMessage.set(null);
    if (this.offline()) {
      this.voiceMessage.set(SPEECH_TEXT.offlineDictation);
      return;
    }
    try {
      const transcript = await this.recognition.listen();
      if (transcript === null) return; // el usuario detuvo la escucha
      const draft = parseVoiceTransactionDraft(transcript, this.cats.active(), this.today, {
        expense: this.repo.lastUsedCategory('expense'),
        income: this.repo.lastUsedCategory('income'),
      });
      this.applyDraft(draft);
    } catch (e) {
      // Lo que ya esté en el formulario se conserva para completarlo a mano
      this.voiceMessage.set(speechMessage(e, 'dictation'));
    }
  }

  /**
   * HU21: analiza la foto y prellena el formulario. La foto vive solo en memoria y el
   * resultado es un borrador: nunca se guarda sin que el usuario presione "Guardar".
   */
  protected async onPhoto(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // permite elegir la misma foto otra vez
    if (!file) return;
    this.voiceMessage.set(null);
    this.synthesis.stop();
    this.receipt.set(null);
    this.analyzing.set(true);
    try {
      const analysis = await this.vision.analyze(file);
      const draft = buildReceiptDraft(
        analysis,
        this.cats.active(),
        this.today,
        this.repo.lastUsedCategory('expense'),
        this.repo.lastUsedCategory('income'),
      );
      if (draft.empty) {
        this.voiceMessage.set(VISION_TEXT.nothingDetected);
        return;
      }
      this.receipt.set(draft);
      this.applyDraft(draft);
      if (draft.amountMinor !== null) {
        const name = draft.suggestedTag ? this.cats.byId().get(draft.categoryId ?? '')?.name : null;
        this.voiceMessage.set(
          name
            ? `${VISION_TEXT.reviewDraft}. Categoría sugerida: ${name}`
            : VISION_TEXT.reviewDraft,
        );
      } else {
        this.voiceMessage.set(VISION_TEXT.noAmount);
      }
    } catch (e) {
      // Lo que ya esté en el formulario se conserva para completarlo a mano
      this.voiceMessage.set(visionMessage(e));
    } finally {
      this.analyzing.set(false);
    }
  }

  /** HU25: lee en voz alta lo detectado en la foto, antes de guardar. Nunca es automático. */
  protected async toggleReadReceipt(): Promise<void> {
    const draft = this.receipt();
    if (!draft) return;
    if (this.readingReceipt()) {
      this.synthesis.stop();
      return;
    }
    this.voiceMessage.set(null);
    if (this.offline()) {
      this.voiceMessage.set(SPEECH_TEXT.offlineReading);
      return;
    }
    const text = describeReceipt(
      draft,
      this.cats.byId().get(draft.categoryId ?? '')?.name,
      this.auth.currency(),
    );
    try {
      await this.synthesis.speakOne(RECEIPT_SPEECH_ID, text);
    } catch (e) {
      this.voiceMessage.set(speechMessage(e, 'reading'));
    }
  }

  private applyDraft(d: VoiceDraft): void {
    if (d.type !== this.type()) this.type.set(d.type);
    if (d.categoryId) this.categoryId.set(d.categoryId);
    this.form.patchValue({
      amount: d.amountMinor !== null ? formatPlain(d.amountMinor) : '',
      occurredOn: d.occurredOn,
      description: d.description,
    });
    this.form.controls.amount.markAsDirty();
    if (d.amountMinor === null) {
      this.attempted.set(true); // "Guardar" queda deshabilitado hasta escribir un monto válido
      this.voiceMessage.set(SPEECH_TEXT.noAmount);
      this.amountInput()?.nativeElement.focus();
      return;
    }
    if (d.futureDate) this.attempted.set(true);
    this.voiceMessage.set(SPEECH_TEXT.reviewDraft);
  }

  /** HU18: "Escuchar movimiento" / "Detener lectura" con los datos guardados en el dispositivo. */
  protected async toggleListen(): Promise<void> {
    const t = this.existing();
    if (!t) return;
    if (this.reading()) {
      this.synthesis.stop();
      return;
    }
    this.voiceMessage.set(null);
    if (this.offline()) {
      this.voiceMessage.set(SPEECH_TEXT.offlineReading);
      return;
    }
    const text = formatTransactionForSpeech(
      t,
      this.cats.byId().get(t.categoryId)?.name,
      this.auth.currency(),
      this.today,
    );
    try {
      await this.synthesis.speakOne(t.id, text);
    } catch (e) {
      this.voiceMessage.set(speechMessage(e, 'reading'));
    }
  }

  protected close(fallback = '/'): void {
    if (window.history.length > 1) this.location.back();
    else void this.router.navigateByUrl(fallback);
  }
}
