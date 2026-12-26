// The app as a whole, in a simulated browser: what the page shows and does, from startup through the
// controls, with prices from a fake market. Calculations are tested next to their code; these tests
// check the wiring between the sections, the forms, the store and browser storage.
import { afterEach, describe, expect, it } from 'vitest';
import type { Trade } from './domain/types';
import { lot } from './test/fixtures';
import { KEYS } from './persistence/storage';
import { closePage, openPage, type Page, type PageOptions } from './test/page';

/** Friday 6 November 2026, 19:40 UTC: US markets open, European ones closed for the day. */
const NOW = Date.parse('2026-11-06T19:40:00Z');
const TODAY = '2026-11-06';

// Purchases in the original "lots" format, so every start also migrates them. The AAPL lot predates its 4:1 split.
const LOTS = [
   {
      id: 'a1',
      symbol: 'AAPL',
      date: '2019-06-03',
      quantity: 10,
      currency: 'USD',
      cost: 1733,
      fees: 5,
      feeCurrency: 'USD',
      fxRate: 1,
      feeFxRate: 1,
   },
   {
      id: 'a2',
      symbol: 'AAPL',
      date: '2023-02-14',
      quantity: 15,
      currency: 'USD',
      cost: 2296,
      fees: 4.5,
      feeCurrency: 'EUR',
      fxRate: 1,
      feeFxRate: 1.0723,
   },
   {
      id: 'm1',
      symbol: 'MSFT',
      date: '2021-03-15',
      quantity: 8,
      currency: 'USD',
      cost: 1878,
      fees: 4.5,
      feeCurrency: 'EUR',
      fxRate: 1,
      feeFxRate: 1.1925,
   },
   {
      id: 'n1',
      symbol: 'NOKIA.HE',
      date: '2022-05-10',
      quantity: 500,
      currency: 'EUR',
      cost: 2425,
      fees: 9,
      feeCurrency: 'EUR',
      fxRate: 1.0548,
      feeFxRate: 1.0548,
   },
   {
      id: 's1',
      symbol: 'ASML.AS',
      date: '2024-09-02',
      quantity: 3,
      currency: 'EUR',
      cost: 2370,
      fees: 10,
      feeCurrency: 'EUR',
      fxRate: 1.1065,
      feeFxRate: 1.1065,
   },
];
// Sales in the current format: part of AAPL, settled in EUR, and all of MSFT.
const SALES = [
   {
      id: 'x1',
      side: 'sell',
      symbol: 'AAPL',
      date: '2024-07-15',
      quantity: 20,
      currency: 'USD',
      unitPrice: 230,
      gross: 4600,
      settled: 4210,
      settledIn: 'EUR',
      fees: 4.5,
      feeCurrency: 'EUR',
      fxRate: 1,
      feeFxRate: 1.0926,
      eurUsd: 4600 / 4210,
   },
   {
      id: 'x2',
      side: 'sell',
      symbol: 'MSFT',
      date: '2025-02-10',
      quantity: 8,
      currency: 'USD',
      unitPrice: 410,
      gross: 3280,
      settled: 3280,
      settledIn: 'USD',
      fees: 4.5,
      feeCurrency: 'USD',
      fxRate: 1,
      feeFxRate: 1,
      eurUsd: 1.0316,
   },
];
const SAMPLE = JSON.stringify({ trades: [...LOTS, ...SALES], cash: { EUR: 4000 } });

const open = (options: Partial<PageOptions> = {}) =>
   openPage(() => import('./main'), { now: NOW, storage: { [KEYS.portfolio]: SAMPLE }, ...options });

/** Opens the page again on what the last one left in storage, as a reload would. */
const reload = (page: Page, options: Partial<PageOptions> = {}) => open({ storage: stored(page), ...options });

const stored = (page: Page): Record<string, string> =>
   Object.fromEntries(
      Array.from({ length: page.storage.length }, (_, i) => page.storage.key(i)!).map((k) => [k, page.storage.getItem(k)!]),
   );
const storedPortfolio = (page: Page) =>
   JSON.parse(page.storage.getItem(KEYS.portfolio)!) as {
      trades: Pick<Trade, 'id' | 'quantity' | 'settled' | 'eurUsd'>[];
      cash: Record<string, number>;
      taxPaid?: Record<string, number>;
      dayRates?: Record<string, number>;
   };

/** Each holding as [symbol, shares], in table order; cash is left out. */
const holdings = (page: Page) =>
   page
      .$$<HTMLTableRowElement>('#holdings tbody tr:not(.cash)')
      .map((row) => [row.querySelector('.sym-link, .sym b')!.textContent, row.cells[1]!.firstChild!.textContent]);

const warnings = (page: Page) => page.$$('#summary .banner').map((b) => b.textContent.replace(/\s+/g, ' ').trim());

/** Rendering went wrong somewhere if any of these reach the page. */
function expectSoundMarkup(page: Page): void {
   const markup = page.$('body').innerHTML;

   for (const bad of ['NaN', 'undefined', 'Infinity', '[object']) {
      expect(markup, bad).not.toContain(bad);
   }
}

/**
 * Visible text and tooltips that still show an amount of money. Per-share figures are meant to stay, as
 * they say nothing about the portfolio's size: the holdings' price and average cost columns, the trades'
 * unit price, and a single stock's "N shares at <price>".
 */
