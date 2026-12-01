import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { QuickFocus } from '../../movimientos/domain/quick-start';
import { TxType } from '../../../core/models';

export interface QuickAction {
  label: string;
  icon: string;
  queryParams: { tipo?: TxType; accion?: QuickFocus };
}

export const QUICK_ACTIONS: readonly QuickAction[] = [
  { label: 'Nuevo gasto', icon: 'south_west', queryParams: { tipo: 'expense' } },
  { label: 'Nuevo ingreso', icon: 'north_east', queryParams: { tipo: 'income' } },
  {
    label: 'Foto de la compra',
    icon: 'photo_camera',
    queryParams: { tipo: 'expense', accion: 'foto' },
  },
  {
    label: 'Foto de la libreta',
    icon: 'edit_note',
    queryParams: { tipo: 'expense', accion: 'libreta' },
  },
  { label: 'Dictar', icon: 'mic', queryParams: { accion: 'voz' } },
];

/**
 * Atajos de Inicio hacia «Nuevo movimiento». `?accion=` solo lleva el foco al botón: el
 * navegador no deja abrir la cámara ni el micrófono sin un toque del usuario.
 */
@Component({
  selector: 'app-quick-actions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <nav aria-label="Accesos rápidos">
      <ul class="list actions">
        @for (a of actions; track a.label) {
          <li>
            <a class="btn soft" routerLink="/movimientos/nuevo" [queryParams]="a.queryParams">
              <span class="icon" aria-hidden="true">{{ a.icon }}</span>
              {{ a.label }}
            </a>
          </li>
        }
      </ul>
    </nav>
  `,
  styles: `
    :host {
      display: block;
    }
    .actions {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      /* Margen para que el anillo de foco no se recorte al desplazar */
      padding: 4px 16px 6px;
      margin: -4px -16px -6px;
      scroll-padding-inline: 16px;
      scrollbar-width: thin;
    }
    li {
      flex: none;
    }
    .btn {
      white-space: nowrap;
    }
    .btn .icon {
      font-size: 20px;
    }
    @media (min-width: 960px) {
      .actions {
        padding-inline: 4px;
        margin-inline: -4px;
      }
    }
  `,
})
export class QuickActions {
  protected readonly actions = QUICK_ACTIONS;
}
