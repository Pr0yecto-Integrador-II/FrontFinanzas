import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
  computed,
} from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { AttachmentDto } from '../../../core/api';
import {
  ATTACHMENT_TEXT,
  AttachmentError,
  MAX_ATTACHMENTS,
  attachmentMessage,
} from '../../../core/attachments/attachment-errors';
import { AttachmentsService } from '../../../core/attachments/attachments.service';
import { SyncService } from '../../../core/sync.service';
import { AttachmentThumb } from '../../../shared/attachment-thumb';
import { Dialogs } from '../../../shared/confirm-dialog';
import { attachmentAlt, attachmentCounter, canAttachMore } from '../domain/attachments';
import { AttachmentViewer, AttachmentViewerData } from './attachment-viewer';

interface Status {
  kind: 'info' | 'ok' | 'error';
  text: string;
}

/**
 * Sección «Comprobantes» de un movimiento ya guardado (HU26). Las fotos viven en el servidor:
 * requiere conexión y nada se sube hasta que el usuario elige una foto.
 */
@Component({
  selector: 'app-tx-attachments',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AttachmentThumb],
  templateUrl: './tx-attachments.html',
  styleUrl: './tx-attachments.scss',
})
export class TxAttachments {
  readonly transactionId = input.required<string>();

  private readonly attachments = inject(AttachmentsService);
  private readonly sync = inject(SyncService);
  private readonly dialogs = inject(Dialogs);
  private readonly dialog = inject(MatDialog);

  protected readonly offline = this.sync.offline;
  protected readonly items = signal<AttachmentDto[]>([]);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly status = signal<Status | null>(null);

  protected readonly max = MAX_ATTACHMENTS;
  protected readonly counter = computed(() => attachmentCounter(this.items().length));
  protected readonly canAdd = computed(
    () => canAttachMore(this.items().length) && !this.offline() && !this.busy(),
  );
  protected readonly full = computed(() => !canAttachMore(this.items().length));
  protected readonly offlineText = ATTACHMENT_TEXT.offline;
  protected readonly notIndexedText = ATTACHMENT_TEXT.notIndexed;

  constructor() {
    // Carga al abrir y otra vez cuando vuelve la conexión
    effect(() => {
      const id = this.transactionId();
      if (this.sync.online()) untracked(() => void this.load(id));
    });
  }

  protected alt(index: number): string {
    return attachmentAlt(index, this.items().length);
  }

  private async load(id: string): Promise<void> {
    this.loading.set(true);
    try {
      this.items.set(await this.attachments.list(id));
    } catch (e) {
      // Un movimiento que el servidor aún no conoce simplemente no tiene fotos
      if (!(e instanceof AttachmentError && (e.kind === 'not_found' || e.kind === 'offline'))) {
        this.status.set({ kind: 'error', text: attachmentMessage(e) });
      }
    } finally {
      this.loading.set(false);
    }
  }

  protected async onFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // permite elegir la misma foto otra vez
    if (!file || this.busy()) return;
    this.busy.set(true);
    this.status.set({ kind: 'info', text: 'Subiendo comprobante...' });
    try {
      const { attachment, thumbnailFailed } = await this.attachments.attach(
        this.transactionId(),
        file,
      );
      this.items.update((list) => [...list, attachment]);
      this.status.set(
        thumbnailFailed
          ? { kind: 'info', text: ATTACHMENT_TEXT.thumbnailFailed }
          : { kind: 'ok', text: ATTACHMENT_TEXT.attached },
      );
    } catch (e) {
      this.status.set({ kind: 'error', text: attachmentMessage(e) });
    } finally {
      this.busy.set(false);
    }
  }

  protected view(index: number): void {
    const a = this.items()[index];
    if (!a) return;
    this.dialog.open<AttachmentViewer, AttachmentViewerData>(AttachmentViewer, {
      data: { attachmentId: a.id, alt: this.alt(index) },
      width: '720px',
      maxWidth: '96vw',
    });
  }

  protected async remove(index: number): Promise<void> {
    const a = this.items()[index];
    if (!a || this.busy()) return;
    const r = await this.dialogs.confirm({
      title: '¿Quitar este comprobante?',
      message: 'La foto se elimina del servidor y no se puede recuperar.',
      confirmText: 'Quitar',
      danger: true,
    });
    if (r !== 'confirm') return;
    this.busy.set(true);
    try {
      await this.attachments.remove(a.id);
      this.items.update((list) => list.filter((x) => x.id !== a.id));
      this.status.set({ kind: 'ok', text: ATTACHMENT_TEXT.removed });
    } catch (e) {
      // Si ya no existe en el servidor, también desaparece de la lista
      if (e instanceof AttachmentError && e.kind === 'not_found') {
        this.items.update((list) => list.filter((x) => x.id !== a.id));
      }
      this.status.set({ kind: 'error', text: attachmentMessage(e) });
    } finally {
      this.busy.set(false);
    }
  }
}
