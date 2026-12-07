// src/lib/option-iv.test.ts — Black-76 IV solver & day-trading analytics tests.

import { describe, expect, it } from 'vitest';
import {
    black76Price,
    buildIntradayIvSeries,
    classifyDayTradeRegime,
    computeRealizedVol,
    computeRecentVolRatio,
    computeSessionVwap,
    computeStabilizedOpportunity,
    detectFuturesOpportunities,
    evaluateDayTradeOpportunity,
    findOptionVolumeWalls,
    impliedVolBlack76,
    optionMidPrice,
    smoothRollingMedian,
    timeToExpiryYears,
    type IvSeriesPoint,
} from './option-iv';
import { wallClockToUtc } from './utils/kbars';

describe('Black-76 pricing & implied volatility', () => {
    it('satisfies put-call parity', () => {
        const f = 23150;
        const k = 23000;
        const t = 7 / 365;
        const r = 0.015;
        const vol = 0.22;
        const c = black76Price(f, k, t, r, vol, true);
        const p = black76Price(f, k, t, r, vol, false);
        const discountedDiff = Math.exp(-r * t) * (f - k);
        expect(c - p).toBeCloseTo(discountedDiff, 8);
    });

    it.each([
        { label: '1D ATM Call', f: 23000, k: 23000, days: 1, vol: 0.18, isCall: true },
        { label: '1D OTM Put', f: 23000, k: 22700, days: 1, vol: 0.28, isCall: false },
        { label: '7D ITM Call', f: 23200, k: 22900, days: 7, vol: 0.21, isCall: true },
        { label: '7D ATM Put', f: 23200, k: 23200, days: 7, vol: 0.195, isCall: false },
        { label: '30D OTM Call', f: 22800, k: 23500, days: 30, vol: 0.24, isCall: true },
        { label: '30D ITM Put', f: 22800, k: 23300, days: 30, vol: 0.16, isCall: false },
    ])('recovers exact IV within 0.01%% for $label', ({ f, k, days, vol, isCall }) => {
        const t = days / 365;
        const r = 0.015;
        const price = black76Price(f, k, t, r, vol, isCall);
        const solved = impliedVolBlack76(price, f, k, t, r, isCall);
        expect(solved).not.toBeNull();
        expect(Math.abs(solved! - vol * 100)).toBeLessThan(0.01);
    });

    it('returns null for invalid inputs or prices at/below intrinsic', () => {
        const t = 5 / 365;
        const r = 0.015;
        const intrinsic = Math.exp(-r * t) * 200;
        expect(impliedVolBlack76(intrinsic, 23200, 23000, t, r, true)).toBeNull();
        expect(impliedVolBlack76(intrinsic - 10, 23200, 23000, t, r, true)).toBeNull();
        expect(impliedVolBlack76(100, 23000, 23000, 0, r, true)).toBeNull();
        expect(impliedVolBlack76(0, 23000, 23000, t, r, true)).toBeNull();
        expect(impliedVolBlack76(100, -1, 23000, t, r, true)).toBeNull();
    });
});

describe('optionMidPrice', () => {
    it('uses bid-ask midpoint when spread is tight (<= 35%)', () => {
        expect(optionMidPrice({ buy_price: 100, sell_price: 110, close: 95 })).toBe(105);
    });

    it('falls back to close when spread is wide (> 35%) or one-sided', () => {
        expect(optionMidPrice({ buy_price: 10, sell_price: 30, close: 18 })).toBe(18);
        expect(optionMidPrice({ buy_price: 0, sell_price: 30, close: 22 })).toBe(22);
    });

    it('returns null when no valid price exists', () => {
        expect(optionMidPrice(undefined)).toBeNull();
        expect(optionMidPrice({ buy_price: 0, sell_price: 0, close: 0 })).toBeNull();
    });
});

