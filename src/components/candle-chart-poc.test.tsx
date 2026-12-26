import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../ui', () => import('../ui/test-double'));
import { created, kbars, rangeHandlers } from './chart-session.test-harness';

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
    rangeHandlers.length = 0;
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
    vi.setSystemTime(new Date('2026-09-25T10:00:00+08:00'));
    localStorage.removeItem('sj-pro-indicators-v2');
    localStorage.removeItem('sj-pro-chart-interval:2330');
});

describe('CandleChart POC (Session Volume Profile)', () => {
    it('mounts one anchor LineSeries covering all bars and renders POC/VAH/VAL legend', async () => {
        saveInstances([newInstance('poc')]);
        fetchMock.mockResolvedValue(
            kbars([
                ['2026-09-24T09:01:00', '2026-09-24T09:10:00', () => 100],
                ['2026-09-25T09:01:00', '2026-09-25T09:10:00', () => 110],
            ]),
        );

        act(() => {
            renderer = create(createElement(CandleChart, { contract: stk, interval: '5m' }), {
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

        const candleSeries = created.find((s) => s.kind === 'Candlestick')!;
        const anchors = created.filter((s) => s.kind === 'Line');
        expect(anchors).toHaveLength(1);
        expect(anchors[0]!.last).toHaveLength(candleSeries.last.length);
        const text = JSON.stringify(renderer!.toJSON());
        expect(text).toContain('POC');
    });

    it('formats weekly POC legend label when periodMode is set to Week', async () => {
        const inst = newInstance('poc');
        inst.params.periodMode = 3;
        saveInstances([inst]);
        fetchMock.mockResolvedValue(
            kbars([['2026-09-25T09:01:00', '2026-09-25T09:20:00', () => 105]]),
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

        const text = JSON.stringify(renderer!.toJSON());
        expect(text).toContain('POC(週)');
    });

    it('updates visible range POC legend dynamically when chart visible range changes', async () => {
        const inst = newInstance('poc');
        inst.params.periodMode = 5;
        saveInstances([inst]);
        fetchMock.mockResolvedValue(
            kbars([
                ['2026-09-25T09:01:00', '2026-09-25T09:03:00', () => 100],
                ['2026-09-25T09:04:00', '2026-09-25T09:06:00', () => 150],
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

        expect(JSON.stringify(renderer!.toJSON())).toContain('POC(可視)');

        // Scroll/zoom to bars 0..2 (price 100)
        act(() => {
            for (const h of rangeHandlers) h({ from: 0, to: 2 });
        });
        expect(JSON.stringify(renderer!.toJSON())).toContain('100.0');

        // Scroll/zoom to bars 3..5 (price 150)
        act(() => {
            for (const h of rangeHandlers) h({ from: 3, to: 5 });
        });
        expect(JSON.stringify(renderer!.toJSON())).toContain('150.0');
    });
});