function visibleAmounts(page: Page): string[] {
   const amount = /[$€£]\s?\d|(?<!per )\b\d[\d,.]*\s?(USD|EUR|GBP)\b/;
   const perShare = '#holdings td:nth-child(3), #holdings td:nth-child(4), #lots td:nth-child(5)';
   const shown = (el: Element) => !el.closest(`[hidden], details:not([open]) > :not(summary), ${perShare}`);
   const found: string[] = [];
   const walk = document.createTreeWalker(page.$('main'), NodeFilter.SHOW_TEXT);

   for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const el = node.parentElement!;
      const sharePrice = /\bshares at $/.test(el.previousSibling?.textContent ?? '');

      if (shown(el) && !sharePrice && amount.test(node.textContent ?? '')) {
         found.push(`${el.closest('section, details')?.id}: ${node.textContent!.trim()}`);
      }
   }

   for (const el of page.$$('main [title]')) {
      if (shown(el) && amount.test(el.title)) {
         found.push(`title: ${el.title}`);
      }
   }

   return found;
}

afterEach(closePage);

describe('the dashboard', () => {
   it('values the stored portfolio, migrating its old format and recording the day', async () => {
      const page = await open();

      // AAPL's first lot is counted in today's shares, after its 4:1 split; MSFT is sold out.
      expect(holdings(page)).toEqual([
         ['AAPL', '35'],
         ['NOKIA.HE', '500'],
         ['ASML.AS', '3'],
      ]);
      expect(page.text('#summary .tile-hero')).toContain('Portfolio value $19,970.04');
      expect(page.text('#holdings tr.cash')).toContain('€4,000.00');
      expect(page.text('#realized')).toContain('MSFT');
      expect(page.text('#status')).toContain(`FX ${TODAY}`);
      expect(page.market.requests.every((url) => url.startsWith('/api/yahoo/') || url.startsWith('/api/fx/'))).toBe(true);

      const saved = JSON.parse(page.storage.getItem(KEYS.portfolio)!) as { lots?: unknown; trades: unknown[] };

      expect(saved.lots).toBeUndefined();
      expect(saved.trades).toHaveLength(7);
      const snapshots = JSON.parse(page.storage.getItem(KEYS.snapshots)!) as { date: string }[];

      expect(snapshots.map((s) => s.date)).toEqual([TODAY]);
      expectSoundMarkup(page);
   });

   it('switches the reporting currency and remembers it', async () => {
      const page = await open();

      await page.click('[data-reporting="EUR"]');

      expect(page.text('#summary .tile-hero')).toMatch(/Portfolio value €[\d,.]+ ≈ \$19,970\.04/);
      expect(page.storage.getItem(KEYS.reporting)).toBe('EUR');
      const again = await reload(page);

      expect(again.text('#summary .tile-hero')).toContain('Portfolio value €');
   });

   it('draws every range of the performance chart', async () => {
      const page = await open();

      for (const range of ['1D', '1W', '1M', '1Y', '5Y', 'All']) {
         await page.click(page.$$('#trend .segmented button').find((b) => b.textContent === range)!);
         expect(page.$('#trend [aria-pressed="true"]').textContent).toBe(range);
         expect(page.$$('#trend svg path').length, range).toBeGreaterThan(0);
         expectSoundMarkup(page);
      }

      expect(page.storage.getItem(KEYS.range)).toBe('All');
   });

   it('narrows to one stock from its symbol, and back', async () => {
      const page = await open();

      await page.click('#holdings [data-focus="AAPL"]');

      expect(holdings(page)).toEqual([['AAPL', '35']]);
      expect(page.$('#viewbar').hidden).toBe(false);
      expect(page.$$('#holdings tr.cash')).toEqual([]);
      expect(page.storage.getItem(KEYS.focus)).toBe('AAPL');
      expectSoundMarkup(page);

      await page.click('#viewbar [data-focus=""]');
      expect(holdings(page).map(([symbol]) => symbol)).toEqual(['AAPL', 'NOKIA.HE', 'ASML.AS']);
      expect(page.storage.getItem(KEYS.focus)).toBeNull();
   });

   it('keeps the last known price of a symbol whose refresh failed, and says so', async () => {
      const first = await open();
      const page = await reload(first, { market: (m) => m.fail('NOKIA.HE') });

      expect(warnings(page).join()).toContain('Refresh failed for NOKIA.HE; showing last known price.');
      expect(page.text('#holdings')).toContain('€5.60');
   });

   it('starts empty, keeping the stored data aside, when it cannot be read', async () => {
      const page = await open({ storage: { [KEYS.portfolio]: '{"trades": "corrupted"}' } });

      expect(warnings(page).join()).toContain('Your saved trades could not be read');
      expect(holdings(page)).toEqual([]);
      expect(page.storage.getItem(KEYS.unreadablePortfolio)).toContain('corrupted');
   });
});

describe('hiding amounts', () => {
   it('leaves no amount of money anywhere, in every view, while percentages stay', async () => {
      const page = await open();

      await page.click('#hide-amounts');
      expect(document.documentElement.hasAttribute('data-amounts-hidden')).toBe(true);
      expect(page.storage.getItem(KEYS.hideAmounts)).toBe('1');

      for (const range of ['1D', '1Y', 'All']) {
         await page.click(page.$$('#trend .segmented button').find((b) => b.textContent === range)!);
         expect(visibleAmounts(page), range).toEqual([]);
      }

      expect(page.text('#summary')).toMatch(/[+-]\d+\.\d+%/);
      // Share counts reveal the size too, though they aren't money.
      expect(holdings(page).map(([, shares]) => shares)).toEqual(['•••', '•••', '•••']);

      // The after-tax card shows only rates.
      await page.click('[data-tax-choice="ES"]');
      expect(page.$('#tax').hidden).toBe(false);
      expect(visibleAmounts(page)).toEqual([]);
      expect(page.text('#tax')).toMatch(/\d+\.\d%/);

      await page.click('#holdings [data-focus="NOKIA.HE"]');
      expect(visibleAmounts(page)).toEqual([]);

      // The trade form's preview of a sale.
      await page.click('[data-side="sell"]');
      await page.fill('#lot-form', {
         symbol: 'NOKIA.HE',
         date: '2026-11-02',
         quantity: '200',
         unitPrice: '5.10',
         fees: '9',
      });
      expect(page.text('#lot-preview')).toContain('realized');
      expect(visibleAmounts(page)).toEqual([]);
   });
});

