import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from '../../../core/auth.service';
import { Category } from '../../../core/models';
import { BudgetOverview } from '../domain/budget';
import { budgetStatus } from '../domain/budget';
import { BudgetGlance } from './budget-glance';

const cat = (id: string, name: string): Category => ({
  id,
  name,
  nameKey: name.toLowerCase(),
  type: 'expense',
  icon: 'sell',
  color: '#123456',
  isDefault: false,
  createdAt: '2026-01-01T00:00:00Z',
  deletedAt: null,
  syncState: 'synced',
});

function overview(
  rows: [string, number, number][],
  extra: Partial<BudgetOverview> = {},
): BudgetOverview {
  const items = rows.map(([name, limit, spent]) => ({
    category: cat(name, name),
    status: budgetStatus(limit, spent),
  }));
  return {
    items,
    total: items.length,
    over: items.filter((i) => i.status.level === 'over').length,
    warn: items.filter((i) => i.status.level === 'warn').length,
    ...extra,
  };
}

describe('BudgetGlance', () => {
  let fixture: ComponentFixture<BudgetGlance>;
  const el = () => fixture.nativeElement as HTMLElement;

  function create(o: BudgetOverview, monthName = 'diciembre') {
    fixture = TestBed.createComponent(BudgetGlance);
    fixture.componentRef.setInput('overview', o);
    fixture.componentRef.setInput('monthName', monthName);
    fixture.detectChanges();
  }

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { currency: signal('COP') } },
      ],
    });
  });

  it('muestra el título con el mes, una fila por presupuesto y el enlace a /presupuestos', () => {
    create(
      overview([
        ['Comida', 100_000, 30_000],
        ['Ocio', 100_000, 50_000],
      ]),
    );
    expect(el().querySelector('h2')?.textContent).toContain('Presupuestos de diciembre');
    expect(el().querySelectorAll('.item')).toHaveLength(2);
    const link = [...el().querySelectorAll('a')].find((a) =>
      a.textContent?.includes('Ver presupuestos'),
    );
    expect(link?.getAttribute('href')).toBe('/presupuestos');
  });

  it('dice el nivel con palabras, no solo con color: vas bien, casi al límite y te pasaste', () => {
    create(
      overview([
        ['Comida', 10_000, 7_900],
        ['Ocio', 10_000, 8_000],
        ['Casa', 10_000, 10_000],
      ]),
    );
    const states = [...el().querySelectorAll('.state')].map((s) =>
      s.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(states).toEqual(['check_circle Vas bien', 'warning Casi al límite', 'error Te pasaste']);
    expect(el().querySelectorAll('.fill.ok, .fill.warn, .fill.over')).toHaveLength(3);
  });

  it('muestra cuánto queda o cuánto se excedió', () => {
    create(
      overview([
        ['Comida', 10_000, 4_000],
        ['Casa', 10_000, 12_500],
      ]),
    );
    const subs = [...el().querySelectorAll('.sub')].map((s) => s.textContent ?? '');
    expect(subs[0]).toMatch(/Quedan\s+\$\s?60/);
    expect(subs[1]).toMatch(/Excedido por\s+\$\s?25/);
  });

  it('la barra expone el porcentaje y no pasa del 100 %', () => {
    create(overview([['Casa', 10_000, 25_000]]));
    const bar = el().querySelector('[role="progressbar"]') as HTMLElement;
    expect(bar.getAttribute('aria-valuenow')).toBe('100');
    expect(bar.getAttribute('aria-label')).toBe('Gastado de Casa');
    expect(el().querySelector('.pct')?.textContent).toContain('250 %');
    expect((el().querySelector('.fill') as HTMLElement).style.width).toBe('100%');
  });

  it('avisa arriba cuántos presupuestos están superados', () => {
    create(
      overview([
        ['Comida', 10_000, 11_000],
        ['Casa', 10_000, 20_000],
        ['Ocio', 10_000, 100],
      ]),
    );
    expect(el().querySelector('.alert')?.textContent).toContain('2 presupuestos superados');
    expect(el().querySelector('.alert.over')).not.toBeNull();
  });

  it('con uno solo superado usa el singular y suma los que van casi al límite', () => {
    create(
      overview([
        ['Comida', 10_000, 11_000],
        ['Casa', 10_000, 9_000],
      ]),
    );
    expect(el().querySelector('.alert')?.textContent).toContain(
      '1 presupuesto superado, 1 presupuesto casi al límite',
    );
  });

  it('sin superados ni al límite no muestra el aviso', () => {
    create(overview([['Comida', 10_000, 1_000]]));
    expect(el().querySelector('.alert')).toBeNull();
  });

  it('indica cuántos presupuestos más hay fuera de la lista', () => {
    const o = overview([['Comida', 10_000, 1_000]], { total: 4 });
    create(o);
    expect(el().querySelector('.more')?.textContent).toContain('Y 3 presupuestos más');
  });

  it('sin presupuestos muestra el estado vacío con «Crear presupuesto»', () => {
    create({ items: [], total: 0, over: 0, warn: 0 });
    expect(el().textContent).toContain('Aún no tienes presupuestos para este mes');
    const link = [...el().querySelectorAll('a')].find((a) =>
      a.textContent?.includes('Crear presupuesto'),
    );
    expect(link?.getAttribute('href')).toBe('/presupuestos');
    expect(el().querySelector('.item')).toBeNull();
    expect(
      [...el().querySelectorAll('a')].some((a) => a.textContent?.includes('Ver presupuestos')),
    ).toBe(false);
  });
});
