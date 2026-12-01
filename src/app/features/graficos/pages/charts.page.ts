import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { ECharts, EChartsCoreOption } from 'echarts/core';
import { NgxEchartsDirective } from 'ngx-echarts';
import { AuthService } from '../../../core/auth.service';
import { Clock } from '../../../core/clock';
import { addMonths, monthLabel, monthOf, shortDate, shortMonth } from '../../../core/dates';
import { formatMoney } from '../../../core/money';
import { ThemeService } from '../../../core/theme.service';
import { EmptyState } from '../../../shared/empty-state';
import { MoneyPipe } from '../../../shared/money.pipe';
import { MonthSwitcher } from '../../../shared/month-switcher';
import { CategoryRepo } from '../../categorias/data/category.repo';
import { FiltersState } from '../../movimientos/data/filters.state';
import { TransactionRepo } from '../../movimientos/data/transaction.repo';
import {
  DonutSlice,
  donutSlices,
  expenseByCategory,
  incomeByCategory,
  lastMonths,
} from '../../resumen/domain/summary';
import {
  compareWithPrevious,
  cumulativeSpend,
  descriptiveStats,
  projectEndOfMonth,
  spendByWeekday,
} from '../domain/stats';

type ChartId = 'donut' | 'bars' | 'cumulative' | 'weekday' | 'income';

/** Días de la tabla accesible del gráfico acumulado: cierre de cada semana y último día. */
const CHECKPOINT_DAYS = [7, 14, 21, 28];

/** Eje de montos con notación compacta (1 M, 800 k). Los montos viajan en centavos. */
function compactAxis(v: number): string {
  return new Intl.NumberFormat('es-CO', { notation: 'compact' }).format(v / 100);
}

interface Palette {
  ink: string;
  muted: string;
  line: string;
  surface: string;
  income: string;
  expense: string;
}

function readPalette(): Palette {
  const s = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
  return {
    ink: v('--c-ink', '#0d1b17'),
    muted: v('--c-muted', '#5a6c66'),
    line: v('--c-line', '#dbe4e0'),
    surface: v('--c-surface', '#ffffff'),
    income: v('--c-income', '#12874f'),
    expense: v('--c-expense', '#cf3650'),
  };
}

@Component({
  selector: 'app-charts-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, NgxEchartsDirective, MonthSwitcher, EmptyState, MoneyPipe],
  templateUrl: './charts.page.html',
  styleUrl: './charts.page.scss',
})
export class ChartsPage {
  private readonly clock = inject(Clock);
  private readonly txs = inject(TransactionRepo);
  private readonly cats = inject(CategoryRepo);
  private readonly filters = inject(FiltersState);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly theme = inject(ThemeService);

  protected readonly month = signal(monthOf(this.clock.today()));
  protected readonly currentMonth = monthOf(this.clock.today());
  protected readonly monthTitle = computed(() => monthLabel(this.month()));

  /** Cambia con el tema para que los gráficos se vuelvan a pintar con los colores correctos. */
  private readonly themeTick = signal(0);

  constructor() {
    window
      .matchMedia('(prefers-color-scheme: dark)')
      .addEventListener('change', () => this.themeTick.update((n) => n + 1));
  }

  protected readonly slices = computed<DonutSlice[]>(() =>
    donutSlices(expenseByCategory(this.txs.confirmed(), this.month()), this.cats.byId()),
  );
  protected readonly total = computed(() => this.slices().reduce((a, s) => a + s.amountMinor, 0));
  protected readonly bars = computed(() => lastMonths(this.txs.confirmed(), this.month(), 6));
  protected readonly hasBars = computed(() => this.bars().some((b) => b.income || b.expense));

  // --- Estadísticas descriptivas y gráficos nuevos (ampliación de HU15) ---
  private readonly today = this.clock.today();
  protected readonly stats = computed(() =>
    descriptiveStats(this.txs.confirmed(), this.month(), this.today),
  );
  protected readonly comparison = computed(() =>
    compareWithPrevious(this.txs.confirmed(), this.month()),
  );
  protected readonly projection = computed(() =>
    projectEndOfMonth(this.txs.confirmed(), this.month(), this.today),
  );
  protected readonly previousTitle = computed(() => monthLabel(addMonths(this.month(), -1), false));