describe('the display menu', () => {
   it('applies and remembers a theme and a layout', async () => {
      const page = await open();

      await page.click('[data-theme-choice="zen"]');
      await page.click('[data-layout-choice="cards"]');

      expect(document.documentElement.dataset.theme).toBe('zen');
      expect(document.documentElement.dataset.layout).toBe('cards');
      expect(page.$('[data-theme-choice="zen"]').getAttribute('aria-pressed')).toBe('true');
      expect([page.storage.getItem(KEYS.theme), page.storage.getItem(KEYS.layout)]).toEqual(['zen', 'cards']);

      await reload(page);
      expect(document.documentElement.dataset.theme).toBe('zen');
   });

   it('closes on Escape and on a click outside it', async () => {
      const page = await open();
      const menu = page.$<HTMLDetailsElement>('#display');

      menu.open = true;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(menu.open).toBe(false);

      menu.open = true;
      await page.click('#summary');
      expect(menu.open).toBe(false);
   });
});

describe('the tax estimate', () => {
   it.each(['2024-13-01', '2024-02-31'])('keeps the ledger accessible when a sale has the impossible date %s', async (date) => {
      const buy = lot({ symbol: 'NOKIA.HE', quantity: 10, gross: 100, currency: 'EUR', fxRate: 1.1, date: '2024-01-01' });
      const trades = [buy, { ...buy, side: 'sell', date, settled: 60, gross: 60, unitPrice: 6, id: 'exit' }];
      const page = await open({ storage: { [KEYS.portfolio]: JSON.stringify({ trades, cash: {} }), [KEYS.tax]: 'ES' } });

      expect(page.text('#tax')).toContain('Check the trade dates');
      expect(page.text('#lots')).toContain(date);
   });

   it("marks a trade and a dividend that still use today's rate, and keeps a day rate typed there", async () => {
      const buy = lot({ symbol: 'AAPL', quantity: 10, gross: 1000, date: '2024-01-03', currency: 'USD' });
      const page = await open({
         storage: { [KEYS.portfolio]: JSON.stringify({ trades: [buy], cash: {} }), [KEYS.tax]: 'ES' },
         market: (market) => market.failFxHistory(),
      });

      expect(page.text('#lots')).toContain("today's rate");
      expect(page.text('#tax')).toContain("today's rate");

      const tradeRate = page.$<HTMLInputElement>('[data-rate-trade]');

      tradeRate.value = '1.25';
      await page.click('[data-set-rate]');
      expect(storedPortfolio(page).trades[0]!.eurUsd).toBe(1.25);
      expect(page.text('#lots')).not.toContain("today's rate");

      expect(page.$$('[data-day-rate]').length).toBeGreaterThan(0);

      const count = page.$$('[data-day-rate]').length;

      for (let i = 0; i < count; i++) {
         const day = page.$<HTMLInputElement>('[data-day-rate][value=""]');
         const button = day.closest('.rate-gap')!.querySelector('button')!;

         day.value = '0.8';
         await page.click(button);
      }

      const saved = JSON.parse(page.storage.getItem(KEYS.portfolio)!) as { dayRates: Record<string, number> };

      expect(Object.values(saved.dayRates)).toContain(0.8);
      expect(page.text('#tax')).not.toContain("today's rate");
   });

   it('accepts comma rates, allows corrections and restores automatic rates on request', async () => {
      const buy = lot({ symbol: 'AAPL', quantity: 10, gross: 1000, date: '2024-01-03' });
      const page = await open({
         storage: { [KEYS.portfolio]: JSON.stringify({ trades: [buy], cash: {} }), [KEYS.tax]: 'ES' },
         market: (market) => market.failFxHistory(),
      });
      const key = page.$<HTMLInputElement>('[data-day-rate]').dataset.dayRate!;
      const enter = async (target: Page, selector: string, button: string, value: string) => {
         target.$<HTMLInputElement>(selector).value = value;
         await target.click(button);
      };

      await enter(page, '[data-rate-trade]', '[data-set-rate]', '1,20');
      expect(storedPortfolio(page).trades[0]!.eurUsd).toBe(1.2);
      await enter(page, '[data-rate-trade]', '[data-set-rate]', '1.25');
      await enter(page, '[data-day-rate]', '[data-set-day-rate]', '0,7');
      await enter(page, `[data-day-rate="${key}"]`, `[data-set-day-rate="${key}"]`, '0,8');
      expect(storedPortfolio(page).dayRates).toEqual({ [key]: 0.8 });
      await page.click('[data-edit]');
      await page.fill('#lot-form', { fees: '3' });
      await page.submit('#lot-form');
      expect(storedPortfolio(page).trades[0]!.eurUsd).toBe(1.25);

      const next = await reload(page);

      expect(storedPortfolio(next).trades[0]!.eurUsd).toBe(1.25);
      expect(storedPortfolio(next).dayRates).toEqual({ [key]: 0.8 });
      expect(next.text('#tax')).toContain('EUR per 1 USD');
      expect(next.text('#lots')).toContain('USD per 1 EUR');
      await next.click('[data-clear-rate]');
      expect(storedPortfolio(next).trades[0]!.eurUsd).not.toBe(1.25);
      await next.click('[data-clear-day-rate]');
      expect(storedPortfolio(next).dayRates).toBeUndefined();
      expect(next.storage.getItem(KEYS.dayRates)).toBeNull();
      expect(next.text('#tax')).not.toContain("today's rate");
   });

   it('reconciles fractional cents on two sales of the same symbol on the same day', async () => {
      const row = (id: string, date: string, quantity: number, gross: number) =>
         lot({
            id,
            date,
            symbol: 'NOKIA.HE',
            currency: 'EUR',
            fxRate: 1.1,
            quantity: Math.abs(quantity),
            side: quantity < 0 ? 'sell' : 'buy',
            gross,
         });
      // Each share cost 31/3. Two losses of 1/3 round to 0.67 together, not 0.66.
      const trades = [
         row('opening', '2024-01-02', 3, 31),
         row('first', '2024-09-10', -1, 10),
         row('second', '2024-09-10', -1, 10),
         row('replacement', '2024-09-20', 2, 20),
      ];
      const page = await open({ storage: { [KEYS.portfolio]: JSON.stringify({ trades, cash: {} }), [KEYS.tax]: 'ES' } });

      expect(page.text('#tax')).toContain('Deferred €0.67');
      const rows = page.$$('#tax .rate-gap').map((r) => r.textContent);

      expect(rows).toHaveLength(2);
      expect(rows[0]).toContain('deferred €0.33');
      expect(rows[1]).toContain('deferred €0.34');
      expect(rows[1]).toContain('2024-09-20 (€0.34)');
      expect(rows[0]).toContain('sale 1');
      expect(rows[1]).toContain('sale 2');
   });

   it('labels the estimate, separates deferred losses and masks them with the rest of the portfolio', async () => {
      const buy = lot({ symbol: 'NOKIA.HE', quantity: 10, gross: 100, currency: 'EUR', fxRate: 1.1, date: '2024-02-01' });
      const trades = [
         buy,
         { ...buy, side: 'sell', date: '2024-12-20', settled: 60, gross: 60, unitPrice: 6, id: 'exit' },
         { ...buy, date: '2025-01-10', id: 'back' },
      ];
      const page = await open({ storage: { [KEYS.portfolio]: JSON.stringify({ trades, cash: {} }), [KEYS.tax]: 'ES' } });

      expect(page.text('#tax')).toContain('Estimate for Spain');
      expect(page.text('#tax')).toContain('Deferred €40.00');
      // The loss is deferred, leaving the fake market's €0.30 dividend taxable.
      expect(page.text('#tax')).toContain('Est. base €0.30');
      expect(page.text('#tax')).toContain('Losses still deferred: €40.00');
      expect(page.text('#tax')).toContain('Each replacement share takes a deferred loss once, in sale-date order');
      expect(page.text('#tax')).toContain('deferred €40.00');
      await page.click('#hide-amounts');
      expect(page.text('#tax')).not.toContain('40.00');
   });

   it('keeps the column names beside values when the tables stack on a phone', async () => {
      const page = await open({ storage: { [KEYS.portfolio]: SAMPLE, [KEYS.tax]: 'ES' } });

      for (const id of ['holdings', 'realized', 'lots', 'tax']) {
         const headings = page.$$(`#${id} th`).map((th) => th.textContent.trim());

         expect(headings.length).toBeGreaterThan(1);

         for (const row of page.$$(`#${id} tbody tr`)) {
            expect(Array.from(row.querySelectorAll('td'), (cell) => cell.dataset.label)).toEqual(headings);
         }
      }
   });

   it('is off until chosen, then shows each year after Spanish tax and remembers the choice', async () => {
      const page = await open();

      expect(page.$('#tax').hidden).toBe(true);
      await page.click('[data-tax-choice="ES"]');

      expect(page.$('[data-tax-choice="ES"]').getAttribute('aria-pressed')).toBe('true');
      expect(page.storage.getItem(KEYS.tax)).toBe('ES');
      const rows = page.$$('#tax tbody tr').map((row) => row.querySelector('td')!.textContent.trim());

      // The sample sold AAPL in 2024 and MSFT in 2025; selling what is left closes the table.
      expect(rows).toEqual(expect.arrayContaining(['2024', '2025']));
      expect(rows.at(-1)).toBe('Sell all today');
      expect(page.text('#tax')).toMatch(/Total [+-]€[\d,]+ after tax/);
      expectSoundMarkup(page);

      const again = await reload(page);

      expect(again.$('#tax').hidden).toBe(false);
   });

   it('is in EUR whatever the reporting currency, and hidden for a single stock', async () => {
      const page = await open({ storage: { [KEYS.portfolio]: SAMPLE, [KEYS.tax]: 'ES', [KEYS.reporting]: 'USD' } });

      expect(page.text('#tax')).toContain('in EUR · estimate');
      expect(page.text('#tax')).not.toContain('$');

      await page.click('#holdings [data-focus="AAPL"]');
      expect(page.$('#tax').hidden).toBe(true);
   });

   it('takes the tax paid as filed for a year, keeps it in the export, and removes it again', async () => {
      const page = await open({ storage: { [KEYS.portfolio]: SAMPLE, [KEYS.tax]: 'ES' } });
      const row2024 = () => page.$$('#tax tbody tr').find((r) => r.querySelector('td')!.textContent.trim() === '2024')!;

      expect(page.$('#tax-form').hidden).toBe(false);
      expect(row2024().textContent).toContain('est.');

      await page.fill('#tax-form', { year: '2024', taxPaid: '123.45' });
      await page.submit('#tax-form');

      expect(row2024().textContent).toContain('€123.45');
      expect(row2024().textContent).toContain('filed');
      expect(storedPortfolio(page).taxPaid).toEqual({ 2024: 123.45 });

      await page.click('#export');
      expect(JSON.parse(page.downloads[0]!.text)).toMatchObject({ version: 4, taxPaid: { 2024: 123.45 } });

      await page.fill('#tax-form', { year: '2024', taxPaid: '' });
      await page.submit('#tax-form');
      expect(row2024().textContent).toContain('est.');
      expect(storedPortfolio(page)).not.toHaveProperty('taxPaid');
   });

   it('goes away when switched off', async () => {
      const page = await open({ storage: { [KEYS.portfolio]: SAMPLE, [KEYS.tax]: 'ES' } });

      await page.click('[data-tax-choice=""]');
      expect(page.$('#tax').hidden).toBe(true);
      expect(page.storage.getItem(KEYS.tax)).toBeNull();
   });
});

