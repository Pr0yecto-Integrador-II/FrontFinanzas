import { Location } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Clock } from '../../../core/clock';
import { formatPlain, parseMoney, MAX_AMOUNT_MINOR } from '../../../core/money';
import { Frequency, RuleMode, TxType } from '../../../core/models';
import { SyncService } from '../../../core/sync.service';
import { VISION_TEXT, visionMessage } from '../../../core/vision/vision-errors';
import { VisionService } from '../../../core/vision/vision.service';
import { Dialogs } from '../../../shared/confirm-dialog';
import { Toast } from '../../../shared/toast.service';
import { CategoryRepo } from '../../categorias/data/category.repo';
import { TransactionRepo } from '../../movimientos/data/transaction.repo';
import { RuleRepo } from '../data/rule.repo';
import { BillProposal, buildBillProposal } from '../domain/bill';
import { FREQUENCY_LABEL } from '../domain/recurrence';

type EndKind = 'never' | 'date' | 'count';

const MAX_DESCRIPTION = 100;

/** Textos de HU24: la fecha límite de la factura no es la fecha de inicio de la regla. */
export const BILL_TEXT = {
  review: 'Revisa los datos: la fecha límite de la factura no siempre es la de tu pago',
  frequency: 'La frecuencia quedó en cada mes: cámbiala si tu factura es distinta',
  dueMissing: 'No encontramos la fecha límite: elige la fecha de inicio',
  duePast: 'La fecha límite de la factura ya pasó: conservamos la fecha de inicio actual',
  dueImplausible: 'La fecha límite leída no parece correcta: elige la fecha de inicio',
} as const;

