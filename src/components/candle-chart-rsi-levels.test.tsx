import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { created, kbars } from './chart-session.test-harness';

vi.hoisted(() => {
    const store = new Map<string, string>();
    const ls = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
        key: () => null,
        length: 0,
    };
    (globalThis as any).localStorage = ls;
    (globalThis as any).window = Object.assign(globalThis, {
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() {},
        location: { search: '', href: 'http://x/' },
    });
    (globalThis as any).document = {
        addEventListener() {},
        removeEventListener() {},
        createElement: () => ({ style: {}, getContext: () => null }),
        body: {},
    };
});

vi.mock('../lib/trade', () => ({ notify: () => {}, placeQuickOrder: async () => {} }));
vi.mock('../lib/shioaji', () => ({ cancelOrder: async () => {}, updateOrderPrice: async () => {} }));
vi.mock('lightweight-charts', async () => (await import('./chart-session.test-harness')).lwMock());
vi.mock('../hooks/use-stream', () => ({ useQuote: () => undefined }));

const fetchMock = vi.fn();
vi.mock('../lib/chart-history', () => ({
    fetchChartHistory: (...a: unknown[]) => fetchMock(...a),
    nextChartHistoryRevision: () => Math.random(),
}));

import { CandleChart } from './candle-chart';
import { newInstance, saveInstances } from '../lib/indicator-defs';

const stk = { code: '2330', security_type: 'STK', exchange: 'TSE', target_code: null } as any;

const flush = async () => {
    for (let i = 0; i < 6; i++) await act(async () => {});
};

let renderer: ReactTestRenderer | null = null;

afterEach(() => {
    if (renderer) {
        act(() => renderer!.unmount());
        renderer = null;
    }
    created.length = 0;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('requestAnimationFrame', (cb: any) => setTimeout(cb, 0));
    vi.stubGlobal('cancelAnimationFrame', (id: any) => clearTimeout(id));
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00+08:00'));
    localStorage.removeItem('sj-pro-indicators-v2');
    localStorage.removeItem('sj-pro-chart-interval:2330');
    fetchMock.mockReset();
});

describe('CandleChart RSI reference levels', () => {
    it('draws dashed horizontal lines at 30 and 70 with visible axis labels in the RSI sub-pane', async () => {
        saveInstances([newInstance('rsi')!]);
        fetchMock.mockResolvedValue(
            kbars([
                ['2026-12-10T09:00:00', '2026-12-10T09:30:00', (t) => 100 + ((t / 60) % 5)],
            ]),
        );

        act(() => {
            renderer = create(createElement(CandleChart, { contract: stk, interval: '1m' }), {
                createNodeMock: () => ({
                    clientWidth: 800,
                    clientHeight: 400,
                    getBoundingClientRect: () => ({ width: 800, height: 400, left: 0, top: 0 }),
                    addEventListener() {},
                    removeEventListener() {},
                    style: {},
                }),
            });
        });
        await flush();

        const rsiSeries = created.find(
            (s) => s.kind === 'Line' && s.priceLines.some((pl) => pl.price === 30),
        );
        expect(rsiSeries).toBeDefined();

        const lv30 = rsiSeries!.priceLines.find((pl) => pl.price === 30);
        const lv70 = rsiSeries!.priceLines.find((pl) => pl.price === 70);
        expect(lv30).toMatchObject({
            price: 30,
            lineStyle: 2,
            lineWidth: 1,
            axisLabelVisible: true,
        });
        expect(lv70).toMatchObject({
            price: 70,
            lineStyle: 2,
            lineWidth: 1,
            axisLabelVisible: true,
        });
        expect(lv30!.color).not.toContain('26, 31, 41');
    });
});
