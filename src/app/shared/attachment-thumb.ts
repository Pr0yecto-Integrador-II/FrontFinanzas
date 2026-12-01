import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { AttachmentError } from '../core/attachments/attachment-errors';
import { AttachmentsService } from '../core/attachments/attachments.service';

type ThumbState = 'loading' | 'ready' | 'error';

/**
 * Miniatura o foto completa de un comprobante (HU26). El `<img src>` no envía el Bearer, así
 * que la imagen se descarga con `HttpClient` como blob y se muestra con una URL local
 * (`blob:`), que Angular acepta sin saltarse el sanitizador. La URL se revoca al cambiar de
 * foto y al destruirse el componente, para no dejar la imagen en memoria.
 */
@Component({
  selector: 'app-attachment-thumb',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (state()) {
      @case ('ready') {
        <img [src]="url()" [alt]="alt()" decoding="async" />
      }
      @case ('error') {
        <span class="icon fail" role="img" aria-label="No se pudo cargar la foto"
          >broken_image</span
        >
      }
      @default {
        <span class="wait" role="status" aria-label="Cargando foto"></span>
      }
    }
  `,
  styles: `
    :host {
      display: inline-grid;
      place-items: center;
      flex: none;
      width: var(--thumb-w, 44px);
      height: var(--thumb-h, 44px);
      border-radius: 10px;
      overflow: hidden;
      background: var(--c-surface-2);
      color: var(--c-muted);
    }
    :host(.full) {
      border-radius: 12px;
    }
    img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    :host(.full) img {
      object-fit: contain;
    }
    .fail {
      font-size: 22px;
    }
    .wait {
      width: 40%;
      aspect-ratio: 1;
      border-radius: 50%;
      border: 2px solid var(--c-line);
      border-top-color: var(--c-primary);
      animation: thumb-spin 0.8s linear infinite;
    }
    @keyframes thumb-spin {
      to {
        transform: rotate(360deg);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .wait {
        animation: none;
      }
    }
  `,
  host: { '[class.full]': 'full()' },
})
export class AttachmentThumb {
  readonly attachmentId = input.required<string>();
  /** Texto alternativo descriptivo de la foto. */
  readonly alt = input.required<string>();
  /** `true` descarga la foto completa; `false`, la miniatura. */
  readonly full = input(false);

  private readonly attachments = inject(AttachmentsService);

  protected readonly state = signal<ThumbState>('loading');
  protected readonly url = signal<string | null>(null);

  constructor() {
    effect((onCleanup) => {
      const id = this.attachmentId();
      const full = this.full();
      let cancelled = false;
      let objectUrl: string | null = null;
      untracked(() => {
        this.state.set('loading');
        this.url.set(null);
      });
      void this.load(id, full)
        .then((blob) => {
          if (cancelled) return;
          objectUrl = URL.createObjectURL(blob);
          this.url.set(objectUrl);
          this.state.set('ready');
        })
        .catch(() => {
          if (!cancelled) this.state.set('error');
        });
      onCleanup(() => {
        cancelled = true;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      });
    });
  }

  /** Sin miniatura (404) se cae a la foto completa. */
  private async load(id: string, full: boolean): Promise<Blob> {
    if (full) return this.attachments.blob(id);
    try {
      return await this.attachments.thumbnailBlob(id);
    } catch (e) {
      if (e instanceof AttachmentError && e.kind === 'not_found') return this.attachments.blob(id);
      throw e;
    }
  }
}
