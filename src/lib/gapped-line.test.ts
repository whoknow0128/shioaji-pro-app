// GappedLinePrimitive 與 addIndicatorLineSeries 單元測試：
// 驗證含缺值（如 SuperTrend 多空切換）的折線會依連續區段分開描線，不會跨過空白段連成直線。
import { describe, expect, it, vi } from 'vitest';
import {
    addIndicatorLineSeries,
    createPaneLevelLines,
    GappedLinePrimitive,
    hasLineGaps,
    levelAutoscaleOption,
} from './gapped-line';
import { supertrend, type IndicatorPoint } from './indicators';
import type { Candle } from './types/market';

const T0 = 1_791_400_000;
const pt = (i: number, value?: number): IndicatorPoint => ({
    time: T0 + i * 300,
    ...(value === undefined ? {} : { value }),
});

interface Calls {
    beginPath: number;
    stroke: number;
    moveTo: [number, number][];
    lineTo: [number, number][];
    dash: unknown[];
    strokeStyle?: unknown;
    lineWidth?: unknown;
    lineCap?: unknown;
    lineJoin?: unknown;
}

function fakeTarget(w = 800, h = 400, hr = 1, vr = 1) {
    const calls: Calls = {
        beginPath: 0,
        stroke: 0,
        moveTo: [],
        lineTo: [],
        dash: [],
    };
    const ctx = {
        set strokeStyle(v: unknown) { calls.strokeStyle = v; },
        set lineWidth(v: unknown) { calls.lineWidth = v; },
        set lineCap(v: unknown) { calls.lineCap = v; },
        set lineJoin(v: unknown) { calls.lineJoin = v; },
        beginPath: () => { calls.beginPath++; },
        stroke: () => { calls.stroke++; },
        moveTo: (x: number, y: number) => { calls.moveTo.push([x, y]); },
        lineTo: (x: number, y: number) => { calls.lineTo.push([x, y]); },
        setLineDash: (d: unknown) => { calls.dash.push(d); },
    };
    const target = {
        useBitmapCoordinateSpace: (fn: (scope: unknown) => void) =>
            fn({
                context: ctx,
                horizontalPixelRatio: hr,
                verticalPixelRatio: vr,
                bitmapSize: { width: w * hr, height: h * vr },
                mediaSize: { width: w, height: h },
            }),
    };
    return { target, calls };
}

function fakeAttach(
    prim: GappedLinePrimitive,
    opts: { nullAt?: number[]; priceNull?: boolean; barSpacing?: number } = {},
) {
    const nullAt = new Set(opts.nullAt ?? []);
    const chart = {
        timeScale: () => ({
            timeToCoordinate: (t: number) => {
                const i = (t - T0) / 300;
                return nullAt.has(i) ? null : i * 10;
            },
            options: () => ({ barSpacing: opts.barSpacing ?? 6 }),
        }),
    };
    const series = {
        priceToCoordinate: (p: number) => (opts.priceNull ? null : 300 - p),
    };
    prim.attached({ chart, series, requestUpdate: () => {} } as never);
    return { chart, series };
}

const draw = (prim: GappedLinePrimitive, t: ReturnType<typeof fakeTarget>) =>
    prim.paneViews()[0]!.renderer()!.draw(t.target as never);

describe('hasLineGaps', () => {
    it('returns false for continuous points and leading/trailing undefineds', () => {
        expect(hasLineGaps([])).toBe(false);
        expect(hasLineGaps([pt(0), pt(1), pt(2)])).toBe(false);
        expect(hasLineGaps([pt(0), pt(1, 10), pt(2, 11), pt(3, 12)])).toBe(false);
        expect(hasLineGaps([pt(0, 10), pt(1, 11), pt(2), pt(3)])).toBe(false);
    });

    it('returns true when an undefined or NaN gap appears between valid values', () => {
        expect(hasLineGaps([pt(0, 10), pt(1), pt(2, 12)])).toBe(true);
        expect(hasLineGaps([pt(0, 10), pt(1, Number.NaN), pt(2, 12)])).toBe(true);
    });
});

