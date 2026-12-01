import { describe, expect, it } from 'vitest';
import { Category } from '../../../core/models';
import { ImageAnalysis } from '../../../core/vision/image-analysis';
import {
  MAX_DUE_DAYS_AHEAD,
  buildBillProposal,
  findBillAmount,
  findDueDates,
  pickDueDate,
} from './bill';

const TODAY = '2026-12-01';

const cat = (
  id: string,
  name: string,
  nameKey: string,
  type: 'expense' | 'income' = 'expense',
  deletedAt: string | null = null,
): Category => ({
  id,
  name,
  nameKey,
  type,
  icon: 'x',
  color: '#000000',
  isDefault: true,
  createdAt: '2026-10-01T00:00:00Z',
  deletedAt,
  syncState: 'synced',
});

const CATEGORIES = [
  cat('ali', 'Alimentación', 'alimentacion'),
  cat('viv', 'Vivienda', 'vivienda'),
  cat('ser', 'Servicios', 'servicios'),
  cat('sal', 'Salario', 'salario', 'income'),
];

const analysis = (ocrLines: string[], over: Partial<ImageAnalysis> = {}): ImageAnalysis => ({
  ocrLines,
  tags: [],
  caption: null,
  ...over,
});

const TYPICAL = [
  'EMPRESAS PÚBLICAS DE MEDELLÍN',
  'Factura de servicios públicos',
  'Periodo facturado: 01/10/2026 - 31/10/2026',
  'Fecha de expedición: 05/11/2026',
  'Subtotal $ 120.000',
  'IVA $ 0',
  'Total a pagar $ 152.340',
  'Pague antes de: 15/12/2026',
];

describe('buildBillProposal (HU24)', () => {
  it('factura típica: valor, fecha límite, comercio y categoría de servicios', () => {
    expect(buildBillProposal(analysis(TYPICAL), CATEGORIES, TODAY)).toEqual({
      amountMinor: 15_234_000,
      dueDate: '2026-12-15',
      dueDateIssue: null,
      merchant: 'Empresas Públicas De Medellín',
      categoryId: 'ser',
      empty: false,
    });
  });

  it('la fecha límite no es la fecha de emisión ni la del periodo', () => {
    const p = buildBillProposal(analysis(TYPICAL), CATEGORIES, TODAY);
    expect(p.dueDate).not.toBe('2026-11-05');
    expect(p.dueDate).not.toBe('2026-10-31');
  });

  it('sin fecha límite: dueDate null con aviso "missing" y el resto se conserva', () => {
    const lines = TYPICAL.filter((l) => !l.startsWith('Pague'));
    const p = buildBillProposal(analysis(lines), CATEGORIES, TODAY);
    expect(p.dueDate).toBeNull();
    expect(p.dueDateIssue).toBe('missing');
    expect(p.amountMinor).toBe(15_234_000);
    expect(p.empty).toBe(false);
  });

  it('sin valor: amountMinor null (nunca se adivina) pero conserva la fecha', () => {
    const lines = [
      'Acueducto y Alcantarillado',
      'Número de contrato 123456789',
      'Vence: 20/12/2026',
    ];
    const p = buildBillProposal(analysis(lines), CATEGORIES, TODAY);
    expect(p.amountMinor).toBeNull();
    expect(p.dueDate).toBe('2026-12-20');
    expect(p.merchant).toBe('Acueducto y Alcantarillado');
  });

  it('subtotal e IVA no son el valor: gana el total', () => {
    const lines = ['Gas Natural', 'Subtotal $100.000', 'IVA 19% $19.000', 'Total $119.000'];
    expect(buildBillProposal(analysis(lines), CATEGORIES, TODAY).amountMinor).toBe(11_900_000);
  });

  it('"valor a pagar" gana sobre un "total" mayor de otro concepto', () => {
    const lines = ['Total consumo acumulado $ 900.000', 'Valor a pagar $ 85.500'];
    expect(findBillAmount(lines)).toBe(8_550_000);
  });

  it('"total a pagar" con el monto en la línea siguiente', () => {
    expect(findBillAmount(['Total a pagar', '$ 64.900'])).toBe(6_490_000);
  });

  it('"pague hasta" con fecha y valor en la misma línea: la fecha no se confunde con el monto', () => {
    expect(findBillAmount(['Pague hasta 15/12/2026 $ 47.800'])).toBe(4_780_000);
  });

  it('ignora el valor con recargo o saldo anterior', () => {
    const lines = [
      'Saldo anterior $ 30.000',
      'Total a pagar después de vencimiento $ 160.000',
      'Total a pagar $ 152.340',
    ];
    expect(findBillAmount(lines)).toBe(15_234_000);
  });

  it('valor con centavos', () => {
    expect(findBillAmount(['Valor a pagar $ 152.340,50'])).toBe(15_234_050);
  });

  it('monto enorme: no se propone un valor fuera de rango', () => {
    const lines = ['Total a pagar $ 99.999.999.999.999.999.999'];
    expect(findBillAmount(lines)).toBeNull();
    expect(buildBillProposal(analysis(lines), CATEGORIES, TODAY).amountMinor).toBeNull();
  });

  it('valor 0 no es un valor a pagar', () => {
    expect(findBillAmount(['Valor a pagar $ 0'])).toBeNull();
  });

  it('texto vacío: propuesta vacía', () => {
    expect(buildBillProposal(analysis([]), CATEGORIES, TODAY)).toEqual({
      amountMinor: null,
      dueDate: null,
      dueDateIssue: 'missing',
      merchant: null,
      categoryId: null,
      empty: true,
    });
  });

  it('fecha límite pasada: dueDate null con aviso "past" y no cuenta como vacía', () => {
    const lines = ['Vence: 10/11/2026'];
    const p = buildBillProposal(analysis(lines), [], TODAY);
    expect(p.dueDate).toBeNull();
    expect(p.dueDateIssue).toBe('past');
    expect(p.empty).toBe(false);
  });

  it('nunca crea categorías: sin Servicios ni Vivienda no sugiere ninguna', () => {
    const only = [cat('ali', 'Alimentación', 'alimentacion')];
    expect(buildBillProposal(analysis(TYPICAL), only, TODAY).categoryId).toBeNull();
  });

  it('ignora categorías eliminadas y de ingreso', () => {
    const cats = [
      cat('ser', 'Servicios', 'servicios', 'expense', '2026-11-01T00:00:00Z'),
      cat('ing', 'Servicios', 'servicios', 'income'),
      cat('viv', 'Vivienda', 'vivienda'),
    ];
    expect(buildBillProposal(analysis(TYPICAL), cats, TODAY).categoryId).toBe('viv');
  });

  it('sin categoría de servicios usa la sugerencia por etiquetas', () => {
    const cats = [cat('tra', 'Transporte', 'transporte')];
    const a = analysis(['Parqueadero Centro'], { tags: [{ name: 'parking', confidence: 0.9 }] });
    expect(buildBillProposal(a, cats, TODAY).categoryId).toBe('tra');
  });

  it('es determinista y no modifica la entrada', () => {
    const lines = [...TYPICAL];
    const a = analysis(lines);
    const first = buildBillProposal(a, CATEGORIES, TODAY);
    expect(buildBillProposal(a, CATEGORIES, TODAY)).toEqual(first);
    expect(a.ocrLines).toEqual(TYPICAL);
  });
});