@Component({
  selector: 'app-rule-form-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule],
  template: `
    <div class="page narrow">
      <div class="top">
        <button type="button" class="icon-btn" (click)="close()" aria-label="Volver">
          <span class="icon" aria-hidden="true">arrow_back</span>
        </button>
        <h1>{{ id() ? 'Editar recurrente' : 'Nuevo recurrente' }}</h1>
      </div>

      @if (!id()) {
        <section class="bill" aria-label="Factura de servicios">
          <input
            #billInput
            type="file"
            accept="image/*"
            capture="environment"
            class="photo-input"
            tabindex="-1"
            aria-hidden="true"
            (change)="onBillPhoto($event)"
          />
          <button
            type="button"
            class="btn soft"
            [class.off]="offline()"
            [disabled]="analyzing()"
            aria-describedby="bill-state"
            (click)="billInput.click()"
          >
            <span class="icon" aria-hidden="true">photo_camera</span>
            Foto de la factura
          </button>
          <span id="bill-state" class="bill-state" [class.live]="analyzing()" role="status" aria-live="polite">
            {{ analyzing() ? analyzingText : '' }}
          </span>
        </section>
      }
      <div class="bill-notes" role="status" aria-live="polite">
        @if (billNotes().length) {
          <div class="banner warn">
            <span class="icon" aria-hidden="true">fact_check</span>
            <ul>
              @for (n of billNotes(); track n) {
                <li>{{ n }}</li>
              }
            </ul>
          </div>
        }
        @if (billMessage(); as m) {
          <p class="bill-msg"><span class="icon" aria-hidden="true">info</span>{{ m }}</p>
        }
      </div>

      @if (id() && existing()) {
        <div class="banner info">
          <span class="icon" aria-hidden="true">info</span>
          Los cambios afectan solo las fechas posteriores a hoy. Lo ya registrado no cambia.
        </div>
      }

      <form [formGroup]="form" (ngSubmit)="save()" novalidate class="form">
        <div class="seg" role="group" aria-label="Tipo">
          <button type="button" [class.on]="type() === 'expense'" [attr.aria-pressed]="type() === 'expense'" (click)="setType('expense')">Gasto</button>
          <button type="button" [class.on]="type() === 'income'" [attr.aria-pressed]="type() === 'income'" (click)="setType('income')">Ingreso</button>
        </div>

        <div class="field">
          <label for="amount">Monto</label>
          <input #amountInput id="amount" class="input big num" formControlName="amount" inputmode="decimal" placeholder="0" [class.invalid]="attempted() && !!errors().amount" />
          @if (attempted() && errors().amount) {
            <span class="error-text">{{ errors().amount }}</span>
          }
          @if (mode() === 'confirm') {
            <span class="hint">Es un estimado: podrás ajustarlo al confirmar.</span>
          }
        </div>

        <div class="field">
          <label for="cat">{{ type() === 'income' ? 'Fuente' : 'Categoría' }}</label>
          <select id="cat" class="select" [value]="categoryId() ?? ''" (change)="categoryId.set($any($event.target).value)" [class.invalid]="attempted() && !!errors().category">
            @for (c of categories(); track c.id) {
              <option [value]="c.id" [selected]="c.id === categoryId()">{{ c.name }}</option>
            }
          </select>
          @if (attempted() && errors().category) {
            <span class="error-text">{{ errors().category }}</span>
          }
        </div>

        <div class="field">
          <label for="description">Descripción <span class="muted">(opcional)</span></label>
          <input id="description" class="input" formControlName="description" maxlength="100" placeholder="Ej. Arriendo" />
        </div>

        <div class="field">
          <span class="label">Frecuencia</span>
          <div class="chips" role="radiogroup" aria-label="Frecuencia">
            @for (f of frequencies; track f.key) {
              <button type="button" role="radio" class="chip" [attr.aria-checked]="frequency() === f.key" [attr.aria-pressed]="frequency() === f.key" (click)="frequency.set(f.key)">
                {{ f.label }}
              </button>
            }
          </div>
          <span class="hint">{{ frequencyHint() }}</span>
        </div>

        <div class="field">
          <label for="start">Fecha de inicio</label>
          <input id="start" class="input" type="date" formControlName="startOn" />
          <span class="hint">Puede ser pasada: se registrarán las fechas que ya pasaron.</span>
          @if (attempted() && errors().start) {
            <span class="error-text">{{ errors().start }}</span>
          }
        </div>

        <div class="field">
          <span class="label">Termina</span>
          <div class="chips" role="radiogroup" aria-label="Fin">
            <button type="button" role="radio" class="chip" [attr.aria-checked]="endKind() === 'never'" [attr.aria-pressed]="endKind() === 'never'" (click)="endKind.set('never')">Nunca</button>
            <button type="button" role="radio" class="chip" [attr.aria-checked]="endKind() === 'date'" [attr.aria-pressed]="endKind() === 'date'" (click)="endKind.set('date')">En una fecha</button>
            <button type="button" role="radio" class="chip" [attr.aria-checked]="endKind() === 'count'" [attr.aria-pressed]="endKind() === 'count'" (click)="endKind.set('count')">Tras N veces</button>
          </div>
          @if (endKind() === 'date') {
            <input class="input" type="date" formControlName="endOn" aria-label="Fecha de fin" />
          }
          @if (endKind() === 'count') {
            <input class="input" type="number" min="1" max="100000" formControlName="count" aria-label="Número de repeticiones" />
          }
          @if (attempted() && errors().end) {
            <span class="error-text">{{ errors().end }}</span>
          }
        </div>

        <div class="field">
          <span class="label">Cómo se registra</span>
          <div class="modes" role="radiogroup" aria-label="Modo">
            <button type="button" role="radio" class="mode" [class.on]="mode() === 'auto'" [attr.aria-checked]="mode() === 'auto'" (click)="mode.set('auto')">
              <span class="icon" aria-hidden="true">bolt</span>
              <strong>Automático</strong>
              <span class="muted">En su fecha se registra solo.</span>
            </button>
            <button type="button" role="radio" class="mode" [class.on]="mode() === 'confirm'" [attr.aria-checked]="mode() === 'confirm'" (click)="mode.set('confirm')">
              <span class="icon" aria-hidden="true">task_alt</span>
              <strong>Con confirmación</strong>
              <span class="muted">Te pide confirmar el monto (ideal para facturas).</span>
            </button>
          </div>
        </div>

        <div class="actions">
          @if (existing()) {
            <button type="button" class="btn ghost danger-text" (click)="remove()">Eliminar</button>
          }
          <button type="submit" class="btn grow" [disabled]="saving()">{{ saving() ? 'Guardando…' : 'Guardar' }}</button>
        </div>
      </form>
    </div>
  `,
  styles: `
    .narrow {
      max-width: 640px;
    }
    .top {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 16px;
    }
    .top h1 {
      font-size: 1.35rem;
    }
    .form {
      display: flex;
      flex-direction: column;
      gap: 18px;
    }
    .banner {
      margin-bottom: 12px;
    }
    .bill {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 8px;
    }
    .bill-state {
      color: var(--c-muted);
      font-size: 0.875rem;
    }
    .bill-state.live {
      color: var(--c-primary);
      font-weight: 600;
    }
    .bill-notes {
      margin-bottom: 12px;
    }
    .bill-notes ul {
      margin: 0;
      padding-left: 18px;
    }
    .bill-msg {
      display: flex;
      align-items: center;
      gap: 6px;
      color: var(--c-muted);
      font-size: 0.875rem;
    }
    .bill-msg .icon {
      font-size: 18px;
    }
    .photo-input {
      display: none;
    }
    .seg {
      display: grid;
      grid-template-columns: 1fr 1fr;
      background: var(--c-surface-2);
      border-radius: 999px;
      padding: 4px;
      gap: 4px;
    }
    .seg button {
      min-height: 44px;
      border: 0;
      border-radius: 999px;
      background: transparent;
      font-weight: 600;
      color: var(--c-muted);
      cursor: pointer;
    }
    .seg button.on {
      background: var(--c-surface);
      color: var(--c-ink);
      box-shadow: var(--shadow-1);
    }
    .big {
      font-size: 1.6rem;
      font-weight: 700;
      min-height: 60px;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .modes {
      display: grid;
      gap: 8px;
    }
    .mode {
      display: grid;
      grid-template-columns: auto 1fr;
      column-gap: 12px;
      row-gap: 2px;
      text-align: left;
      padding: 14px;
      border-radius: 16px;
      border: 1.5px solid var(--c-line);
      background: var(--c-surface);
      cursor: pointer;
    }
    .mode .icon {
      grid-row: span 2;
      color: var(--c-primary);
      align-self: center;
    }
    .mode.on {
      border-color: var(--c-primary);
      background: var(--c-primary-soft);
    }
    .actions {
      display: flex;
      gap: 10px;
      padding: 8px 0;
    }
    .grow {
      flex: 1;
    }
    .danger-text {
      color: var(--c-expense);
    }
    @media (min-width: 600px) {
      .modes {
        grid-template-columns: 1fr 1fr;
      }
    }
  `,
})
export class RuleFormPage {
  readonly id = input<string | undefined>();
  /** `?desde=<id de movimiento>`: "Repetir este movimiento" (HU09). */
  readonly desde = input<string | undefined>();

