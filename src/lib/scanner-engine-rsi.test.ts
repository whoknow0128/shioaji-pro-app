import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle, KBars, SseTick } from './types/market';
import type { ContractBase } from './types/contract';
import { wallClockToUtc } from './utils/kbars';

const mocks = vi.hoisted(() => ({
    ensureContract: vi.fn(),
    retainQuote: vi.fn(() => vi.fn()),
    fetchKbars: vi.fn(),
    notify: vi.fn(),
    targets: [] as any[],
    updateScanTarget: vi.fn(),
    recordScannerTrigger: vi.fn(),
}));

vi.mock('./contracts-cache', () => ({
    ensureContract: mocks.ensureContract,
}));

vi.mock('./quote-ownership', () => ({
    retainQuote: mocks.retainQuote,
}));

vi.mock('./shioaji', () => ({
    fetchKbars: mocks.fetchKbars,
}));

vi.mock('./trade', () => ({
    notify: mocks.notify,
    placeQuickOrder: vi.fn(),
}));

vi.mock('./main-window-commands', () => ({
    claimExecutor: vi.fn(() => ({ acquired: Promise.resolve() })),
    isExecutor: () => true,
    isMainWindow: () => true,
}));

vi.mock('./window-role', () => ({
    isChildWindow: () => false,
}));

vi.mock('./scanner-store', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./scanner-store')>();
    return {
        ...actual,
        getScanTargets: () => mocks.targets,
        updateScanTarget: mocks.updateScanTarget,
        recordScannerTrigger: mocks.recordScannerTrigger,
    };
});

function makeCandles(closes: number[], startDt = '2026-12-10 09:01:00', stepMin = 1): Candle[] {
    const startSec = wallClockToUtc(startDt);
    return closes.map((close, idx) => ({
        time: startSec + idx * stepMin * 60,
        open: close,
        high: close,
        low: close,
        close,
        volume: 100,
    }));
}

function makeKbars(closes: number[], startDt = '2026-12-10 09:01:00', stepMin = 1): KBars {
    const startSec = wallClockToUtc(startDt);
    const pad = (n: number) => String(n).padStart(2, '0');
    const datetime: string[] = [];
    for (let i = 0; i < closes.length; i++) {
        const d = new Date((startSec + i * stepMin * 60) * 1000);
        datetime.push(
            `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00`,
        );
    }
    return {
        datetime,
        Open: closes,
        High: closes,
        Low: closes,
        Close: closes,
        Volume: closes.map(() => 100),
        Amount: closes.map((c) => c * 100),
    };
}

const stock2330: ContractBase = {
    code: '2330',
    security_type: 'STK',
    region: 'TW',
    exchange: 'TSE',
    target_code: null,
};

