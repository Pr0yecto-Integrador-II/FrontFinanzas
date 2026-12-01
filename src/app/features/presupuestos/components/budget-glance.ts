import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CategoryBadge } from '../../../shared/category-badge';
import { EmptyState } from '../../../shared/empty-state';
import { MoneyPipe } from '../../../shared/money.pipe';
import { BudgetLevel, BudgetOverview } from '../domain/budget';

/** Texto, icono y orden de lectura de cada nivel: el significado nunca depende solo del color. */
export const LEVEL_VIEW: Record<BudgetLevel, { text: string; icon: string }> = {
  ok: { text: 'Vas bien', icon: 'check_circle' },
  warn: { text: 'Casi al límite', icon: 'warning' },
  over: { text: 'Te pasaste', icon: 'error' },
};

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Tarjeta «Presupuestos de {mes}» de Inicio. Solo muestra; la edición vive en /presupuestos. */
@Component({
  selector: 'app-budget-glance',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DecimalPipe, MoneyPipe, CategoryBadge, EmptyState],
  templateUrl: './budget-glance.html',
  styleUrl: './budget-glance.scss',
})
export class BudgetGlance {
  readonly overview = input.required<BudgetOverview>();
  /** Mes en minúsculas para los títulos («diciembre»). */
  readonly monthName = input('este mes');

  protected readonly level = LEVEL_VIEW;

  /** «2 presupuestos superados, 1 casi al límite»; vacío si todo va bien. */
  protected readonly alert = computed(() => {
    const { over, warn } = this.overview();
    const parts: string[] = [];
    if (over) parts.push(plural(over, 'presupuesto superado', 'presupuestos superados'));
    if (warn) parts.push(plural(warn, 'presupuesto casi al límite', 'presupuestos casi al límite'));
    return parts.join(', ');
  });
  protected readonly hasOver = computed(() => this.overview().over > 0);
  protected readonly hidden = computed(() =>
    Math.max(0, this.overview().total - this.overview().items.length),
  );

  protected width(percent: number): number {
    return Math.min(100, Math.max(0, percent));
  }
}
