import { Component, computed, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import { AuthService } from '../../../core/auth.service';
import { Clock } from '../../../core/clock';
import { Budget, Category, Transaction } from '../../../core/models';
import { CategoryRepo } from '../../categorias/data/category.repo';
import { FiltersState } from '../../movimientos/data/filters.state';
import { TransactionRepo } from '../../movimientos/data/transaction.repo';
import { BudgetRepo } from '../../presupuestos/data/budget.repo';
import { PendingList } from '../../recurrentes/components/pending-list';
import { RuleRepo } from '../../recurrentes/data/rule.repo';
import { HomePage } from './home.page';

@Component({ selector: 'app-pending-list', template: '' })
class PendingListStub {}

const food: Category = {
  id: 'ali',
  name: 'Alimentación',
  nameKey: 'alimentacion',
  type: 'expense',
  icon: 'restaurant',
  color: '#cf3650',
  isDefault: false,
  createdAt: '2026-01-01T00:00:00Z',
  deletedAt: null,
  syncState: 'synced',
};

let n = 0;
const tx = (over: Partial<Transaction>): Transaction => ({
  id: `t${++n}`,
  type: 'expense',
  amountMinor: 1_000_000,
  categoryId: 'ali',
  occurredOn: '2026-12-01',
  description: `mov ${n}`,
  note: null,
  tags: [],
  status: 'confirmed',
  recurringRuleId: null,
  createdAt: '2026-12-01T00:00:00Z',
  deletedAt: null,
  syncState: 'synced',
  ...over,
});

describe('HomePage (Resumen)', () => {
  const confirmed = signal<Transaction[]>([]);
  const budgets = signal<Budget[]>([]);
  let fixture: ComponentFixture<HomePage>;
  const el = () => fixture.nativeElement as HTMLElement;
  const pills = () => [...el().querySelectorAll('.pill')];
  const pillText = (i: number) => pills()[i].textContent?.replace(/\s+/g, ' ').trim();

  function create() {
    fixture = TestBed.createComponent(HomePage);
    fixture.detectChanges();
  }

  beforeEach(() => {
    confirmed.set([]);
    budgets.set([]);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'movimientos', children: [] }]),
        {
          provide: Clock,
          useValue: { today: () => '2026-12-02', now: () => new Date('2026-12-02T12:00:00') },
        },
        { provide: AuthService, useValue: { currency: signal('COP') } },
        {
          provide: TransactionRepo,
          useValue: { confirmed, visible: computed(() => confirmed()) },
        },
        {
          provide: CategoryRepo,
          useValue: { byId: signal(new Map([[food.id, food]])), expense: signal([food]) },
        },
        { provide: RuleRepo, useValue: { active: signal([]) } },
        { provide: BudgetRepo, useValue: { active: budgets } },
      ],
    });
    TestBed.overrideComponent(HomePage, {
      remove: { imports: [PendingList] },
      add: { imports: [PendingListStub] },
    });
  });

  it('gastos que bajan 97 % se leen «menos que noviembre» y son buena señal; ingresos que bajan, mala', () => {
    confirmed.set([
      tx({ amountMinor: 3_000, occurredOn: '2026-12-01' }), // gasto dic
      tx({ amountMinor: 100_000, occurredOn: '2026-11-10' }), // gasto nov
      tx({ type: 'income', amountMinor: 26_000, occurredOn: '2026-12-01' }), // ingreso dic
      tx({ type: 'income', amountMinor: 100_000, occurredOn: '2026-11-10' }), // ingreso nov
    ]);
    create();
    expect(pillText(0)).toContain('74 % menos que noviembre');
    expect(pills()[0].classList.contains('bad')).toBe(true);
    expect(pills()[0].querySelector('.icon')?.textContent).toBe('arrow_downward');
    expect(pillText(0)).toContain('mala señal');
    expect(pillText(1)).toContain('97 % menos que noviembre');
    expect(pills()[1].classList.contains('good')).toBe(true);
    expect(pillText(1)).toContain('buena señal');
  });

  it('sin datos del mes anterior lo dice con palabras y tono neutro', () => {
    confirmed.set([tx({ amountMinor: 3_000 })]);
    create();
    expect(pillText(0)).toContain('Sin datos de noviembre');
    expect(pills()[0].classList.contains('neutral')).toBe(true);
    expect(pills()[0].querySelector('.icon')?.textContent).toBe('remove');
  });

  it('«Últimos movimientos» muestra solo el mes elegido y lo dice en el título', () => {
    confirmed.set([
      tx({ description: 'Café de diciembre', occurredOn: '2026-12-01' }),
      tx({ description: 'Regalo de noviembre', occurredOn: '2026-11-20' }),
    ]);
    create();
    expect(el().querySelector('#rec-title')?.textContent).toContain(
      'Últimos movimientos de diciembre',
    );
    const recent = el().querySelector('.recent')?.textContent ?? '';
    expect(recent).toContain('Café de diciembre');
    expect(recent).not.toContain('Regalo de noviembre');

    (el().querySelector('button[aria-label="Mes anterior"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el().querySelector('#rec-title')?.textContent).toContain(
      'Últimos movimientos de noviembre',
    );
    expect(el().querySelector('.recent')?.textContent).toContain('Regalo de noviembre');
  });

  it('mes sin movimientos pero con historial: «No hay movimientos en diciembre», no el vacío total', () => {
    confirmed.set([tx({ occurredOn: '2026-11-20' })]);
    create();
    const recent = el().querySelector('.recent')?.textContent ?? '';
    expect(recent).toContain('No hay movimientos en diciembre');
    expect(recent).not.toContain('Aún no tienes movimientos');
  });

  it('sin ningún movimiento muestra el vacío total', () => {
    create();
    const recent = el().querySelector('.recent')?.textContent ?? '';
    expect(recent).toContain('Aún no tienes movimientos');
    expect(recent).not.toContain('No hay movimientos en');
  });

  it('«Ver todos» deja el historial filtrado por el mes que se está viendo', async () => {
    confirmed.set([tx({ occurredOn: '2026-12-01' })]);
    create();
    (el().querySelector('.recent-head a') as HTMLAnchorElement).click();
    await fixture.whenStable();
    expect(TestBed.inject(FiltersState).filters()).toMatchObject({
      period: 'custom',
      from: '2026-12-01',
      to: '2026-12-31',
    });
  });

  it('incluye los accesos rápidos y la tarjeta de presupuestos del mes', () => {
    budgets.set([
      {
        id: 'b1',
        categoryId: 'ali',
        amountMinor: 10_000,
        effectiveFrom: '2026-01-01',
        createdAt: '2026-01-01T00:00:00Z',
        deletedAt: null,
        syncState: 'synced',
      },
    ]);
    confirmed.set([tx({ amountMinor: 12_000 })]);
    create();
    expect(el().querySelector('nav[aria-label="Accesos rápidos"]')).not.toBeNull();
    expect(el().querySelector('#glance-title')?.textContent).toContain('Presupuestos de diciembre');
    expect(el().querySelector('.alert')?.textContent).toContain('1 presupuesto superado');
  });

  it('usa el contenedor ancho solo en esta página', () => {
    create();
    expect(el().querySelector('.page.wide')).not.toBeNull();
  });
});
