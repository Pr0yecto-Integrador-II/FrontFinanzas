import { monthOf, monthStart } from '../../../core/dates';
import { Budget, Category, Transaction } from '../../../core/models';
import { counts } from '../../resumen/domain/summary';

/** Presupuesto vigente de un mes: el de mayor `effectiveFrom` que sea ≤ ese mes (6.3.5). */
export function effectiveBudget(
  budgets: readonly Budget[],
  categoryId: string,
  month: string,
): Budget | null {
  const limit = monthStart(month);
  let best: Budget | null = null;
  for (const b of budgets) {
    if (b.deletedAt || b.categoryId !== categoryId || b.effectiveFrom > limit) continue;
    if (!best || b.effectiveFrom > best.effectiveFrom) best = b;
  }
  return best;
}

export function spentInMonth(
  txs: readonly Transaction[],
  categoryId: string,
  month: string,
): number {
  let total = 0;
  for (const t of txs) {
    if (counts(t) && t.type === 'expense' && t.categoryId === categoryId && monthOf(t.occurredOn) === month) {
      total += t.amountMinor;
    }
  }
  return total;
}

export type BudgetLevel = 'ok' | 'warn' | 'over';

export interface BudgetStatus {
  limit: number;
  spent: number;
  percent: number;
  remaining: number;
  level: BudgetLevel;
}

/** Verde < 80 %, amarillo 80–99 %, rojo ≥ 100 % (HU14 regla 3). */
export function budgetStatus(limit: number, spent: number): BudgetStatus {
  const percent = limit > 0 ? (spent / limit) * 100 : 0;
  const level: BudgetLevel = percent >= 100 ? 'over' : percent >= 80 ? 'warn' : 'ok';
  return { limit, spent, percent, remaining: limit - spent, level };
}

/** Umbrales que cruza un gasto al pasar de `before` a `after` (HU14 regla 4). */
export function crossedThresholds(limit: number, before: number, after: number): (80 | 100)[] {
  const out: (80 | 100)[] = [];
  for (const t of [80, 100] as const) {
    const edge = (limit * t) / 100;
    if (before < edge && after >= edge) out.push(t);
  }
  return out;
}

export function firstOfMonth(month: string): string {
  return monthStart(month);
}

export interface BudgetRow {
  category: Category;
  budget: Budget | null;
  spent: number;
  status: BudgetStatus | null;
}

/** Una fila por categoría de gasto: su presupuesto vigente en el mes y lo gastado. */
export function budgetRows(
  budgets: readonly Budget[],
  txs: readonly Transaction[],
  month: string,
  categories: readonly Category[],
): BudgetRow[] {
  return categories.map((category) => {
    const budget = effectiveBudget(budgets, category.id, month);
    const spent = spentInMonth(txs, category.id, month);
    return {
      category,
      budget,
      spent,
      status: budget ? budgetStatus(budget.amountMinor, spent) : null,
    };
  });
}

export interface BudgetOverviewItem {
  category: Category;
  status: BudgetStatus;
}

export interface BudgetOverview {
  /** Los `n` presupuestos con mayor porcentaje gastado. */
  items: BudgetOverviewItem[];
  /** Presupuestos vigentes en el mes (con o sin gasto). */
  total: number;
  /** Superados (≥ 100 %). */
  over: number;
  /** Por superarse (80–99 %). */
  warn: number;
}

/** Resumen de presupuestos para Inicio: los más exigidos y cuántos están en riesgo. */
export function budgetOverview(
  budgets: readonly Budget[],
  txs: readonly Transaction[],
  month: string,
  categories: readonly Category[],
  n = 4,
): BudgetOverview {
  const withStatus: BudgetOverviewItem[] = [];
  for (const row of budgetRows(budgets, txs, month, categories)) {
    if (row.status) withStatus.push({ category: row.category, status: row.status });
  }
  const sorted = [...withStatus].sort((a, b) => b.status.percent - a.status.percent);
  return {
    items: sorted.slice(0, n),
    total: withStatus.length,
    over: withStatus.filter((i) => i.status.level === 'over').length,
    warn: withStatus.filter((i) => i.status.level === 'warn').length,
  };
}
