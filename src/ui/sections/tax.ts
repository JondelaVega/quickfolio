import { dividendsMissingRate } from '../../app/view';
import { esc } from '../dom';
import { share, tone } from '../format';
import { labelCells, sub } from './common';
import type { RenderContext } from './context';

const EUR = 'EUR';

/**
 * What the portfolio has made after tax: each year's realized gains and dividends with the estimated
 * Spanish savings tax on them, and what selling everything today would leave. Always in EUR, the currency
 * the tax is worked out in. Shown only when a tax estimate is chosen and the whole portfolio is in view.
 */
export function renderTax(section: HTMLElement, { tax, fmt, state, focused, full, repurchaseMoves }: RenderContext): void {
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
   const breakdown = allocation(repurchaseMoves, full.sales, fmt);
   const thisYear = new Date().getFullYear();
   const amount = (v: number) => (v ? signedMoney(v, EUR) : '—');
   const rate = (taxed: number, base: number) => (base > 0 ? share(taxed / base) : '—');
   const movement = (v: number) => (Math.abs(v) < 0.005 ? '' : sub(`${v > 0 ? 'Deferred' : 'Released'} ${money(Math.abs(v), EUR)}`));
   const rows = [...tax.years].reverse().map(
      (y) => `
      <tr>
        <td><b>${y.year}</b>${y.year === thisYear ? ' <span class="muted">so far</span>' : ''}</td>
        <td class="${tone(y.gains)}">${amount(y.gains)}${movement((breakdown.changes.get(y.year) ?? 0) / 100)}</td>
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
      Each replacement share takes a deferred loss once, in sale-date order. A later sale of those shares
      releases the oldest assigned shares first. Other splits of a chain of partial sales are possible; this is the one used.
      Later trades can change past estimates.${pending}${lossesLeft}
    </p>
    ${breakdown.html}
    ${rateGaps(full.holdings, state, fmt)}
    <p class="hint">
      Only this portfolio counts. We use annual savings rates and gross dividends before withholding.
      Losses offset gains, then up to 25% of dividends since 2018 (less in earlier years). Unused losses carry forward for four years.
    </p>`;

   labelCells(section);
}

/** Round the running balance, so cents assigned to purchases add up to each sale and sales to each year.
 * Only the display uses these cents. The tax calculation keeps full precision. */
function allocation(moves: RenderContext['repurchaseMoves'], sales: RenderContext['full']['sales'], fmt: RenderContext['fmt']) {
   const changes = new Map<number, number>();
   const counts = new Map<string, number>();
   const ordinal = new Map<string, number>();

   for (const { trade } of sales) {
      const key = `${trade.date}:${trade.symbol}`;
      const number = (counts.get(key) ?? 0) + 1;

      counts.set(key, number);
      ordinal.set(trade.id, number);
   }

   let balance = 0;
   const add = (amount: number) => {
      const before = Math.round(balance * 100);

      balance += amount;

      return Math.round(balance * 100) - before;
   };
   const rows = [...(moves ?? [])]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((m) => {
         const year = Number(m.date.slice(0, 4));
         const released = Math.abs(add(-m.released));
         let deferred = 0;
         const assigned = m.assigned.map((a) => {
            const cents = add(a.amount);

            deferred += cents;

            return `${fmt.qty(a.shares)} from ${esc(a.buyDate)} (${fmt.money(cents / 100, EUR)})`;
         });
         const parts = [
            m.deferred > 0 ? `deferred ${fmt.money(deferred / 100, EUR)}` : '',
            m.released > 0 ? `released ${fmt.money(released / 100, EUR)}` : '',
            assigned.join(', '),
         ].filter(Boolean);
         const sameDay = (counts.get(`${m.date}:${m.symbol}`) ?? 0) > 1;
         const label = sameDay ? ` · sale ${ordinal.get(m.saleId)}` : '';

         changes.set(year, (changes.get(year) ?? 0) + deferred - released);

         return `<div class="rate-gap"><span>${esc(m.date)} · <b>${esc(m.symbol)}</b>${label}</span>
            <span>${parts.join(' · ')}</span></div>`;
      })
      .join('');
   const html = rows
      ? `<p class="hint">Loss assigned on each sale, rounded on the running balance.
      Same-day sales follow the order in Transactions.</p>${rows}`
      : '';

   return { html, changes };
}

/** Dividends whose ex-date has no ECB rate loaded, so the estimate still uses today's rate. */
function rateGaps(holdings: RenderContext['full']['holdings'], state: RenderContext['state'], fmt: RenderContext['fmt']): string {
   const missing = dividendsMissingRate(holdings, state.market.fxHistory ?? {}, state.market.fx, state.portfolio.dayRates);

   const saved = Object.entries(state.portfolio.dayRates ?? {});

   if (!missing.length && !saved.length) {
      return '';
   }

   const editor = (key: string, label: string, value?: number) => {
      const clear =
         value === undefined
            ? ''
            : `<button type="button" class="btn btn-sm" data-clear-day-rate="${esc(key)}">Use automatic rate</button>`;

      return `<div class="rate-gap">
         <span>${label}</span>
         <label>EUR per 1 ${esc(key.slice(11))}
           <input data-day-rate="${esc(key)}" type="text" inputmode="decimal" value="${value ?? ''}" />
         </label>
         <button type="button" class="btn btn-sm" data-set-day-rate="${esc(key)}">Set day rate</button>${clear}
      </div>`;
   };
   const rows = missing
      .map((d) =>
         editor(
            `${d.date}:${d.currency}`,
            `${esc(d.date)} · <b>${esc(d.symbol)}</b> · ${fmt.money(d.amountLocal, d.currency)} · today's rate`,
         ),
      )
      .join('');
   const overrides = saved.map(([key, value]) => editor(key, esc(key.slice(0, 10)), value)).join('');

   return (
      (rows ? `<p class="hint">These dividends use today's rate until the ECB history loads or you set a day rate.</p>${rows}` : '') +
      (overrides
         ? `<p class="hint">Your rates apply to all dividends in that currency on that date, even after ECB rates load.</p>
         ${overrides}`
         : '')
   );
}
