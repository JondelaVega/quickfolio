import { share, tone } from '../format';
import { labelCells, sub } from './common';
import type { RenderContext } from './context';

const EUR = 'EUR';

/**
 * What the portfolio has made after tax: each year's realized gains and dividends with the estimated
 * Spanish savings tax on them, and what selling everything today would leave. Always in EUR, the currency
 * the tax is worked out in. Shown only when a tax estimate is chosen and the whole portfolio is in view.
 */
export function renderTax(section: HTMLElement, { tax, fmt, state, focused }: RenderContext): void {
   if (state.view.tax && !focused && !tax) {
      section.hidden = false;
      section.textContent = 'Tax estimate unavailable. Check the trade dates in Transactions.';

      return;
   }

   section.hidden = !tax || tax.years.length + (tax.ifSoldToday.gains ? 1 : 0) === 0;

   if (!tax || section.hidden) {
      return;
   }

   const { money, signedMoney } = fmt;
   const thisYear = new Date().getFullYear();
   const amount = (v: number) => (v ? signedMoney(v, EUR) : '—');
   const rate = (taxed: number, base: number) => (base > 0 ? share(taxed / base) : '—');
   const movement = (v: number) => (Math.abs(v) < 0.005 ? '' : sub(`${v > 0 ? 'Deferred' : 'Released'} ${money(Math.abs(v), EUR)}`));
   const rows = [...tax.years].reverse().map(
      (y) => `
      <tr>
        <td><b>${y.year}</b>${y.year === thisYear ? ' <span class="muted">so far</span>' : ''}</td>
        <td class="${tone(y.gains)}">${amount(y.gains)}${movement(y.adjustment)}</td>
        <td class="${y.dividends ? '' : 'tax-empty'}">${amount(y.dividends)}</td>
        <td class="${y.carriedIn ? '' : 'tax-empty'}">${y.carriedIn ? money(y.carriedIn, EUR) : '—'}</td>
        <td>${money(y.tax, EUR)}${sub(y.paid === undefined ? 'est.' : `filed · est. ${money(y.estimate, EUR)}`)}</td>
        <td>${rate(y.tax, y.paid === undefined ? y.base : y.gains + y.dividends)}${sub(`Est. base ${money(y.base, EUR)}`)}</td>
        <td class="${tone(y.kept)}"><b>${signedMoney(y.kept, EUR)}</b></td>
      </tr>`,
   );
   const filedYears = tax.years.filter((y) => y.paid !== undefined).length;
   const filed = filedYears === 0 ? 'estimate' : `${filedYears} of ${tax.years.length} years as filed, the rest estimated`;
   const sold = tax.ifSoldToday;
   const takenOut = tax.total.kept - sold.kept;
   const tile = (label: string, v: number, note: string) =>
      `<div class="chip"><b>${label}</b> <span class="${tone(v)}">${signedMoney(v, EUR, 0)}</span> ` +
      `<span class="muted">${note}</span></div>`;
   const lossesLeft = tax.lossesLeft >= 0.005 ? ` Losses to carry forward: ${money(tax.lossesLeft, EUR)}.` : '';
   const pending = tax.deferred >= 0.005 ? ` Losses still deferred: ${money(tax.deferred, EUR)}.` : '';

   section.innerHTML = `
    <div class="card-header"><h2>After tax</h2><span class="muted">Spain, savings income (IRPF) · in EUR · ${filed}</span></div>
    <div class="chips tax-totals">
      ${tile('Made so far', takenOut, 'sales and dividends, after tax')}
      ${tile('If sold today', sold.kept, `unrealized ${signedMoney(sold.gains, EUR, 0)}, after tax`)}
      ${tile('Total', tax.total.kept, 'after tax')}
    </div>
    <div class="table-wrap">
      <table class="tax">
        <thead><tr>
          <th>Year</th>
          <th title="Realized gains less losses, FIFO, after fees, in EUR at each trade's rate">Sales</th>
          <th title="Gross, at the ECB rate of each ex-date">Dividends</th>
          <th title="Losses from earlier years set against this year's gains and dividends">Earlier losses</th>
          <th>Tax</th>
          <th title="Tax over what was taxed">Rate</th>
          <th title="Sales and dividends less tax">Kept</th>
        </tr></thead>
        <tbody>${rows.join('')}
          <tr class="tax-sell">
            <td><b>Sell all today</b></td>
            <td class="${tone(sold.gains)}">${amount(sold.gains)}${movement(-tax.deferred)}</td>
            <td class="tax-empty">—</td><td class="tax-empty">—</td>
            <td>${signedMoney(sold.tax, EUR)}</td>
            <td>${sold.gains > 0 ? share(sold.tax / sold.gains) : '—'}</td>
            <td class="${tone(sold.kept)}"><b>${signedMoney(sold.kept, EUR)}</b></td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="hint">
      Estimate for Spain's common tax regime. We assume each symbol represents one class of eligible listed shares.
      Buying within two months before or after a loss can defer it until the replacement shares are sold.
      Later trades can change past estimates.${pending}${lossesLeft}
    </p>
    <p class="hint">
      Only this portfolio counts. We use annual savings rates and gross dividends before withholding.
      Losses offset gains, then up to 25% of dividends since 2018 (less in earlier years). Unused losses carry forward for four years.
    </p>`;

   labelCells(section);
}