  protected readonly cumulative = computed(() =>
    cumulativeSpend(this.txs.confirmed(), this.month(), this.today),
  );
  private readonly previousCumulative = computed(() =>
    cumulativeSpend(this.txs.confirmed(), addMonths(this.month(), -1), this.today),
  );
  protected readonly hasCumulative = computed(
    () =>
      this.cumulative().some((p) => p.totalMinor > 0) ||
      this.previousCumulative().some((p) => p.totalMinor > 0),
  );
  /** Filas de la tabla accesible del acumulado: pocas, para que sea legible. */
  protected readonly cumulativeRows = computed(() => {
    const cur = this.cumulative();
    const prev = this.previousCumulative();
    const last = Math.max(cur.length, prev.length);
    const days = [...CHECKPOINT_DAYS.filter((d) => d < last), last].filter((d) => d > 0);
    return days.map((day) => ({
      day,
      current: cur[day - 1]?.totalMinor ?? null,
      previous: prev[day - 1]?.totalMinor ?? null,
    }));
  });

  protected readonly weekdays = computed(() => spendByWeekday(this.txs.confirmed(), this.month()));
  protected readonly hasWeekdays = computed(() => this.weekdays().some((w) => w.totalMinor > 0));

  protected readonly incomeSlices = computed<DonutSlice[]>(() =>
    donutSlices(incomeByCategory(this.txs.confirmed(), this.month()), this.cats.byId()),
  );
  protected readonly incomeTotal = computed(() =>
    this.incomeSlices().reduce((a, s) => a + s.amountMinor, 0),
  );

  private readonly palette = computed(() => {
    this.theme.choice();
    this.themeTick();
    return readPalette();
  });

  protected readonly donut = computed<EChartsCoreOption>(() => this.donutOption(this.slices()));
  protected readonly incomeDonut = computed<EChartsCoreOption>(() =>
    this.donutOption(this.incomeSlices()),
  );

  private donutOption(slices: readonly DonutSlice[]): EChartsCoreOption {
    const p = this.palette();
    const cur = this.auth.currency();
    return {
      aria: { enabled: true },
      tooltip: {
        trigger: 'item',
        backgroundColor: p.surface,
        borderColor: p.line,
        textStyle: { color: p.ink },
        formatter: (x: { name: string; value: number; percent: number }) =>
          `${x.name}<br/><b>${formatMoney(x.value, cur)}</b> · ${Math.round(x.percent)} %`,
      },
      series: [
        {
          type: 'pie',
          radius: ['58%', '84%'],
          avoidLabelOverlap: true,
          itemStyle: { borderColor: p.surface, borderWidth: 3, borderRadius: 6 },
          label: { show: false },
          emphasis: { scale: true, scaleSize: 6 },
          data: slices.map((s) => ({
            name: s.name,
            value: s.amountMinor,
            categoryId: s.categoryId,
            itemStyle: { color: s.color },
          })),
        },
      ],
    };
  }

