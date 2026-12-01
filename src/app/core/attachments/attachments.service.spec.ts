import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Api, ApiError, AttachmentDto } from '../api';
import { Db } from '../db';
import { SyncService } from '../sync.service';
import { ImageResizer } from '../vision/image-resizer';
import { VisionError } from '../vision/vision-errors';
import {
  ATTACHMENT_TEXT,
  AttachmentError,
  MAX_ATTACHMENTS,
  attachmentMessage,
  toAttachmentError,
} from './attachment-errors';
import { ATTACHMENT_MAX_BYTES, AttachmentsService } from './attachments.service';

const PHOTO = new Blob(['foto'], { type: 'image/png' });
const RESIZED = new Blob(['grande'], { type: 'image/jpeg' });
const THUMB = new Blob(['mini'], { type: 'image/jpeg' });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function dto(over: Partial<AttachmentDto> = {}): AttachmentDto {
  return {
    id: 'a1',
    transaction_id: 'tx1',
    content_type: 'image/jpeg',
    size_bytes: 6,
    indexed: true,
    has_thumbnail: false,
    created_at: '2026-12-01T10:00:00Z',
    ...over,
  };
}

class FakeResizer extends ImageResizer {
  thumbFails = false;
  override async resize(): Promise<Blob> {
    return RESIZED;
  }
  override async thumbnail(): Promise<Blob> {
    if (this.thumbFails) throw new VisionError('unreadable');
    return THUMB;
  }
}

