import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { formatPlain, parseMoney } from '../../../core/money';
import { Category } from '../../../core/models';
import { hasErrors, validateTx } from '../domain/rules';
import { NotebookDraft } from '../domain/notebook';

/** Lo que el usuario confirmó de un borrador de la libreta. */
export interface ConfirmedNotebookDraft {
  amountMinor: number;
  categoryId: string;
  occurredOn: string;
  description: string;
}

/**
 * Un borrador de la libreta (HU23): editable, con "Confirmar" y "Omitir".
 * Solo presenta y valida; guardar lo hace quien lo contiene, por el repositorio (D3-06).
 */
@Component({
  selector: 'app-notebook-draft-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule],
  templateUrl: './notebook-draft-row.html',
  styleUrl: './notebook-draft-row.scss',
})
export class NotebookDraftRow implements OnInit {
  readonly draft = input.required<NotebookDraft>();
  readonly categories = input.required<readonly Category[]>();
  readonly today = input.required<string>();
  readonly currencySymbol = input('$');
  readonly busy = input(false);

  readonly confirmed = output<ConfirmedNotebookDraft>();
  readonly skipped = output<void>();

  private readonly fb = inject(FormBuilder).nonNullable;

  protected readonly form = this.fb.group({
    concept: [''],
    amount: [''],
    categoryId: [''],
    occurredOn: [''],
  });
  private readonly value = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });
  protected readonly attempted = signal(false);

  protected readonly amountMinor = computed(() => parseMoney(this.value().amount ?? ''));
  protected readonly errors = computed(() => {
    const v = this.value();
    return validateTx(
      {
        amountMinor: this.amountMinor(),
        amountTooLarge: this.amountMinor() === null && /\d/.test(v.amount ?? ''),
        occurredOn: v.occurredOn ?? '',
        description: v.concept ?? '',
        note: '',
      },
      v.categoryId || null,
      this.today(),
    );
  });
  protected readonly valid = computed(() => !hasErrors(this.errors()));

  ngOnInit(): void {
    const d = this.draft();
    this.form.setValue({
      concept: d.concept,
      amount: formatPlain(d.amountMinor),
      categoryId: d.categoryId ?? '',
      occurredOn: d.occurredOn,
    });
  }

  protected confirm(): void {
    if (this.busy()) return;
    this.attempted.set(true);
    if (!this.valid()) {
      return;
    }
    const v = this.form.getRawValue();
    this.confirmed.emit({
      amountMinor: this.amountMinor() as number,
      categoryId: v.categoryId,
      occurredOn: v.occurredOn,
      description: v.concept,
    });
  }
}
