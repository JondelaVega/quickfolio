import { describe, expect, it } from 'vitest';
import { localDay } from '../domain/time';
import { lot } from '../test/fixtures';
import { backupStatus, readBackup, restoreBackup } from './backup';
import { initialView, type AppState } from './state';
import { createStore } from './store';

const file = (exportedAt?: unknown) =>
   JSON.stringify({ trades: [], cash: {}, snapshots: [], ...(exportedAt === undefined ? {} : { exportedAt }) });

const state = (trades = [lot({ symbol: 'AAA', quantity: 10, gross: 500, date: '2026-01-02' })]): AppState => ({
   portfolio: { trades, cash: {} },
   market: { quotes: {}, fx: { USD: 1, EUR: 0.8 } },
   snapshots: [],
   status: { refreshing: false, failed: new Map() },
   view: initialView({ hideAmounts: false }),
});

describe('readBackup exportedOn', () => {
   it('keeps the YYYY-MM-DD of old copies verbatim, whatever the time zone', () => {
      expect(readBackup(file('2026-01-02')).exportedOn).toBe('2026-01-02');
   });

   it('uses the local day of an ISO timestamp', () => {
      for (const exportedAt of [
         '2026-03-15T12:00:00.000Z',
         '2026-01-01T00:30:00.000Z',
         '2026-01-01T23:30:00.000Z',
         '2026-06-01T01:30:00+02:00',
      ]) {
         expect(readBackup(file(exportedAt)).exportedOn).toBe(localDay(Date.parse(exportedAt)));
      }
   });

   it('discards a missing or invalid exportedAt', () => {
      expect(readBackup(file()).exportedOn).toBeUndefined();

      for (const exportedAt of [
         123,
         null,
         '',
         'not-a-date',
         '2026-01-0',
         '2026-02-29',
         '2026-02-30T12:00:00Z',
         '2026-13-01',
         '12/31/2026',
         '123',
         '2026-01-02T25:00:00Z',
      ]) {
         expect(readBackup(file(exportedAt)).exportedOn).toBeUndefined();
      }
   });
});

describe('restoreBackup', () => {
   it('records the backup local day as the latest export', () => {
      const store = createStore(state([]));
      const backup = readBackup(file('2026-03-15T12:00:00.000Z'));

      restoreBackup(store, backup, '2026-03-20');

      expect(store.get().lastExport?.date).toBe(backup.exportedOn);
      expect(store.get().portfolio).toEqual(backup.portfolio);
   });

   it('falls back to today when the file says no day', () => {
      const store = createStore(state([]));
      const backup = readBackup(file('not-a-date'));

      restoreBackup(store, backup, '2026-05-06');

      expect(backup.exportedOn).toBeUndefined();
      expect(store.get().lastExport?.date).toBe('2026-05-06');
   });

   it('keeps the reminder on the restored day', () => {
      const store = createStore(state([]));
      const trade = lot({ symbol: 'AAA', quantity: 10, gross: 500, date: '2026-01-02' });
      const backup = readBackup(JSON.stringify({ trades: [trade], cash: {}, snapshots: [], exportedAt: '2026-01-02' }));

      restoreBackup(store, backup, '2026-05-06');
      store.update((s) => ({ ...s, portfolio: { ...s.portfolio, cash: { EUR: 5 } } }));

      const status = backupStatus(store.get(), '2026-05-06');

      expect(status.last).toBe('2026-01-02');
      expect(status.remind).toBe(true);
   });
});
