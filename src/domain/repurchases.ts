import { SHARE_EPSILON, type Position } from './ledger';
import { tradeTime } from './time';
import type { Holding, Sale } from './valuation';

/** A loss assigned to replacement shares, in the same split-adjusted units as the FIFO match. */
interface Loss {
   shares: number;
   perShare: number;
}

interface Purchase {
   position: Position;
   available: number;
   blocked: Loss[];
}

// Calendar months, not 60 days. December 31 plus two months ends on the last day of February.
function boundary(date: string, months: number): string {
   const d = new Date(tradeTime(date));
   const day = d.getUTCDate();

   d.setUTCMonth(d.getUTCMonth() + months + 1, 0);
   d.setUTCDate(Math.min(day, d.getUTCDate()));

   return d.toISOString().slice(0, 10);
}

/** Consume replacement shares first within each buy. A further repurchase can defer the combined loss again. */
function dispose(sale: Sale, purchases: Map<Position['buy'], Purchase>): { losses: Loss[]; released: number } {
   const losses: Loss[] = [];
   let released = 0;

   for (const lot of sale.lots) {
      const purchase = purchases.get(lot.buy)!;
      const loss = Math.max(0, lot.basis / lot.shares - sale.proceeds / sale.shares);
      let left = lot.shares;

      while (left > SHARE_EPSILON && purchase.blocked.length) {
         const previous = purchase.blocked[0]!;
         const shares = Math.min(left, previous.shares);

         losses.push({ shares, perShare: loss + previous.perShare });
         released += shares * previous.perShare;
         previous.shares -= shares;
         left -= shares;

         if (previous.shares <= SHARE_EPSILON) {
            purchase.blocked.shift();
         }
      }

      purchase.available -= left;

      if (left > SHARE_EPSILON && loss * left > 1e-8) {
         losses.push({ shares: left, perShare: loss });
      }
   }

   return { losses, released };
}

/** AEAT, Manual práctico de Renta 2025, ch. 11, section E. A lone opening buy is not its own replacement. */
function replacements(buys: Purchase[], date: string): Purchase[] {
   const start = boundary(date, -2);
   const end = boundary(date, 2);
   const eligible = buys.filter(({ position: p }) => p.buy.date >= start && p.buy.date <= end);
   const prior = eligible.filter(({ position: p }) => p.buy.date <= date);

   if (prior.length === 1) {
      const heldAtStart = buys.some(
         ({ position: p }) => p.buy.date < start && (p.remaining > SHARE_EPSILON || p.closures.some((c) => c.sale.date >= start)),
      );

      if (!heldAtStart) {
         return eligible.slice(1);
      }
   }

   return eligible;
}

/** How one sale's deferred loss was assigned. Amounts are in the same currency as the holding valuation. */
export interface RepurchaseMove {
   saleId: string;
   symbol: string;
   date: string;
   deferred: number;
   released: number;
   assigned: { buyDate: string; shares: number; amount: number }[];
}

/**
 * Ley 35/2006 art. 33.5.f. Treat each symbol as one class of eligible listed shares.
 * Assign replacement capacity once, in date order. The change in outstanding losses each year
 * adjusts taxable gains only. The ledger, sale proceeds and economic gains stay untouched.
 */
export function repurchaseLedger(holdings: Holding[]): { changes: Record<number, number>; moves: RepurchaseMove[] } {
   const changes: Record<number, number> = {};
   const moves: RepurchaseMove[] = [];

   for (const holding of holdings) {
      const buys: Purchase[] = holding.positions.map((position) => ({ position, available: position.shares, blocked: [] }));
      const byTrade = new Map(buys.map((b) => [b.position.buy, b]));

      for (const sale of holding.sales) {
         const year = Number(sale.trade.date.slice(0, 4));
         const { losses, released } = dispose(sale, byTrade);

         if (!losses.length) {
            if (released > 1e-8) {
               moves.push({
                  saleId: sale.trade.id,
                  symbol: holding.symbol,
                  date: sale.trade.date,
                  deferred: 0,
                  released,
                  assigned: [],
               });
            }

            continue;
         }

         let adjustment = -released;
         let deferred = 0;
         const assigned: RepurchaseMove['assigned'] = [];
         const candidates = replacements(buys, sale.trade.date);

         for (const loss of losses) {
            for (const buy of candidates) {
               const shares = Math.min(buy.available, loss.shares);

               if (shares > SHARE_EPSILON) {
                  buy.blocked.push({ shares, perShare: loss.perShare });
                  buy.available -= shares;
                  loss.shares -= shares;
                  adjustment += shares * loss.perShare;
                  deferred += shares * loss.perShare;
                  assigned.push({ buyDate: buy.position.buy.date, shares, amount: shares * loss.perShare });
               }

               if (loss.shares <= SHARE_EPSILON) {
                  break;
               }
            }
         }

         changes[year] = (changes[year] ?? 0) + adjustment;

         if (deferred > 1e-8 || released > 1e-8) {
            moves.push({
               saleId: sale.trade.id,
               symbol: holding.symbol,
               date: sale.trade.date,
               deferred,
               released,
               assigned,
            });
         }
      }
   }

   return { changes, moves };
}

export function repurchaseAdjustments(holdings: Holding[]): Record<number, number> {
   return repurchaseLedger(holdings).changes;
}
