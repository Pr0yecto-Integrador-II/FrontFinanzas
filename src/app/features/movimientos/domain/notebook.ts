/**
 * Dominio puro de la libreta manuscrita (MVP 3, HU23).
 * Sin Angular, Dexie ni red: recibe lo que leyó el servicio de visión (líneas de OCR) y devuelve
 * BORRADORES de gasto, uno por línea con "concepto + monto". Nunca guarda: el usuario confirma de a
 * uno (D3-06). La interpretación es determinista, no un modelo de lenguaje (D3-05).
 */
import { MAX_AMOUNT_MINOR, parseMoney } from '../../../core/money';
import { Category } from '../../../core/models';
import { ImageAnalysis } from '../../../core/vision/image-analysis';
import { nameKey } from '../../categorias/domain/rules';
import { suggestCategory } from './receipt';
import { MAX_DESCRIPTION } from './rules';
import { OTHER_EXPENSE_NAME } from './voice';

/** Máximo de líneas que se leen de una libreta; el resto se muestra como descartado. */
export const MAX_NOTEBOOK_LINES = 40;
/** Máximo de borradores de una sola foto (se confirman de a uno). */
export const MAX_NOTEBOOK_DRAFTS = 30;
/** Las líneas descartadas se muestran recortadas. */
export const MAX_DISCARDED_LENGTH = 100;

export interface NotebookDraft {
  /** Posición de la línea en el texto leído (sirve de identificador dentro de esta foto). */
  lineIndex: number;
  type: 'expense';
  /** Concepto leído: es la descripción del movimiento. */
  concept: string;
  /** Centavos enteros, siempre > 0 y ≤ `MAX_AMOUNT_MINOR`. */
  amountMinor: number;
  /** Categoría de gasto del usuario que mejor encaja, o `null` si no hay ninguna (no se crea). */
  categoryId: string | null;
  occurredOn: string;
  /** Línea tal como la leyó el OCR. */
  sourceLine: string;
}

export interface NotebookResult {
  drafts: NotebookDraft[];
  /** Líneas con texto que no tienen un único monto válido o no tienen concepto. */
  discarded: string[];
}

// ---------------------------------------------------------------------------
// Categoría sugerida por el concepto
// ---------------------------------------------------------------------------

/**
 * Palabra escrita en la libreta (sin tildes) → etiqueta en inglés de `TAG_TO_CATEGORY`, para
 * reutilizar `suggestCategory`. Es un dato: se amplía sin tocar la lógica.
 */
export const CONCEPT_TO_TAG: Readonly<Record<string, string>> = {
  almuerzo: 'lunch',
  almuerzos: 'lunch',
  cena: 'dinner',
  desayuno: 'breakfast',
  comida: 'food',
  mercado: 'groceries',
  supermercado: 'groceries',
  tinto: 'coffee',
  cafe: 'coffee',
  pan: 'bread',
  pizza: 'pizza',
  hamburguesa: 'burger',
  restaurante: 'restaurant',
  empanada: 'snack',
  empanadas: 'snack',
  helado: 'dessert',
  fruta: 'fruit',
  frutas: 'fruit',
  verduras: 'vegetable',
  bus: 'bus',
  buseta: 'bus',
  pasaje: 'bus',
  transmilenio: 'bus',
  taxi: 'taxi',
  uber: 'taxi',
  metro: 'train',
  tren: 'train',
  gasolina: 'gasoline',
  combustible: 'fuel',
  parqueadero: 'parking',
  moto: 'motorcycle',
  medicina: 'medicine',
  medicinas: 'medicine',
  medicamento: 'medicine',
  medicamentos: 'medicine',
  farmacia: 'pharmacy',
  hospital: 'hospital',
  ropa: 'clothing',
  zapatos: 'shoe',
  cine: 'cinema',
  concierto: 'concert',
};

/** Conceptos sin etiqueta equivalente → nombre de una categoría predeterminada de gasto. */
export const CONCEPT_TO_CATEGORY: Readonly<Record<string, string>> = {
  arriendo: 'Vivienda',
  alquiler: 'Vivienda',
  luz: 'Servicios',
  agua: 'Servicios',
  gas: 'Servicios',
  internet: 'Servicios',
  celular: 'Servicios',
  energia: 'Servicios',
};

