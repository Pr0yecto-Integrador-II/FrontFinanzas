/**
 * Estadísticas descriptivas de la pantalla Gráficos (ampliación de HU15).
 * Dominio puro: sin Angular, Dexie ni `Date` del sistema. «Hoy» llega por parámetro
 * (viene del `Clock`). Montos en centavos enteros; promedios y medianas se redondean.
 */
import { addMonths, daysInMonth, monthOf, parseIso, weekday } from '../../../core/dates';
import { Transaction } from '../../../core/models';
import { byCategory, counts, monthTotals, variation } from '../../resumen/domain/summary';

/** Con menos días transcurridos la proyección sería puro ruido. */
export const MIN_DAYS_FOR_PROJECTION = 3;

function expensesOf(txs: readonly Transaction[], month: string): Transaction[] {
  return txs.filter((t) => counts(t) && t.type === 'expense' && monthOf(t.occurredOn) === month);
}

function sum(values: readonly number[]): number {
  return values.reduce((a, v) => a + v, 0);
}

/** Mediana entera: con cantidad par, el promedio de los dos centrales redondeado. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Días del mes que cuentan para el promedio diario: los transcurridos si es el mes en
 * curso (hasta hoy, inclusive), todos si es un mes pasado, y 0 si es un mes futuro.
 */
export function elapsedDays(month: string, today: string): number {
  const current = monthOf(today);
  const { y, m } = parseIso(`${month}-01`);
  if (month > current) return 0;
  return month === current ? parseIso(today).d : daysInMonth(y, m);
}

// ---------------------------------------------------------------------------
// Promedios y extremos
// ---------------------------------------------------------------------------

export interface ExpenseExtreme {
  amountMinor: number;
  occurredOn: string;
  categoryId: string;
  description: string | null;
}

export interface DescriptiveStats {
  expenseCount: number;
  totalMinor: number;
  averageMinor: number;
  medianMinor: number;
  /** Gasto total dividido entre los días que cuentan (ver `elapsedDays`). */
  dailyAverageMinor: number;
  largest: ExpenseExtreme;
  /** Día con más gasto sumado. */
  peakDay: { occurredOn: string; amountMinor: number };
}

/** `null` si el mes no tiene gastos: la pantalla muestra un estado vacío. */
export function descriptiveStats(
  txs: readonly Transaction[],
  month: string,
  today: string,
): DescriptiveStats | null {
  const expenses = expensesOf(txs, month);
  if (expenses.length === 0) return null;
  const amounts = expenses.map((t) => t.amountMinor);
  const total = sum(amounts);

  // Empates: gana el más reciente, para que el resultado no dependa del orden de entrada.
  const largestTx = expenses.reduce((best, t) =>
    t.amountMinor > best.amountMinor ||
    (t.amountMinor === best.amountMinor && t.occurredOn > best.occurredOn)
      ? t
      : best,
  );

  const byDay = new Map<string, number>();
  for (const t of expenses) byDay.set(t.occurredOn, (byDay.get(t.occurredOn) ?? 0) + t.amountMinor);
  let peak = { occurredOn: '', amountMinor: -1 };
  for (const [occurredOn, amountMinor] of byDay) {
    if (
      amountMinor > peak.amountMinor ||
      (amountMinor === peak.amountMinor && occurredOn > peak.occurredOn)
    ) {
      peak = { occurredOn, amountMinor };
    }
  }

  const days = Math.max(1, elapsedDays(month, today));
  return {
    expenseCount: expenses.length,
    totalMinor: total,
    averageMinor: Math.round(total / expenses.length),
    medianMinor: median(amounts) ?? 0,
    dailyAverageMinor: Math.round(total / days),
    largest: {
      amountMinor: largestTx.amountMinor,
      occurredOn: largestTx.occurredOn,
      categoryId: largestTx.categoryId,
      description: largestTx.description,
    },
    peakDay: peak,
  };
}

// ---------------------------------------------------------------------------
// Comparación con el mes anterior
// ---------------------------------------------------------------------------

export interface CategoryChange {
  categoryId: string;
  /** Diferencia en centavos frente al mes anterior (positiva = gastó más). */
  deltaMinor: number;
}

export interface MonthComparison {
  previousMonth: string;
  /** Variación porcentual redondeada; `null` si el mes anterior fue 0 (se muestra «—»). */
  incomePercent: number | null;
  expensePercent: number | null;
  balanceDeltaMinor: number;
  /** Categoría de gasto que más subió y la que más bajó; `null` si ninguna cambió en ese sentido. */
  biggestIncrease: CategoryChange | null;
  biggestDecrease: CategoryChange | null;
}