describe('GappedLinePrimitive renderer', () => {
    it('breaks into separate strokes across undefined gaps instead of bridging them', () => {
        const prim = new GappedLinePrimitive({
            points: [pt(0, 10), pt(1, 12), pt(2), pt(3), pt(4, 20), pt(5, 22)],
            color: '#1fd286',
            lineWidth: 2,
            lineStyle: 'solid',
            lineType: 'simple',
        });
        fakeAttach(prim);
        const t = fakeTarget();
        draw(prim, t);

        expect(t.calls.beginPath).toBe(2);
        expect(t.calls.stroke).toBe(2);
        expect(t.calls.moveTo).toEqual([
            [0, 290],
            [40, 280],
        ]);
        expect(t.calls.lineTo).toEqual([
            [10, 288],
            [50, 278],
        ]);
        expect(t.calls.strokeStyle).toBe('#1fd286');
        expect(t.calls.lineWidth).toBe(2);
        expect(t.calls.dash[0]).toEqual([]);
    });

    it('draws a horizontal sliver for a single-bar segment', () => {
        const prim = new GappedLinePrimitive({
            points: [pt(0), pt(1, 50), pt(2)],
            color: '#ff4d6a',
            lineWidth: 2,
            lineStyle: 'solid',
            lineType: 'simple',
        });
        fakeAttach(prim, { barSpacing: 8 });
        const t = fakeTarget();
        draw(prim, t);

        expect(t.calls.stroke).toBe(1);
        expect(t.calls.moveTo).toEqual([[6, 250]]);
        expect(t.calls.lineTo).toEqual([[14, 250]]);
    });

    it('supports step lines, dashed style, and HiDPI scaling', () => {
        const prim = new GappedLinePrimitive({
            points: [pt(0, 10), pt(1, 20), pt(2), pt(3, 30), pt(4, 35)],
            color: '#5a89c9',
            lineWidth: 1,
            lineStyle: 'dashed',
            lineType: 'step',
        });
        fakeAttach(prim);
        const t = fakeTarget(800, 400, 2, 2);
        draw(prim, t);

        expect(t.calls.stroke).toBe(2);
        expect(t.calls.lineWidth).toBe(2);
        expect(t.calls.dash[0]).toEqual([8, 8]);
        expect(t.calls.dash.at(-1)).toEqual([]);
        expect(t.calls.moveTo).toEqual([
            [0, 580],
            [60, 540],
        ]);
        expect(t.calls.lineTo).toEqual([
            [20, 580],
            [20, 560],
            [80, 540],
            [80, 530],
        ]);
    });

    it('renders supertrend up and down outputs without bridging opposite-trend gaps', () => {
        const bars: Candle[] = [];
        let c = 100;
        for (let i = 0; i < 45; i++) {
            if (i < 15) c -= 2;
            else if (i < 30) c += 2;
            else if (i < 34) c -= 4;
            else c += i % 2 ? 0.5 : -0.5;
            bars.push({
                time: T0 + i * 300,
                open: c,
                high: c + 1,
                low: c - 1,
                close: c,
                volume: 1,
            });
        }
        const st = supertrend(bars, 10, 3);
        expect(hasLineGaps(st.up)).toBe(true);
        expect(hasLineGaps(st.down)).toBe(true);

        const upPrim = new GappedLinePrimitive({
            points: st.up,
            color: '#1fd286',
            lineWidth: 2,
            lineStyle: 'solid',
            lineType: 'simple',
        });
        fakeAttach(upPrim);
        const upTarget = fakeTarget();
        draw(upPrim, upTarget);

        const downPrim = new GappedLinePrimitive({
            points: st.down,
            color: '#ff4d6a',
            lineWidth: 2,
            lineStyle: 'solid',
            lineType: 'simple',
        });
        fakeAttach(downPrim);
        const downTarget = fakeTarget();
        draw(downPrim, downTarget);

        // 兩段多頭 + 兩段空頭：各自斷開成 2 段，不可連成 1 條長折線
        expect(upTarget.calls.stroke).toBe(2);
        expect(downTarget.calls.stroke).toBe(2);
    });

    it('breaks on null coordinates and draws nothing when detached or empty', () => {
        const prim = new GappedLinePrimitive({
            points: [pt(0, 10), pt(1, 11), pt(2, 12), pt(3, 13)],
            color: '#fff',
            lineWidth: 1,
            lineStyle: 'solid',
            lineType: 'simple',
        });
        const beforeAttach = fakeTarget();
        draw(prim, beforeAttach);
        expect(beforeAttach.calls.stroke).toBe(0);

        fakeAttach(prim, { nullAt: [1] });
        const withNull = fakeTarget();
        draw(prim, withNull);
        expect(withNull.calls.stroke).toBe(2);

        prim.detached();
        const afterDetach = fakeTarget();
        draw(prim, afterDetach);
        expect(afterDetach.calls.stroke).toBe(0);

        expect(prim.paneViews()[0]!.zOrder!()).toBe('normal');
    });
});

describe('addIndicatorLineSeries', () => {
    function fakeChart() {
        const calls: { opts: Record<string, unknown>; data: unknown[]; primitives: unknown[] }[] = [];
        const chart = {
            addSeries: (_type: unknown, opts: Record<string, unknown>) => {
                const entry = { opts, data: [] as unknown[], primitives: [] as unknown[] };
                calls.push(entry);
                return {
                    setData: (d: unknown[]) => { entry.data = d; },
                    attachPrimitive: (p: unknown) => { entry.primitives.push(p); },
                };
            },
        };
        return { chart, calls };
    }

    it('attaches GappedLinePrimitive and hides native line only when gapped and not circles', () => {
        const { chart, calls } = fakeChart();
        const continuous = [pt(0, 10), pt(1, 11), pt(2, 12)];
        const gapped = [pt(0, 10), pt(1), pt(2, 12)];

        addIndicatorLineSeries(chart as never, 0, continuous, continuous as never, {
            color: '#111',
            width: 2 as never,
            dashed: false,
            plot: 'line',
        });
        expect(calls[0]!.opts.lineVisible).toBeUndefined();
        expect(calls[0]!.primitives).toHaveLength(0);

        addIndicatorLineSeries(chart as never, 0, gapped, gapped as never, {
            color: '#222',
            width: 2 as never,
            dashed: false,
            plot: 'line',
        });
        expect(calls[1]!.opts.lineVisible).toBe(false);
        expect(calls[1]!.primitives).toHaveLength(1);
        expect(calls[1]!.primitives[0]).toBeInstanceOf(GappedLinePrimitive);

        addIndicatorLineSeries(chart as never, 0, gapped, gapped as never, {
            color: '#333',
            width: 2 as never,
            dashed: false,
            plot: 'circles',
        });
        expect(calls[2]!.opts.lineVisible).toBe(false);
        expect(calls[2]!.opts.pointMarkersVisible).toBe(true);
        expect(calls[2]!.primitives).toHaveLength(0);
    });
});

