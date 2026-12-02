import { describe, expect, it } from 'vitest';
import {
    vwap,
    VWAP_MODE_CALENDAR_DAY,
    VWAP_MODE_SESSION_SPLIT,
    VWAP_MODE_TRADING_DAY,
} from './indicators';
import { DEF_BY_TYPE, instanceLabel, newInstance } from './indicator-defs';
import type { Candle } from './types/market';
import { wallClockToUtc } from './utils/kbars';

function bar(dt: string, price: number, volume = 10): Candle {
    return {
        time: wallClockToUtc(dt),
        open: price,
        high: price,
        low: price,
        close: price,
        volume,
    };
}

describe('vwap futures trading day & session reset', () => {
    const futuresBars: Candle[] = [
        bar('2026-12-02T13:45:00', 100, 10), // previous day session close
        bar('2026-12-02T15:01:00', 200, 10), // new futures trading day (night open)
        bar('2026-12-03T00:05:00', 400, 10), // post-midnight in same night session
        bar('2026-12-03T08:46:00', 600, 10), // next calendar day morning day session open
        bar('2026-12-03T15:01:00', 900, 10), // next futures trading day (15:00 night open)
    ];

    it('tradingDay mode (default) resets futures at 15:00 and stays continuous across midnight and 08:45', () => {
        const out = vwap(futuresBars, {
            mode: VWAP_MODE_TRADING_DAY,
            hasNightSession: true,
            supportsSessionSplit: true,
            tfMinutes: 1,
        });
        expect(out.map((p) => p.value)).toEqual([
            100, // 12/02 13:45
            200, // 12/02 15:01 reset!
            300, // 12/03 00:05 (200+400)/2 — NOT reset at 00:00
            400, // 12/03 08:46 (200+400+600)/3 — same trading day
            900, // 12/03 15:01 reset!
        ]);
    });

    it('sessionSplit mode resets at both 15:00 night open and 08:45 day open, without resetting at 00:00', () => {
        const out = vwap(futuresBars, {
            mode: VWAP_MODE_SESSION_SPLIT,
            hasNightSession: true,
            supportsSessionSplit: true,
            tfMinutes: 5,
        });
        expect(out.map((p) => p.value)).toEqual([
            100, // 12/02 day
            200, // 12/02 night open reset
            300, // 12/03 00:05 same night session (NOT reset at 00:00)
            600, // 12/03 08:46 day open reset!
            900, // 12/03 15:01 night open reset!
        ]);
    });

    it('calendarDay mode resets at 00:00 midnight', () => {
        const out = vwap(futuresBars, {
            mode: VWAP_MODE_CALENDAR_DAY,
            hasNightSession: true,
            supportsSessionSplit: true,
            tfMinutes: 1,
        });
        expect(out.map((p) => p.value)).toEqual([
            100, // 12/02 13:45
            150, // 12/02 15:01 accumulated with 12/02 day
            400, // 12/03 00:05 reset at midnight
            500, // 12/03 08:46 accumulated with 00:05
            633.3333333333334, // 12/03 15:01 accumulated with 12/03
        ]);
    });

    it('stocks and daily charts reset per calendar day even in tradingDay/sessionSplit mode', () => {
        const stockOut = vwap(futuresBars, {
            mode: VWAP_MODE_TRADING_DAY,
            hasNightSession: false,
            tfMinutes: 1,
        });
        expect(stockOut[0]!.value).toBe(100);
        expect(stockOut[1]!.value).toBe(150);
        expect(stockOut[2]!.value).toBe(400);

        const dailyBars: Candle[] = [
            bar('2026-12-02T00:00:00', 100, 10),
            bar('2026-12-03T00:00:00', 200, 10),
        ];
        const dailyOut = vwap(dailyBars, {
            mode: VWAP_MODE_SESSION_SPLIT,
            hasNightSession: true,
            supportsSessionSplit: true,
            tfMinutes: 1440,
        });
        expect(dailyOut.map((p) => p.value)).toEqual([100, 200]);
    });

    it('vwap indicator def defaults to tradingDay (15:00) and formats legend labels cleanly', () => {
        const def = DEF_BY_TYPE.get('vwap')!;
        const inst = newInstance('vwap');
        expect(inst.params.mode).toBe(0);
        expect(instanceLabel(inst)).toBe('VWAP');
        expect(instanceLabel({ ...inst, params: { mode: 1 } })).toBe('VWAP(分盤)');
        expect(instanceLabel({ ...inst, params: { mode: 2 } })).toBe('VWAP(日曆)');

        const out = def.compute(futuresBars, {}, {
            securityType: 'FUT',
            region: 'TW',
            supportsSessionSplit: true,
            tfMinutes: 1,
        });
        expect(out.line!.map((p) => p.value)).toEqual([100, 200, 300, 400, 900]);
    });
});
