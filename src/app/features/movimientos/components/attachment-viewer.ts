import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { AttachmentThumb } from '../../../shared/attachment-thumb';

export interface AttachmentViewerData {
  attachmentId: string;
  alt: string;
}

/** Foto ampliada del comprobante (HU26). El diálogo atrapa el foco y se cierra con Esc. */
@Component({
  selector: 'app-attachment-viewer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, AttachmentThumb],
  template: `
    <h2 mat-dialog-title>{{ data.alt }}</h2>
    <mat-dialog-content>
      <app-attachment-thumb
        class="photo"
        [attachmentId]="data.attachmentId"
        [alt]="data.alt"
        [full]="true"
      />
    </mat-dialog-content>
    <mat-dialog-actions>
      <button type="button" class="btn" mat-dialog-close cdkFocusInitial>
        <span class="icon" aria-hidden="true">close</span> Cerrar
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    mat-dialog-content {
      display: grid;
      place-items: center;
    }
    .photo {
      --thumb-w: 100%;
      --thumb-h: min(70vh, 640px);
    }
    mat-dialog-actions {
      padding: 8px 24px 20px;
    }
  `,
})
export class AttachmentViewer {
  protected readonly data = inject<AttachmentViewerData>(MAT_DIALOG_DATA);
}
