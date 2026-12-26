import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../ui', () => import('../ui/test-double'));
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
vi.mock('react-dom', () => ({ createPortal: (children: unknown) => children }));
vi.mock('../hooks/use-stream', () => ({ useQuote: () => undefined }));

const fetchMock = vi.fn();
vi.mock('../lib/chart-history', () => ({
    fetchChartHistory: (...a: unknown[]) => fetchMock(...a),
    nextChartHistoryRevision: () => Math.random(),
}));

import { CandleChart } from './candle-chart';
import { IndicatorSettingsModal } from './indicator-dialog';
import {
    DEF_BY_TYPE,
    newInstance,
    resolvePaneLevels,
    saveInstances,
    saveTypeDefault,
    type IndicatorInstance,
} from '../lib/indicator-defs';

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
    localStorage.removeItem('sj-pro-ind-defaults-v1');
    localStorage.removeItem('sj-pro-chart-interval:2330');
    fetchMock.mockReset();
});

describe('CandleChart RSI reference levels', () => {
    it('draws largeDashed horizontal lines at 30 and 70 with visible axis labels in the RSI sub-pane', async () => {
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
            lineStyle: 3, // LineStyle.LargeDashed
            lineWidth: 2,
            color: '#6adcd8',
            axisLabelVisible: true,
        });
        expect(lv70).toMatchObject({
            price: 70,
            lineStyle: 3, // LineStyle.LargeDashed
            lineWidth: 2,
            color: '#ec3c3c',
            axisLabelVisible: true,
        });
    });

    it('renders customized RSI level values, line styles, and visibility overrides', async () => {
        const rsiInst = newInstance('rsi');
        rsiInst.levelStyles = {
            oversold: { value: 20, lineStyle: 'solid', visible: true, color: '#1fd286', opacity: 100, width: 2 },
            overbought: { value: 80, lineStyle: 'dotted', visible: true, color: '#ff4d6a', opacity: 80, width: 3 },
        };
        saveInstances([rsiInst]);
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
            (s) => s.kind === 'Line' && s.priceLines.some((pl) => pl.price === 20),
        );
        expect(rsiSeries).toBeDefined();
        expect(rsiSeries!.priceLines.find((pl) => pl.price === 30)).toBeUndefined();
        expect(rsiSeries!.priceLines.find((pl) => pl.price === 70)).toBeUndefined();
        expect(rsiSeries!.priceLines.find((pl) => pl.price === 20)).toMatchObject({
            price: 20,
            lineStyle: 0,
            color: '#1fd286',
            lineWidth: 2,
            axisLabelVisible: true,
        });
        expect(rsiSeries!.priceLines.find((pl) => pl.price === 80)).toMatchObject({
            price: 80,
            lineStyle: 1,
            color: 'rgba(255, 77, 106, 0.80)',
            lineWidth: 3,
            axisLabelVisible: true,
        });
    });

    it('skips hidden RSI level lines while keeping visible ones', async () => {
        const rsiInst = newInstance('rsi');
        rsiInst.levelStyles = {
            oversold: { value: 25, lineStyle: 'largeDashed', visible: false },
            overbought: { value: 75, lineStyle: 'sparseDotted', visible: true },
        };
        saveInstances([rsiInst]);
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
            (s) => s.kind === 'Line' && s.priceLines.some((pl) => pl.price === 75),
        );
        expect(rsiSeries).toBeDefined();
        expect(rsiSeries!.priceLines).toHaveLength(1);
        expect(rsiSeries!.priceLines[0]).toMatchObject({
            price: 75,
            lineStyle: 4,
        });
    });
});