describe('recording trades', () => {
   it('preserves trades saved in another tab and warns instead of replacing them', async () => {
      const page = await open();
      const newer = JSON.stringify({ trades: [...LOTS, ...SALES, { ...LOTS[0], id: 'other' }], cash: {} });

      page.storage.setItem(KEYS.portfolio, newer);
      await page.click('[data-delete="s1"]');
      expect(page.storage.getItem(KEYS.portfolio)).toBe(newer);
      expect(warnings(page).join()).toContain('another tab');
   });

   it('ignores a second submit while preparing a trade', async () => {
      const page = await open();

      await page.fill('#lot-form', { symbol: 'NOKIA.HE', date: '2026-11-02', quantity: '2', unitPrice: '5.10' });
      const first = page.submit('#lot-form');
      const button = page.$<HTMLButtonElement>('#lot-submit');

      expect(button.disabled).toBe(true);
      await Promise.all([first, page.submit('#lot-form')]);
      expect(storedPortfolio(page).trades).toHaveLength(8);
      expect(button.disabled).toBe(false);
   });

   it('records a sale, previewing the gain against the purchase it is matched with', async () => {
      const page = await open();

      await page.click('[data-side="sell"]');
      await page.fill('#lot-form', {
         symbol: 'NOKIA.HE',
         date: '2026-11-02',
         quantity: '200',
         unitPrice: '5.10',
         fees: '9',
      });

      expect(page.text('#lot-status')).toContain('you hold 500 today');
      expect(page.$<HTMLInputElement>('[name="settled"]').value).toBe('1020.00');
      expect(page.text('#lot-preview')).toMatch(
         /Proceeds €1,020\.00 .* realized [+-]\$[\d,.]+ \([+-][\d.]+%\) against the purchase of 2022-05-10/,
      );

      await page.submit('#lot-form');
      expect(holdings(page)).toContainEqual(['NOKIA.HE', '300']);
      expect(storedPortfolio(page).trades).toHaveLength(8);
      expect(page.text('#lot-form-title')).toBe('Add sale');
      expectSoundMarkup(page);
   });

   it('refuses a sale of more shares than were held', async () => {
      const page = await open();

      await page.click('[data-side="sell"]');
      await page.fill('#lot-form', { symbol: 'NOKIA.HE', date: '2026-11-02', quantity: '600', unitPrice: '5.10' });
      await page.submit('#lot-form');

      expect(page.$<HTMLButtonElement>('#lot-submit').disabled).toBe(false);
      expect(page.text('#lot-status')).toBe('On 2026-11-02 you held only 500 NOKIA.HE shares.');
      expect(page.$('#lot-status').classList.contains('error')).toBe(true);
      expect(storedPortfolio(page).trades).toHaveLength(7);
   });

   it('records a purchase of a new stock quoted in pence, then fetches its history', async () => {
      const page = await open();

      await page.fill('#lot-form', {
         symbol: 'VOD.L',
         date: '2026-10-01',
         quantity: '1000',
         unitPrice: '0.70',
         settledIn: 'GBP',
      });
      expect(page.text('#lot-status')).toBe('Vodafone Group Plc · trades in GBP');
      await page.submit('#lot-form');

      expect(holdings(page)).toContainEqual(['VOD.L', '1,000']);
      expect(page.text('#holdings')).toContain('£0.72');
      expect(page.market.requests.some((url) => url.includes('quotes=GBP'))).toBe(true);
      expectSoundMarkup(page);
   });

   it('records a purchase from a total that includes the fees, storing it before fees', async () => {
      const page = await open();

      await page.click('[name="settledInclFees"]');
      expect(page.text('#settled-label')).toBe('Total paid, incl. fees');

      // As a settlement note prints it: 10 × $200 plus $24 fees, €1,735.00 in all.
      await page.fill('#lot-form', {
         symbol: 'AAPL',
         date: '2026-11-02',
         quantity: '10',
         unitPrice: '200',
         settledIn: 'EUR',
         settled: '1735',
         fees: '24',
         feeCurrency: 'USD',
      });
      expect(page.text('#lot-preview')).toContain('€1,714.43 before fees');

      await page.submit('#lot-form');
      const saved = storedPortfolio(page).trades.at(-1)!;

      expect(saved.settled).toBeCloseTo((1735 * 2000) / 2024, 6);
      expect(saved.eurUsd).toBeCloseTo(2024 / 1735, 6);
      expect(page.$<HTMLInputElement>('[name="settledInclFees"]').checked).toBe(false);
      expect(page.text('#settled-label')).toBe('Total paid, excl. fees');
   });

   it('refuses fees larger than an all-in total', async () => {
      const page = await open();

      await page.click('[name="settledInclFees"]');
      await page.fill('#lot-form', {
         symbol: 'AAPL',
         date: '2026-11-02',
         quantity: '1',
         unitPrice: '200',
         settledIn: 'EUR',
         settled: '10',
         fees: '10',
         feeCurrency: 'EUR',
      });
      await page.submit('#lot-form');

      expect(page.text('#lot-status')).toBe('The fees are more than the total paid.');
      expect(storedPortfolio(page).trades).toHaveLength(7);
   });

   it('rejects a symbol that does not exist', async () => {
      const page = await open();

      await page.fill('#lot-form', { symbol: 'NOPE' });
      expect(page.text('#lot-status')).toBe('NOPE: No data found, symbol may be delisted');
   });

   it('edits a trade in place', async () => {
      const page = await open();

      await page.click('[data-edit="x1"]');
      expect(page.text('#lot-form-title')).toBe('Edit AAPL sale of 2024-07-15');
      expect(page.$<HTMLDetailsElement>('#manage').open).toBe(true);

      await page.fill('#lot-form', { quantity: '10', settled: '2105' });
      await page.submit('#lot-form');
      expect(holdings(page)).toContainEqual(['AAPL', '45']);
      expect(storedPortfolio(page).trades.find((t) => t.id === 'x1')?.quantity).toBe(10);
   });

   it.each([
      ['buy', 'USD', 'AAPL', 102, 98, 122],
      ['sell', 'USD', 'AAPL', 98, 102, 118],
      ['buy', 'EUR', 'NOKIA.HE', 102, 98, 122],
      ['sell', 'EUR', 'NOKIA.HE', 98, 102, 118],
   ] as const)('converts the latest total and fees on a %s in %s', async (side, currency, symbol, total, changed, revised) => {
      const fxRate = currency === 'USD' ? 1 : 1.25;
      const buy = lot({ id: 'buy', symbol, currency, fxRate, quantity: 10, gross: 100, fees: 2, eurUsd: 1.25 });
      const trades = [buy, { ...buy, side: 'sell', id: 'sell', date: '2026-03-03' }];
      const page = await open({ storage: { [KEYS.portfolio]: JSON.stringify({ trades, cash: {} }) } });
      const toggle = () => page.click('[name="settledInclFees"]');
      const value = () => Number(page.$<HTMLInputElement>('[name="settled"]').value);

      await page.click('[data-edit="' + side + '"]');
      await toggle();
      expect(value()).toBe(total);
      await page.fill('#lot-form', { fees: '4' });
      await toggle();
      expect(value()).toBe(changed);
      await page.fill('#lot-form', { settled: '120', fees: '2' });
      await toggle();
      expect(value()).toBe(revised);
      await toggle();
      expect(value()).toBe(120);

      for (const fees of ['', '0']) {
         await page.fill('#lot-form', { fees });
         await toggle();
         await toggle();
         expect(value()).toBe(120);
      }

      await page.submit('#lot-form');
      expect(storedPortfolio(page).trades.find((t) => t.id === side)?.settled).toBe(120);
   });

   it('keeps the original rate and every amount on an unchanged edit', async () => {
      const buy = lot({ symbol: 'AAPL', quantity: 3, gross: 100, fees: 2, eurUsd: 1.25 });
      const page = await open({ storage: { [KEYS.portfolio]: JSON.stringify({ trades: [buy], cash: {} }) } });

      await page.click('[data-edit]');
      await page.submit('#lot-form');
      expect(page.$<HTMLElement>('#lot-cancel').hidden).toBe(true);
      expect(storedPortfolio(page).trades[0]).toEqual(buy);
   });

   it('converts an edited total when the fees box is ticked, and puts it back when unticked', async () => {
      const settled = 1194.7603833865812;
      const trade = {
         id: 'fee1',
         side: 'buy',
         symbol: 'AAPL',
         date: '2026-11-02',
         quantity: 7,
         currency: 'USD',
         unitPrice: 200,
         gross: 1400,
         settled,
         settledIn: 'EUR',
         fees: 24.15,
         feeCurrency: 'USD',
         fxRate: 1,
         feeFxRate: 1,
         eurUsd: 1400 / settled,
      };
      const page = await open({ storage: { [KEYS.portfolio]: JSON.stringify({ trades: [trade], cash: {} }) } });

      await page.click('[data-edit="fee1"]');
      expect(page.$<HTMLInputElement>('#lot-form [name="settled"]').value).toBe('1194.76038339');
      expect(page.$<HTMLInputElement>('#lot-form [name="settled"]').value).not.toContain('1194.7603833865812');

      await page.click('[name="settledInclFees"]');
      const incl = Number(page.$<HTMLInputElement>('#lot-form [name="settled"]').value);

      expect(incl).toBeGreaterThan(settled);
      expect(page.text('#lot-preview')).toContain('before fees');

      await page.click('[name="settledInclFees"]');
      expect(page.$<HTMLInputElement>('#lot-form [name="settled"]').value).toBe('1194.76038339');

      await page.submit('#lot-form');
      expect(storedPortfolio(page).trades.find((t) => t.id === 'fee1')?.settled).toBe(settled);
   });

   it('deletes a trade only once confirmed, warning when a later sale would oversell', async () => {
      const declined = await open({ confirm: false });

      await declined.click('[data-delete="a1"]');
      expect(declined.dialogs).toEqual([
         'confirm: Remove the AAPL purchase of 2019-06-03?\n\nThe sale of 2024-07-15 would then sell more shares than were held.',
      ]);
      expect(storedPortfolio(declined).trades).toHaveLength(7);

      const page = await open();

      await page.click('[data-delete="s1"]');
      expect(holdings(page).map(([symbol]) => symbol)).toEqual(['AAPL', 'NOKIA.HE']);
      expect(storedPortfolio(page).trades).toHaveLength(6);
   });

   it('sets the cash balance', async () => {
      const page = await open();

      await page.fill('#cash-form', { amount: '5000' });
      await page.submit('#cash-form');

      expect(page.text('#holdings tr.cash')).toContain('€5,000.00');
      expect(page.$<HTMLInputElement>('#cash-form [name="amount"]').placeholder).toBe('Current: €5,000.00');
      expect(storedPortfolio(page).cash).toEqual({ EUR: 5000 });
   });
});

