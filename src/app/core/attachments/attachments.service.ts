import { Injectable, inject } from '@angular/core';
import { v4 as uuid } from 'uuid';
import { Api, AttachmentDto, AttachmentHit } from '../api';
import { Db } from '../db';
import { SyncService } from '../sync.service';
import { ImageResizer } from '../vision/image-resizer';
import { VisionError } from '../vision/vision-errors';
import { AttachmentError, toAttachmentError } from './attachment-errors';

/** Máximo que acepta el servidor por foto (`ATTACHMENT_MAX_BYTES`). */
export const ATTACHMENT_MAX_BYTES = 4 * 1024 * 1024;

export interface AttachResult {
  attachment: AttachmentDto;
  /** La foto quedó guardada, pero no se pudo crear o subir la miniatura. */
  thumbnailFailed: boolean;
}

/**
 * Comprobantes adjuntos (HU26) y su buscador (HU27). Las fotos viven en el servidor: nunca
 * se guardan en Dexie ni en el outbox, y nada se sube sin que el usuario lo pida.
 * Sin bytes ni nombres de archivo en logs.
 */
@Injectable({ providedIn: 'root' })
export class AttachmentsService {
  private readonly api = inject(Api);
  private readonly sync = inject(SyncService);
  private readonly db = inject(Db);
  private readonly resizer = inject(ImageResizer);

  /**
   * Sube la foto reducida y, después, su miniatura. Si la miniatura falla, la foto se queda.
   * El movimiento debe estar sincronizado: si está pendiente, se sincroniza una vez primero.
   */
  async attach(transactionId: string, file: Blob): Promise<AttachResult> {
    if (!this.sync.online()) throw new AttachmentError('offline');
    try {
      if (await this.isPending(transactionId)) {
        await this.sync.sync();
        if (await this.isPending(transactionId)) throw new AttachmentError('not_synced');
      }

      const image = await this.prepare(file);
      const thumbnail = await this.makeThumbnail(file);

      let attachment = await this.api.uploadAttachment(transactionId, image, uuid());
      if (!thumbnail) return { attachment, thumbnailFailed: true };
      try {
        attachment = await this.api.uploadAttachmentThumbnail(attachment.id, thumbnail);
        return { attachment, thumbnailFailed: false };
      } catch {
        return { attachment, thumbnailFailed: true };
      }
    } catch (e) {
      throw this.translate(e);
    }
  }

  async list(transactionId: string): Promise<AttachmentDto[]> {
    try {
      return await this.api.listAttachments(transactionId);
    } catch (e) {
      throw this.translate(e);
    }
  }

  /** Foto completa. El llamador debe revocar la URL que cree con ella. */
  async blob(attachmentId: string): Promise<Blob> {
    try {
      return await this.api.downloadAttachment(attachmentId);
    } catch (e) {
      throw this.translate(e);
    }
  }

  async thumbnailBlob(attachmentId: string): Promise<Blob> {
    try {
      return await this.api.downloadAttachmentThumbnail(attachmentId);
    } catch (e) {
      throw this.translate(e);
    }
  }

  async remove(attachmentId: string): Promise<void> {
    try {
      await this.api.deleteAttachment(attachmentId);
    } catch (e) {
      throw this.translate(e);
    }
  }

  /** Búsqueda en el servidor (requiere conexión). Orden: la foto más reciente primero. */
  async search(q: string): Promise<AttachmentHit[]> {
    if (!this.sync.online()) throw new AttachmentError('offline');
    try {
      return await this.api.searchAttachments(q);
    } catch (e) {
      throw toAttachmentError(e, 'search');
    }
  }

  /** Movimiento con cambios en el outbox o rechazado: el servidor aún no lo conoce igual. */
  private async isPending(transactionId: string): Promise<boolean> {
    const queued = await this.db.outbox.where('entityId').equals(transactionId).count();
    if (queued > 0) return true;
    const tx = await this.db.transactions.get(transactionId);
    return !tx || tx.syncState !== 'synced';
  }

  private async prepare(file: Blob): Promise<Blob> {
    const image = await this.resizer.resize(file);
    if (image.size > ATTACHMENT_MAX_BYTES) throw new AttachmentError('too_large');
    return image;
  }

  /** La miniatura es opcional: si no se puede crear, la foto se sube igual. */
  private async makeThumbnail(file: Blob): Promise<Blob | null> {
    try {
      return await this.resizer.thumbnail(file);
    } catch {
      return null;
    }
  }

  private translate(e: unknown): AttachmentError {
    if (e instanceof VisionError) return new AttachmentError('unreadable');
    return toAttachmentError(e);
  }
}