describe('scanner-engine RSI conditions', () => {
    beforeEach(() => {
        vi.resetModules();
        mocks.ensureContract.mockReset();
        mocks.retainQuote.mockReset();
        mocks.retainQuote.mockReturnValue(vi.fn());
        mocks.fetchKbars.mockReset();
        mocks.notify.mockReset();
        mocks.updateScanTarget.mockReset();
        mocks.recordScannerTrigger.mockReset();
        mocks.targets = [];
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('evaluates rsi_above, rsi_below, rsi_cross_up, and rsi_cross_down accurately', async () => {
        const { evaluateRsiCondition } = await import('./scanner-engine');

        // Steady uptrend -> RSI = 100
        const upCandles = makeCandles([100, 101, 102, 103, 104, 105, 106, 107]);
        expect(evaluateRsiCondition({ id: '1', type: 'rsi_above', threshold: 70, params: { timeframe: 1, rsi_period: 6 } }, upCandles)).toMatchObject({
            met: true,
        });
        expect(evaluateRsiCondition({ id: '2', type: 'rsi_below', threshold: 30, params: { timeframe: 1, rsi_period: 6 } }, upCandles)).toEqual({
            met: false,
        });

        // Steady downtrend -> RSI = 0
        const downCandles = makeCandles([107, 106, 105, 104, 103, 102, 101, 100]);
        expect(evaluateRsiCondition({ id: '3', type: 'rsi_below', threshold: 30, params: { timeframe: 1, rsi_period: 6 } }, downCandles)).toMatchObject({
            met: true,
        });

        // Downtrend then sharp bounce -> prevRSI = 0 (<= 30), currRSI > 30 => rsi_cross_up triggers
        const bounceCandles = makeCandles([110, 109, 108, 107, 106, 105, 104, 103, 109]);
        const crossUp = evaluateRsiCondition({ id: '4', type: 'rsi_cross_up', threshold: 30, params: { timeframe: 1, rsi_period: 6 } }, bounceCandles);
        expect(crossUp.met).toBe(true);
        expect(crossUp.note).toContain('RSI(6):');

        // Continuation bar after cross -> prevRSI > 30 so rsi_cross_up must NOT fire again
        const afterBounce = makeCandles([110, 109, 108, 107, 106, 105, 104, 103, 109, 110]);
        expect(evaluateRsiCondition({ id: '5', type: 'rsi_cross_up', threshold: 30, params: { timeframe: 1, rsi_period: 6 } }, afterBounce).met).toBe(false);

        // Uptrend then sharp drop -> prevRSI = 100 (>= 70), currRSI < 70 => rsi_cross_down triggers
        const dropCandles = makeCandles([100, 101, 102, 103, 104, 105, 106, 107, 101]);
        const crossDown = evaluateRsiCondition({ id: '6', type: 'rsi_cross_down', threshold: 70, params: { timeframe: 1, rsi_period: 6 } }, dropCandles);
        expect(crossDown.met).toBe(true);
    });

    it('aggregates timeframe and guards flat prices and invalid thresholds', async () => {
        const { evaluateRsiCondition } = await import('./scanner-engine');

        // 5-minute aggregation: 5 bars per 5m candle, 8 5m candles trending down (40 1m bars)
        const closes: number[] = [];
        for (let b = 0; b < 8; b++) {
            for (let m = 0; m < 5; m++) {
                closes.push(200 - b * 2);
            }
        }
        const candles = makeCandles(closes, '2026-12-10 09:01:00', 1);
        const res = evaluateRsiCondition({ id: '1', type: 'rsi_below', threshold: 30, params: { timeframe: 5, rsi_period: 6 } }, candles);
        expect(res.met).toBe(true);
        expect(res.note).toContain('5分K RSI(6)');

        // Flat prices -> RSI should be 50 (not 100), so rsi_above 70 is false
        const flat = makeCandles(new Array(20).fill(100));
        expect(evaluateRsiCondition({ id: '2', type: 'rsi_above', threshold: 70, params: { timeframe: 1, rsi_period: 6 } }, flat).met).toBe(false);

        // Missing / invalid threshold -> false
        expect(evaluateRsiCondition({ id: '3', type: 'rsi_above', params: { timeframe: 1, rsi_period: 6 } }, candles).met).toBe(false);
    });

    it('fetches sufficient history for daily RSI and triggers notification on live ticks', async () => {
        const { syncScannerSubscriptions, handleScannerTick } = await import('./scanner-engine');

        mocks.ensureContract.mockResolvedValue(stock2330);
        // 8 bars of descending prices on 1m so RSI(6) = 0; live tick jumps price to cross above 30
        mocks.fetchKbars.mockResolvedValue(
            makeKbars([110, 109, 108, 107, 106, 105, 104, 103], '2026-12-10 09:01:00', 1),
        );

        mocks.targets = [
            {
                id: 'scan-rsi-1',
                code: '2330',
                conditions: [
                    { id: 'c1', type: 'rsi_cross_up', threshold: 30, params: { timeframe: 1, rsi_period: 6 } },
                ],
                action: 'alert',
                active: true,
                status: 'monitoring',
                repeat: false,
            },
        ];

        await syncScannerSubscriptions();
        expect(mocks.fetchKbars).toHaveBeenCalledTimes(1);

        // Tick at 09:08 (still inside 09:08 bucket or new 09:09 bucket): jump close to 109 -> RSI crosses above 30
        const tick: SseTick = {
            code: '2330',
            date: '2026-12-10',
            time: '09:08:30.000',
            open: '109',
            high: '109',
            low: '109',
            close: '109',
            volume: 10,
            total_volume: 1000,
            tick_type: 1,
            bid_side_total_vol: 0,
            ask_side_total_vol: 0,
            simtrade: false,
        };
        handleScannerTick(tick);

        expect(mocks.notify).toHaveBeenCalledTimes(1);
        expect(mocks.notify).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'ok',
                title: '策略監控條件成立！',
                channel: 'strategy-scanner',
            }),
        );
        const body = mocks.notify.mock.calls[0]?.[0]?.body as string;
        expect(body).toContain('[1分K] RSI(6) 向上突破 30');
        expect(body).toContain('1分K RSI(6):');
        expect(mocks.recordScannerTrigger).toHaveBeenCalledTimes(1);
        expect(mocks.updateScanTarget).toHaveBeenCalledWith('scan-rsi-1', { active: false, status: 'triggered' });
    });

    it('requests >= 90 days and preserves > 1500 bars for daily RSI strategies', async () => {
        const { syncScannerSubscriptions, handleScannerTick } = await import('./scanner-engine');

        mocks.ensureContract.mockResolvedValue(stock2330);
        // Generate 2000 1m bars across 20 days (100 bars per day) descending
        const closes: number[] = [];
        const datetime: string[] = [];
        const pad = (n: number) => String(n).padStart(2, '0');
        for (let day = 1; day <= 20; day++) {
            for (let m = 0; m < 100; m++) {
                const hr = 9 + Math.floor(m / 60);
                const min = (m % 60) + 1;
                const dHr = min === 60 ? hr + 1 : hr;
                const dMin = min === 60 ? 0 : min;
                datetime.push(`2026-11-${pad(day)} ${pad(dHr)}:${pad(dMin)}:00`);
                closes.push(200 - day);
            }
        }
        mocks.fetchKbars.mockResolvedValue({
            datetime,
            Open: closes,
            High: closes,
            Low: closes,
            Close: closes,
            Volume: closes.map(() => 10),
            Amount: closes.map((c) => c * 10),
        });

        mocks.targets = [
            {
                id: 'scan-rsi-daily',
                code: '2330',
                conditions: [
                    { id: 'c1', type: 'rsi_below', threshold: 30, params: { timeframe: 1440, rsi_period: 14 } },
                ],
                action: 'alert',
                active: true,
                status: 'monitoring',
                repeat: false,
            },
        ];

        await syncScannerSubscriptions();
        const [, startArg, endArg] = mocks.fetchKbars.mock.calls[0]!;
        const diffDays = Math.round((Date.parse(endArg) - Date.parse(startArg)) / 86_400_000);
        expect(diffDays).toBeGreaterThanOrEqual(90);

        // If 2000 bars had been truncated to 1500, only 15 days would remain (15 bars = only 1 RSI(14) point, or <15 if partial),
        // whereas keeping all 20 days guarantees RSI(14) < 30 evaluates and triggers on live tick.
        handleScannerTick({
            code: '2330',
            date: '2026-11-20',
            time: '13:00:00.000',
            open: '175',
            high: '175',
            low: '175',
            close: '175',
            volume: 5,
            total_volume: 500,
            tick_type: 1,
            bid_side_total_vol: 0,
            ask_side_total_vol: 0,
            simtrade: false,
        });

        expect(mocks.notify).toHaveBeenCalledTimes(1);
    });
});