  private readonly repo = inject(RuleRepo);
  private readonly txs = inject(TransactionRepo);
  private readonly cats = inject(CategoryRepo);
  private readonly clock = inject(Clock);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly toast = inject(Toast);
  private readonly dialogs = inject(Dialogs);
  private readonly sync = inject(SyncService);
  private readonly vision = inject(VisionService);
  private readonly fb = inject(FormBuilder).nonNullable;

  protected readonly frequencies = (Object.keys(FREQUENCY_LABEL) as Frequency[]).map((key) => ({
    key,
    label: FREQUENCY_LABEL[key],
  }));

  protected readonly form = this.fb.group({
    amount: [''],
    description: [''],
    startOn: [this.clock.today()],
    endOn: [''],
    count: [12],
  });

  protected readonly type = signal<TxType>('expense');
  protected readonly categoryId = signal<string | null>(null);
  protected readonly frequency = signal<Frequency>('monthly');
  protected readonly mode = signal<RuleMode>('auto');
  protected readonly endKind = signal<EndKind>('never');
  protected readonly attempted = signal(false);
  protected readonly saving = signal(false);
  protected readonly analyzing = signal(false);
  protected readonly analyzingText = VISION_TEXT.analyzing;
  protected readonly offline = this.sync.offline;
  /** Avisos de la última foto de factura (HU24): se muestran hasta que el usuario guarde. */
  protected readonly billNotes = signal<string[]>([]);
  protected readonly billMessage = signal<string | null>(null);
  private readonly amountInput = viewChild<ElementRef<HTMLInputElement>>('amountInput');
  protected readonly existing = signal<Awaited<ReturnType<RuleRepo['get']>> | null>(null);

