import { describe, expect, it } from 'vitest';
import {
    DEF_BY_TYPE,
    instanceLabel,
    newInstance,
    outputStyle,
} from './indicator-defs';
import {
    IndicatorInstanceService,
    initializeIndicatorPanels,
} from './indicator-instance-service';
import {
    computeSessionVolumeProfiles,
    POC_PERIOD_CALENDAR_DAY,
    POC_PERIOD_MONTH,
    POC_PERIOD_SESSION_SPLIT,
    POC_PERIOD_TRADING_DAY,
    POC_PERIOD_VISIBLE,
    POC_PERIOD_WEEK,
} from './indicators-poc';
import { SessionVolumeProfilePrimitive } from './poc-profile-primitive';
import type { Candle } from './types/market';
import { aggregate, wallClockToUtc } from './utils/kbars';

function bar(
    dt: string,
    low: number,
    high: number,
    close: number,
    volume: number,
): Candle {
    return {
        time: wallClockToUtc(dt),
        open: close,
        high,
        low,
        close,
        volume,
    };
}

describe('computeSessionVolumeProfiles', () => {
    it('splits futures sessions (15:00 trading day), computes completed & developing profiles and naked POCs', () => {
        const bars: Candle[] = [
            // Period 0 (12/01 day): POC near 109 (never revisited -> active nPOC if within nakedPct, or dropped if > nakedPct)
            bar('2026-12-01T09:00:00', 100, 110, 102, 10),
            bar('2026-12-01T09:05:00', 108, 110, 109, 500),
            // Period 1 (12/01 15:00 night + 12/02 09:00 day): POC near 101
            bar('2026-12-01T15:05:00', 100, 102, 101, 600),
            bar('2026-12-02T09:00:00', 100, 106, 105, 20),
            // Period 2 (12/02 15:00 night, developing): touches 101 (so Period 1's nPOC is touched!), does NOT reach 109
            bar('2026-12-02T15:05:00', 100, 103, 102, 100),
            bar('2026-12-02T15:10:00', 102, 105, 104, 150),
        ];

        const res = computeSessionVolumeProfiles(bars, {
            periodMode: POC_PERIOD_TRADING_DAY,
            rows: 10,
            vaPct: 70,
            keepN: 8,
            showDev: true,
            showNaked: true,
            nakedMax: 10,
            nakedPct: 10,
            hasNightSession: true,
            supportsSessionSplit: true,
            tfMinutes: 5,
        });

        // 2 completed + 1 developing
        expect(res.profiles).toHaveLength(3);
        expect(res.profiles[0]!.developing).toBe(false);
        expect(res.profiles[1]!.developing).toBe(false);
        expect(res.profiles[2]!.developing).toBe(true);

        // Completed Period 0 POC around 109
        expect(res.profiles[0]!.pocPrice).toBeGreaterThan(107.5);
        expect(res.profiles[0]!.pocPrice).toBeLessThanOrEqual(110);
        // Completed Period 1 POC around 101
        expect(res.profiles[1]!.pocPrice).toBeGreaterThanOrEqual(100);
        expect(res.profiles[1]!.pocPrice).toBeLessThanOrEqual(102);

        // Invariant: val <= poc <= vah
        for (const p of res.profiles) {
            expect(p.valPrice).toBeLessThanOrEqual(p.pocPrice);
            expect(p.pocPrice).toBeLessThanOrEqual(p.vahPrice);
        }

        // Naked POCs: Period 0's 109 remains untouched; Period 1's ~101 is touched in Period 2 (bar 4)
        const untouched = res.nakedPocs.filter((n) => !n.touched);
        const touched = res.nakedPocs.filter((n) => n.touched);
        expect(untouched).toHaveLength(1);
        expect(untouched[0]!.price).toBeCloseTo(res.profiles[0]!.pocPrice, 8);
        expect(touched).toHaveLength(1);
        expect(touched[0]!.endIndex).toBe(4);
    });

    it('drops far naked POCs beyond nakedPct and caps active naked POCs by nakedMax and keepN', () => {
        const bars: Candle[] = [
            // Period 0 at 100 (far from final close 200 -> dropped by nakedPct=3%)
            bar('2026-12-01T09:00:00', 99, 101, 100, 100),
            // Period 1 at 198 (within 3% of 200)
            bar('2026-12-02T09:00:00', 197, 199, 198, 100),
            // Period 2 at 196 (within 3% of 200)
            bar('2026-12-03T09:00:00', 195, 197, 196, 100),
            // Period 3 (developing) at 200
            bar('2026-12-04T09:00:00', 199.5, 200.5, 200, 100),
        ];

        const res = computeSessionVolumeProfiles(bars, {
            periodMode: POC_PERIOD_CALENDAR_DAY,
            rows: 10,
            keepN: 2,
            showDev: true,
            showNaked: true,
            nakedMax: 1,
            nakedPct: 3,
            tfMinutes: 5,
        });

        // keepN=2 completed (Period 1 & Period 2) + 1 developing (Period 3)
        expect(res.profiles).toHaveLength(3);
        expect(res.profiles[0]!.startIndex).toBe(1);
        // Period 0 (100) dropped by nakedPct, Period 1 (198) dropped by nakedMax=1 -> only Period 2 (196)
        expect(res.nakedPocs).toHaveLength(1);
        expect(res.nakedPocs[0]!.price).toBeCloseTo(195.9, 5);
    });

    it('supports sessionSplit, week, and month period modes', () => {
        const bars: Candle[] = [
            bar('2026-11-30T15:05:00', 100, 102, 101, 100), // Mon Nov 30 night
            bar('2026-12-01T08:50:00', 104, 106, 105, 100), // Tue Dec 1 day
            bar('2026-12-07T09:00:00', 110, 112, 111, 100), // Next week (Mon Dec 7)
        ];

        const split = computeSessionVolumeProfiles(bars, {
            periodMode: POC_PERIOD_SESSION_SPLIT,
            hasNightSession: true,
            supportsSessionSplit: true,
            tfMinutes: 5,
        });
        expect(split.profiles).toHaveLength(3);

        const weekly = computeSessionVolumeProfiles(bars, {
            periodMode: POC_PERIOD_WEEK,
            tfMinutes: 5,
        });
        // Nov 30 + Dec 1 share same week, Dec 7 is next week
        expect(weekly.profiles).toHaveLength(2);

        const monthly = computeSessionVolumeProfiles(bars, {
            periodMode: POC_PERIOD_MONTH,
            tfMinutes: 5,
        });
        // Nov 30 vs Dec 1..7
        expect(monthly.profiles).toHaveLength(2);
    });

    it('uses 1m rawBars on 1D futures timeframe when night session rolls to next trading day', () => {
        const rawBars: Candle[] = [
            // 週五 2026-12-04 15:01 夜盤（併入週一 12-07）重倉在 100
            bar('2026-12-04T15:01:00', 99.5, 100.5, 100, 900),
            // 週一 2026-12-07 09:00 日盤少量在 110
            bar('2026-12-07T09:00:00', 109.5, 110.5, 110, 10),
        ];
        const daily = aggregate(rawBars, 1440, { twFuturesResetHour: 15 });
        expect(daily.map((b) => b.time)).toEqual([wallClockToUtc('2026-12-07T00:00:00')]);
        const data = computeSessionVolumeProfiles(daily, {
            periodMode: POC_PERIOD_TRADING_DAY,
            rows: 11,
            keepN: 5,
            showDev: true,
            showNaked: false,
            hasNightSession: true,
            supportsSessionSplit: true,
            tfMinutes: 1440,
            rawBars,
        });
        expect(data.profiles).toHaveLength(1);
        expect(data.profiles[0]!.pocPrice).toBeLessThan(102);
    });

    it('uses 1m rawBars on >= 5m timeframes for finer row distribution', () => {
        const rawBars: Candle[] = [
            bar('2026-12-02T09:01:00', 100, 110, 105, 10),
            bar('2026-12-02T09:02:00', 110, 120, 118, 10),
            bar('2026-12-02T09:03:00', 117, 119, 118, 500),
            bar('2026-12-02T09:04:00', 117, 119, 118, 500),
            bar('2026-12-02T09:05:00', 117, 119, 118, 500),
        ];
        const bars5m = aggregate(rawBars, 5);

        const withRaw = computeSessionVolumeProfiles(bars5m, {
            rows: 20,
            tfMinutes: 5,
            rawBars,
        });
        expect(withRaw.profiles).toHaveLength(1);
        expect(withRaw.profiles[0]!.pocPrice).toBeGreaterThanOrEqual(117);
        expect(withRaw.profiles[0]!.pocPrice).toBeLessThanOrEqual(119);
    });

    it('registers poc in INDICATOR_DEFS and validates all params through IndicatorInstanceService', () => {
        const def = DEF_BY_TYPE.get('poc')!;
        expect(def).toBeDefined();
        expect(def.category).toBe('overlay');
        expect(typeof def.computeProfiles).toBe('function');

        const inst = newInstance('poc');
        expect(instanceLabel(inst)).toBe('POC');
        expect(instanceLabel({ ...inst, params: { ...inst.params, periodMode: 1 } })).toBe('POC(分盤)');
        expect(instanceLabel({ ...inst, params: { ...inst.params, periodMode: 2 } })).toBe('POC(日曆)');
        expect(instanceLabel({ ...inst, params: { ...inst.params, periodMode: 3 } })).toBe('POC(週)');
        expect(instanceLabel({ ...inst, params: { ...inst.params, periodMode: 4 } })).toBe('POC(月)');
        expect(instanceLabel({ ...inst, params: { ...inst.params, periodMode: 5 } })).toBe('POC(可視)');
        expect(outputStyle(inst, def, 'poc').color).toBe('#F23645');

        const ws = initializeIndicatorPanels({
            blocks: [{ id: 'chart-1', type: 'chart', pin: null }],
            layout: [],
        });
        let workspace = ws;
        const service = new IndicatorInstanceService({
            getWorkspace: () => workspace,
            updateWorkspace: (next) => {
                workspace = next;
            },
        });
        service.registerPanel('chart-1');
        const mounted = service.mount('chart-1', 'poc', {
            periodMode: 3,
            rows: 25,
            vaPct: 75,
            keepN: 5,
            histW: 40,
            nakedPct: 4.5,
        });
        expect(mounted.instance.params.rows).toBe(25);
    });

    it('recalculates POC dynamically as the visible logical range changes in VPVR mode', () => {
        const bars: Candle[] = [
            bar('2026-12-01T09:00:00', 100, 102, 101, 200),
            bar('2026-12-01T09:05:00', 100, 102, 101, 200),
            bar('2026-12-01T09:10:00', 118, 120, 119, 800),
            bar('2026-12-01T09:15:00', 118, 120, 119, 800),
        ];

        const data = computeSessionVolumeProfiles(bars, {
            periodMode: POC_PERIOD_VISIBLE,
            rows: 10,
            vaPct: 70,
            tfMinutes: 5,
        });
        expect(data.visibleRange).toBeDefined();

        const pLeft = data.visibleRange!.computeRange(0, 1)!;
        expect(pLeft.pocPrice).toBeGreaterThanOrEqual(100);
        expect(pLeft.pocPrice).toBeLessThanOrEqual(102);

        const pAll = data.visibleRange!.computeRange(0, 3)!;
        expect(pAll.pocPrice).toBeGreaterThanOrEqual(117);
        expect(pAll.pocPrice).toBeLessThanOrEqual(120);
    });
});

