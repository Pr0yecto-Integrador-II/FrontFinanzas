import { describe, expect, it } from 'vitest';
import { Transaction } from '../../../core/models';
import { incomeByCategory } from '../../resumen/domain/summary';
import {
  MIN_DAYS_FOR_PROJECTION,
  compareWithPrevious,
  cumulativeSpend,
  descriptiveStats,
  elapsedDays,
  median,
  projectEndOfMonth,
  spendByWeekday,
} from './stats';

const TODAY = '2026-10-20'; // martes; octubre tiene 31 días

let n = 0;
const tx = (over: Partial<Transaction> = {}): Transaction => ({
  id: `t${++n}`,
  type: 'expense',
  amountMinor: 1_000_000,
  categoryId: 'ali',
  occurredOn: '2026-10-05',
  description: null,
  note: null,
  tags: [],
  status: 'confirmed',
  recurringRuleId: null,
  createdAt: '2026-10-01T00:00:00Z',
  deletedAt: null,
  syncState: 'synced',
  ...over,
});

describe('median', () => {
  it('cantidad impar: el del medio', () => {
    expect(median([5, 1, 3])).toBe(3);
  });
  it('cantidad par: promedio de los dos centrales, redondeado', () => {
    expect(median([1, 2, 3, 4])).toBe(3); // 2,5 → 3
    expect(median([10, 20])).toBe(15);
  });
  it('sin datos no hay mediana', () => {
    expect(median([])).toBeNull();
  });
});

describe('elapsedDays', () => {
  it('mes en curso: hasta hoy inclusive', () => expect(elapsedDays('2026-10', TODAY)).toBe(20));
  it('mes pasado: todos sus días', () => {
    expect(elapsedDays('2026-09', TODAY)).toBe(30);
    expect(elapsedDays('2026-02', TODAY)).toBe(28);
  });
  it('mes futuro: ninguno', () => expect(elapsedDays('2026-11', TODAY)).toBe(0));
});

describe('descriptiveStats', () => {
  it('mes sin gastos → null', () => {
    expect(descriptiveStats([tx({ type: 'income' })], '2026-10', TODAY)).toBeNull();
  });

  it('promedio, mediana, total y gasto diario (mes en curso, 20 días)', () => {
    const txs = [
      tx({ amountMinor: 1_000_000 }),
      tx({ amountMinor: 3_000_000 }),
      tx({ amountMinor: 5_000_000 }),
      tx({ amountMinor: 11_000_000 }),
    ];
    const s = descriptiveStats(txs, '2026-10', TODAY);
    expect(s).toMatchObject({
      expenseCount: 4,
      totalMinor: 20_000_000,
      averageMinor: 5_000_000,
      medianMinor: 4_000_000,
      dailyAverageMinor: 1_000_000, // 20.000.000 ÷ 20 días
    });
  });

  it('en un mes pasado el gasto diario divide entre todos sus días', () => {
    const s = descriptiveStats(
      [tx({ amountMinor: 3_000_000, occurredOn: '2026-09-10' })],
      '2026-09',
      TODAY,
    );
    expect(s?.dailyAverageMinor).toBe(100_000); // 3.000.000 ÷ 30
  });

  it('mayor gasto con su fecha, categoría y descripción', () => {
    const s = descriptiveStats(
      [
        tx({ amountMinor: 2_000_000 }),
        tx({
          amountMinor: 9_000_000,
          occurredOn: '2026-10-12',
          categoryId: 'tra',
          description: 'Gasolina',
        }),
      ],
      '2026-10',
      TODAY,
    );
    expect(s?.largest).toEqual({
      amountMinor: 9_000_000,
      occurredOn: '2026-10-12',
      categoryId: 'tra',
      description: 'Gasolina',
    });
  });

  it('día con más gasto suma los movimientos del mismo día', () => {
    const s = descriptiveStats(
      [
        tx({ amountMinor: 4_000_000, occurredOn: '2026-10-07' }),
        tx({ amountMinor: 4_000_000, occurredOn: '2026-10-07' }),
        tx({ amountMinor: 7_000_000, occurredOn: '2026-10-09' }),
      ],
      '2026-10',
      TODAY,
    );
    expect(s?.peakDay).toEqual({ occurredOn: '2026-10-07', amountMinor: 8_000_000 });
  });

  it('ignora ingresos, pendientes, eliminados y otros meses', () => {
    const s = descriptiveStats(
      [
        tx({ amountMinor: 1_000_000 }),
        tx({ type: 'income', amountMinor: 99_000_000 }),
        tx({ status: 'pending', amountMinor: 99_000_000 }),
        tx({ deletedAt: '2026-10-06T00:00:00Z', amountMinor: 99_000_000 }),
        tx({ occurredOn: '2026-09-30', amountMinor: 99_000_000 }),
      ],
      '2026-10',
      TODAY,
    );
    expect(s?.expenseCount).toBe(1);
    expect(s?.totalMinor).toBe(1_000_000);
  });

  it('los empates no dependen del orden de entrada', () => {
    const a = tx({ amountMinor: 5_000_000, occurredOn: '2026-10-02' });
    const b = tx({ amountMinor: 5_000_000, occurredOn: '2026-10-09' });
    expect(descriptiveStats([a, b], '2026-10', TODAY)?.largest.occurredOn).toBe('2026-10-09');
    expect(descriptiveStats([b, a], '2026-10', TODAY)?.largest.occurredOn).toBe('2026-10-09');
  });

  it('los montos son enteros', () => {
    const s = descriptiveStats(
      [tx({ amountMinor: 100 }), tx({ amountMinor: 101 }), tx({ amountMinor: 101 })],
      '2026-10',
      TODAY,
    );
    expect(Number.isInteger(s?.averageMinor)).toBe(true);
    expect(Number.isInteger(s?.dailyAverageMinor)).toBe(true);
  });
});