describe('findDueDates / pickDueDate', () => {
  it.each([
    ['Fecha límite de pago: 15/12/2026', '2026-12-15'],
    ['FECHA LÍMITE 15-12-2026', '2026-12-15'],
    ['Pague antes de 15 de diciembre de 2026', '2026-12-15'],
    ['Vencimiento: 2026-12-15', '2026-12-15'],
    ['Vence el 15.12.2026', '2026-12-15'],
    ['Fecha de pago 15/12/2026', '2026-12-15'],
  ])('lee la fecha tras la etiqueta: %s', (line, iso) => {
    expect(findDueDates([line])).toEqual([iso]);
  });

  it('la fecha puede estar en la línea siguiente a la etiqueta', () => {
    expect(findDueDates(['Fecha límite de pago', '15/12/2026'])).toEqual(['2026-12-15']);
  });

  it('una fecha sin etiqueta de vencimiento no cuenta', () => {
    expect(findDueDates(['Fecha de emisión 05/11/2026', 'Periodo 01/10/2026'])).toEqual([]);
  });

  it('no toma el último pago ni el pago anterior como fecha límite', () => {
    expect(
      findDueDates(['Fecha último pago: 10/11/2026', 'Fecha de pago anterior 10/10/2026']),
    ).toEqual([]);
  });

  it('una fecha inválida no se propone', () => {
    expect(findDueDates(['Vence: 31/02/2026'])).toEqual([]);
  });

  it('con varias fechas futuras elige la más cercana (pago oportuno)', () => {
    const lines = ['Pague antes de: 30/12/2026', 'Pague hasta: 15/12/2026'];
    expect(pickDueDate(lines, TODAY)).toEqual({ dueDate: '2026-12-15', issue: null });
  });

  it('vence hoy: es válida (no es pasada)', () => {
    expect(pickDueDate(['Vence: 01/12/2026'], TODAY)).toEqual({
      dueDate: '2026-12-01',
      issue: null,
    });
  });

  it('ayer: pasada', () => {
    expect(pickDueDate(['Vence: 30/11/2026'], TODAY)).toEqual({ dueDate: null, issue: 'past' });
  });

  it('más de un año hacia adelante: poco creíble', () => {
    expect(MAX_DUE_DAYS_AHEAD).toBe(366);
    expect(pickDueDate(['Vence: 01/12/2028'], TODAY)).toEqual({
      dueDate: null,
      issue: 'implausible',
    });
  });

  it('cruza fin de año', () => {
    expect(pickDueDate(['Vence: 05/01/2027'], '2026-12-28')).toEqual({
      dueDate: '2027-01-05',
      issue: null,
    });
  });
});