describe('IndicatorSettingsModal RSI level controls', () => {
    it('edits oversold/overbought values, line styles, and defaults cleanly', () => {
        let current: IndicatorInstance = newInstance('rsi');
        const patchSpy = vi.fn((patch: Partial<IndicatorInstance>) => {
            current = { ...current, ...patch };
            act(() => {
                renderer!.update(
                    createElement(IndicatorSettingsModal, {
                        inst: current,
                        timeframes: [{ label: '1分', minutes: 1 }],
                        onPatch: patchSpy,
                        onRemove: () => {},
                        onCommit: () => {},
                        onCancel: () => {},
                    }),
                );
            });
        });

        act(() => {
            renderer = create(
                createElement(IndicatorSettingsModal, {
                    inst: current,
                    timeframes: [{ label: '1分', minutes: 1 }],
                    onPatch: patchSpy,
                    onRemove: () => {},
                    onCommit: () => {},
                    onCancel: () => {},
                }),
            );
        });

        // Switch to 樣式 tab
        const styleTab = renderer!.root.find(
            (n) => n.type === 'button' && n.children.includes('樣式'),
        );
        act(() => styleTab.props.onClick());

        const oversoldVal = renderer!.root.find(
            (n) => n.type === 'input' && n.props['aria-label'] === '超賣線數值',
        );
        const overboughtStyle = renderer!.root.find(
            (n) => n.type === 'select' && n.props['aria-label'] === '超買線線種',
        );

        act(() => oversoldVal.props.onChange({ target: { value: '25' } }));
        act(() => overboughtStyle.props.onChange({ target: { value: 'solid' } }));

        const oversoldColorBtn = renderer!.root.find(
            (n) => n.type === 'button' && n.props['aria-label'] === '超賣線顏色',
        );
        act(() => oversoldColorBtn.props.onClick());
        const hexInputs = renderer!.root.findAll(
            (n) => n.type === 'input' && !n.props.type && typeof n.props.value === 'string',
        );
        act(() => hexInputs[hexInputs.length - 1]!.props.onChange({ target: { value: '#1fd286' } }));
        const opacitySliders = renderer!.root.findAll(
            (n) => n.type === 'input' && n.props.type === 'range',
        );
        act(() => opacitySliders[opacitySliders.length - 1]!.props.onChange({ target: { value: '90' } }));

        const overboughtColorBtn = renderer!.root.find(
            (n) => n.type === 'button' && n.props['aria-label'] === '超買線顏色',
        );
        act(() => overboughtColorBtn.props.onClick());
        const obHexInputs = renderer!.root.findAll(
            (n) => n.type === 'input' && !n.props.type && typeof n.props.value === 'string',
        );
        act(() => obHexInputs[obHexInputs.length - 1]!.props.onChange({ target: { value: '#ff4d6a' } }));

        expect(current.levelStyles).toEqual({
            oversold: { value: 25, color: '#1fd286', opacity: 90 },
            overbought: { lineStyle: 'solid', color: '#ff4d6a' },
        });
        expect(resolvePaneLevels(current, DEF_BY_TYPE.get('rsi')!)).toEqual([
            {
                key: 'oversold',
                label: '超賣線',
                value: 25,
                lineStyle: 'largeDashed',
                visible: true,
                color: '#1fd286',
                opacity: 90,
                width: 2,
            },
            {
                key: 'overbought',
                label: '超買線',
                value: 70,
                lineStyle: 'solid',
                visible: true,
                color: '#ff4d6a',
                opacity: 100,
                width: 2,
            },
        ]);

        // Save as default -> newInstance inherits custom levelStyles
        saveTypeDefault(current);
        const fresh = newInstance('rsi');
        expect(fresh.levelStyles).toEqual(current.levelStyles);

        // Reset to factory defaults clears levelStyles
        const menuToggle = renderer!.root.find(
            (n) => n.type === 'button' && n.children.some((c: unknown) => typeof c === 'string' && c.includes('預設值')),
        );
        act(() => menuToggle.props.onClick());
        const resetBtn = renderer!.root.find(
            (n) => n.type === 'button' && n.children.includes('重設為內建預設'),
        );
        act(() => resetBtn.props.onClick());
        expect(current.levelStyles).toBeUndefined();
    });
});

