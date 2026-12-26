import { describe, expect, it } from 'vitest';
import type { Trade } from '../domain/types';
import { summarize } from '../domain/valuation';
import { at, lot, NOW, quote, sell } from '../test/fixtures';
import { buildExport, fingerprint } from './export';
import { parsePortfolio, parseSnapshots } from './schema';

describe('buildExport', () => {
   const fx = { USD: 1, EUR: 0.8 };
   const q = quote('A', 'USD', 50, { splits: [{ date: at('2026-06-01'), ratio: 2 }] });
   const trades = [
      lot({ symbol: 'A', quantity: 10, gross: 1000, fees: 10, eurUsd: 1.01, date: '2025-01-02' }),
      sell({ symbol: 'A', quantity: 4, gross: 480, eurUsd: 1.2, date: '2026-02-02' }),
   ];
   const portfolio = { trades, cash: { EUR: 100 } };
   const out = buildExport(
      portfolio,
      [],
      summarize(portfolio, { A: q }, fx, 'USD', NOW),
      summarize(portfolio, { A: q }, fx, 'EUR', NOW),
      { eurUsd: 1.25, fxDate: '2026-11-05' },
      new Date(NOW),
   );

   it('lists each trade with its value in both currencies, and each sale with its FIFO lots', () => {
      expect(out.trades[0]!.computed.total).toEqual({ local: 1010, USD: 1010, EUR: 1000 });
      const realized = out.trades[1]!.computed.realized!;

      // Units as on the sale date, before the later 2:1 split.
      expect(realized.lots).toEqual([
         { buyId: trades[0]!.id, buyDate: '2025-01-02', units: 4, costBasis: { local: 404, USD: 404, EUR: 400 } },
      ]);
      expect(realized.gain).toEqual({ local: 76, USD: 76, EUR: 0 });
      expect(out.report.totals.USD.realizedByYear).toEqual({ 2026: 76 });
      expect(out.report.holdings[0]).toMatchObject({
         symbol: 'A',
         shares: 12,
         value: { local: 600, USD: 600, EUR: 480 },
      });
   });

   it('imports back to the same ledger, ignoring computed figures', () => {
      expect(parsePortfolio(JSON.parse(JSON.stringify(out))).trades).toEqual(trades);
   });
});

describe('export round trip', () => {
   const fx = { USD: 1, EUR: 0.8 };
   const quotes = { A: quote('A', 'EUR', 60), B: quote('B', 'USD', 14) };
   // Entered out of date order, with two same-day buys of B at different prices.
   const ledger = [
      sell({ symbol: 'B', quantity: 3, gross: 36, date: '2026-03-02' }),
      lot({ id: 'b-dear', symbol: 'B', quantity: 2, gross: 30, date: '2026-01-05' }),
      lot({ id: 'b-cheap', symbol: 'B', quantity: 2, gross: 20, date: '2026-01-05' }),
      lot({
         symbol: 'A',
         currency: 'EUR',
         fxRate: 1.1,
         eurUsd: 1.1,
         quantity: 1,
         gross: 50,
         settled: 55,
         settledIn: 'USD',
         fees: 2,
         feeCurrency: 'USD',
         feeFxRate: 1,
         date: '2025-06-03',
      }),
   ];
   const portfolio = { trades: ledger, cash: { EUR: 100 } };
   const snapshots = [
      { date: '2026-08-07', totalUsd: 90, investedUsd: 80, cashUsd: 10, costUsd: 70 },
      { date: '2026-11-05', totalUsd: 100, investedUsd: 90, cashUsd: 10, costUsd: 75, costEur: 68, eurUsd: 1.1 },
   ];
   const usd = summarize(portfolio, quotes, fx, 'USD', NOW);
   const file = JSON.parse(
      JSON.stringify(buildExport(portfolio, snapshots, usd, summarize(portfolio, quotes, fx, 'EUR', NOW), {}, new Date(NOW))),
   ) as unknown;
   const back = parsePortfolio(file);
   const byId = (ts: Trade[]) => [...ts].sort((a, b) => a.id.localeCompare(b.id));

   it('restores every trade field, the cash and the history', () => {
      expect(byId(back.trades)).toEqual(byId(ledger));
      expect(back.cash).toEqual(portfolio.cash);
      expect(parseSnapshots((file as { snapshots: unknown }).snapshots)).toEqual(snapshots);
   });

   it('reorders by date, but keeps same-day trades of a symbol as entered, since that decides the lots a sale consumes', () => {
      expect(back.trades.map((t) => t.id)).toEqual(['buy-A-2025-06-03', 'b-dear', 'b-cheap', 'sell-B-2026-03-02']);
      const restored = summarize(back, quotes, fx, 'USD', NOW);

      expect(restored.sales.map((s) => s.lots.map((l) => l.buy.id))).toEqual([['b-dear', 'b-cheap']]);
      expect(restored.realized).toBe(usd.realized);
   });
});

describe('fingerprint', () => {
   const trade = lot({ symbol: 'A', quantity: 10, gross: 1000 });

   it('is the same for the same trades and cash, whatever order their fields are in', () => {
      const reordered = Object.fromEntries(Object.entries(trade).reverse()) as typeof trade;

      expect(fingerprint({ trades: [reordered], cash: { EUR: 5 } })).toBe(fingerprint({ trades: [trade], cash: { EUR: 5 } }));
      // A field that is absent and one that is undefined are the same once stored.
      const absent = { ...trade };

      delete absent.eurUsd;
      expect('eurUsd' in trade && !('eurUsd' in absent)).toBe(true);
      expect(fingerprint({ trades: [absent], cash: {} })).toBe(fingerprint({ trades: [trade], cash: {} }));
   });

   it('changes with any amount', () => {
      const base = fingerprint({ trades: [trade], cash: { EUR: 5 } });

      expect(fingerprint({ trades: [trade], cash: { EUR: 6 } })).not.toBe(base);
      expect(fingerprint({ trades: [{ ...trade, fees: 1 }], cash: { EUR: 5 } })).not.toBe(base);
   });
});