describe('compareWithPrevious', () => {
  const txs = [
    tx({ type: 'income', amountMinor: 100_000_000, occurredOn: '2026-09-01' }),
    tx({ type: 'income', amountMinor: 150_000_000, occurredOn: '2026-10-01' }),
    tx({ amountMinor: 20_000_000, occurredOn: '2026-09-10', categoryId: 'ali' }),
    tx({ amountMinor: 10_000_000, occurredOn: '2026-09-11', categoryId: 'tra' }),
    tx({ amountMinor: 30_000_000, occurredOn: '2026-10-10', categoryId: 'ali' }),
    tx({ amountMinor: 4_000_000, occurredOn: '2026-10-11', categoryId: 'ocio' }),
  ];

  it('variación de ingresos y gastos, y diferencia de balance', () => {
    const c = compareWithPrevious(txs, '2026-10');
    expect(c.previousMonth).toBe('2026-09');
    expect(c.incomePercent).toBe(50); // 100 → 150
    expect(c.expensePercent).toBe(13); // 30 → 34 = +13,3 %
    expect(c.balanceDeltaMinor).toBe(46_000_000); // (150 − 34) − (100 − 30)
  });

  it('categoría que más subió y la que más bajó', () => {
    const c = compareWithPrevious(txs, '2026-10');
    expect(c.biggestIncrease).toEqual({ categoryId: 'ali', deltaMinor: 10_000_000 });
    expect(c.biggestDecrease).toEqual({ categoryId: 'tra', deltaMinor: -10_000_000 });
  });

  it('mes anterior sin datos: variación nula y sin categoría que bajó', () => {
    const c = compareWithPrevious([tx({ amountMinor: 5_000_000 })], '2026-10');
    expect(c.expensePercent).toBeNull();
    expect(c.incomePercent).toBeNull();
    expect(c.biggestDecrease).toBeNull();
    expect(c.biggestIncrease?.deltaMinor).toBe(5_000_000);
  });

  it('cruza el cambio de año: enero se compara con diciembre', () => {
    const c = compareWithPrevious(
      [tx({ occurredOn: '2025-12-20', amountMinor: 1_000_000 })],
      '2026-01',
    );
    expect(c.previousMonth).toBe('2025-12');
  });
});