describe('AttachmentsService (HU26)', () => {
  const online = signal(true);
  const api = {
    uploadAttachment: vi.fn(),
    uploadAttachmentThumbnail: vi.fn(),
    listAttachments: vi.fn(),
    downloadAttachment: vi.fn(),
    downloadAttachmentThumbnail: vi.fn(),
    deleteAttachment: vi.fn(),
    searchAttachments: vi.fn(),
  };
  const syncNow = vi.fn();
  let db: Db;
  let resizer: FakeResizer;

  async function seedTx(syncState: 'synced' | 'pending' | 'rejected', queued = false) {
    await db.transactions.put({
      id: 'tx1',
      type: 'expense',
      amountMinor: 1000,
      categoryId: 'c1',
      occurredOn: '2026-12-01',
      description: null,
      note: null,
      tags: [],
      status: 'confirmed',
      recurringRuleId: null,
      createdAt: '2026-12-01T10:00:00Z',
      deletedAt: null,
      syncState,
    });
    if (queued) {
      await db.outbox.add({
        entity: 'transaction',
        entityId: 'tx1',
        op: 'upsert',
        payload: {},
      } as never);
    }
  }

  beforeEach(async () => {
    online.set(true);
    for (const fn of Object.values(api)) fn.mockReset();
    syncNow.mockReset();
    syncNow.mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: Api, useValue: api },
        { provide: SyncService, useValue: { online, sync: syncNow } },
        { provide: ImageResizer, useClass: FakeResizer },
      ],
    });
    db = TestBed.inject(Db);
    await db.wipe();
    resizer = TestBed.inject(ImageResizer) as FakeResizer;
    api.uploadAttachment.mockResolvedValue(dto());
    api.uploadAttachmentThumbnail.mockResolvedValue(dto({ has_thumbnail: true }));
  });

  it('sube la foto reducida con un UUID nuevo y luego la miniatura', async () => {
    await seedTx('synced');
    const res = await TestBed.inject(AttachmentsService).attach('tx1', PHOTO);

    expect(api.uploadAttachment).toHaveBeenCalledTimes(1);
    const [txId, image, attachmentId] = api.uploadAttachment.mock.calls[0];
    expect(txId).toBe('tx1');
    expect(image).toBe(RESIZED);
    expect(image.type).toBe('image/jpeg');
    expect(attachmentId).toMatch(UUID);
    expect(api.uploadAttachmentThumbnail).toHaveBeenCalledWith('a1', THUMB);
    expect(api.uploadAttachment.mock.invocationCallOrder[0]).toBeLessThan(
      api.uploadAttachmentThumbnail.mock.invocationCallOrder[0],
    );
    expect(res).toEqual({ attachment: dto({ has_thumbnail: true }), thumbnailFailed: false });
  });

  it('cada subida usa un UUID distinto', async () => {
    await seedTx('synced');
    const svc = TestBed.inject(AttachmentsService);
    await svc.attach('tx1', PHOTO);
    await svc.attach('tx1', PHOTO);
    const [a, b] = api.uploadAttachment.mock.calls.map((c) => c[2]);
    expect(a).not.toBe(b);
  });

  it('sin conexión no llama a la API ni sincroniza', async () => {
    online.set(false);
    await seedTx('synced');
    await expect(TestBed.inject(AttachmentsService).attach('tx1', PHOTO)).rejects.toMatchObject({
      kind: 'offline',
      message: ATTACHMENT_TEXT.offline,
    });
    expect(api.uploadAttachment).not.toHaveBeenCalled();
    expect(syncNow).not.toHaveBeenCalled();
  });

  it('un movimiento pendiente se sincroniza primero y luego se adjunta', async () => {
    await seedTx('pending', true);
    syncNow.mockImplementation(async () => {
      await db.outbox.clear();
      await db.transactions.update('tx1', { syncState: 'synced' });
    });
    await TestBed.inject(AttachmentsService).attach('tx1', PHOTO);
    expect(syncNow).toHaveBeenCalledTimes(1);
    expect(api.uploadAttachment).toHaveBeenCalledTimes(1);
  });

  it('si sigue pendiente tras sincronizar no sube y pide sincronizar', async () => {
    await seedTx('pending', true);
    await expect(TestBed.inject(AttachmentsService).attach('tx1', PHOTO)).rejects.toMatchObject({
      kind: 'not_synced',
      message: 'Sincroniza el movimiento antes de adjuntar',
    });
    expect(syncNow).toHaveBeenCalledTimes(1);
    expect(api.uploadAttachment).not.toHaveBeenCalled();
  });

  it('un movimiento sincronizado no vuelve a sincronizar', async () => {
    await seedTx('synced');
    await TestBed.inject(AttachmentsService).attach('tx1', PHOTO);
    expect(syncNow).not.toHaveBeenCalled();
  });

  it('si falla la miniatura la foto se queda y se informa', async () => {
    await seedTx('synced');
    api.uploadAttachmentThumbnail.mockRejectedValue(new ApiError(413, 'THUMBNAIL_TOO_LARGE', 'x'));
    const res = await TestBed.inject(AttachmentsService).attach('tx1', PHOTO);
    expect(res).toEqual({ attachment: dto(), thumbnailFailed: true });
  });

  it('si no se puede generar la miniatura sube la foto sin ella', async () => {
    await seedTx('synced');
    resizer.thumbFails = true;
    const res = await TestBed.inject(AttachmentsService).attach('tx1', PHOTO);
    expect(api.uploadAttachmentThumbnail).not.toHaveBeenCalled();
    expect(res.thumbnailFailed).toBe(true);
    expect(res.attachment.id).toBe('a1');
  });

  it('una foto reducida de más de 4 MB no se sube', async () => {
    await seedTx('synced');
    vi.spyOn(resizer, 'resize').mockResolvedValue({
      size: ATTACHMENT_MAX_BYTES + 1,
      type: 'image/jpeg',
    } as Blob);
    await expect(TestBed.inject(AttachmentsService).attach('tx1', PHOTO)).rejects.toMatchObject({
      kind: 'too_large',
    });
    expect(api.uploadAttachment).not.toHaveBeenCalled();
  });

  it('una foto ilegible se informa sin llamar a la API', async () => {
    await seedTx('synced');
    vi.spyOn(resizer, 'resize').mockRejectedValue(new VisionError('unreadable'));
    await expect(TestBed.inject(AttachmentsService).attach('tx1', PHOTO)).rejects.toMatchObject({
      kind: 'unreadable',
    });
    expect(api.uploadAttachment).not.toHaveBeenCalled();
  });

  it.each([
    [0, 'Offline', 'offline', 'Adjuntar comprobantes requiere conexión a internet'],
    [404, 'TRANSACTION_NOT_FOUND', 'not_found', ATTACHMENT_TEXT.notFound],
    [413, 'ATTACHMENT_TOO_LARGE', 'too_large', 'La foto es demasiado grande. Máximo 4 MB'],
    [415, 'UNSUPPORTED_ATTACHMENT', 'unsupported', 'Solo se admiten fotos JPEG, PNG o WebP'],
    [422, 'ATTACHMENT_LIMIT_REACHED', 'limit', 'Máximo 5 fotos por movimiento'],
    [422, 'ATTACHMENT_ID_IN_USE', 'unavailable', ATTACHMENT_TEXT.unavailable],
    [500, 'ServerError', 'unavailable', ATTACHMENT_TEXT.unavailable],
  ])('la subida con %i %s se traduce a "%s"', async (status, code, kind, message) => {
    await seedTx('synced');
    api.uploadAttachment.mockRejectedValue(new ApiError(status, code, 'x'));
    await expect(TestBed.inject(AttachmentsService).attach('tx1', PHOTO)).rejects.toMatchObject({
      kind,
      message,
    });
    expect(api.uploadAttachmentThumbnail).not.toHaveBeenCalled();
  });

  it('lista, descarga y borra delegando en la API', async () => {
    const svc = TestBed.inject(AttachmentsService);
    api.listAttachments.mockResolvedValue([dto()]);
    api.downloadAttachment.mockResolvedValue(RESIZED);
    api.downloadAttachmentThumbnail.mockResolvedValue(THUMB);
    api.deleteAttachment.mockResolvedValue(undefined);
    expect(await svc.list('tx1')).toEqual([dto()]);
    expect(await svc.blob('a1')).toBe(RESIZED);
    expect(await svc.thumbnailBlob('a1')).toBe(THUMB);
    await svc.remove('a1');
    expect(api.listAttachments).toHaveBeenCalledWith('tx1');
    expect(api.deleteAttachment).toHaveBeenCalledWith('a1');
  });

  it('borrar una foto que ya no existe informa que ya no existe', async () => {
    api.deleteAttachment.mockRejectedValue(new ApiError(404, 'ATTACHMENT_NOT_FOUND', 'x'));
    await expect(TestBed.inject(AttachmentsService).remove('a1')).rejects.toMatchObject({
      kind: 'not_found',
      message: 'La foto ya no existe',
    });
  });

  describe('búsqueda (HU27)', () => {
    it('devuelve los resultados tal como llegan', async () => {
      const hits = [{ attachment_id: 'a2', transaction_id: 't2' }];
      api.searchAttachments.mockResolvedValue(hits);
      expect(await TestBed.inject(AttachmentsService).search('restaurante')).toEqual(hits);
      expect(api.searchAttachments).toHaveBeenCalledWith('restaurante');
    });

    it('sin conexión no llama a la API', async () => {
      online.set(false);
      await expect(TestBed.inject(AttachmentsService).search('x1')).rejects.toMatchObject({
        kind: 'offline',
      });
      expect(api.searchAttachments).not.toHaveBeenCalled();
    });

    it.each([['INVALID_SEARCH_QUERY'], ['ValidationError']])(
      'el 422 %s pide una palabra más específica',
      async (code) => {
        api.searchAttachments.mockRejectedValue(new ApiError(422, code, 'x'));
        await expect(TestBed.inject(AttachmentsService).search('!!!')).rejects.toMatchObject({
          kind: 'invalid_query',
          message: 'Escribe una palabra más específica',
        });
      },
    );
  });
});

describe('toAttachmentError', () => {
  it('un 422 sin código fuera de la búsqueda no es una consulta inválida', () => {
    expect(toAttachmentError(new ApiError(422, 'ValidationError', 'x')).kind).toBe('unavailable');
  });

  it('un error desconocido se presenta como no disponible', () => {
    expect(attachmentMessage(new Error('boom'))).toBe(ATTACHMENT_TEXT.unavailable);
    expect(toAttachmentError(new AttachmentError('limit')).kind).toBe('limit');
  });

  it('el límite de fotos coincide con el del backend', () => {
    expect(MAX_ATTACHMENTS).toBe(5);
  });
});
