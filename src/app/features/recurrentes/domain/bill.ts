/**
 * Dominio puro de la factura de servicios públicos (MVP 3, HU24).
 * Sin Angular, Dexie ni red: recibe lo que leyó el servicio de visión y devuelve una
 * PROPUESTA de regla recurrente. Nunca guarda: el usuario edita y confirma en el formulario
 * de recurrentes (D3-06). La interpretación es determinista (D3-05).
 *
 * La fecha límite de la factura NO es la fecha de inicio de la regla y la frecuencia la elige
 * el usuario: aquí solo se proponen el valor, la fecha límite, el comercio y la categoría.
 */
import { addDays } from '../../../core/dates';
import { MAX_AMOUNT_MINOR, parseMoney } from '../../../core/money';
import { Category } from '../../../core/models';
import { ImageAnalysis } from '../../../core/vision/image-analysis';
import { nameKey } from '../../categorias/domain/rules';
import {
  findDate,
  findMerchant,
  findTotal,
  suggestCategory,
} from '../../movimientos/domain/receipt';

/** Una fecha límite más allá de este número de días casi siempre es una mala lectura. */
export const MAX_DUE_DAYS_AHEAD = 366;

/** Nombres (ya normalizados con `nameKey`) de categorías de gasto propias de una factura. */
export const BILL_CATEGORY_KEYS: readonly string[] = [
  'servicios',
  'servicios publicos',
  'servicios del hogar',
  'hogar',
  'vivienda',
];

/** Por qué no hay fecha límite utilizable: no se leyó, ya pasó o no es creíble. */
export type DueDateIssue = 'missing' | 'past' | 'implausible';

export interface BillProposal {
  /** Centavos; `null` si no hay un valor claro (nunca se adivina). */
  amountMinor: number | null;
  /** Próxima fecha límite ISO (hoy o futura); `null` si no hay una utilizable (ver `dueDateIssue`). */
  dueDate: string | null;
  /** Motivo de que `dueDate` sea `null`; `null` cuando sí hay fecha. */
  dueDateIssue: DueDateIssue | null;
  merchant: string | null;
  categoryId: string | null;
  /** La foto no aportó nada utilizable. */
  empty: boolean;
}

const AMOUNT_RE = /\d[\d.,]*\d|\d/g;
const DATE_RES: readonly RegExp[] = [
  /\b\d{1,2}[/\-.]\d{1,2}[/\-.]\d{4}\b/g,
  /\b\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2}\b/g,
  /\b\d{1,2}\s+de\s+[a-zñáéíóú]+\s+(?:de\s+)?\d{4}\b/gi,
];

/** Líneas con montos que no son el valor a pagar a tiempo. */
const NOT_PAYABLE = new Set([
  'subtotal',
  'iva',
  'anterior',
  'saldo',
  'despues',
  'recargo',
  'mora',
  'intereses',
  'reconexion',
]);

/** Etiquetas (sin tildes) que anteceden a la fecha límite de pago. */
const DUE_LABELS: readonly string[] = [
  'fecha limite',
  'limite de pago',
  'pague antes',
  'pague hasta',
  'pagar antes',
  'pagar hasta',
  'pago oportuno',
  'vence',
  'vencimiento',
  'fecha de pago',
  'fecha maxima',
];
/** Líneas que hablan de un pago ya hecho o de otra fecha: no son la fecha límite. */
const NOT_DUE = new Set(['ultimo', 'ultima', 'anterior', 'realizado', 'expedicion', 'emision']);

