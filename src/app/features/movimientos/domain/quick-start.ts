import { TxType } from '../../../core/models';

/** Botón del formulario al que Inicio lleva el foco con `?accion=`. */
export type QuickFocus = 'foto' | 'libreta' | 'voz';

export interface QuickStart {
  type: TxType | null;
  focus: QuickFocus | null;
}

const FOCUS: readonly QuickFocus[] = ['foto', 'libreta', 'voz'];

/** Lee `?tipo=expense|income` y `?accion=foto|libreta|voz`; cualquier otro valor se ignora. */
export function parseQuickStart(params: { get(name: string): string | null }): QuickStart {
  const tipo = params.get('tipo');
  const accion = params.get('accion');
  return {
    type: tipo === 'expense' || tipo === 'income' ? tipo : null,
    focus: FOCUS.find((f) => f === accion) ?? null,
  };
}
