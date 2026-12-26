import { sum } from '../../domain/math';
import type { Reporting } from '../../domain/types';
import type { Sale } from '../../domain/valuation';
import { pct, share, tone, type Format } from '../format';

/** A secondary line under a cell's main figure; nothing when empty. */
export const sub = (html: string, cls = '') => (html ? `<span class="sub-line ${cls}">${html}</span>` : '');

export const pill = (v: number | undefined, text: string) => `<span class="pill ${tone(v) || 'flat'}">${text}</span>`;

/** Weight as a figure over a thin meter (track is a lighter step of the same hue). */
export const weightCell = (w: number | undefined) =>
   w === undefined
      ? '—'
      : `${share(w)}<span class="meter" aria-hidden="true"><span style="width:${Math.min(Math.max(w, 0), 1) * 100}%"></span></span>`;

/** A set of sales' realized gain, or while amounts are hidden its return on the cost of the shares sold. */
export function realizedText(sales: Sale[], cur: Reporting, fmt: Format): string {
   const gain = sum(sales, (x) => x.gain);
   const basis = sum(sales, (x) => x.basis);

   return fmt.hidden ? pct(basis ? gain / basis : undefined) : fmt.signedMoney(gain, cur, 0);
}

/** Keep the label with each value when narrow screens stack the cells. The table header is the source. */
export function labelCells(section: HTMLElement): void {
   const labels = Array.from(section.querySelectorAll('th'), (th) => th.textContent.trim());

   for (const row of section.querySelectorAll<HTMLTableRowElement>('tbody tr')) {
      Array.from(row.cells).forEach((cell, index) => {
         cell.dataset.label = labels[index];
      });
   }
}

/** Browsers differ on whether a decimal keyboard can type a comma into a number input. */
export function readRate(input: HTMLInputElement): number | undefined {
   const text = input.value.trim().replace(',', '.');
   const rate = Number(text);

   if (!/^(?:\d+\.?\d*|\.\d+)$/.test(text) || !Number.isFinite(rate) || rate <= 0) {
      input.setCustomValidity('Enter a positive rate, for example 1.25 or 1,25.');
      input.reportValidity();

      return undefined;
   }

   input.setCustomValidity('');

   return rate;
}
