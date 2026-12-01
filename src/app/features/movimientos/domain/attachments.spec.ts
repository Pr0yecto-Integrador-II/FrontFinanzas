import { describe, expect, it } from 'vitest';
import { Transaction } from '../../../core/models';
import {
  MAX_QUERY,
  attachmentAlt,
  attachmentCounter,
  canAttachMore,
  cleanQuery,
  matchReceiptHits,
  noReceiptsText,
  receiptHitAlt,
} from './attachments';

function tx(id: string, over: Partial<Transaction> = {}): Transaction {
  return {
    id,
    type: 'expense',
    amountMinor: 45900,
    categoryId: 'c1',
    occurredOn: '2026-12-01',
    description: null,
    note: null,
    tags: [],
    status: 'confirmed',
    recurringRuleId: null,
    createdAt: '2026-12-01T10:00:00Z',
    deletedAt: null,
    syncState: 'synced',
    ...over,
  };
}

describe('matchReceiptHits (HU27)', () => {
  it('mantiene el orden del servidor y asocia cada foto con su movimiento', () => {
    const a = tx('a');
    const b = tx('b');
    const c = tx('c');
    const rows = matchReceiptHits(
      [
        { attachment_id: 'p3', transaction_id: 'c' },
        { attachment_id: 'p1', transaction_id: 'a' },
        { attachment_id: 'p2', transaction_id: 'b' },
      ],
      [a, b, c],
    );
    expect(rows).toEqual([
      { tx: c, attachmentId: 'p3' },
      { tx: a, attachmentId: 'p1' },
      { tx: b, attachmentId: 'p2' },
    ]);
  });

  it('omite sin error los movimientos que el dispositivo no tiene', () => {
    const a = tx('a');
    const rows = matchReceiptHits(
      [
        { attachment_id: 'p9', transaction_id: 'otro-dispositivo' },
        { attachment_id: 'p1', transaction_id: 'a' },
      ],
      [a],
    );
    expect(rows).toEqual([{ tx: a, attachmentId: 'p1' }]);
  });

  it('omite los movimientos eliminados', () => {
    const gone = tx('a', { deletedAt: '2026-12-01T12:00:00Z' });
    expect(matchReceiptHits([{ attachment_id: 'p1', transaction_id: 'a' }], [gone])).toEqual([]);
  });

  it('con varias fotos del mismo movimiento deja la más reciente', () => {
    const a = tx('a');
    const rows = matchReceiptHits(
      [
        { attachment_id: 'nueva', transaction_id: 'a' },
        { attachment_id: 'vieja', transaction_id: 'a' },
      ],
      [a],
    );
    expect(rows).toEqual([{ tx: a, attachmentId: 'nueva' }]);
  });

  it('sin resultados o sin movimientos devuelve una lista vacía', () => {
    expect(matchReceiptHits([], [tx('a')])).toEqual([]);
    expect(matchReceiptHits([{ attachment_id: 'p', transaction_id: 'a' }], [])).toEqual([]);
  });
});

describe('cleanQuery', () => {
  it('recorta y colapsa espacios', () => {
    expect(cleanQuery('  restaurante   centro ')).toBe('restaurante centro');
  });

  it('una consulta vacía o de espacios es null', () => {
    expect(cleanQuery('')).toBeNull();
    expect(cleanQuery('   ')).toBeNull();
  });

  it('corta a 100 caracteres', () => {
    expect(cleanQuery('a'.repeat(150))).toHaveLength(MAX_QUERY);
  });
});

describe('textos de comprobantes', () => {
  it('contador «n de 5»', () => {
    expect(attachmentCounter(0)).toBe('0 de 5');
    expect(attachmentCounter(3)).toBe('3 de 5');
  });

  it('solo se puede adjuntar mientras haya menos de 5', () => {
    expect(canAttachMore(4)).toBe(true);
    expect(canAttachMore(5)).toBe(false);
  });

  it('texto alternativo de la lista y de los resultados', () => {
    expect(attachmentAlt(0, 3)).toBe('Comprobante 1 de 3');
    expect(attachmentAlt(2, 3)).toBe('Comprobante 3 de 3');
    expect(receiptHitAlt(tx('a', { description: 'Almuerzo' }), 'Comida')).toBe(
      'Comprobante de Almuerzo',
    );
    expect(receiptHitAlt(tx('a'), 'Comida')).toBe('Comprobante de Comida');
    expect(receiptHitAlt(tx('a'))).toBe('Comprobante de movimiento');
  });

  it('aviso de sin resultados', () => {
    expect(noReceiptsText('pizza')).toBe('Ningún comprobante coincide con "pizza"');
  });
});