function wordsOf(text: string): string[] {
  return nameKey(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Resuelve la categoría de gasto del usuario para un concepto; nunca crea una (HU08). */
function categoryFor(
  concept: string,
  categories: readonly Category[],
  lastUsedExpenseCategory: string | null,
): string | null {
  const words = wordsOf(concept);
  const tags = words
    .filter((w) => CONCEPT_TO_TAG[w])
    .map((w) => ({
      name: CONCEPT_TO_TAG[w],
      confidence: 1,
    }));
  const bySuggestion = suggestCategory({ tags, caption: null }, categories);
  if (bySuggestion) return bySuggestion.categoryId;

  const isLive = (c: Category, key: string): boolean =>
    !c.deletedAt && c.type === 'expense' && c.nameKey === key;
  for (const w of words) {
    const name = CONCEPT_TO_CATEGORY[w];
    const found = name ? categories.find((c) => isLive(c, nameKey(name))) : undefined;
    if (found) return found.id;
  }
  const other = categories.find((c) => isLive(c, nameKey(OTHER_EXPENSE_NAME)));
  if (other) return other.id;
  const lastUsed = categories.find(
    (c) => c.id === lastUsedExpenseCategory && !c.deletedAt && c.type === 'expense',
  );
  return lastUsed?.id ?? null;
}

// ---------------------------------------------------------------------------
// Una línea → concepto + monto
// ---------------------------------------------------------------------------

/** Prefijos de lista: "1.", "2)", "-", "*", "•". */
const LIST_PREFIX_RE = /^\s*(?:\d{1,2}\s*[.)]\s+|[-*•·]\s+)/u;
/** Horas: "3:30", "14:05 pm". */
const TIME_RE = /\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?\s?m\.?)?(?=\W|$)/giu;
/** Fechas: "12/10", "12-10-2026", "12.10.2026" (con punto solo si tiene año: "2.950" es un monto). */
const DATE_RE = /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b|\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/g;
/** Número con separadores, con "$" y/o "mil"/"k" opcionales. */
const AMOUNT_TOKEN_RE = /(\$\s*)?(\d[\d.,]*\d|\d)(?:\s*(mil|k)(?![\p{L}\d]))?/giu;

interface Candidate {
  index: number;
  length: number;
  minor: number | null;
}

function amountCandidates(line: string): Candidate[] {
  const found: Candidate[] = [];
  for (const m of line.matchAll(AMOUNT_TOKEN_RE)) {
    const hasSign = !!m[1];
    const raw = m[2];
    const thousands = !!m[3];
    const digits = raw.replace(/\D/g, '').length;
    // Un 1 o 2 dígitos suelto ("2 empanadas") es una cantidad, no plata
    if (digits < 3 && !hasSign && !thousands) continue;
    let minor = parseMoney(raw);
    if (minor !== null && thousands)
      minor = Number.isSafeInteger(minor * 1000) ? minor * 1000 : null;
    found.push({ index: m.index, length: m[0].length, minor });
  }
  return found;
}

function validMinor(minor: number | null): minor is number {
  return minor !== null && minor > 0 && minor <= MAX_AMOUNT_MINOR;
}

function tidy(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/^[\s:;,.\-–—=_|/\\*#>]+|[\s:;,.\-–—=_|/\\*#>]+$/gu, '')
    .trim();
}

function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase('es') + text.slice(1);
}

/** Devuelve concepto y monto de una línea, o `null` si no es una línea válida. */
export function parseNotebookLine(raw: string): { concept: string; amountMinor: number } | null {
  const line = raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(LIST_PREFIX_RE, '')
    .replace(TIME_RE, ' ')
    .replace(DATE_RE, ' ');
  const candidates = amountCandidates(line);
  if (candidates.length === 0) return null;
  // Un monto fuera de rango invalida la línea; con varios montos distintos no se adivina
  if (!candidates.every((c) => validMinor(c.minor))) return null;
  const values = new Set(candidates.map((c) => c.minor));
  if (values.size !== 1) return null;

  let rest = line;
  for (const c of [...candidates].sort((a, b) => b.index - a.index)) {
    rest = rest.slice(0, c.index) + ' ' + rest.slice(c.index + c.length);
  }
  const concept = tidy(rest.replace(/\bpesos\b/giu, ' '));
  if ((concept.match(/\p{L}/gu) ?? []).length < 2) return null;
  return {
    concept: capitalize(concept).slice(0, MAX_DESCRIPTION),
    amountMinor: [...values][0] as number,
  };
}

/**
 * Convierte las líneas leídas de una libreta en borradores de gasto. Una línea válida es
 * "concepto + monto" (un solo monto, en rango). Las líneas con texto que no lo cumplen se
 * devuelven en `discarded` para que el usuario las vea. La fecha es `today` (inyectada).
 */
export function parseNotebook(
  analysis: Pick<ImageAnalysis, 'ocrLines'>,
  categories: readonly Category[],
  today: string,
  lastUsedExpenseCategory: string | null = null,
): NotebookResult {
  const drafts: NotebookDraft[] = [];
  const discarded: string[] = [];
  const lines = analysis.ocrLines;
  for (let i = 0; i < lines.length; i++) {
    const source = lines[i].replace(/\s+/g, ' ').trim();
    // Rayas, viñetas y ruido sin letras ni números no son una línea escrita
    if (!/[\p{L}\p{N}]/u.test(source)) continue;
    const parsed = i < MAX_NOTEBOOK_LINES ? parseNotebookLine(source) : null;
    if (!parsed || drafts.length >= MAX_NOTEBOOK_DRAFTS) {
      discarded.push(source.slice(0, MAX_DISCARDED_LENGTH));
      continue;
    }
    drafts.push({
      lineIndex: i,
      type: 'expense',
      concept: parsed.concept,
      amountMinor: parsed.amountMinor,
      categoryId: categoryFor(parsed.concept, categories, lastUsedExpenseCategory),
      occurredOn: today,
      sourceLine: source.slice(0, MAX_DISCARDED_LENGTH),
    });
  }
  return { drafts, discarded };
}