describe('backups', () => {
   const REMINDER = 'Your trades and cash exist only in this browser. Use Export JSON under Trades & cash to keep a copy.';

   it('exports everything, then stops reminding until something changes', async () => {
      const page = await open();

      expect(warnings(page).join()).toContain(REMINDER);
      expect(page.text('#backup-status')).toBe('Not exported yet.');

      await page.click('#export');
      expect(page.downloads.map((d) => d.name)).toEqual([`quickfolio-${TODAY}.json`]);
      const file = JSON.parse(page.downloads[0]!.text) as {
         app: string;
         trades: unknown[];
         cash: Record<string, number>;
      };

      expect([file.app, file.trades.length, file.cash]).toEqual(['QuickFolio', 7, { EUR: 4000 }]);
      expect(warnings(page).join()).not.toContain('only in this browser');
      expect(page.text('#backup-status')).toBe(`Last exported on ${TODAY}.`);

      // Still backed up after a reload: the mark and the data it describes are both stored.
      const again = await reload(page);

      expect(again.text('#backup-status')).toBe(`Last exported on ${TODAY}.`);

      // A change is noted at once, but only warned about once the export is two weeks old.
      await again.fill('#cash-form', { amount: '4500' });
      await again.submit('#cash-form');
      expect(again.text('#backup-status')).toBe(`Last exported on ${TODAY}. Changes since then are only in this browser.`);
      expect(warnings(again).join()).not.toContain('only in this browser');
   });

   it('warns about changes made since an export that is two weeks old', async () => {
      const mark = JSON.stringify({ date: '2026-10-23', fingerprint: 'stale' });
      const page = await open({ storage: { [KEYS.portfolio]: SAMPLE, [KEYS.lastExport]: mark } });

      expect(warnings(page).join()).toContain('Your changes since 2026-10-23 exist only in this browser.');

      const recent = JSON.stringify({ date: '2026-10-24', fingerprint: 'stale' });
      const fresh = await open({ storage: { [KEYS.portfolio]: SAMPLE, [KEYS.lastExport]: recent } });

      expect(warnings(fresh).join()).not.toContain('only in this browser');
   });

   it('dismisses the reminder for good, while the Backup panel still tells', async () => {
      const page = await open();

      await page.click('[data-dismiss-backup]');
      expect(warnings(page).join()).not.toContain('only in this browser');
      expect(page.text('#backup-status')).toBe('Not exported yet.');

      const later = await reload(page, { now: NOW + 60 * 24 * 3_600_000 });

      expect(warnings(later).join()).not.toContain('only in this browser');
      expect(later.text('#backup-status')).toBe('Not exported yet.');
   });

   it('imports an export after confirming, and counts it as backed up', async () => {
      const source = await open();

      await source.click('#export');
      const { name, text } = source.downloads[0]!;

      const page = await open({ storage: {} });

      expect(holdings(page)).toEqual([]);
      await page.upload('#import', name, text);

      expect(page.dialogs).toEqual([`confirm: Replace current trades and cash with 7 trade(s) and 1 day(s) of history from ${name}?`]);
      expect(holdings(page).map(([symbol]) => symbol)).toEqual(['AAPL', 'NOKIA.HE', 'ASML.AS']);
      expect(page.text('#backup-status')).toBe(`Last exported on ${TODAY}.`);
      expect(warnings(page).join()).not.toContain('only in this browser');
   });

   it('refuses a file that is not an export, keeping the current data', async () => {
      const page = await open();

      await page.upload('#import', 'notes.json', '{"trades": "nope"}');

      expect(page.dialogs).toHaveLength(1);
      expect(page.dialogs[0]).toMatch(/^alert: Import failed: /);
      expect(storedPortfolio(page).trades).toHaveLength(7);
   });
});