  private readonly amountText = signal('');
  private readonly startValue = signal(this.clock.today());
  private readonly endValue = signal('');
  private readonly countValue = signal(12);

  protected readonly categories = computed(() => this.cats.ofType(this.type()));
  protected readonly errors = computed(() => {
    const e: { amount?: string; category?: string; start?: string; end?: string } = {};
    const amount = parseMoney(this.amountText());
    if (amount === null || amount <= 0) e.amount = 'Ingresa un monto mayor que 0';
    else if (amount > MAX_AMOUNT_MINOR) e.amount = 'El monto es demasiado grande';
    if (!this.categoryId()) e.category = 'Elige una categoría';
    if (!this.startValue()) e.start = 'Elige la fecha de inicio';
    if (this.endKind() === 'date') {
      if (!this.endValue()) e.end = 'Elige la fecha de fin';
      else if (this.startValue() && this.endValue() < this.startValue()) {
        e.end = 'La fecha de fin no puede ser anterior al inicio';
      }
    }
    if (this.endKind() === 'count') {
      const n = this.countValue();
      if (!Number.isInteger(n) || n < 1 || n > 100000) e.end = 'Usa un número entre 1 y 100.000';
    }
    return e;
  });

  protected readonly frequencyHint = computed(() => {
    switch (this.frequency()) {
      case 'weekly':
        return 'El mismo día de la semana que la fecha de inicio.';
      case 'biweekly':
        return 'Los días 15 y último de cada mes.';
      case 'monthly':
        return 'El mismo día del mes. Si no existe (31 en abril), se usa el último día.';
      case 'yearly':
        return 'La misma fecha cada año. El 29 de febrero pasa al 28 en años no bisiestos.';
      default:
        return 'Todos los días.';
    }
  });

  constructor() {
    this.form.controls.amount.valueChanges.subscribe((v) => this.amountText.set(v));
    this.form.controls.startOn.valueChanges.subscribe((v) => this.startValue.set(v));
    this.form.controls.endOn.valueChanges.subscribe((v) => this.endValue.set(v));
    this.form.controls.count.valueChanges.subscribe((v) => this.countValue.set(Number(v)));

    effect(() => {
      const id = this.id();
      if (id) void this.load(id);
    });
    effect(() => {
      const from = this.desde();
      if (from) void this.prefill(from);
    });
    effect(() => {
      const list = this.categories();
      untracked(() => {
        const cur = this.categoryId();
        if (!cur || !list.some((c) => c.id === cur)) this.categoryId.set(list[0]?.id ?? null);
      });
    });
  }

  private async load(id: string): Promise<void> {
    const r = await this.repo.get(id);
    if (!r || r.deletedAt) {
      void this.router.navigateByUrl('/recurrentes');
      return;
    }
    this.existing.set(r);
    this.type.set(r.type);
    this.categoryId.set(r.categoryId);
    this.frequency.set(r.frequency);
    this.mode.set(r.mode);
    this.endKind.set(r.endOn ? 'date' : r.maxOccurrences ? 'count' : 'never');
    this.form.setValue({
      amount: formatPlain(r.amountMinor),
      description: r.description ?? '',
      startOn: r.startOn,
      endOn: r.endOn ?? '',
      count: r.maxOccurrences ?? 12,
    });
  }

  private async prefill(txId: string): Promise<void> {
    const t = await this.txs.get(txId);
    if (!t) return;
    this.type.set(t.type);
    this.categoryId.set(t.categoryId);
    this.form.patchValue({
      amount: formatPlain(t.amountMinor),
      description: t.description ?? '',
      startOn: t.occurredOn,
    });
  }