describe('buildIntradayIvSeries', () => {
    it('aligns futures bars with option bars and carries forward missing option minutes', () => {
        const deliveryDate = '2026-12-02';
        const t1 = wallClockToUtc('2026-11-27 09:01:00');
        const t2 = wallClockToUtc('2026-11-27 09:02:00');
        const t3 = wallClockToUtc('2026-11-27 09:03:00');

        const f = 23000;
        const k = 23000;
        const c1 = black76Price(f, k, timeToExpiryYears(deliveryDate, t1), 0.015, 0.2, true);
        const p1 = black76Price(f, k, timeToExpiryYears(deliveryDate, t1), 0.015, 0.22, false);
        const c3 = black76Price(23050, k, timeToExpiryYears(deliveryDate, t3), 0.015, 0.24, true);

        const series = buildIntradayIvSeries({
            futBars: [
                { time: t1, open: f, high: f, low: f, close: f, volume: 100 },
                { time: t2, open: f, high: f, low: f, close: f, volume: 120 },
                { time: t3, open: 23050, high: 23050, low: 23050, close: 23050, volume: 150 },
            ],
            callBars: [
                { time: t1, open: c1, high: c1, low: c1, close: c1, volume: 10 },
                // t2 missing intentionally
                { time: t3, open: c3, high: c3, low: c3, close: c3, volume: 15 },
            ],
            putBars: [
                { time: t1, open: p1, high: p1, low: p1, close: p1, volume: 12 },
            ],
            strike: k,
            deliveryDate,
        });

        expect(series).toHaveLength(3);
        expect(series[0]!.callIv!).toBeCloseTo(20, 1);
        expect(series[0]!.putIv!).toBeCloseTo(22, 1);
        expect(series[0]!.atmIv!).toBeCloseTo(21, 1);
        expect(series[0]!.skew!).toBeCloseTo(2, 1);
        // t2 carries forward t1 option prices
        expect(series[1]!.callIv).not.toBeNull();
        expect(series[2]!.callIv!).toBeCloseTo(24, 1);
    });
});

describe('computeRecentVolRatio & classifyDayTradeRegime', () => {
    it('computes recent volume ratio vs session average', () => {
        const bars = [
            { volume: 100 },
            { volume: 100 },
            { volume: 100 },
            { volume: 100 },
            { volume: 100 },
            { volume: 300 },
            { volume: 300 },
            { volume: 300 },
            { volume: 300 },
            { volume: 300 },
        ];
        // session avg = 200, last 5 avg = 300 => 1.5
        expect(computeRecentVolRatio(bars, 5)).toBeCloseTo(1.5, 5);
        expect(computeRecentVolRatio([{ volume: 100 }, { volume: 100 }], 5)).toBeNull();
    });

    it('classifies all 5 day-trading regimes', () => {
        expect(classifyDayTradeRegime({ priceChange: 50, ivChange: 0.8, volRatio: 1.8 })).toMatchObject({
            kind: 'breakout',
            highVolume: true,
        });
        expect(classifyDayTradeRegime({ priceChange: -80, ivChange: 1.2, volRatio: 2.1 })).toMatchObject({
            kind: 'panic',
            highVolume: true,
        });
        expect(classifyDayTradeRegime({ priceChange: 45, ivChange: -0.6, volRatio: 1.1 })).toMatchObject({
            kind: 'squeeze',
            highVolume: false,
        });
        expect(classifyDayTradeRegime({ priceChange: -10, ivChange: -0.5, volRatio: 0.9 })).toMatchObject({
            kind: 'crush',
            highVolume: false,
        });
        expect(classifyDayTradeRegime({ priceChange: 15, ivChange: 0.1, volRatio: 1.0 })).toMatchObject({
            kind: 'neutral',
            highVolume: false,
        });
    });

    it('evaluates bullish, bearish, reversal, rangebound, and waiting opportunities', () => {
        expect(
            evaluateDayTradeOpportunity({
                priceChange: 80,
                ivChange: 0.9,
                volRatio: 1.8,
                skew: 0.2,
            }),
        ).toMatchObject({ bias: 'bull', strength: 3 });

        expect(
            evaluateDayTradeOpportunity({
                priceChange: -60,
                ivChange: 0.7,
                volRatio: 1.2,
                skew: 1.0,
                recentPriceChange: 25,
                recentIvChange: -0.35,
            }),
        ).toMatchObject({ bias: 'bull', title: '急殺止穩（短多契機）', strength: 2 });

        expect(
            evaluateDayTradeOpportunity({
                priceChange: -90,
                ivChange: 1.1,
                volRatio: 2.0,
                skew: 2.2,
            }),
        ).toMatchObject({ bias: 'bear', strength: 3 });

        expect(
            evaluateDayTradeOpportunity({
                priceChange: 40,
                ivChange: -0.7,
                volRatio: 1.0,
                skew: 0.8,
            }),
        ).toMatchObject({ bias: 'bull', title: '緩漲收斂（偏多／賣 Put）' });

        expect(
            evaluateDayTradeOpportunity({
                priceChange: -10,
                ivChange: -0.6,
                volRatio: 0.9,
                skew: 1.1,
            }),
        ).toMatchObject({ bias: 'neutral', title: '波動收斂（區間／賣方）' });

        expect(
            evaluateDayTradeOpportunity({
                priceChange: null,
                ivChange: null,
                volRatio: null,
                skew: null,
            }),
        ).toMatchObject({ bias: 'neutral', title: '等待資料' });
    });
});

