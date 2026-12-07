import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
    const store = new Map<string, string>();
    const ls = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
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
    return {
        useQuote: vi.fn(),
        ensureContract: vi.fn(),
        fetchSnapshots: vi.fn(),
        fetchKbars: vi.fn(),
        loadChainContracts: vi.fn(),
        store,
    };
});

vi.mock('lightweight-charts', async () => (await import('./chart-session.test-harness')).lwMock());
vi.mock('../hooks/use-stream', () => ({ useQuote: (code: string | null) => mocks.useQuote(code) }));
vi.mock('../hooks/use-live-snapshots', () => ({
    useLiveSnapshots: () => ({ snapshots: new Map(), refresh: vi.fn(), loading: false }),
}));
vi.mock('../lib/contracts-cache', () => ({
    ensureContract: (...args: unknown[]) => mocks.ensureContract(...args),
}));
vi.mock('../lib/shioaji', () => ({
    fetchSnapshots: (...args: unknown[]) => mocks.fetchSnapshots(...args),
    fetchKbars: (...args: unknown[]) => mocks.fetchKbars(...args),
}));
vi.mock('../lib/theme-store', () => ({
    baseMode: () => 'dark',
    getChartColors: () => ({
        text: '#ccc',
        grid: '#222',
        border: '#333',
        crosshair: '#fff',
        labelBg: '#111',
        up: '#ef4444',
        down: '#22c55e',
        upVol: 'rgba(239,68,68,0.4)',
        downVol: 'rgba(34,197,94,0.4)',
    }),
    useThemeSettings: () => ({}),
}));
vi.mock('../lib/sounds', () => ({
    playBearCue: vi.fn(),
    playBullCue: vi.fn(),
    playOrder: vi.fn(),
    soundEnabled: () => false,
}));
vi.mock('./option-chain', () => ({
    loadChainContracts: (...args: unknown[]) => mocks.loadChainContracts(...args),
}));
vi.mock('./option-expiry-picker', () => ({
    OptionExpiryPicker: () => null,
}));

import { IvMonitorPanel } from './iv-monitor-panel';

const chainRows = [
    {
        code: 'TXO23000F6',
        name: 'TXO 23000 C',
        symbol: 'TXO',
        security_type: 'OPT',
        exchange: 'TAIFEX',
        strike_price: 23000,
        option_right: 'Call',
        delivery_month: '202606',
        delivery_date: '2026/06/17',
    },
    {
        code: 'TXO23000R6',
        name: 'TXO 23000 P',
        symbol: 'TXO',
        security_type: 'OPT',
        exchange: 'TAIFEX',
        strike_price: 23000,
        option_right: 'Put',
        delivery_month: '202606',
        delivery_date: '2026/06/17',
    },
];

const flush = async () => {
    for (let i = 0; i < 6; i++) await act(async () => {});
};

function textOf(node: any): string {
    if (node == null || typeof node === 'boolean') return '';
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    return textOf(node.children);
}

let renderer: ReactTestRenderer | null = null;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('requestAnimationFrame', (cb: any) => setTimeout(cb, 0));
    vi.stubGlobal('cancelAnimationFrame', (id: any) => clearTimeout(id));
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
    mocks.store.clear();
    mocks.useQuote.mockReset();
    mocks.ensureContract.mockReset();
    mocks.fetchSnapshots.mockReset();
    mocks.fetchKbars.mockReset();
    mocks.loadChainContracts.mockReset();

    mocks.useQuote.mockImplementation((code: string | null) =>
        code ? { tick: { code, close: '23010', price_chg: '50', volume: 120 } } : undefined,
    );
    mocks.ensureContract.mockImplementation(async (code: string) => ({
        code,
        name: code,
        security_type: 'FUT',
        exchange: 'TAIFEX',
    }));
    mocks.fetchSnapshots.mockImplementation(async (contracts: { code: string }[]) =>
        contracts.map((c) => ({
            code: c.code,
            close: 23010,
            change_price: 50,
            total_volume: 1000,
        })),
    );
    mocks.fetchKbars.mockResolvedValue({ ts: [], Close: [], Volume: [] });
    mocks.loadChainContracts.mockResolvedValue({
        rows: chainRows,
        identified: ['202606'],
    });
});

