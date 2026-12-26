import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildExport } from '../backup/export';
import { parsePortfolio } from '../backup/schema';
import { settledBeforeFees } from '../domain/trade';
import type { Trade } from '../domain/types';
import { summarize } from '../domain/valuation';
import { lot, quote } from '../test/fixtures';
import { initialView, type AppState } from './state';
import { viewSummary } from './view';

const trade = (date: string, units: number, price: number, fees = 0, symbol = 'AAA') =>
   lot({
      date,
      symbol,
      currency: 'EUR',
      fxRate: 1.1,
      quantity: Math.abs(units),
      gross: Math.abs(units) * price,
      fees,
      side: units < 0 ? 'sell' : 'buy',
   });
const market = { quotes: { AAA: quote('AAA', 'EUR', 100), BBB: quote('BBB', 'EUR', 100) }, fx: { USD: 1, EUR: 0.9 } };
const estimate = (trades: Trade[]) =>
   viewSummary({
      portfolio: { trades, cash: {} },
      market,
      snapshots: [],
      status: { refreshing: false, failed: new Map() },
      view: initialView({ hideAmounts: false, tax: 'ES', reporting: 'USD' }),
   }).tax!;

// Ley 35/2006, arts. 35, 37.2 and 33.5.f. See the AEAT worked rules linked in README.
describe('Spanish savings tax on the EUR ledger', () => {
   beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-06T12:00:00Z'));
   });

   afterEach(() => {
      vi.useRealTimers();
   });

   const purchase = trade('2024-01-03', 10, 100);
   const loss = trade('2024-12-31', -10, 80);

   it('charges fees once on partial FIFO sales, including after a same-day backup round trip', () => {
      const first = trade('2024-01-01', 10, 10, 2);
      const second = { ...trade('2024-01-01', 10, 20, 4), id: 'later' };
      const sale = trade('2024-06-01', -12, 30, 3);

      first.settled = settledBeforeFees({ ...first, settled: 102 })!;
      sale.settled = settledBeforeFees({ ...sale, settled: 357 })!;
      const portfolio = { trades: [first, second, sale], cash: {}, taxPaid: { 2023: 10 } };
      const summary = (base: 'USD' | 'EUR') => summarize(portfolio, market.quotes, market.fx, base);
      const restored = parsePortfolio(buildExport(portfolio, [], summary('USD'), summary('EUR'), {}, new Date()));

      expect(restored.taxPaid).toEqual(portfolio.taxPaid);

      for (const trades of [portfolio.trades, restored.trades]) {
         // 357 received less 102 for the first lot and two tenths of 204 for the second.
         const year = estimate(trades).years[0]!;

         expect(year.gains).toBeCloseTo(214.2);
         expect(year.tax).toBeCloseTo(40.698);
      }
   });

   it('defers only the repurchased shares across New Year and releases them on partial sales', () => {
      const e = estimate([purchase, loss, trade('2025-01-07', 6, 80), trade('2025-06-01', -2, 110)]);

      expect(e.years[0]!.gains).toBeCloseTo(-200);
      expect(e.years[0]!.adjustment).toBeCloseTo(120);
      expect(e.years[1]!.adjustment).toBeCloseTo(-40);
      expect(e.years[1]!.carriedIn).toBeCloseTo(20);
      expect(e.deferred).toBeCloseTo(80);
      expect(e.total.gains).toBeCloseTo(-140);
   });

   it('includes the last day of the second calendar month, even in February', () => {
      const e = estimate([purchase, loss, trade('2025-02-28', 10, 80), trade('2025-07-01', -10, 110)]);

      expect(e.years[1]!.carriedIn).toBe(0);
      expect(e.years[1]!.tax).toBeCloseTo(19);
      expect(e.deferred).toBe(0);
   });

   it('ignores a different symbol and purchases outside both calendar boundaries', () => {
      const e = estimate([
         purchase,
         trade('2024-10-30', 5, 90),
         loss,
         trade('2025-01-01', 5, 80, 0, 'BBB'),
         trade('2025-03-01', 10, 80),
      ]);

      expect(e.deferred).toBe(0);
      expect(e.years[0]!.adjustment).toBe(0);
   });

   it('counts earlier replacements still held but excludes a single opening purchase', () => {
      expect(estimate([purchase, trade('2024-10-31', 4, 90), loss]).deferred).toBeCloseTo(80);
      expect(estimate([trade('2024-12-01', 15, 100), loss]).deferred).toBe(0);
   });

   it('separates profitable and losing FIFO lots within a single sale', () => {
      const e = estimate([purchase, trade('2024-03-01', 10, 50), trade('2024-12-31', -20, 80), trade('2025-01-01', 10, 80)]);

      expect(e.years[0]!.gains).toBeCloseTo(100);
      expect(e.years[0]!.base).toBeCloseTo(300);
      expect(e.years[0]!.kept).toBeCloseTo(43);
   });

   it('releases pending losses on a hypothetical final sale without changing its proceeds', () => {
      const e = estimate([purchase, loss, trade('2025-01-03', 10, 70)]);

      expect(e.ifSoldToday.gains).toBeCloseTo(300);
      expect(e.ifSoldToday.tax).toBeCloseTo(19);
      expect(e.total.kept).toBeCloseTo(81);
      expect(e.lossesLeft).toBe(0);
   });

   it('releases the loss in the same year when the replacement is sold outright', () => {
      const e = estimate([purchase, trade('2024-06-05', -10, 80), trade('2024-07-01', 10, 70), trade('2024-12-01', -10, 110)]);

      expect(e.years[0]!.adjustment).toBeCloseTo(0);
      expect(e.years[0]!.tax).toBeCloseTo(38);
   });

   it('never counts one replacement twice for successive loss sales', () => {
      const e = estimate([purchase, trade('2024-12-20', -5, 70), trade('2024-12-22', -5, 80), trade('2025-01-02', 6, 90)]);

      expect(e.deferred).toBeCloseTo(170);
   });

   it('shows the date-order assignment of a deferred loss without changing the yearly totals', () => {
      const view = viewSummary({
         portfolio: {
            trades: [
               trade('2024-01-03', 10, 100),
               trade('2024-11-15', 10, 90),
               trade('2024-12-01', -15, 95),
               trade('2024-12-10', -3, 50),
            ],
            cash: {},
         },
         market,
         snapshots: [],
         status: { refreshing: false, failed: new Map() },
         view: initialView({ hideAmounts: false, tax: 'ES', reporting: 'USD' }),
      });

      expect(view.tax!.deferred).toBeCloseTo(10);
      expect(view.repurchaseMoves!.some((m) => m.date === '2024-12-01' && m.deferred > 0)).toBe(true);
      expect(view.repurchaseMoves!.flatMap((m) => m.assigned.map((a) => a.buyDate))).toContain('2024-11-15');
   });

   it("uses a stored day rate for a USD dividend, and marks the estimate when only today's rate is known", () => {
      const buy = lot({ symbol: 'AAA', quantity: 10, gross: 1000, date: '2024-01-03', currency: 'USD' });
      const state = (fxEur: number, dayRates?: Record<string, number>): AppState => ({
         portfolio: { trades: [buy], cash: {}, ...(dayRates ? { dayRates } : {}) },
         market: {
            quotes: {
               AAA: quote('AAA', 'USD', 100, { dividends: [{ date: Date.parse('2024-06-10T00:00:00Z'), amount: 1 }] }),
            },
            fx: { USD: 1, EUR: fxEur },
         },
         snapshots: [],
         status: { refreshing: false, failed: new Map() },
         view: initialView({ hideAmounts: false, tax: 'ES', reporting: 'USD' }),
      });

      expect(viewSummary(state(0.9)).tax!.years.find((y) => y.year === 2024)!.dividends).toBeCloseTo(9);
      expect(viewSummary(state(0.5)).tax!.years.find((y) => y.year === 2024)!.dividends).toBeCloseTo(5);
      expect(viewSummary(state(0.9, { '2024-06-10:USD': 0.8 })).tax!.years.find((y) => y.year === 2024)!.dividends).toBeCloseTo(8);
   });

   it("keeps a legacy USD sale on today's rate until EUR/USD is stored", () => {
      const buy = lot({ symbol: 'AAA', quantity: 10, gross: 1000, date: '2024-01-03', currency: 'USD' });
      const sale = lot({
         symbol: 'AAA',
         quantity: 10,
         gross: 800,
         date: '2024-06-01',
         currency: 'USD',
         side: 'sell',
      });
      const gains = (fxEur: number, eurUsd?: number) =>
         viewSummary({
            portfolio: {
               trades: [
                  { ...buy, ...(eurUsd !== undefined ? { eurUsd } : {}) },
                  { ...sale, ...(eurUsd !== undefined ? { eurUsd } : {}) },
               ],
               cash: {},
            },
            market: { quotes: { AAA: quote('AAA', 'USD', 100) }, fx: { USD: 1, EUR: fxEur } },
            snapshots: [],
            status: { refreshing: false, failed: new Map() },
            view: initialView({ hideAmounts: false, tax: 'ES', reporting: 'USD' }),
         }).tax!.years[0]!.gains;

      expect(gains(0.9)).toBeCloseTo(-180);
      expect(gains(0.5)).toBeCloseTo(-100);
      expect(gains(0.9, 1.25)).toBeCloseTo(-160);
      expect(gains(0.5, 1.25)).toBeCloseTo(-160);
   });

   it('keeps the original loss deferred across a second repurchase until a final disposal', () => {
      const buys = [purchase, loss, trade('2025-01-01', 10, 80), trade('2025-09-01', -10, 90), trade('2025-10-01', 10, 85)];
      const e = estimate(buys);

      expect(e.deferred).toBeCloseTo(200);
      expect(e.years[1]!.tax).toBeCloseTo(19);
      expect(estimate([...buys, trade('2026-03-01', -10, 125)]).years[2]!.tax).toBeCloseTo(38);
   });
});
