import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  output,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { ATTACHMENT_TEXT, attachmentMessage } from '../../../core/attachments/attachment-errors';
import { AttachmentsService } from '../../../core/attachments/attachments.service';
import { Transaction } from '../../../core/models';
import { SyncService } from '../../../core/sync.service';
import { CategoryRepo } from '../../categorias/data/category.repo';
import { TransactionRepo } from '../data/transaction.repo';
import {
  MAX_QUERY,
  ReceiptMatch,
  cleanQuery,
  noReceiptsText,
  matchReceiptHits,
} from '../domain/attachments';
import { TxRow } from './tx-row';

type SearchState =
  | { phase: 'idle' }
  | { phase: 'loading'; query: string }
  | { phase: 'done'; query: string; rows: ReceiptMatch[] }
  | { phase: 'error'; query: string; message: string };

/**
 * Buscador de comprobantes (HU27): texto leído en la foto y etiquetas. La búsqueda es del
 * servidor, así que requiere conexión. Los resultados se cruzan con los movimientos locales y
 * no se guarda nada. Es independiente del buscador local de texto del historial (HU12).
 */
@Component({
  selector: 'app-receipt-search',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TxRow],
  templateUrl: './receipt-search.html',
  styleUrl: './receipt-search.scss',
})
export class ReceiptSearch {
  /** `true` mientras se muestran resultados: el historial oculta su lista. */
  readonly activeChange = output<boolean>();

  private readonly attachments = inject(AttachmentsService);
  private readonly repo = inject(TransactionRepo);
  private readonly cats = inject(CategoryRepo);
  private readonly sync = inject(SyncService);
  private readonly router = inject(Router);

  protected readonly maxQuery = MAX_QUERY;
  protected readonly offline = this.sync.offline;
  protected readonly offlineText = ATTACHMENT_TEXT.offlineSearch;
  protected readonly panelOpen = signal(false);
  protected readonly text = signal('');
  protected readonly state = signal<SearchState>({ phase: 'idle' });

  protected readonly showResults = computed(() => this.state().phase !== 'idle');
  protected readonly rows = computed(() => {
    const s = this.state();
    return s.phase === 'done' ? s.rows : [];
  });
  protected readonly emptyText = computed(() => {
    const s = this.state();
    return s.phase === 'done' && !s.rows.length ? noReceiptsText(s.query) : null;
  });
  protected readonly errorText = computed(() => {
    const s = this.state();
    return s.phase === 'error' ? s.message : null;
  });
  /** Anuncio para lectores de pantalla. */
  protected readonly announcement = computed(() => {
    const s = this.state();
    if (s.phase === 'loading') return 'Buscando en comprobantes...';
    if (s.phase === 'done' && s.rows.length) {
      return `${s.rows.length} ${s.rows.length === 1 ? 'resultado' : 'resultados'}`;
    }
    return '';
  });

  protected readonly catOf = (id: string) => this.cats.byId().get(id);

  constructor() {
    effect(() => {
      const active = this.state().phase !== 'idle';
      untracked(() => this.activeChange.emit(active));
    });
  }

  protected toggle(): void {
    if (this.panelOpen()) this.close();
    else this.panelOpen.set(true);
  }

  protected close(): void {
    this.panelOpen.set(false);
    this.text.set('');
    this.state.set({ phase: 'idle' });
  }

  protected async submit(): Promise<void> {
    const query = cleanQuery(this.text());
    if (!query || this.state().phase === 'loading') return;
    if (this.offline()) {
      this.state.set({ phase: 'error', query, message: this.offlineText });
      return;
    }
    this.state.set({ phase: 'loading', query });
    try {
      const hits = await this.attachments.search(query);
      this.state.set({
        phase: 'done',
        query,
        rows: matchReceiptHits(hits, this.repo.visible()),
      });
    } catch (e) {
      this.state.set({ phase: 'error', query, message: attachmentMessage(e) });
    }
  }

  protected open(t: Transaction): void {
    void this.router.navigate(['/movimientos', t.id]);
  }
}