  protected readonly barOptions = computed<EChartsCoreOption>(() => {
    const p = this.palette();
    const cur = this.auth.currency();
    const rows = this.bars();
    return {
      aria: { enabled: true },
      grid: { left: 8, right: 8, top: 16, bottom: 4, containLabel: true },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: p.surface,
        borderColor: p.line,
        textStyle: { color: p.ink },
        valueFormatter: (v: number) => formatMoney(v, cur),
      },
      xAxis: {
        type: 'category',
        data: rows.map((r) => shortMonth(r.month)),
        axisLine: { lineStyle: { color: p.line } },
        axisTick: { show: false },
        axisLabel: { color: p.muted },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: p.line } },
        axisLabel: {
          color: p.muted,
          formatter: (v: number) =>
            new Intl.NumberFormat('es-CO', { notation: 'compact' }).format(v / 100),
        },
      },
      series: [
        {
          name: 'Ingresos',
          type: 'bar',
          data: rows.map((r) => r.income),
          itemStyle: { color: p.income, borderRadius: [6, 6, 0, 0] },
          barMaxWidth: 28,
        },
        {
          name: 'Gastos',
          type: 'bar',
          data: rows.map((r) => r.expense),
          itemStyle: { color: p.expense, borderRadius: [6, 6, 0, 0] },
          barMaxWidth: 28,
        },
      ],
    };
  });

  protected readonly cumulativeOptions = computed<EChartsCoreOption>(() => {
    const p = this.palette();
    const cur = this.auth.currency();
    const now = this.cumulative();
    const before = this.previousCumulative();
    const length = Math.max(now.length, before.length);
    return {
      aria: { enabled: true },
      grid: { left: 8, right: 8, top: 16, bottom: 4, containLabel: true },
      tooltip: {
        trigger: 'axis',
        backgroundColor: p.surface,
        borderColor: p.line,
        textStyle: { color: p.ink },
        valueFormatter: (v: number) => formatMoney(v, cur),
      },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: Array.from({ length }, (_, i) => i + 1),
        axisLine: { lineStyle: { color: p.line } },
        axisTick: { show: false },
        axisLabel: { color: p.muted },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: p.line } },
        axisLabel: { color: p.muted, formatter: compactAxis },
      },
      series: [
        {
          name: 'Mes anterior',
          type: 'line',
          showSymbol: false,
          data: before.map((x) => x.totalMinor),
          lineStyle: { color: p.muted, type: 'dashed', width: 2 },
          itemStyle: { color: p.muted },
        },
        {
          name: 'Este mes',
          type: 'line',
          showSymbol: false,
          data: now.map((x) => x.totalMinor),
          lineStyle: { color: p.expense, width: 3 },
          itemStyle: { color: p.expense },
          areaStyle: { color: p.expense, opacity: 0.12 },
        },
      ],
    };
  });

  protected readonly weekdayOptions = computed<EChartsCoreOption>(() => {
    const p = this.palette();
    const cur = this.auth.currency();
    const rows = this.weekdays();
    return {
      aria: { enabled: true },
      grid: { left: 8, right: 8, top: 16, bottom: 4, containLabel: true },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: p.surface,
        borderColor: p.line,
        textStyle: { color: p.ink },
        valueFormatter: (v: number) => formatMoney(v, cur),
      },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.name.slice(0, 3)),
        axisLine: { lineStyle: { color: p.line } },
        axisTick: { show: false },
        axisLabel: { color: p.muted },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: p.line } },
        axisLabel: { color: p.muted, formatter: compactAxis },
      },
      series: [
        {
          name: 'Gastos',
          type: 'bar',
          data: rows.map((r) => r.totalMinor),
          itemStyle: { color: p.expense, borderRadius: [6, 6, 0, 0] },
          barMaxWidth: 28,
        },
      ],
    };
  });

  // --- Descarga como imagen ---
  private readonly instances = new Map<ChartId, ECharts>();

  protected registerChart(id: ChartId, chart: unknown): void {
    this.instances.set(id, chart as ECharts);
  }

  /** Descarga el gráfico como PNG con el fondo del tema, para que se vea igual fuera de la app. */
  protected download(id: ChartId, name: string): void {
    const chart = this.instances.get(id);
    if (!chart) return;
    const url = chart.getDataURL({
      type: 'png',
      pixelRatio: 2,
      backgroundColor: this.palette().surface,
    });
    const link = document.createElement('a');
    link.href = url;
    link.download = `${name}-${this.month()}.png`;
    link.click();
  }

  protected categoryName(id: string): string {
    return this.cats.byId().get(id)?.name ?? 'Sin categoría';
  }

  protected day(iso: string): string {
    return shortDate(iso);
  }

  /** «+13 %», «−5 %» o «—» cuando el mes anterior no tiene datos. */
  protected percent(v: number | null): string {
    if (v === null) return '—';
    return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} %`;
  }

  protected monthShort(m: string): string {
    return monthLabel(m, true);
  }

  /** Tocar una parte abre el historial filtrado por esa categoría y mes (HU15). */
  protected onSliceClick(e: unknown): void {
    const id = (e as { data?: { categoryId?: string | null } }).data?.categoryId;
    if (id) this.openCategory(id);
  }

  protected openCategory(id: string | null): void {
    if (!id) return;
    this.filters.showCategoryInMonth(id, this.month());
    void this.router.navigateByUrl('/movimientos');
  }
}
