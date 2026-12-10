import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class MemoryStorage implements Storage {
    private data = new Map<string, string>();
    get length() { return this.data.size; }
    clear() { this.data.clear(); }
    getItem(key: string) { return this.data.get(key) ?? null; }
    key(i: number) { return [...this.data.keys()][i] ?? null; }
    removeItem(key: string) { this.data.delete(key); }
    setItem(key: string, value: string) { this.data.set(key, String(value)); }
}

let storage: MemoryStorage;
let storageListeners: ((ev: StorageEvent) => void)[];

beforeEach(() => {
    vi.resetModules();
    storage = new MemoryStorage();
    storageListeners = [];
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('window', {
        addEventListener: (type: string, cb: (ev: StorageEvent) => void) => {
            if (type === 'storage') storageListeners.push(cb);
        },
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('scanner-store', () => {
    it('boots cleanly without a committed strategies.json file and persists to localStorage', async () => {
        const store = await import('./scanner-store');
        expect(store.getScanTargets()).toEqual([]);

        const id = store.addScanTarget({
            code: '2330',
            conditions: [{ id: 'c1', type: 'above', threshold: 1000 }],
            action: 'alert',
            active: true,
        });

        expect(store.getScanTargets()).toHaveLength(1);
        expect(store.getScanTargets()[0]?.id).toBe(id);
        expect(JSON.parse(storage.getItem('sj-pro-scanner-targets')!)).toHaveLength(1);
    });

    it('records, persists, caps, and clears trigger history', async () => {
        const store = await import('./scanner-store');
        for (let i = 0; i < 55; i++) {
            store.recordScannerTrigger({
                targetId: `t-${i}`,
                code: '0050',
                price: 200 + i,
                action: 'alert',
                summary: `hit #${i}`,
            });
        }

        const hist = store.getScannerHistory();
        expect(hist).toHaveLength(50);
        expect(hist[0]?.summary).toBe('hit #54');
        expect(JSON.parse(storage.getItem('sj-pro-scanner-history')!)).toHaveLength(50);

        store.clearScannerHistory();
        expect(store.getScannerHistory()).toEqual([]);
        expect(JSON.parse(storage.getItem('sj-pro-scanner-history')!)).toEqual([]);
    });

    it('syncs targets and trigger history across storage events from sibling tabs', async () => {
        const store = await import('./scanner-store');
        const nextTargets = [{
            id: 'scan-from-other-tab',
            code: '0050',
            conditions: [{ id: 'c1', type: 'above', threshold: 190 }],
            action: 'alert',
            active: true,
            status: 'monitoring',
        }];
        for (const cb of storageListeners) {
            cb({ key: 'sj-pro-scanner-targets', newValue: JSON.stringify(nextTargets) } as StorageEvent);
        }
        expect(store.getScanTargets().map(t => t.id)).toEqual(['scan-from-other-tab']);

        const nextHistory = [{
            id: 'trig-other',
            ts: 1700000000000,
            targetId: 'scan-from-other-tab',
            code: '0050',
            price: 191,
            action: 'alert',
            summary: 'cross-tab alert',
        }];
        for (const cb of storageListeners) {
            cb({ key: 'sj-pro-scanner-history', newValue: JSON.stringify(nextHistory) } as StorageEvent);
        }
        expect(store.getScannerHistory().map(h => h.id)).toEqual(['trig-other']);
    });

    it('normalizes legacy or partially invalid localStorage entries instead of dropping all targets', async () => {
        storage.setItem('sj-pro-scanner-targets', JSON.stringify([
            { code: 'TXFR1', conditions: [{ id: 'c1', type: 'kd_cross_down', params: { kd_period: 9, timeframe: 60 } }] },
            { broken: true },
        ]));
        const store = await import('./scanner-store');
        const list = store.getScanTargets();
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({
            id: 'scan-legacy-0',
            code: 'TXFR1',
            action: 'alert',
            active: true,
            status: 'monitoring',
        });
    });

    it('formats RSI conditions with timeframe, period, and threshold', async () => {
        const store = await import('./scanner-store');
        expect(store.formatSingleCondition({
            id: 'r1',
            type: 'rsi_cross_up',
            threshold: 30,
            params: { timeframe: 15, rsi_period: 14 },
        })).toBe('[15分K] RSI(14) 向上突破 30');

        expect(store.formatSingleCondition({
            id: 'r2',
            type: 'rsi_cross_down',
            threshold: 70,
            params: { timeframe: 60, rsi_period: 6 },
        })).toBe('[60分K] RSI(6) 向下跌破 70');

        expect(store.formatSingleCondition({
            id: 'r3',
            type: 'rsi_above',
            threshold: 75,
            params: { timeframe: 1440, rsi_period: 14 },
        })).toBe('[日K] RSI(14) 大於 75');

        expect(store.formatSingleCondition({
            id: 'r4',
            type: 'rsi_below',
            threshold: 25,
            params: { timeframe: 5, rsi_period: 12 },
        })).toBe('[5分K] RSI(12) 小於 25');
    });
});
