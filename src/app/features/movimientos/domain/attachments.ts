import { AttachmentHit } from '../../../core/api';
import { MAX_ATTACHMENTS } from '../../../core/attachments/attachment-errors';
import { Transaction } from '../../../core/models';

/** Límite de la consulta del buscador (`q`: 1 a 100 caracteres en el backend). */
export const MAX_QUERY = 100;

export interface ReceiptMatch {
  tx: Transaction;
  attachmentId: string;
}

/**
 * Une los resultados del servidor con los movimientos locales (HU27), en el orden en que llegan.
 * Se omiten sin error los movimientos que el dispositivo aún no tiene o que están eliminados.
 * Si varias fotos del mismo movimiento coinciden, queda una sola fila con la más reciente.
 */
export function matchReceiptHits(
  hits: readonly AttachmentHit[],
  txs: readonly Transaction[],
): ReceiptMatch[] {
  const byId = new Map(txs.filter((t) => !t.deletedAt).map((t) => [t.id, t]));
  const seen = new Set<string>();
  const out: ReceiptMatch[] = [];
  for (const hit of hits) {
    const tx = byId.get(hit.transaction_id);
    if (!tx || seen.has(tx.id)) continue;
    seen.add(tx.id);
    out.push({ tx, attachmentId: hit.attachment_id });
  }
  return out;
}

/** Consulta limpia o `null` si está vacía (el servidor exige de 1 a 100 caracteres). */
export function cleanQuery(raw: string): string | null {
  const q = raw.trim().replace(/\s+/g, ' ').slice(0, MAX_QUERY);
  return q ? q : null;
}

/** Contador visible: «2 de 5». */
export function attachmentCounter(count: number): string {
  return `${count} de ${MAX_ATTACHMENTS}`;
}

export function canAttachMore(count: number): boolean {
  return count < MAX_ATTACHMENTS;
}

/** Texto alternativo de una foto de la lista del movimiento. */
export function attachmentAlt(index: number, total: number): string {
  return `Comprobante ${index + 1} de ${total}`;
}

/** Texto alternativo de la miniatura de un resultado del buscador. */
export function receiptHitAlt(tx: Transaction, categoryName?: string): string {
  return `Comprobante de ${tx.description || categoryName || 'movimiento'}`;
}

/** Aviso de resultados sin coincidencias. */
export function noReceiptsText(query: string): string {
  return `Ningún comprobante coincide con "${query}"`;
}
