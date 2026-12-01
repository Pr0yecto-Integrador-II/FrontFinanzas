import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AttachmentDto } from '../../../core/api';
import { AttachmentError } from '../../../core/attachments/attachment-errors';
import { AttachmentsService } from '../../../core/attachments/attachments.service';
import { SyncService } from '../../../core/sync.service';
import { Dialogs } from '../../../shared/confirm-dialog';
import { TxAttachments } from './tx-attachments';

function dto(id: string, over: Partial<AttachmentDto> = {}): AttachmentDto {
  return {
    id,
    transaction_id: 'tx1',
    content_type: 'image/jpeg',
    size_bytes: 10,
    indexed: true,
    has_thumbnail: true,
    created_at: '2026-12-01T10:00:00Z',
    ...over,
  };
}

describe('TxAttachments (HU26)', () => {
  const online = signal(true);
  const list = vi.fn();
  const attach = vi.fn();
  const remove = vi.fn();
  const thumbnailBlob = vi.fn();
  const confirm = vi.fn();
  const openDialog = vi.fn();
  let fixture: ComponentFixture<TxAttachments>;

  const el = () => fixture.nativeElement as HTMLElement;
  async function settle() {
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
  }
  const addButton = () =>
    [...el().querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Adjuntar comprobante'),
    ) as HTMLButtonElement;

  async function pick(file: File) {
    const input = el().querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    await settle();
  }

  async function create(items: AttachmentDto[]) {
    list.mockResolvedValue(items);
    fixture = TestBed.createComponent(TxAttachments);
    fixture.componentRef.setInput('transactionId', 'tx1');
    await settle();
  }

  beforeEach(() => {
    online.set(true);
    for (const fn of [list, attach, remove, thumbnailBlob, confirm, openDialog]) fn.mockReset();
    thumbnailBlob.mockResolvedValue(new Blob(['x']));
    URL.createObjectURL = vi.fn(() => 'blob:fake') as never;
    URL.revokeObjectURL = vi.fn() as never;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AttachmentsService,
          useValue: { list, attach, remove, thumbnailBlob, blob: thumbnailBlob },
        },
        { provide: SyncService, useValue: { online, offline: computed(() => !online()) } },
        { provide: Dialogs, useValue: { confirm } },
        { provide: MatDialog, useValue: { open: openDialog } },
      ],
    });
  });

  it('muestra las fotos con el contador «n de 5»', async () => {
    await create([dto('a1'), dto('a2')]);
    await settle();
    expect(el().querySelector('.count')?.textContent).toContain('2 de 5');
    expect(el().querySelectorAll('app-attachment-thumb')).toHaveLength(2);
    expect(el().querySelector('img')?.getAttribute('alt')).toBe('Comprobante 1 de 2');
  });

  it('avisa cuando una foto no se pudo leer y no saldrá en el buscador', async () => {
    await create([dto('a1', { indexed: false })]);
    expect(el().textContent).toContain('No se pudo leer el texto, no saldrá en el buscador');
  });

  it('un movimiento que el servidor aún no conoce se muestra sin fotos y sin error', async () => {
    list.mockRejectedValue(new AttachmentError('not_found'));
    fixture = TestBed.createComponent(TxAttachments);
    fixture.componentRef.setInput('transactionId', 'tx1');
    await settle();
    expect(el().textContent).toContain('Aún no hay fotos adjuntas');
    expect(el().querySelector('.status.error')).toBeNull();
  });

  it('adjunta una foto y la añade a la lista', async () => {
    await create([]);
    attach.mockResolvedValue({ attachment: dto('a9'), thumbnailFailed: false });
    await pick(new File(['x'], 'foto.png', { type: 'image/png' }));
    expect(attach).toHaveBeenCalledWith('tx1', expect.any(File));
    expect(el().querySelectorAll('app-attachment-thumb')).toHaveLength(1);
    expect(el().querySelector('.status')?.textContent).toContain('Comprobante adjuntado');
  });

  it('si falla muestra el mensaje en español en una región aria-live', async () => {
    await create([]);
    attach.mockRejectedValue(new AttachmentError('limit'));
    await pick(new File(['x'], 'foto.png', { type: 'image/png' }));
    const status = el().querySelector('.status') as HTMLElement;
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toContain('Máximo 5 fotos por movimiento');
    expect(el().querySelectorAll('app-attachment-thumb')).toHaveLength(0);
  });

  it('si la miniatura falló lo informa pero conserva la foto', async () => {
    await create([]);
    attach.mockResolvedValue({ attachment: dto('a9'), thumbnailFailed: true });
    await pick(new File(['x'], 'foto.png', { type: 'image/png' }));
    expect(el().querySelectorAll('app-attachment-thumb')).toHaveLength(1);
    expect(el().querySelector('.status')?.textContent).toContain('no se pudo crear su miniatura');
  });

  it('con 5 fotos deshabilita adjuntar', async () => {
    await create(['1', '2', '3', '4', '5'].map((n) => dto(`a${n}`)));
    expect(addButton().disabled).toBe(true);
    expect(el().textContent).toContain('Máximo 5 fotos por movimiento');
  });

  it('sin conexión muestra el aviso y deshabilita adjuntar y quitar', async () => {
    await create([dto('a1')]);
    online.set(false);
    await settle();
    expect(el().textContent).toContain('Adjuntar comprobantes requiere conexión a internet');
    expect(addButton().disabled).toBe(true);
    expect((el().querySelector('.del') as HTMLButtonElement).disabled).toBe(true);
  });

  it('quitar pide confirmación y no borra si se cancela', async () => {
    await create([dto('a1')]);
    confirm.mockResolvedValue('cancel');
    (el().querySelector('.del') as HTMLButtonElement).click();
    await settle();
    expect(confirm).toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(el().querySelectorAll('app-attachment-thumb')).toHaveLength(1);
  });

  it('quitar con confirmación borra la foto y la saca de la lista', async () => {
    await create([dto('a1'), dto('a2')]);
    confirm.mockResolvedValue('confirm');
    remove.mockResolvedValue(undefined);
    (el().querySelector('.del') as HTMLButtonElement).click();
    await settle();
    expect(remove).toHaveBeenCalledWith('a1');
    expect(el().querySelectorAll('app-attachment-thumb')).toHaveLength(1);
    expect(el().querySelector('.count')?.textContent).toContain('1 de 5');
  });

  it('tocar una miniatura abre la foto ampliada en un diálogo', async () => {
    await create([dto('a1')]);
    (el().querySelector('.open') as HTMLButtonElement).click();
    expect(openDialog).toHaveBeenCalledTimes(1);
    expect(openDialog.mock.calls[0][1].data).toEqual({
      attachmentId: 'a1',
      alt: 'Comprobante 1 de 1',
    });
  });
});
