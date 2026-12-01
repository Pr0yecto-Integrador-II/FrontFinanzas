import { describe, expect, it } from 'vitest';
import { Transaction } from '../../../core/models';
import { recentOfMonth, variation, variationView } from './summary';

let n = 0;
const tx = (over: Partial<Transaction> = {}): Transaction => ({
  id: `t${++n}`,
  type: 'expense',
  amountMinor: 1_000_000,
  categoryId: 'ali',
  occurredOn: '2026-12-01',
  description: null,
  note: null,
  tags: [],
  status: 'confirmed',
  recurringRuleId: null,
  createdAt: '2026-12-01T00:00:00Z',
  deletedAt: null,
  syncState: 'synced',
  ...over,
});

describe('variationView', () => {
  it('ingresos que bajan: texto «menos que», flecha abajo y tono malo', () => {
    expect(variationView(-74, 'income', 'noviembre')).toEqual({
      text: '74 % menos que noviembre',
      direction: 'down',
      tone: 'bad',
    });
  });

  it('ingresos que suben: tono bueno', () => {
    expect(variationView(12, 'income', 'octubre')).toEqual({
      text: '12 % más que octubre',
      direction: 'up',
      tone: 'good',
    });
  });

  it('gastos que bajan: tono bueno', () => {
    expect(variationView(-97, 'expense', 'noviembre')).toEqual({
      text: '97 % menos que noviembre',
      direction: 'down',
      tone: 'good',
    });
  });

  it('gastos que suben: tono malo', () => {
    expect(variationView(30, 'expense', 'enero')).toEqual({
      text: '30 % más que enero',
      direction: 'up',
      tone: 'bad',
    });
  });

  it('0 % es «Igual que» y tono neutro en ambos tipos', () => {
    const expected = { text: 'Igual que noviembre', direction: 'flat', tone: 'neutral' };
    expect(variationView(0, 'income', 'noviembre')).toEqual(expected);
    expect(variationView(0, 'expense', 'noviembre')).toEqual(expected);
  });

  it('null (mes anterior en cero) dice que no hay datos del mes anterior', () => {
    expect(variationView(null, 'expense', 'noviembre')).toEqual({
      text: 'Sin datos de noviembre',
      direction: 'none',
      tone: 'neutral',
    });
    expect(variationView(null, 'income', 'diciembre').text).toBe('Sin datos de diciembre');
  });

  it('usa el redondeo de variation(): una diferencia menor a 0,5 % se lee como «Igual»', () => {
    expect(variationView(variation(1_004, 1_000), 'expense', 'mayo').text).toBe('Igual que mayo');
    expect(variationView(variation(1_010, 1_000), 'expense', 'mayo').text).toBe('1 % más que mayo');
    expect(variationView(variation(1_000, 3_000), 'expense', 'mayo').text).toBe(
      '67 % menos que mayo',
    );
  });
});

describe('recentOfMonth', () => {
  const list = [
    tx({ id: 'dic2', occurredOn: '2026-12-02' }),
    tx({ id: 'dic1', occurredOn: '2026-12-01' }),
    tx({ id: 'nov30', occurredOn: '2026-11-30' }),
    tx({ id: 'nov1', occurredOn: '2026-11-01' }),
  ];

  it('solo devuelve movimientos del mes elegido, no de otros meses', () => {
    expect(recentOfMonth(list, '2026-12').map((t) => t.id)).toEqual(['dic2', 'dic1']);
    expect(recentOfMonth(list, '2026-11').map((t) => t.id)).toEqual(['nov30', 'nov1']);
  });

  it('un mes sin movimientos queda vacío', () => {
    expect(recentOfMonth(list, '2026-10')).toEqual([]);
  });

  it('corta en n y descarta pendientes y eliminados', () => {
    const many = [
      tx({ id: 'p', status: 'pending' }),
      tx({ id: 'd', deletedAt: '2026-12-02T00:00:00Z' }),
      ...Array.from({ length: 7 }, (_, i) => tx({ id: `ok${i}` })),
    ];
    expect(recentOfMonth(many, '2026-12').map((t) => t.id)).toEqual([
      'ok0',
      'ok1',
      'ok2',
      'ok3',
      'ok4',
    ]);
    expect(recentOfMonth(many, '2026-12', 2)).toHaveLength(2);
  });
});