function makeSeries(
    rows: { price: number; volume?: number; atmIv?: number | null; skew?: number | null }[],
): IvSeriesPoint[] {
    return rows.map((r, i) => ({
        time: 1700000000 + i * 60,
        price: r.price,
        volume: r.volume ?? 100,
        callIv: r.atmIv ?? null,
        putIv: r.atmIv !== undefined && r.atmIv !== null && r.skew !== undefined && r.skew !== null ? r.atmIv + r.skew : (r.atmIv ?? null),
        atmIv: r.atmIv ?? null,
        skew: r.skew ?? 0.5,
    }));
}

describe('stabilized intraday opportunity engine', () => {
    it('smoothRollingMedian rejects single-bar IV spikes and computeSessionVwap handles volume', () => {
        expect(smoothRollingMedian([18, 18.1, 25, 18.2, 18.1], 5)).toEqual([
            18, 18.05, 18.1, 18.15, 18.1,
        ]);
        const vwap = computeSessionVwap([
            { price: 23000, volume: 100 },
            { price: 23100, volume: 300 },
        ]);
        expect(vwap[0]).toBe(23000);
        expect(vwap[1]).toBe(23075);
        expect(
            computeSessionVwap([
                { price: 23000, volume: 0 },
                { price: 23100, volume: 0 },
            ]),
        ).toEqual([23000, 23050]);
    });

    it('stays neutral during ±10 pt chop around VWAP', () => {
        const series = makeSeries(
            Array.from({ length: 15 }, (_, i) => ({
                price: 23000 + (i % 2 === 0 ? 8 : -8),
                atmIv: 18.0 + (i % 2 === 0 ? 0.1 : -0.1),
                skew: 0.5,
            })),
        );
        const res = computeStabilizedOpportunity(series);
        expect(res.bias).toBe('neutral');
        expect(Math.abs(res.score)).toBeLessThan(35);
    });

    it('requires 3 consecutive bars to confirm bull, holds via hysteresis, and ignores 1-bar spike', () => {
        const base = Array.from({ length: 6 }, () => ({
            price: 23000,
            atmIv: 18.0,
            skew: 0.8,
        }));
        const breakout = [
            { price: 23070, volume: 220, atmIv: 18.8, skew: 0.3 },
            { price: 23080, volume: 220, atmIv: 19.0, skew: 0.2 },
            { price: 23090, volume: 240, atmIv: 19.2, skew: 0.1 },
        ];

        // Bar 1 & 2 of breakout: still neutral, pendingBias = bull
        const after1 = computeStabilizedOpportunity(makeSeries([...base, breakout[0]!]));
        expect(after1.bias).toBe('neutral');
        expect(after1.pendingBias).toBe('bull');
        expect(after1.pendingCount).toBe(1);

        const after2 = computeStabilizedOpportunity(
            makeSeries([...base, breakout[0]!, breakout[1]!]),
        );
        expect(after2.bias).toBe('neutral');
        expect(after2.pendingBias).toBe('bull');
        expect(after2.pendingCount).toBe(2);

        // Bar 3: confirmed bull!
        const after3 = computeStabilizedOpportunity(makeSeries([...base, ...breakout]));
        expect(after3.bias).toBe('bull');
        expect(after3.pendingBias).toBeNull();
        expect(after3.score).toBeGreaterThanOrEqual(35);

        // 1-bar anomalous downward spike in price & IV should NOT flip away from bull
        const withSpike = computeStabilizedOpportunity(
            makeSeries([
                ...base,
                ...breakout,
                { price: 22950, volume: 100, atmIv: 17.5, skew: 1.5 },
            ]),
        );
        expect(withSpike.bias).toBe('bull');
    });

    it('confirms bear after 3 consecutive bars below VWAP with rising IV and Skew', () => {
        const base = Array.from({ length: 6 }, () => ({
            price: 23000,
            atmIv: 18.0,
            skew: 0.5,
        }));
        const selloff = Array.from({ length: 5 }, (_, i) => ({
            price: 22920 - i * 15,
            volume: 250,
            atmIv: 19.2 + i * 0.2,
            skew: 2.0 + i * 0.2,
        }));
        const res = computeStabilizedOpportunity(makeSeries([...base, ...selloff]));
        expect(res.bias).toBe('bear');
        expect(res.score).toBeLessThanOrEqual(-35);
    });
});

