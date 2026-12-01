import { computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AttachmentError } from '../../../core/attachments/attachment-errors';
import { AttachmentsService } from '../../../core/attachments/attachments.service';
import { Transaction } from '../../../core/models';
import { SyncService } from '../../../core/sync.service';
import { CategoryRepo } from '../../categorias/data/category.repo';
import { TransactionRepo } from '../data/transaction.repo';
import { ReceiptSearch } from './receipt-search';

function tx(id: string, description: string): Transaction {
  return {
    id,
    type: 'expense',
    amountMinor: 45900,
    categoryId: 'c1',
    occurredOn: '2026-12-01',
    description,
    note: null,
    tags: [],
    status: 'confirmed',
    recurringRuleId: null,
    createdAt: '2026-12-01T10:00:00Z',
    deletedAt: null,
    syncState: 'synced',
  };
}

describe('ReceiptSearch (HU27)', () => {
  const online = signal(true);
  const search = vi.fn();
  const thumbnailBlob = vi.fn();
  const navigate = vi.fn();
  const visible = signal<Transaction[]>([]);
  let fixture: ComponentFixture<ReceiptSearch>;
  const active: boolean[] = [];

  const el = () => fixture.nativeElement as HTMLElement;
  async function settle() {
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
  }
  async function open() {
    (el().querySelector('.toggle') as HTMLButtonElement).click();
    await settle();
  }
  async function submit(text: string) {
    const input = el().querySelector('input[type="search"]') as HTMLInputElement;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    (el().querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await settle();
  }

  beforeEach(async () => {
    online.set(true);
    visible.set([tx('t1', 'Almuerzo'), tx('t2', 'Farmacia')]);
    search.mockReset();
    navigate.mockReset();
    thumbnailBlob.mockReset().mockResolvedValue(new Blob(['x']));
    active.length = 0;
    URL.createObjectURL = vi.fn(() => 'blob:fake') as never;
    URL.revokeObjectURL = vi.fn() as never;
    TestBed.configureTestingModule({
      providers: [
        { provide: AttachmentsService, useValue: { search, thumbnailBlob, blob: thumbnailBlob } },
        { provide: SyncService, useValue: { online, offline: computed(() => !online()) } },
        { provide: TransactionRepo, useValue: { visible } },
        { provide: CategoryRepo, useValue: { byId: signal(new Map()) } },
        { provide: Router, useValue: { navigate } },
      ],
    });
    fixture = TestBed.createComponent(ReceiptSearch);
    fixture.componentInstance.activeChange.subscribe((v) => active.push(v));
    await settle();
  });

  it('muestra las filas con su miniatura en el orden del servidor', async () => {
    search.mockResolvedValue([
      { attachment_id: 'p2', transaction_id: 't2' },
      { attachment_id: 'p1', transaction_id: 't1' },
    ]);
    await open();
    await submit('  restaurante ');
    expect(search).toHaveBeenCalledWith('restaurante');
    const rows = [...el().querySelectorAll('app-tx-row .title')].map((n) => n.textContent?.trim());
    expect(rows).toEqual(['Farmacia', 'Almuerzo']);
    expect(el().querySelectorAll('app-tx-row app-attachment-thumb')).toHaveLength(2);
    expect(active.at(-1)).toBe(true);
  });

  it('omite sin error un resultado cuyo movimiento no está en el dispositivo', async () => {
    search.mockResolvedValue([
      { attachment_id: 'px', transaction_id: 'otro-dispositivo' },
      { attachment_id: 'p1', transaction_id: 't1' },
    ]);
    await open();
    await submit('almuerzo');
    expect(el().querySelectorAll('app-tx-row')).toHaveLength(1);
    expect(el().querySelector('[role="alert"]')).toBeNull();
  });

  it('sin coincidencias avisa con la consulta', async () => {
    search.mockResolvedValue([]);
    await open();
    await submit('pizza');
    expect(el().textContent).toContain('Ningún comprobante coincide con "pizza"');
  });

  it('una consulta inválida pide una palabra más específica', async () => {
    search.mockRejectedValue(new AttachmentError('invalid_query'));
    await open();
    await submit('!!!');
    expect(el().querySelector('[role="alert"]')?.textContent).toContain(
      'Escribe una palabra más específica',
    );
  });

  it('sin conexión avisa y no busca', async () => {
    online.set(false);
    await open();
    expect(el().textContent).toContain('Buscar en comprobantes requiere conexión');
    expect((el().querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
    await submit('almuerzo');
    expect(search).not.toHaveBeenCalled();
  });

  it('una consulta vacía no llama al servidor', async () => {
    await open();
    await submit('   ');
    expect(search).not.toHaveBeenCalled();
  });

  it('al cerrar vuelve al historial normal', async () => {
    search.mockResolvedValue([]);
    await open();
    await submit('pizza');
    (el().querySelector('.toggle') as HTMLButtonElement).click();
    await settle();
    expect(active.at(-1)).toBe(false);
    expect(el().querySelector('#receipt-panel')).toBeNull();
  });

  it('abrir una fila navega al detalle del movimiento', async () => {
    search.mockResolvedValue([{ attachment_id: 'p1', transaction_id: 't1' }]);
    await open();
    await submit('almuerzo');
    (el().querySelector('app-tx-row button') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith(['/movimientos', 't1']);
  });
});