describe('sub-pane reference level helpers', () => {
    it('expands autoscale range to always include reference levels such as RSI 30 and 70', () => {
        expect(levelAutoscaleOption(undefined)).toEqual({});
        expect(levelAutoscaleOption([])).toEqual({});

        const opt = levelAutoscaleOption([30, 70]);
        expect(opt.autoscaleInfoProvider).toBeDefined();

        // Narrow RSI range [45, 60] expands to [30, 70]
        expect(
            opt.autoscaleInfoProvider!(() => ({
                priceRange: { minValue: 45, maxValue: 60 },
            })),
        ).toEqual({
            priceRange: { minValue: 30, maxValue: 70 },
        });

        // Extreme RSI range [18, 85] stays [18, 85]
        expect(
            opt.autoscaleInfoProvider!(() => ({
                priceRange: { minValue: 18, maxValue: 85 },
            })),
        ).toEqual({
            priceRange: { minValue: 18, maxValue: 85 },
        });
    });

    it('creates dashed price lines with visible axis labels for each level', () => {
        const lines: Record<string, unknown>[] = [];
        const fakeSeries = {
            createPriceLine: (o: Record<string, unknown>) => lines.push(o),
        };
        createPaneLevelLines(
            fakeSeries as never,
            [30, 70],
            { text: '#7e8798', labelBg: '#10131a' },
            'rgba(126, 135, 152, 0.55)',
        );
        expect(lines).toEqual([
            {
                price: 30,
                color: 'rgba(126, 135, 152, 0.55)',
                lineWidth: 1,
                lineStyle: 2,
                axisLabelVisible: true,
                axisLabelColor: '#10131a',
                axisLabelTextColor: '#7e8798',
                title: '',
            },
            {
                price: 70,
                color: 'rgba(126, 135, 152, 0.55)',
                lineWidth: 1,
                lineStyle: 2,
                axisLabelVisible: true,
                axisLabelColor: '#10131a',
                axisLabelTextColor: '#7e8798',
                title: '',
            },
        ]);
    });

    it('maps each LevelLineStyle option to the corresponding lightweight-charts LineStyle', () => {
        const lines: Record<string, unknown>[] = [];
        const fakeSeries = {
            createPriceLine: (o: Record<string, unknown>) => lines.push(o),
        };
        createPaneLevelLines(
            fakeSeries as never,
            [
                { value: 20, lineStyle: 'solid' },
                { value: 30, lineStyle: 'dotted' },
                { value: 50, lineStyle: 'dashed' },
                { value: 70, lineStyle: 'largeDashed' },
                { value: 80, lineStyle: 'sparseDotted' },
            ],
            { text: '#7e8798', labelBg: '#10131a' },
            'rgba(126, 135, 152, 0.55)',
        );
        expect(lines.map((l) => [l.price, l.lineStyle])).toEqual([
            [20, 0],
            [30, 1],
            [50, 2],
            [70, 3],
            [80, 4],
        ]);
    });

    it('applies per-level color, opacity, and lineWidth overrides', () => {
        const lines: Record<string, unknown>[] = [];
        const fakeSeries = {
            createPriceLine: (o: Record<string, unknown>) => lines.push(o),
        };
        createPaneLevelLines(
            fakeSeries as never,
            [
                { value: 30, lineStyle: 'dashed', color: '#1fd286', opacity: 100, width: 2 },
                { value: 70, lineStyle: 'solid', color: '#ff4d6a', opacity: 50, width: 3 },
                { value: 50, lineStyle: 'dotted', opacity: 80 },
            ],
            { text: '#7e8798', labelBg: '#10131a' },
            'rgba(126, 135, 152, 0.55)',
        );
        expect(lines.map((l) => ({ price: l.price, color: l.color, lineWidth: l.lineWidth }))).toEqual([
            { price: 30, color: '#1fd286', lineWidth: 2 },
            { price: 70, color: 'rgba(255, 77, 106, 0.50)', lineWidth: 3 },
            { price: 50, color: 'rgba(126, 135, 152, 0.80)', lineWidth: 1 },
        ]);
    });
});