export function compareWithPrevious(txs: readonly Transaction[], month: string): MonthComparison {
  const previousMonth = addMonths(month, -1);
  const cur = monthTotals(txs, month);
  const prev = monthTotals(txs, previousMonth);

  const before = new Map(
    byCategory(txs, previousMonth, 'expense').map((c) => [c.categoryId, c.amountMinor]),
  );
  const now = new Map(byCategory(txs, month, 'expense').map((c) => [c.categoryId, c.amountMinor]));
  const changes: CategoryChange[] = [...new Set([...before.keys(), ...now.keys()])]
    .map((categoryId) => ({
      categoryId,
      deltaMinor: (now.get(categoryId) ?? 0) - (before.get(categoryId) ?? 0),
    }))
    // Orden estable para que los empates no dependan del orden del mapa
    .sort((a, b) => a.categoryId.localeCompare(b.categoryId));

  const up = changes.filter((c) => c.deltaMinor > 0).sort((a, b) => b.deltaMinor - a.deltaMinor);
  const down = changes.filter((c) => c.deltaMinor < 0).sort((a, b) => a.deltaMinor - b.deltaMinor);
  return {
    previousMonth,
    incomePercent: variation(cur.income, prev.income),
    expensePercent: variation(cur.expense, prev.expense),
    balanceDeltaMinor: cur.balance - prev.balance,
    biggestIncrease: up[0] ?? null,
    biggestDecrease: down[0] ?? null,
  };
}

// ---------------------------------------------------------------------------
// Proyección de fin de mes
// ---------------------------------------------------------------------------

export interface Projection {
  spentMinor: number;
  elapsedDays: number;
  daysInMonth: number;
  /** Estimación lineal: gastado ÷ días transcurridos × días del mes. */
  projectedMinor: number;
}

/**
 * Solo para el mes en curso y con al menos `MIN_DAYS_FOR_PROJECTION` días transcurridos.
 * Es una estimación simple del ritmo actual, no una predicción.
 */
export function projectEndOfMonth(
  txs: readonly Transaction[],
  month: string,
  today: string,
): Projection | null {
  if (month !== monthOf(today)) return null;
  const elapsed = parseIso(today).d;
  if (elapsed < MIN_DAYS_FOR_PROJECTION) return null;
  const { y, m } = parseIso(`${month}-01`);
  const total = daysInMonth(y, m);
  const spent = sum(expensesOf(txs, month).map((t) => t.amountMinor));
  if (spent === 0) return null;
  return {
    spentMinor: spent,
    elapsedDays: elapsed,
    daysInMonth: total,
    projectedMinor: Math.round((spent / elapsed) * total),
  };
}

// ---------------------------------------------------------------------------
// Gasto acumulado día a día
// ---------------------------------------------------------------------------

export interface CumulativePoint {
  day: number;
  /** Gasto acumulado hasta ese día, inclusive. Nunca baja. */
  totalMinor: number;
}

/**
 * Serie del gasto acumulado del día 1 al último día del mes. En el mes en curso se corta
 * en hoy (no se dibuja el futuro); en un mes futuro queda vacía.
 */
export function cumulativeSpend(
  txs: readonly Transaction[],
  month: string,
  today: string,
): CumulativePoint[] {
  const days = elapsedDays(month, today);
  const perDay = new Array<number>(days + 1).fill(0);
  for (const t of expensesOf(txs, month)) {
    const d = parseIso(t.occurredOn).d;
    if (d <= days) perDay[d] += t.amountMinor;
  }
  const out: CumulativePoint[] = [];
  let running = 0;
  for (let day = 1; day <= days; day += 1) {
    running += perDay[day];
    out.push({ day, totalMinor: running });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Gasto por día de la semana
// ---------------------------------------------------------------------------

export interface WeekdaySpend {
  /** 0 = lunes … 6 = domingo (la semana empieza en lunes, como en Colombia). */
  index: number;
  name: string;
  totalMinor: number;
  count: number;
}

export const WEEKDAY_NAMES = [
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
  'Domingo',
] as const;

export function spendByWeekday(txs: readonly Transaction[], month: string): WeekdaySpend[] {
  const rows: WeekdaySpend[] = WEEKDAY_NAMES.map((name, index) => ({
    index,
    name,
    totalMinor: 0,
    count: 0,
  }));
  for (const t of expensesOf(txs, month)) {
    const row = rows[(weekday(t.occurredOn) + 6) % 7]; // `weekday()` usa 0 = domingo
    row.totalMinor += t.amountMinor;
    row.count += 1;
  }
  return rows;
}