describe('projectEndOfMonth', () => {
  const txs = [tx({ amountMinor: 20_000_000, occurredOn: '2026-10-03' })];

  it('gastado ÷ días transcurridos × días del mes', () => {
    // 20.000.000 en 20 días → 1.000.000 por día × 31 días
    expect(projectEndOfMonth(txs, '2026-10', TODAY)).toEqual({
      spentMinor: 20_000_000,
      elapsedDays: 20,
      daysInMonth: 31,
      projectedMinor: 31_000_000,
    });
  });

  it('solo para el mes en curso', () => {
    expect(projectEndOfMonth(txs, '2026-09', TODAY)).toBeNull();
    expect(projectEndOfMonth(txs, '2026-11', TODAY)).toBeNull();
  });

  it(`con menos de ${MIN_DAYS_FOR_PROJECTION} días transcurridos no proyecta`, () => {
    expect(projectEndOfMonth(txs, '2026-10', '2026-10-02')).toBeNull();
    expect(projectEndOfMonth(txs, '2026-10', '2026-10-03')).not.toBeNull();
  });

  it('sin gastos no hay nada que proyectar', () => {
    expect(projectEndOfMonth([], '2026-10', TODAY)).toBeNull();
  });
});

describe('cumulativeSpend', () => {
  it('acumula día a día y nunca baja', () => {
    const txs = [
      tx({ amountMinor: 1_000, occurredOn: '2026-10-02' }),
      tx({ amountMinor: 2_000, occurredOn: '2026-10-02' }),
      tx({ amountMinor: 4_000, occurredOn: '2026-10-05' }),
    ];
    const s = cumulativeSpend(txs, '2026-10', '2026-10-06');
    expect(s.map((p) => p.totalMinor)).toEqual([0, 3_000, 3_000, 3_000, 7_000, 7_000]);
    expect(s[0].day).toBe(1);
  });

  it('el mes en curso se corta en hoy', () => {
    expect(cumulativeSpend([], '2026-10', TODAY)).toHaveLength(20);
  });

  it('un mes pasado llega a su último día; uno futuro queda vacío', () => {
    expect(cumulativeSpend([], '2026-09', TODAY)).toHaveLength(30);
    expect(cumulativeSpend([], '2026-11', TODAY)).toEqual([]);
  });

  it('un gasto de un día posterior a hoy no entra', () => {
    const s = cumulativeSpend(
      [tx({ amountMinor: 9_000, occurredOn: '2026-10-25' })],
      '2026-10',
      TODAY,
    );
    expect(s[s.length - 1].totalMinor).toBe(0);
  });
});

describe('spendByWeekday', () => {
  it('la semana empieza en lunes y suma por día', () => {
    const txs = [
      tx({ amountMinor: 1_000, occurredOn: '2026-10-12' }), // lunes
      tx({ amountMinor: 2_000, occurredOn: '2026-10-19' }), // lunes
      tx({ amountMinor: 5_000, occurredOn: '2026-10-18' }), // domingo
      tx({ amountMinor: 7_000, occurredOn: '2026-10-14' }), // miércoles
    ];
    const rows = spendByWeekday(txs, '2026-10');
    expect(rows.map((r) => r.name)).toEqual([
      'Lunes',
      'Martes',
      'Miércoles',
      'Jueves',
      'Viernes',
      'Sábado',
      'Domingo',
    ]);
    expect(rows[0]).toMatchObject({ totalMinor: 3_000, count: 2 });
    expect(rows[2]).toMatchObject({ totalMinor: 7_000, count: 1 });
    expect(rows[6]).toMatchObject({ totalMinor: 5_000, count: 1 });
    expect(rows[1].totalMinor).toBe(0);
  });

  it('siempre devuelve los 7 días, aunque no haya gastos', () => {
    expect(spendByWeekday([], '2026-10')).toHaveLength(7);
  });
});

describe('incomeByCategory', () => {
  it('suma solo ingresos confirmados del mes, por fuente y de mayor a menor', () => {
    const txs = [
      tx({ type: 'income', categoryId: 'sal', amountMinor: 8_000_000 }),
      tx({ type: 'income', categoryId: 'ind', amountMinor: 2_000_000 }),
      tx({ type: 'income', categoryId: 'ind', amountMinor: 2_000_000 }),
      tx({ type: 'expense', categoryId: 'sal', amountMinor: 99_000_000 }),
      tx({
        type: 'income',
        categoryId: 'sal',
        amountMinor: 99_000_000,
        deletedAt: '2026-10-06T00:00:00Z',
      }),
      tx({ type: 'income', categoryId: 'sal', amountMinor: 99_000_000, occurredOn: '2026-09-30' }),
    ];
    const rows = incomeByCategory(txs, '2026-10');
    expect(rows.map((r) => [r.categoryId, r.amountMinor, Math.round(r.percent)])).toEqual([
      ['sal', 8_000_000, 67],
      ['ind', 4_000_000, 33],
    ]);
  });
});