describe('SessionVolumeProfilePrimitive', () => {
    it('draws histogram bars, solid/dashed POC & VA lines, and naked POC lines + labels', () => {
        const bars: Candle[] = [
            bar('2026-12-01T09:00:00', 100, 110, 108, 300),
            bar('2026-12-01T09:05:00', 107, 110, 109, 500),
            bar('2026-12-02T09:00:00', 112, 116, 114, 200),
        ];
        const data = computeSessionVolumeProfiles(bars, {
            periodMode: POC_PERIOD_CALENDAR_DAY,
            rows: 10,
            nakedPct: 20,
            tfMinutes: 5,
        });

        const fills: { x: number; y: number; w: number; h: number; style: unknown }[] = [];
        const strokes: { dash: unknown; style: unknown; x1: number; x2: number }[] = [];
        const texts: { text: string; x: number }[] = [];
        let fillStyle: unknown;
        let strokeStyle: unknown;
        let dash: unknown = [];
        let curX = 0;

        const ctx = {
            set fillStyle(v: unknown) { fillStyle = v; },
            set strokeStyle(v: unknown) { strokeStyle = v; },
            set lineWidth(_: unknown) {},
            set font(_: unknown) {},
            set textAlign(_: unknown) {},
            set textBaseline(_: unknown) {},
            setLineDash: (d: unknown) => { dash = [...(d as number[])]; },
            fillRect: (x: number, y: number, w: number, h: number) => {
                fills.push({ x, y, w, h, style: fillStyle });
            },
            fillText: (text: string, x: number) => {
                texts.push({ text, x });
            },
            beginPath: () => {},
            moveTo: (x: number) => { curX = x; },
            lineTo: (x: number) => {
                strokes.push({ dash: [...(dash as number[])], style: strokeStyle, x1: curX, x2: x });
            },
            stroke: () => {},
        };

        const prim = new SessionVolumeProfilePrimitive({
            data,
            showHist: true,
            histW: 35,
            showPOC: true,
            showVA: true,
            showNodes: true,
            showNaked: true,
            formatPrice: (p) => p.toFixed(1),
            styles: {
                poc: { color: '#F23645', opacity: 100, width: 2, visible: true },
                va: { color: '#2962FF', opacity: 100, width: 1, visible: true },
                vaRow: { color: '#2962FF', opacity: 100, width: 1, visible: true },
                outRow: { color: '#787B86', opacity: 100, width: 1, visible: true },
                hvn: { color: '#2962FF', opacity: 100, width: 1, visible: true },
                lvn: { color: '#FF9800', opacity: 100, width: 1, visible: true },
                naked: { color: '#F23645', opacity: 100, width: 1, visible: true },
            },
        });
        expect(prim.paneViews()[0]!.zOrder!()).toBe('bottom');

        prim.attached({
            chart: {
                timeScale: () => ({
                    logicalToCoordinate: (l: number) => 100 + l * 20,
                    timeToCoordinate: () => null,
                }),
            },
            series: {
                priceToCoordinate: (p: number) => 300 - (p - 100) * 10,
            },
            requestUpdate: () => {},
        } as never);

        prim.paneViews()[0]!.renderer()!.draw({
            useBitmapCoordinateSpace: (fn: (s: unknown) => void) =>
                fn({
                    context: ctx,
                    horizontalPixelRatio: 1,
                    verticalPixelRatio: 1,
                    bitmapSize: { width: 800, height: 400 },
                    mediaSize: { width: 800, height: 400 },
                }),
        } as never);

        expect(fills.length).toBeGreaterThan(0);
        // Completed period draws solid lines ([]), developing draws dashed ([4, 3]), nPOC draws dotted ([2, 2])
        expect(strokes.some((s) => (s.dash as number[]).length === 0)).toBe(true);
        expect(strokes.some((s) => JSON.stringify(s.dash) === '[4,3]')).toBe(true);
        expect(strokes.some((s) => JSON.stringify(s.dash) === '[2,2]')).toBe(true);
        expect(texts.some((t) => t.text.startsWith('nPOC '))).toBe(true);
    });

    it('renders dynamic VPVR profile from visible logical range', () => {
        const bars: Candle[] = [
            bar('2026-12-01T09:00:00', 100, 102, 101, 100),
            bar('2026-12-01T09:05:00', 100, 102, 101, 100),
            bar('2026-12-01T09:10:00', 110, 112, 111, 500),
        ];
        const data = computeSessionVolumeProfiles(bars, {
            periodMode: POC_PERIOD_VISIBLE,
            rows: 10,
            tfMinutes: 5,
        });

        let curRange = { from: 0, to: 1 };
        const strokes: { y: number }[] = [];
        let fillCount = 0;

        const ctx = {
            set fillStyle(_: unknown) {},
            set strokeStyle(_: unknown) {},
            set lineWidth(_: unknown) {},
            set font(_: unknown) {},
            set textAlign(_: unknown) {},
            set textBaseline(_: unknown) {},
            setLineDash: () => {},
            fillRect: () => { fillCount++; },
            fillText: () => {},
            beginPath: () => {},
            moveTo: () => {},
            lineTo: (_x: number, y: number) => { strokes.push({ y }); },
            stroke: () => {},
        };

        const prim = new SessionVolumeProfilePrimitive({
            data,
            showHist: true,
            histW: 35,
            showPOC: true,
            showVA: true,
            showNodes: true,
            showNaked: true,
            formatPrice: (p) => p.toFixed(1),
            styles: {
                poc: { color: '#F23645', opacity: 100, width: 2, visible: true },
                va: { color: '#2962FF', opacity: 100, width: 1, visible: true },
                vaRow: { color: '#2962FF', opacity: 100, width: 1, visible: true },
                outRow: { color: '#787B86', opacity: 100, width: 1, visible: true },
                hvn: { color: '#2962FF', opacity: 100, width: 1, visible: true },
                lvn: { color: '#FF9800', opacity: 100, width: 1, visible: true },
                naked: { color: '#F23645', opacity: 100, width: 1, visible: true },
            },
        });

        prim.attached({
            chart: {
                timeScale: () => ({
                    logicalToCoordinate: (l: number) => 100 + l * 20,
                    timeToCoordinate: () => null,
                    getVisibleLogicalRange: () => curRange,
                }),
            },
            series: {
                priceToCoordinate: (p: number) => 300 - (p - 100) * 10,
            },
            requestUpdate: () => {},
        } as never);

        const draw = () =>
            prim.paneViews()[0]!.renderer()!.draw({
                useBitmapCoordinateSpace: (fn: (s: unknown) => void) =>
                    fn({
                        context: ctx,
                        horizontalPixelRatio: 1,
                        verticalPixelRatio: 1,
                        bitmapSize: { width: 800, height: 400 },
                        mediaSize: { width: 800, height: 400 },
                    }),
            } as never);

        draw();
        const yFirst = strokes[0]!.y; // POC around 101 -> y ~ 290
        expect(fillCount).toBeGreaterThan(0);

        strokes.length = 0;
        curRange = { from: 0, to: 2 };
        draw();
        const yExpanded = strokes[0]!.y; // POC shifted up toward 111 -> smaller y
        expect(yExpanded).toBeLessThan(yFirst);
    });
});
