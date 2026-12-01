import { describe, expect, it } from 'vitest';
import { parseQuickStart } from './quick-start';

const params = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null });

describe('parseQuickStart', () => {
  it('lee el tipo y la acción válidos', () => {
    expect(parseQuickStart(params({ tipo: 'income', accion: 'libreta' }))).toEqual({
      type: 'income',
      focus: 'libreta',
    });
    expect(parseQuickStart(params({ tipo: 'expense', accion: 'foto' }))).toEqual({
      type: 'expense',
      focus: 'foto',
    });
    expect(parseQuickStart(params({ accion: 'voz' }))).toEqual({ type: null, focus: 'voz' });
  });

  it('ignora valores desconocidos o ausentes', () => {
    expect(parseQuickStart(params({ tipo: 'transfer', accion: 'abrir' }))).toEqual({
      type: null,
      focus: null,
    });
    expect(parseQuickStart(params({}))).toEqual({ type: null, focus: null });
  });
});