describe('KD reference levels', () => {
    it('draws largeDashed 80 (red) and 15 (cyan) horizontal lines by default in the KD sub-pane', async () => {
        saveInstances([newInstance('kd')!]);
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

        const kdSeries = created.find(
            (s) => s.kind === 'Line' && s.priceLines.some((pl) => pl.price === 80),
        );
        expect(kdSeries).toBeDefined();
        expect(kdSeries!.priceLines.find((pl) => pl.price === 80)).toMatchObject({
            price: 80,
            lineStyle: 3, // LineStyle.LargeDashed
            lineWidth: 2,
            color: '#ec3c3c',
            axisLabelVisible: true,
        });
        expect(kdSeries!.priceLines.find((pl) => pl.price === 15)).toMatchObject({
            price: 15,
            lineStyle: 3, // LineStyle.LargeDashed
            lineWidth: 2,
            color: '#30cfc9',
            axisLabelVisible: true,
        });
    });

    it('allows adjusting KD overbought/oversold values, line styles, and colors in IndicatorSettingsModal', () => {
        let current: IndicatorInstance = newInstance('kd');
        const patchSpy = vi.fn((patch: Partial<IndicatorInstance>) => {
            current = { ...current, ...patch };
            act(() => {
                renderer!.update(
                    createElement(IndicatorSettingsModal, {
                        inst: current,
                        timeframes: [{ label: '1分', minutes: 1 }],
                        onPatch: patchSpy,
                        onRemove: () => {},
                        onCommit: () => {},
                        onCancel: () => {},
                    }),
                );
            });
        });

        act(() => {
            renderer = create(
                createElement(IndicatorSettingsModal, {
                    inst: current,
                    timeframes: [{ label: '1分', minutes: 1 }],
                    onPatch: patchSpy,
                    onRemove: () => {},
                    onCommit: () => {},
                    onCancel: () => {},
                }),
            );
        });

        const styleTab = renderer!.root.find(
            (n) => n.type === 'button' && n.children.includes('樣式'),
        );
        act(() => styleTab.props.onClick());

        expect(resolvePaneLevels(current, DEF_BY_TYPE.get('kd')!)).toEqual([
            {
                key: 'overbought',
                label: '超買線',
                value: 80,
                lineStyle: 'largeDashed',
                visible: true,
                color: '#ec3c3c',
                opacity: 100,
                width: 2,
            },
            {
                key: 'oversold',
                label: '超賣線',
                value: 15,
                lineStyle: 'largeDashed',
                visible: true,
                color: '#30cfc9',
                opacity: 100,
                width: 2,
            },
        ]);

        const overboughtVal = renderer!.root.find(
            (n) => n.type === 'input' && n.props['aria-label'] === '超買線數值',
        );
        const oversoldStyle = renderer!.root.find(
            (n) => n.type === 'select' && n.props['aria-label'] === '超賣線線種',
        );
        act(() => overboughtVal.props.onChange({ target: { value: '85' } }));
        act(() => oversoldStyle.props.onChange({ target: { value: 'solid' } }));

        const oversoldColorBtn = renderer!.root.find(
            (n) => n.type === 'button' && n.props['aria-label'] === '超賣線顏色',
        );
        act(() => oversoldColorBtn.props.onClick());
        const hexInputs = renderer!.root.findAll(
            (n) => n.type === 'input' && !n.props.type && typeof n.props.value === 'string',
        );
        act(() => hexInputs[hexInputs.length - 1]!.props.onChange({ target: { value: '#19b6c9' } }));

        expect(resolvePaneLevels(current, DEF_BY_TYPE.get('kd')!)).toEqual([
            {
                key: 'overbought',
                label: '超買線',
                value: 85,
                lineStyle: 'largeDashed',
                visible: true,
                color: '#ec3c3c',
                opacity: 100,
                width: 2,
            },
            {
                key: 'oversold',
                label: '超賣線',
                value: 15,
                lineStyle: 'solid',
                visible: true,
                color: '#19b6c9',
                opacity: 100,
                width: 2,
            },
        ]);
    });
});