describe('the transactions list', () => {
   // A purchase a month through 2024 and 2025, alternating two stocks: 24 in all, 12 of each, over three pages of ten.
   const MANY = JSON.stringify({
      trades: Array.from({ length: 24 }, (_, i) => ({
         id: `b${i + 1}`,
         symbol: i % 2 === 0 ? 'AAPL' : 'MSFT',
         date: `${2024 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-02`,
         quantity: 1,
         currency: 'USD',
         gross: 200,
         fxRate: 1,
      })),
      cash: {},
   });
   const dates = (page: Page) => page.$$<HTMLTableRowElement>('#lots tbody tr').map((row) => row.cells[0]!.textContent);
   const pageSize = async (page: Page, size: string) => {
      const select = page.$<HTMLSelectElement>('#lots select[name="page-size"]');

      select.value = size;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await page.settle();
   };

   it('is open from the start, and needs no pages for a short list', async () => {
      const page = await open();

      expect(page.$<HTMLDetailsElement>('#manage').open).toBe(true);
      expect(dates(page)).toHaveLength(7);
      expect(page.$$('#lots .pager')).toEqual([]);
   });

   it('shows ten at a time, newest first, and pages back through the rest', async () => {
      const page = await open({ storage: { [KEYS.portfolio]: MANY } });

      expect(dates(page)).toHaveLength(10);
      expect(dates(page)[0]).toBe('2025-12-02');
      expect(page.text('#lots .pager')).toContain('1–10 of 24');
      expect(page.$<HTMLButtonElement>('[data-page="prev"]').disabled).toBe(true);

      await page.click('[data-page="next"]');
      await page.click('[data-page="next"]');
      expect(dates(page)).toEqual(['2024-04-02', '2024-03-02', '2024-02-02', '2024-01-02']);
      expect(page.text('#lots .pager')).toContain('21–24 of 24');
      expect(page.$<HTMLButtonElement>('[data-page="next"]').disabled).toBe(true);

      await page.click('[data-page="prev"]');
      expect(page.text('#lots .pager')).toContain('11–20 of 24');

      // Narrowing to a stock starts again from its newest trades.
      await page.click('#holdings [data-focus="AAPL"]');
      expect(page.text('#lots .pager')).toContain('1–10 of 12');
      expect(dates(page)[0]).toBe('2025-11-02');
   });

   it('remembers 25 per page', async () => {
      const page = await open({ storage: { [KEYS.portfolio]: MANY } });

      await pageSize(page, '25');
      expect(dates(page)).toHaveLength(24);
      expect(page.text('#lots .pager')).toContain('1–24 of 24');

      const again = await reload(page);

      expect(dates(again)).toHaveLength(24);
      expect(again.$<HTMLSelectElement>('#lots select[name="page-size"]').value).toBe('25');
   });

   it('stays on a page that exists as trades are deleted', async () => {
      const page = await open({ storage: { [KEYS.portfolio]: MANY } });

      await page.click('[data-page="next"]');
      await page.click('[data-page="next"]');

      for (const id of ['b1', 'b2', 'b3']) {
         await page.click(`[data-delete="${id}"]`);
      }

      expect(dates(page)).toEqual(['2024-04-02']);

      // The last one on the page: the page before it is shown.
      await page.click('[data-delete="b4"]');
      expect(page.text('#lots .pager')).toContain('11–20 of 20');
   });
});

