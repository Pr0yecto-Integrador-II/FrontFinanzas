import { describe, expect, it } from 'vitest';
import { Budget, Category, Transaction } from '../../../core/models';
import { budgetOverview, budgetRows, budgetStatus } from './budget';

const cat = (id: string, name = id): Category => ({
  id,
  name,
  nameKey: name,
  type: 'expense',
  icon: 'sell',
  color: '#123456',
  isDefault: false,
  createdAt: '2026-01-01T00:00:00Z',
  deletedAt: null,
  syncState: 'synced',
});

const budget = (
  categoryId: string,
  amountMinor: number,
  effectiveFrom = '2026-01-01',
  over: Partial<Budget> = {},
): Budget => ({
  id: `b-${categoryId}-${effectiveFrom}`,
  categoryId,
  amountMinor,
  effectiveFrom,
  createdAt: '2026-01-01T00:00:00Z',
  deletedAt: null,
  syncState: 'synced',
  ...over,
});

let n = 0;
const spend = (
  categoryId: string,
  amountMinor: number,
  occurredOn = '2026-12-05',
  over: Partial<Transaction> = {},
): Transaction => ({
  id: `t${++n}`,
  type: 'expense',
  amountMinor,
  categoryId,
  occurredOn,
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

describe('budgetOverview', () => {
  const cats = [cat('ali'), cat('tra'), cat('ocio'), cat('sal'), cat('hog')];

  it('ordena por porcentaje gastado, de mayor a menor', () => {
    const o = budgetOverview(
      [budget('ali', 100_000), budget('tra', 100_000), budget('ocio', 100_000)],
      [spend('ali', 30_000), spend('tra', 95_000), spend('ocio', 60_000)],
      '2026-12',
      cats,
    );
    expect(o.items.map((i) => i.category.id)).toEqual(['tra', 'ocio', 'ali']);
    expect(o.items.map((i) => Math.round(i.status.percent))).toEqual([95, 60, 30]);
    expect(o.total).toBe(3);
  });

  it('clasifica 79 % ok, 80 % y 99 % warn, 100 % over', () => {
    const levels = (spent: number) =>
      budgetOverview([budget('ali', 10_000)], [spend('ali', spent)], '2026-12', cats).items[0]
        .status.level;
    expect(levels(7_900)).toBe('ok');
    expect(levels(8_000)).toBe('warn');
    expect(levels(9_900)).toBe('warn');
    expect(levels(10_000)).toBe('over');
    expect(levels(15_000)).toBe('over');
  });

  it('cuenta superados y por superarse sobre todos, no solo sobre los mostrados', () => {
    const budgets = cats.map((c) => budget(c.id, 10_000));
    const txs = [
      spend('ali', 12_000),
      spend('tra', 10_000),
      spend('ocio', 8_500),
      spend('sal', 1_000),
    ];
    const o = budgetOverview(budgets, txs, '2026-12', cats, 2);
    expect(o.items.map((i) => i.category.id)).toEqual(['ali', 'tra']);
    expect(o).toMatchObject({ total: 5, over: 2, warn: 1 });
  });

  it('usa el presupuesto vigente del mes: uno nuevo no cambia meses anteriores', () => {
    const budgets = [budget('ali', 100_000, '2026-01-01'), budget('ali', 50_000, '2026-12-01')];
    const nov = budgetOverview(budgets, [spend('ali', 50_000, '2026-11-10')], '2026-11', cats);
    const dec = budgetOverview(budgets, [spend('ali', 50_000, '2026-12-10')], '2026-12', cats);
    expect(nov.items[0].status).toMatchObject({ limit: 100_000, level: 'ok' });
    expect(dec.items[0].status).toMatchObject({ limit: 50_000, level: 'over' });
  });

  it('sin presupuestos devuelve todo en cero', () => {
    expect(budgetOverview([], [spend('ali', 5_000)], '2026-12', cats)).toEqual({
      items: [],
      total: 0,
      over: 0,
      warn: 0,
    });
  });

  it('un presupuesto cuya categoría fue eliminada no aparece; uno eliminado tampoco', () => {
    const activeOnly = [cat('ali')]; // `tra` ya no está entre las categorías activas
    const o = budgetOverview(
      [
        budget('ali', 10_000),
        budget('tra', 10_000),
        budget('ocio', 10_000, '2026-01-01', { deletedAt: '2026-02-01T00:00:00Z' }),
      ],
      [spend('tra', 99_000)],
      '2026-12',
      activeOnly,
    );
    expect(o.items.map((i) => i.category.id)).toEqual(['ali']);
    expect(o.total).toBe(1);
  });

  it('ignora gastos pendientes, eliminados, de otro mes y los ingresos', () => {
    const o = budgetOverview(
      [budget('ali', 10_000)],
      [
        spend('ali', 5_000),
        spend('ali', 9_000, '2026-12-06', { status: 'pending' }),
        spend('ali', 9_000, '2026-12-06', { deletedAt: '2026-12-07T00:00:00Z' }),
        spend('ali', 9_000, '2026-11-30'),
        spend('ali', 9_000, '2026-12-06', { type: 'income' }),
      ],
      '2026-12',
      cats,
    );
    expect(o.items[0].status).toMatchObject({ spent: 5_000, percent: 50, remaining: 5_000 });
  });
});

describe('budgetRows', () => {
  it('devuelve una fila por categoría, con status nulo si no tiene presupuesto', () => {
    const rows = budgetRows(
      [budget('ali', 20_000)],
      [spend('ali', 5_000), spend('tra', 700)],
      '2026-12',
      [cat('ali'), cat('tra')],
    );
    expect(rows.map((r) => r.category.id)).toEqual(['ali', 'tra']);
    expect(rows[0]).toMatchObject({ spent: 5_000, status: budgetStatus(20_000, 5_000) });
    expect(rows[1]).toMatchObject({ budget: null, spent: 700, status: null });
  });
});