afterEach(() => {
    if (renderer) {
        act(() => renderer!.unmount());
        renderer = null;
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('IvMonitorPanel futures selector', () => {
    it('defaults to MXFR1 (小台) and switches between 大台 / 小台 / 微台', async () => {
        const onPick = vi.fn();
        await act(async () => {
            renderer = create(createElement(IvMonitorPanel, { onPick }));
        });
        await flush();

        expect(mocks.useQuote).toHaveBeenCalledWith('MXFR1');
        expect(mocks.ensureContract).toHaveBeenCalledWith('MXFR1', 'FUT');

        const json1 = textOf(renderer!.toJSON());
        expect(json1).toContain('MXFR1 價量');

        const mxPickBtn = renderer!.root.findAllByType('button').find(
            (b) => b.props.title === '切換連動商品至 MXFR1',
        );
        expect(mxPickBtn).toBeDefined();
        await act(async () => mxPickBtn!.props.onClick());
        expect(onPick).toHaveBeenLastCalledWith('MXFR1');

        const microBtn = renderer!.root.findAllByType('button').find(
            (b) => b.props.title === '微型臺指近月（TMFR1）',
        );
        expect(microBtn).toBeDefined();
        await act(async () => microBtn!.props.onClick());
        await flush();

        expect(mocks.store.get('sj-pro-ivmonitor-fut')).toBe('TMFR1');
        expect(mocks.useQuote).toHaveBeenLastCalledWith('TMFR1');
        expect(mocks.ensureContract).toHaveBeenCalledWith('TMFR1', 'FUT');
        expect(textOf(renderer!.toJSON())).toContain('TMFR1 價量');

        const tmPickBtn = renderer!.root.findAllByType('button').find(
            (b) => b.props.title === '切換連動商品至 TMFR1',
        );
        await act(async () => tmPickBtn!.props.onClick());
        expect(onPick).toHaveBeenLastCalledWith('TMFR1');

        const bigBtn = renderer!.root.findAllByType('button').find(
            (b) => b.props.title === '臺股期貨近月（TXFR1）',
        );
        expect(bigBtn).toBeDefined();
        await act(async () => bigBtn!.props.onClick());
        await flush();

        expect(mocks.store.get('sj-pro-ivmonitor-fut')).toBe('TXFR1');
        expect(mocks.useQuote).toHaveBeenLastCalledWith('TXFR1');
        expect(mocks.ensureContract).toHaveBeenCalledWith('TXFR1', 'FUT');
        expect(textOf(renderer!.toJSON())).toContain('TXFR1 價量');
    });

    it('restores saved futures contract from localStorage and falls back to MXFR1 on invalid value', async () => {
        mocks.store.set('sj-pro-ivmonitor-fut', 'TMFR1');
        await act(async () => {
            renderer = create(createElement(IvMonitorPanel, { onPick: vi.fn() }));
        });
        await flush();
        expect(mocks.useQuote).toHaveBeenCalledWith('TMFR1');
        expect(textOf(renderer!.toJSON())).toContain('TMFR1 價量');

        act(() => renderer!.unmount());
        renderer = null;

        mocks.useQuote.mockClear();
        mocks.store.set('sj-pro-ivmonitor-fut', 'INVALID');
        await act(async () => {
            renderer = create(createElement(IvMonitorPanel, { onPick: vi.fn() }));
        });
        await flush();
        expect(mocks.useQuote).toHaveBeenCalledWith('MXFR1');
        expect(textOf(renderer!.toJSON())).toContain('MXFR1 價量');
    });
});