describe('browser storage', () => {
   it('asks the browser to keep it once there is something to lose', async () => {
      expect((await open()).persistRequested()).toBe(true);

      const empty = await open({ storage: {} });

      expect(empty.persistRequested()).toBe(false);
      await empty.fill('#cash-form', { amount: '100' });
      await empty.submit('#cash-form');
      expect(empty.persistRequested()).toBe(true);
   });
});

describe('another tab', () => {
   /** The sample as another tab would save it, with `change` applied to its trades. */
   const sampleWith = (change: (trades: { id: string }[]) => object[], cash = { EUR: 4000 }) =>
      JSON.stringify({ trades: change([...LOTS, ...SALES]), cash }, null, 1);
   const VODAFONE = {
      id: 'v1',
      symbol: 'VOD.L',
      date: '2026-10-01',
      quantity: 1000,
      currency: 'GBP',
      cost: 700,
      fees: 0,
      feeCurrency: 'GBP',
      fxRate: 1.3,
      feeFxRate: 1.3,
   };

   it('keeps unsaved edits available for export after a delayed storage event', async () => {
      const page = await open();
      const theirs = sampleWith((trades) => trades.filter((t) => t.id !== 's1'));

      page.storage.setItem(KEYS.portfolio, theirs);
      await page.fill('#cash-form', { amount: '9876' });
      await page.submit('#cash-form');
      await page.saveInOtherTab(KEYS.portfolio, theirs);
      await page.click('#export');
      expect(JSON.parse(page.downloads[0]!.text)).toMatchObject({ cash: { EUR: 9876 } });
      expect(page.storage.getItem(KEYS.portfolio)).toBe(theirs);
      expect(warnings(page).join()).toContain('another tab');
   });

   it('shows what another tab saved, and keeps it when this tab saves next', async () => {
      const page = await open();
      const theirs = sampleWith((trades) => trades.filter((t) => t.id !== 's1'));

      await page.saveInOtherTab(KEYS.portfolio, theirs);
      expect(holdings(page).map(([symbol]) => symbol)).toEqual(['AAPL', 'NOKIA.HE']);
      // Adopted as stored: writing it back would only repeat the other tab's save.
      expect(page.storage.getItem(KEYS.portfolio)).toBe(theirs);

      await page.fill('#cash-form', { amount: '5000' });
      await page.submit('#cash-form');
      expect(storedPortfolio(page).trades.map((t) => t.id)).not.toContain('s1');
      expect(storedPortfolio(page).cash).toEqual({ EUR: 5000 });
   });

   it('fetches the price of a stock another tab added', async () => {
      const page = await open();

      await page.saveInOtherTab(
         KEYS.portfolio,
         sampleWith((trades) => [...trades, VODAFONE]),
      );
      expect(holdings(page)).toContainEqual(['VOD.L', '1,000']);
      expect(page.text('#holdings')).toContain('£0.72');
      expectSoundMarkup(page);
   });

   it('ignores trades it cannot read, leaving them to the next start', async () => {
      const page = await open();

      await page.saveInOtherTab(KEYS.portfolio, '{"trades": 5}');
      expect(holdings(page)).toHaveLength(3);
      expect(page.storage.getItem(KEYS.unreadablePortfolio)).toBeNull();
      expect(warnings(page).join()).not.toContain('could not be read');
   });

   it('abandons an edit of a trade the other tab removed', async () => {
      const page = await open();

      await page.click('[data-edit="x1"]');
      await page.saveInOtherTab(
         KEYS.portfolio,
         sampleWith((trades) => trades.filter((t) => t.id !== 'x1')),
      );
      expect(page.text('#lot-status')).toBe('The trade being edited was removed in another tab.');
      expect(page.text('#lot-form-title')).toBe('Add sale');
      expect(page.$<HTMLInputElement>('#lot-form [name="symbol"]').value).toBe('');
   });

   it('follows a backup reminder dismissed in another tab', async () => {
      const page = await open();

      expect(warnings(page).join()).toContain('only in this browser');
      await page.saveInOtherTab(KEYS.backupReminderDismissed, 'true');
      expect(warnings(page).join()).not.toContain('only in this browser');
   });
});
