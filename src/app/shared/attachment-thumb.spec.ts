import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttachmentError } from '../core/attachments/attachment-errors';
import { AttachmentsService } from '../core/attachments/attachments.service';
import { AttachmentThumb } from './attachment-thumb';

const BLOB = new Blob(['x'], { type: 'image/jpeg' });

/** Deja correr el efecto y la descarga simulada (promesas fuera de la zona de Angular). */
async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  fixture.detectChanges();
  await new Promise((r) => setTimeout(r));
  fixture.detectChanges();
}

describe('AttachmentThumb (HU26)', () => {
  const thumbnailBlob = vi.fn();
  const blob = vi.fn();
  let counter = 0;
  const create = vi.fn(() => `blob:fake/${++counter}`);
  const revoke = vi.fn();

  beforeEach(() => {
    counter = 0;
    thumbnailBlob.mockReset().mockResolvedValue(BLOB);
    blob.mockReset().mockResolvedValue(BLOB);
    create.mockClear();
    revoke.mockClear();
    URL.createObjectURL = create as never;
    URL.revokeObjectURL = revoke as never;
    TestBed.configureTestingModule({
      providers: [{ provide: AttachmentsService, useValue: { thumbnailBlob, blob } }],
    });
  });

  afterEach(() => TestBed.resetTestingModule());

  async function render(id = 'a1', full = false) {
    const fixture = TestBed.createComponent(AttachmentThumb);
    fixture.componentRef.setInput('attachmentId', id);
    fixture.componentRef.setInput('alt', 'Comprobante 1 de 1');
    fixture.componentRef.setInput('full', full);
    await settle(fixture);
    return fixture;
  }

  it('descarga la miniatura y la muestra con alt descriptivo; Angular no marca blob: como inseguro', async () => {
    const fixture = await render();
    const img = fixture.nativeElement.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('blob:fake/1');
    expect(img.alt).toBe('Comprobante 1 de 1');
    expect(thumbnailBlob).toHaveBeenCalledWith('a1');
    expect(blob).not.toHaveBeenCalled();
  });

  it('con full descarga la foto completa', async () => {
    await render('a1', true);
    expect(blob).toHaveBeenCalledWith('a1');
    expect(thumbnailBlob).not.toHaveBeenCalled();
  });

  it('sin miniatura (404) usa la foto completa', async () => {
    thumbnailBlob.mockRejectedValue(new AttachmentError('not_found'));
    const fixture = await render();
    expect(blob).toHaveBeenCalledWith('a1');
    expect(fixture.nativeElement.querySelector('img')?.getAttribute('src')).toBe('blob:fake/1');
  });

  it('si la descarga falla muestra el estado de error', async () => {
    thumbnailBlob.mockRejectedValue(new AttachmentError('unavailable'));
    const fixture = await render();
    expect(fixture.nativeElement.querySelector('img')).toBeNull();
    expect(
      fixture.nativeElement.querySelector('[aria-label="No se pudo cargar la foto"]'),
    ).not.toBeNull();
  });

  it('revoca la URL al destruirse', async () => {
    const fixture = await render();
    expect(revoke).not.toHaveBeenCalled();
    fixture.destroy();
    expect(revoke).toHaveBeenCalledWith('blob:fake/1');
  });

  it('revoca la URL anterior al cambiar de foto', async () => {
    const fixture = await render('a1');
    fixture.componentRef.setInput('attachmentId', 'a2');
    await settle(fixture);
    expect(revoke).toHaveBeenCalledWith('blob:fake/1');
    expect(fixture.nativeElement.querySelector('img')?.getAttribute('src')).toBe('blob:fake/2');
  });

  it('si se destruye antes de terminar la descarga no crea ninguna URL', async () => {
    let resolve!: (b: Blob) => void;
    thumbnailBlob.mockReturnValue(new Promise<Blob>((r) => (resolve = r)));
    const fixture = TestBed.createComponent(AttachmentThumb);
    fixture.componentRef.setInput('attachmentId', 'a1');
    fixture.componentRef.setInput('alt', 'x');
    fixture.detectChanges();
    fixture.destroy();
    resolve(BLOB);
    await Promise.resolve();
    expect(create).not.toHaveBeenCalled();
  });
});
