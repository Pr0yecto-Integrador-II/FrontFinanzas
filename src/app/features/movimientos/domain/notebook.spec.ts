import { describe, expect, it } from 'vitest';
import { MAX_AMOUNT_MINOR } from '../../../core/money';
import { Category } from '../../../core/models';
import {
  MAX_DISCARDED_LENGTH,
  MAX_NOTEBOOK_DRAFTS,
  parseNotebook,
  parseNotebookLine,
} from './notebook';

const TODAY = '2026-10-12';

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
  cat('tra', 'Transporte', 'transporte'),
  cat('viv', 'Vivienda', 'vivienda'),
  cat('otr', 'Otros gastos', 'otros gastos'),
  cat('sue', 'Salario', 'salario', 'income'),
];

const read = (...ocrLines: string[]) => parseNotebook({ ocrLines }, CATEGORIES, TODAY);

describe('HU23 · libreta manuscrita → varios borradores', () => {
  it('una línea válida por borrador, con monto en centavos, fecha de hoy y gasto', () => {
    const r = read('almuerzo 15.000', 'bus 2.950', 'arriendo 900.000');
    expect(r.discarded).toEqual([]);
    expect(
      r.drafts.map((d) => [d.concept, d.amountMinor, d.categoryId, d.occurredOn, d.type]),
    ).toEqual([
      ['Almuerzo', 1_500_000, 'ali', TODAY, 'expense'],
      ['Bus', 295_000, 'tra', TODAY, 'expense'],
      ['Arriendo', 90_000_000, 'viv', TODAY, 'expense'],
    ]);
    expect(r.drafts.map((d) => d.lineIndex)).toEqual([0, 1, 2]);
  });

  it('las líneas sin monto válido se descartan y se muestran', () => {
    const r = read('Gastos de octubre', 'almuerzo 15.000', 'llamar al banco', 'bus 2.950');
    expect(r.drafts.map((d) => d.concept)).toEqual(['Almuerzo', 'Bus']);
    expect(r.discarded).toEqual(['Gastos de octubre', 'llamar al banco']);
  });

  it('acepta los formatos de monto habituales', () => {
    const amount = (line: string) => parseNotebookLine(line)?.amountMinor;
    expect(amount('almuerzo 15.000')).toBe(1_500_000);
    expect(amount('almuerzo 15,000')).toBe(1_500_000);
    expect(amount('almuerzo 15000')).toBe(1_500_000);
    expect(amount('almuerzo $ 15.000')).toBe(1_500_000);
    expect(amount('almuerzo $15.000')).toBe(1_500_000);
    expect(amount('15.000 almuerzo')).toBe(1_500_000);
    expect(amount('almuerzo: 15.000 pesos')).toBe(1_500_000);
    expect(amount('mercado 1.250.000')).toBe(125_000_000);
    expect(amount('tinto 800')).toBe(80_000);
    expect(amount('almuerzo 15 mil')).toBe(1_500_000);
    expect(amount('taxi 8 mil')).toBe(800_000);
    expect(amount('almuerzo 15k')).toBe(1_500_000);
  });

  it('conserva los centavos de un monto con decimales', () => {
    expect(parseNotebookLine('gaseosa 2.500,50')?.amountMinor).toBe(250_050);
  });

  it('el concepto no incluye el monto ni la puntuación de alrededor', () => {
    expect(parseNotebookLine('- almuerzo ... 15.000')?.concept).toBe('Almuerzo');
    expect(parseNotebookLine('3) bus escolar = $ 2.950')?.concept).toBe('Bus escolar');
    expect(parseNotebookLine('  pan   y   café   4.500  ')?.concept).toBe('Pan y café');
  });

  it('ignora fechas y horas sueltas y no las toma por monto', () => {
    expect(parseNotebookLine('12/10 almuerzo 15.000')).toEqual({
      concept: 'Almuerzo',
      amountMinor: 1_500_000,
    });
    expect(parseNotebookLine('almuerzo 12-10-2026 15.000')?.amountMinor).toBe(1_500_000);
    expect(parseNotebookLine('almuerzo 12.10.2026 15.000')?.amountMinor).toBe(1_500_000);
    expect(parseNotebookLine('taxi 3:30 pm 12.000')).toEqual({
      concept: 'Taxi',
      amountMinor: 1_200_000,
    });
    // Solo fecha u hora: no hay monto
    expect(parseNotebookLine('cita médica 12/10')).toBeNull();
    expect(parseNotebookLine('reunión 14:30')).toBeNull();
  });

  it('un número pequeño suelto es una cantidad, no un monto', () => {
    expect(parseNotebookLine('2 empanadas 6.000')).toEqual({
      concept: '2 empanadas',
      amountMinor: 600_000,
    });
    expect(parseNotebookLine('comprar 2 cosas')).toBeNull();
  });

  it('con dos montos distintos en la línea no adivina y la descarta', () => {
    const r = read('almuerzo 15.000 propina 2.000', 'bus 2.950');
    expect(r.drafts.map((d) => d.concept)).toEqual(['Bus']);
    expect(r.discarded).toEqual(['almuerzo 15.000 propina 2.000']);
  });

  it('un monto enorme (fuera de rango) va a descartadas', () => {
    const tooBig = `${Math.floor(MAX_AMOUNT_MINOR / 100) + 1}`; // un peso más que el máximo
    const r = read(`casa ${tooBig}`, 'casa 99999999999999999999', 'bus 2.950');
    expect(r.drafts.map((d) => d.amountMinor)).toEqual([295_000]);
    expect(r.discarded).toEqual([`casa ${tooBig}`, 'casa 99999999999999999999']);
  });

  it('el monto máximo permitido todavía es válido', () => {
    const max = Math.floor(MAX_AMOUNT_MINOR / 100); // 13 enteros
    expect(parseNotebookLine(`casa ${max}`)?.amountMinor).toBe(max * 100);
  });

  it('monto cero o sin concepto no genera borrador', () => {
    const r = read('almuerzo 000', '15.000', '$ 2.950', 'x 15.000');
    expect(r.drafts).toEqual([]);
    expect(r.discarded).toEqual(['almuerzo 000', '15.000', '$ 2.950', 'x 15.000']);
  });

  it('sin líneas o solo basura del OCR: sin borradores ni descartadas', () => {
    expect(read()).toEqual({ drafts: [], discarded: [] });
    expect(read('', '   ', '---', '|', '___', '~ ~')).toEqual({ drafts: [], discarded: [] });
  });

  it('texto con basura del OCR: separa lo válido de lo descartado', () => {
    const r = read('||', 'a1macuerzo 15.000', '..,', 'bus 2.950 |', '#$%&', 'xz', 'lib reta 7');
    expect(r.drafts.map((d) => [d.concept, d.amountMinor])).toEqual([
      ['A1macuerzo', 1_500_000],
      ['Bus', 295_000],
    ]);
    expect(r.discarded).toEqual(['xz', 'lib reta 7']);
  });

  it('la categoría sale del concepto y nunca se crea una', () => {
    const r = read('uber 12.000', 'regalo mamá 50.000', 'gasolina 40.000');
    expect(r.drafts.map((d) => d.categoryId)).toEqual(['tra', 'otr', 'tra']);

    // Sin "Transporte": cae en "Otros gastos"; sin ninguna, queda sin categoría
    const sinTransporte = CATEGORIES.filter((c) => c.id !== 'tra');
    expect(
      parseNotebook({ ocrLines: ['bus 2.950'] }, sinTransporte, TODAY).drafts[0].categoryId,
    ).toBe('otr');
    const soloIngresos = CATEGORIES.filter((c) => c.type === 'income');
    expect(
      parseNotebook({ ocrLines: ['bus 2.950'] }, soloIngresos, TODAY, 'ali').drafts[0].categoryId,
    ).toBeNull();
  });

  it('no sugiere una categoría eliminada ni de ingresos', () => {
    const cats = [
      cat('tra', 'Transporte', 'transporte', 'expense', '2026-10-01T00:00:00Z'),
      cat('tri', 'Transporte', 'transporte', 'income'),
    ];
    expect(
      parseNotebook({ ocrLines: ['bus 2.950'] }, cats, TODAY, null).drafts[0].categoryId,
    ).toBeNull();
  });

  it('usa la última categoría usada si no hay "Otros gastos"', () => {
    const cats = CATEGORIES.filter((c) => c.id !== 'otr');
    expect(
      parseNotebook({ ocrLines: ['regalo 50.000'] }, cats, TODAY, 'viv').drafts[0].categoryId,
    ).toBe('viv');
  });

  it('usa la fecha inyectada, no la del sistema', () => {
    expect(
      parseNotebook({ ocrLines: ['bus 2.950'] }, CATEGORIES, '2020-02-29').drafts[0].occurredOn,
    ).toBe('2020-02-29');
  });

  it('limita la cantidad de borradores y las líneas largas', () => {
    const lines = Array.from(
      { length: 35 },
      (_, i) => `item${String.fromCharCode(97 + (i % 26))} ${1000 + i}`,
    );
    const r = read(...lines);
    expect(r.drafts).toHaveLength(MAX_NOTEBOOK_DRAFTS);
    expect(r.discarded).toHaveLength(5);

    const long = read(`${'texto largo '.repeat(30)}sin monto`);
    expect(long.discarded[0]).toHaveLength(MAX_DISCARDED_LENGTH);
  });

  it('el concepto no pasa de 100 caracteres', () => {
    const d = parseNotebookLine(`${'a'.repeat(150)} 1.000`);
    expect(d?.concept).toHaveLength(100);
  });
});
