import { ApiError } from '../api';

/** Errores y textos de los comprobantes adjuntos (MVP 3, HU26–HU27). */

export type AttachmentErrorKind =
  | 'offline'
  | 'not_synced'
  | 'too_large'
  | 'unsupported'
  | 'limit'
  | 'not_found'
  | 'unreadable'
  | 'invalid_query'
  | 'unavailable';

/** Máximo de fotos por movimiento (`ATTACHMENT_MAX_PER_TRANSACTION` del backend). */
export const MAX_ATTACHMENTS = 5;

export const ATTACHMENT_TEXT = {
  offline: 'Adjuntar comprobantes requiere conexión a internet',
  offlineSearch: 'Buscar en comprobantes requiere conexión',
  notSynced: 'Sincroniza el movimiento antes de adjuntar',
  tooLarge: 'La foto es demasiado grande. Máximo 4 MB',
  unsupported: 'Solo se admiten fotos JPEG, PNG o WebP',
  limit: `Máximo ${MAX_ATTACHMENTS} fotos por movimiento`,
  notFound: 'No encontramos el movimiento en el servidor. Sincroniza e intenta de nuevo',
  photoGone: 'La foto ya no existe',
  unreadable: 'No se pudo leer la foto. Intenta con otra',
  invalidQuery: 'Escribe una palabra más específica',
  unavailable: 'No se pudo completar la acción. Intenta de nuevo',
  thumbnailFailed:
    'La foto se guardó, pero no se pudo crear su miniatura. Se verá más lenta al abrirla',
  notIndexed: 'No se pudo leer el texto, no saldrá en el buscador',
  attached: 'Comprobante adjuntado',
  removed: 'Comprobante quitado',
} as const;

const DEFAULT_MESSAGE: Record<AttachmentErrorKind, string> = {
  offline: ATTACHMENT_TEXT.offline,
  not_synced: ATTACHMENT_TEXT.notSynced,
  too_large: ATTACHMENT_TEXT.tooLarge,
  unsupported: ATTACHMENT_TEXT.unsupported,
  limit: ATTACHMENT_TEXT.limit,
  not_found: ATTACHMENT_TEXT.notFound,
  unreadable: ATTACHMENT_TEXT.unreadable,
  invalid_query: ATTACHMENT_TEXT.invalidQuery,
  unavailable: ATTACHMENT_TEXT.unavailable,
};

export class AttachmentError extends Error {
  constructor(
    readonly kind: AttachmentErrorKind,
    message: string = DEFAULT_MESSAGE[kind],
  ) {
    super(message);
  }
}

/** Traduce el error de la API a uno con texto en español. Sin bytes ni nombres de archivo. */
export function toAttachmentError(
  e: unknown,
  context: 'general' | 'search' = 'general',
): AttachmentError {
  if (e instanceof AttachmentError) return e;
  if (e instanceof ApiError) {
    if (e.offline) return new AttachmentError('offline');
    if (e.status === 413) return new AttachmentError('too_large');
    if (e.status === 415) return new AttachmentError('unsupported');
    if (e.status === 404) {
      return e.code === 'ATTACHMENT_NOT_FOUND'
        ? new AttachmentError('not_found', ATTACHMENT_TEXT.photoGone)
        : new AttachmentError('not_found');
    }
    if (e.status === 422) {
      if (e.code === 'ATTACHMENT_LIMIT_REACHED') return new AttachmentError('limit');
      // Búsqueda: palabras inútiles (INVALID_SEARCH_QUERY) o `q` fuera de límites (sin code)
      if (
        e.code === 'INVALID_SEARCH_QUERY' ||
        (context === 'search' && e.code === 'ValidationError')
      ) {
        return new AttachmentError('invalid_query');
      }
    }
  }
  return new AttachmentError('unavailable');
}

/** Mensaje para mostrar; cualquier error desconocido se presenta como no disponible. */
export function attachmentMessage(e: unknown): string {
  return toAttachmentError(e).message;
}