  /**
   * HU24: analiza la foto de una factura y PROPONE los datos de la regla. La foto vive solo en
   * memoria; el resultado es un borrador: nunca se guarda sin que el usuario presione "Guardar".
   */
  protected async onBillPhoto(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // permite elegir la misma foto otra vez
    if (!file) return;
    this.billNotes.set([]);
    this.billMessage.set(null);
    if (this.offline()) {
      // D3-07: sin conexión no se analiza; la entrada manual sigue intacta
      this.billMessage.set(VISION_TEXT.offline);
      return;
    }
    this.analyzing.set(true);
    try {
      const analysis = await this.vision.analyze(file);
      const proposal = buildBillProposal(analysis, this.cats.active(), this.clock.today());
      if (proposal.empty) {
        this.billMessage.set(VISION_TEXT.nothingDetected);
        return;
      }
      this.applyBill(proposal);
    } catch (e) {
      // Lo que ya esté en el formulario se conserva para completarlo a mano
      this.billMessage.set(visionMessage(e));
    } finally {
      this.analyzing.set(false);
    }
  }

  /** Pre-rellena el formulario con la propuesta; lo que no se detectó queda como estaba. */
  private applyBill(p: BillProposal): void {
    this.type.set('expense');
    const list = this.cats.ofType('expense');
    const current = this.categoryId();
    this.categoryId.set(
      p.categoryId ?? (current && list.some((c) => c.id === current) ? current : null),
    );
    const patch: { amount?: string; description?: string; startOn?: string } = {};
    if (p.amountMinor !== null) patch.amount = formatPlain(p.amountMinor);
    if (p.merchant) patch.description = p.merchant.slice(0, MAX_DESCRIPTION);
    // La fecha límite es hoy o futura; si no hay, se conserva la fecha de inicio actual
    if (p.dueDate) patch.startOn = p.dueDate;
    this.form.patchValue(patch);
    // La frecuencia la elige el usuario: mensual por defecto. Con confirmación, porque el
    // valor de una factura cambia cada periodo.
    this.frequency.set('monthly');
    this.mode.set('confirm');

    const notes: string[] = [BILL_TEXT.review, BILL_TEXT.frequency];
    if (p.dueDateIssue === 'missing') notes.push(BILL_TEXT.dueMissing);
    else if (p.dueDateIssue === 'past') notes.push(BILL_TEXT.duePast);
    else if (p.dueDateIssue === 'implausible') notes.push(BILL_TEXT.dueImplausible);
    this.billNotes.set(notes);
    if (p.amountMinor === null) this.billMessage.set(VISION_TEXT.noAmount);
    this.amountInput()?.nativeElement.focus();
  }

  protected setType(t: TxType): void {
    if (this.type() === t) return;
    this.type.set(t);
    this.categoryId.set(null);
  }

  protected async save(): Promise<void> {
    this.attempted.set(true);
    if (Object.keys(this.errors()).length || this.saving()) return;
    this.saving.set(true);
    try {
      const v = this.form.getRawValue();
      await this.repo.save({
        id: this.existing()?.id,
        type: this.type(),
        amountMinor: parseMoney(v.amount) as number,
        categoryId: this.categoryId() as string,
        description: v.description,
        frequency: this.frequency(),
        startOn: v.startOn,
        endOn: this.endKind() === 'date' ? v.endOn : null,
        maxOccurrences: this.endKind() === 'count' ? Number(v.count) : null,
        mode: this.mode(),
      });
      await this.repo.generateDue(); // si empieza hoy o antes, se registra de inmediato
      this.toast.show(this.existing() ? 'Regla actualizada' : 'Regla creada');
      void this.sync.sync();
      this.close();
    } finally {
      this.saving.set(false);
    }
  }

  protected async remove(): Promise<void> {
    const rule = this.existing();
    if (!rule) return;
    const r = await this.dialogs.confirm({
      title: '¿Eliminar esta regla?',
      message: 'Deja de generar movimientos. Los ya registrados se conservan y los pendientes por confirmar se eliminan.',
      confirmText: 'Eliminar regla',
      danger: true,
    });
    if (r !== 'confirm') return;
    await this.repo.remove(rule);
    this.toast.show('Regla eliminada');
    void this.sync.sync();
    void this.router.navigateByUrl('/recurrentes');
  }

  protected close(): void {
    if (window.history.length > 1) this.location.back();
    else void this.router.navigateByUrl('/recurrentes');
  }
}