function wordsOf(line: string): string[] {
  return nameKey(line)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function stripDates(line: string): string {
  return DATE_RES.reduce((acc, re) => acc.replace(re, ' '), line);
}

/** Montos positivos de una línea, sin contar las cifras de las fechas. */
function amountsIn(line: string): number[] {
  const found: number[] = [];
  for (const raw of stripDates(line).match(AMOUNT_RE) ?? []) {
    const minor = parseMoney(raw);
    if (minor !== null && minor > 0 && minor <= MAX_AMOUNT_MINOR) found.push(minor);
  }
  return found;
}

const ONLY_AMOUNT = /^\s*[$]?\s*\d[\d.,\s]*\d?\s*$/;

/** "Total a pagar", "Valor a pagar" o "Pague hasta": el valor de la factura a tiempo. */
function isPayableLine(line: string): boolean {
  const key = nameKey(line);
  if (key.includes('sub total')) return false;
  const words = wordsOf(line);
  if (words.some((w) => NOT_PAYABLE.has(w))) return false;
  const has = (w: string) => words.includes(w);
  return (
    (has('pagar') && (has('total') || has('valor') || has('importe'))) ||
    (has('pague') && (has('hasta') || has('antes')))
  );
}

/**
 * Valor de la factura. Prioriza "total a pagar" / "valor a pagar" / "pague hasta" (el primero
 * que aparece, que es el de pago a tiempo) y, si no hay, usa el "total" de un recibo
 * (`findTotal`: ignora subtotal e IVA). Nunca adivina.
 */
export function findBillAmount(lines: readonly string[]): number | null {
  for (let i = 0; i < lines.length; i++) {
    if (!isPayableLine(lines[i])) continue;
    let amounts = amountsIn(lines[i]);
    // El monto solo en la línea siguiente ("Total a pagar" / "$ 152.340")
    if (amounts.length === 0 && i + 1 < lines.length && ONLY_AMOUNT.test(lines[i + 1])) {
      amounts = amountsIn(lines[i + 1]);
    }
    if (amounts.length > 0) return amounts[0];
  }
  return findTotal(lines);
}

/**
 * Fechas ISO leídas junto a una etiqueta de vencimiento ("Fecha límite", "Pague antes de",
 * "Vence"…), en orden de aparición. Una fecha sin etiqueta (emisión, periodo) no cuenta.
 */
export function findDueDates(lines: readonly string[]): string[] {
  const found: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const key = nameKey(lines[i]);
    if (!DUE_LABELS.some((label) => key.includes(label))) continue;
    if (wordsOf(lines[i]).some((w) => NOT_DUE.has(w))) continue;
    const date = findDate([lines[i]]) ?? (i + 1 < lines.length ? findDate([lines[i + 1]]) : null);
    if (date) found.push(date);
  }
  return found;
}

/**
 * Elige la próxima fecha límite: la más cercana que sea hoy o futura. Si todas son pasadas
 * o poco creíbles, no hay fecha (el formulario conserva la suya) y se explica el motivo.
 */
export function pickDueDate(
  lines: readonly string[],
  today: string,
): { dueDate: string | null; issue: DueDateIssue | null } {
  const dates = findDueDates(lines);
  if (dates.length === 0) return { dueDate: null, issue: 'missing' };
  const horizon = addDays(today, MAX_DUE_DAYS_AHEAD);
  const upcoming = dates.filter((d) => d >= today).sort();
  if (upcoming.length === 0) return { dueDate: null, issue: 'past' };
  if (upcoming[0] > horizon) return { dueDate: null, issue: 'implausible' };
  return { dueDate: upcoming[0], issue: null };
}

/** Categoría de servicios del usuario; si no existe ninguna, la que sugieran las etiquetas. */
function billCategory(analysis: ImageAnalysis, categories: readonly Category[]): string | null {
  for (const key of BILL_CATEGORY_KEYS) {
    const found = categories.find((c) => !c.deletedAt && c.type === 'expense' && c.nameKey === key);
    if (found) return found.id;
  }
  return suggestCategory(analysis, categories)?.categoryId ?? null;
}

/**
 * Propuesta de regla recurrente a partir de la foto de una factura. `today` se inyecta
 * (el dominio no lee el reloj). No crea categorías ni reglas.
 */
export function buildBillProposal(
  analysis: ImageAnalysis,
  categories: readonly Category[],
  today: string,
): BillProposal {
  const amountMinor = findBillAmount(analysis.ocrLines);
  const { dueDate, issue } = pickDueDate(analysis.ocrLines, today);
  const merchant = findMerchant(analysis.ocrLines);
  // La categoría de servicios existe siempre: por sí sola no es algo detectado en la foto
  const empty = amountMinor === null && dueDate === null && merchant === null && issue !== 'past';
  return {
    amountMinor,
    dueDate,
    dueDateIssue: issue,
    merchant,
    categoryId: empty ? null : billCategory(analysis, categories),
    empty,
  };
}