function makeDetailedSeries(
    rows: {
        price: number;
        volume?: number;
        callIv?: number | null;
        putIv?: number | null;
    }[],
): IvSeriesPoint[] {
    return rows.map((r, i) => {
        const c = r.callIv ?? null;
        const p = r.putIv ?? null;
        const atmIv =
            c !== null && p !== null ? (c + p) / 2 : (c ?? p);
        const skew = c !== null && p !== null ? p - c : null;
        return {
            time: 1700000000 + i * 60,
            price: r.price,
            volume: r.volume ?? 100,
            callIv: c,
            putIv: p,
            atmIv,
            skew,
        };
    });
}

describe('IV-driven futures opportunity discovery radar', () => {
    it('computes realized volatility and option volume walls', () => {
        expect(computeRealizedVol([{ price: 23000 }, { price: 23010 }])).toBeNull();
        expect(
            computeRealizedVol(
                Array.from({ length: 10 }, () => ({ price: 23000 })),
            ),
        ).toBe(0);

        const oscillating = Array.from({ length: 20 }, (_, i) => ({
            price: 23000 + (i % 2 === 0 ? 15 : -15),
        }));
        const rv = computeRealizedVol(oscillating, 20);
        expect(rv).not.toBeNull();
        expect(rv!).toBeGreaterThan(20);

        const walls = findOptionVolumeWalls(
            [
                { strike: 22800, callVolume: 50, putVolume: 400 },
                { strike: 22900, callVolume: 80, putVolume: 900 },
                { strike: 23000, callVolume: 300, putVolume: 500 },
                { strike: 23100, callVolume: 1200, putVolume: 120 },
                { strike: 23200, callVolume: 600, putVolume: 40 },
            ],
            23000,
        );
        expect(walls.support).toEqual({ strike: 22900, volume: 900 });
        expect(walls.resistance).toEqual({ strike: 23100, volume: 1200 });
    });

    it('stays quiet (none) in normal chop without IV structural triggers', () => {
        const series = makeDetailedSeries(
            Array.from({ length: 18 }, (_, i) => ({
                price: 23000 + (i % 2 === 0 ? 3 : -3),
                callIv: 18.0,
                putIv: 18.8,
            })),
        );
        const res = detectFuturesOpportunities(series);
        expect(res.kind).toBe('none');
        expect(res.events).toHaveLength(0);
    });

    it('detects true bullish breakout when price breaks range high with expanding IV', () => {
        const base = Array.from({ length: 12 }, (_, i) => ({
            price: 23000 + (i % 2 === 0 ? 6 : -6),
            volume: 100,
            callIv: 18.0,
            putIv: 18.6,
        }));
        const breakout = Array.from({ length: 4 }, (_, i) => ({
            price: 23030 + i * 12,
            volume: 220,
            callIv: 18.8 + i * 0.25,
            putIv: 19.0 + i * 0.2,
        }));
        const res = detectFuturesOpportunities(makeDetailedSeries([...base, ...breakout]));
        expect(res.kind).toBe('breakout_bull');
        expect(res.bias).toBe('bull');
        expect(res.events[0]?.kind).toBe('breakout_bull');
    });

    it('detects fakeout bull warning when price breaks high while IV drops', () => {
        const base = Array.from({ length: 12 }, (_, i) => ({
            price: 23000 + (i % 2 === 0 ? 6 : -6),
            volume: 100,
            callIv: 19.0,
            putIv: 19.6,
        }));
        const fakeout = [
            { price: 23015, volume: 110, callIv: 18.5, putIv: 19.1 },
            { price: 23025, volume: 110, callIv: 18.2, putIv: 18.9 },
            { price: 23035, volume: 110, callIv: 18.0, putIv: 18.7 },
        ];
        const res = detectFuturesOpportunities(makeDetailedSeries([...base, ...fakeout]));
        expect(res.kind).toBe('fakeout_bull');
        expect(res.bias).toBe('bear');
    });

    it('detects panic exhaustion rebound when price is low and Put IV drops off peak', () => {
        const drop = Array.from({ length: 10 }, (_, i) => ({
            price: 23100 - i * 10,
            volume: 180,
            callIv: 18.0,
            putIv: 20.5 + (i < 5 ? i * 0.2 : 0.8),
        }));
        const exhaust = [
            { price: 23005, volume: 150, callIv: 17.8, putIv: 19.8 },
            { price: 23008, volume: 130, callIv: 17.7, putIv: 19.5 },
            { price: 23010, volume: 120, callIv: 17.6, putIv: 19.3 },
            { price: 23012, volume: 110, callIv: 17.6, putIv: 19.2 },
        ];
        const res = detectFuturesOpportunities(makeDetailedSeries([...drop, ...exhaust]));
        expect(res.kind).toBe('panic_exhaustion');
        expect(res.bias).toBe('bull');
    });

    it('detects pre-breakout Call IV surge inside a tight range', () => {
        const base = Array.from({ length: 10 }, (_, i) => ({
            price: 23000 + (i % 2 === 0 ? 5 : -5),
            volume: 100,
            callIv: 17.0,
            putIv: 17.8,
        }));
        const ivLead = [
            { price: 23002, volume: 110, callIv: 18.2, putIv: 18.0 },
            { price: 23003, volume: 120, callIv: 18.6, putIv: 18.1 },
            { price: 23004, volume: 120, callIv: 19.0, putIv: 18.1 },
            { price: 23004, volume: 120, callIv: 19.2, putIv: 18.2 },
        ];
        const res = detectFuturesOpportunities(makeDetailedSeries([...base, ...ivLead]));
        expect(res.kind).toBe('pre_breakout');
        expect(res.bias).toBe('bull');
    });

    it('classifies vol_overpriced and vol_underpriced when no structural event is active', () => {
        const overpriced = makeDetailedSeries(
            Array.from({ length: 20 }, (_, i) => ({
                price: 23000 + (i % 2 === 0 ? 2 : -2),
                callIv: 24.0 - i * 0.03,
                putIv: 24.4 - i * 0.03,
            })),
        );
        expect(detectFuturesOpportunities(overpriced).kind).toBe('vol_overpriced');

        const underpriced = makeDetailedSeries(
            Array.from({ length: 20 }, (_, i) => ({
                price: 23000 + (i % 2 === 0 ? 25 : -25),
                callIv: 12.0,
                putIv: 12.2,
            })),
        );
        expect(detectFuturesOpportunities(underpriced).kind).toBe('vol_underpriced');
    });

    it('uses the selected futures symbol in action and reason text', () => {
        const base = Array.from({ length: 12 }, (_, i) => ({
            price: 23000 + (i % 2 === 0 ? 6 : -6),
            volume: 100,
            callIv: 18.0,
            putIv: 18.6,
        }));
        const breakout = Array.from({ length: 4 }, (_, i) => ({
            price: 23030 + i * 12,
            volume: 220,
            callIv: 18.8 + i * 0.25,
            putIv: 19.0 + i * 0.2,
        }));
        const res = detectFuturesOpportunities(
            makeDetailedSeries([...base, ...breakout]),
            { symbol: 'MXFR1' },
        );
        expect(res.action).toContain('MXFR1');
        expect(res.action).not.toContain('TXFR1');

        const opp = evaluateDayTradeOpportunity({
            priceChange: 65,
            ivChange: 0.7,
            volRatio: 1.6,
            skew: 0.3,
            symbol: 'TMFR1',
        });
        expect(opp.action).toContain('TMFR1');
        expect(opp.reasons[0]).toContain('TMFR1');
    });
});
