// src/lib/option-iv.ts — Black-76 implied volatility & day-trading regime analytics.
// Pure math module (no DOM/React imports) for TAIEX futures + options monitoring.

import type { Candle, Snapshot } from './types/market';
import { wallClockToUtc } from './utils/kbars';

export const DEFAULT_RISK_FREE_RATE = 0.015;

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
const SECONDS_PER_YEAR = 365 * 86400;
const MIN_EXPIRY_SECONDS = 300;
const MIN_VOL = 0.005;
const MAX_VOL = 5.0;
const IV_TOL = 1e-5;
const IV_MAX_ITER = 40;
const IV_DELTA_THRESHOLD = 0.4; // percentage points

export function normPdf(x: number): number {
    return INV_SQRT_2PI * Math.exp(-0.5 * x * x);
}

// Abramowitz & Stegun 7.1.26 approximation (max error ~1.5e-7)
export function normCdf(x: number): number {
    const sign = x < 0 ? -1 : 1;
    const z = Math.abs(x) / Math.SQRT2;
    const t = 1 / (1 + 0.3275911 * z);
    const poly =
        (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t -
            0.284496736) *
            t +
            0.254829592) *
            t);
    const erf = 1 - poly * Math.exp(-z * z);
    return 0.5 * (1 + sign * erf);
}

export function black76Price(
    forward: number,
    strike: number,
    timeYears: number,
    rate: number,
    vol: number,
    isCall: boolean,
): number {
    if (forward <= 0 || strike <= 0 || timeYears <= 0 || vol <= 0) return 0;
    const df = Math.exp(-rate * timeYears);
    const sqrtT = Math.sqrt(timeYears);
    const vSqrtT = vol * sqrtT;
    const d1 = (Math.log(forward / strike) + 0.5 * vol * vol * timeYears) / vSqrtT;
    const d2 = d1 - vSqrtT;
    return isCall
        ? df * (forward * normCdf(d1) - strike * normCdf(d2))
        : df * (strike * normCdf(-d2) - forward * normCdf(-d1));
}

export function black76Vega(
    forward: number,
    strike: number,
    timeYears: number,
    rate: number,
    vol: number,
): number {
    if (forward <= 0 || strike <= 0 || timeYears <= 0 || vol <= 0) return 0;
    const df = Math.exp(-rate * timeYears);
    const sqrtT = Math.sqrt(timeYears);
    const d1 =
        (Math.log(forward / strike) + 0.5 * vol * vol * timeYears) /
        (vol * sqrtT);
    return df * forward * normPdf(d1) * sqrtT;
}

/**
 * Solve annualized Black-76 implied volatility in percent (e.g. 18.5 for 18.5%).
 * Returns null when inputs are invalid or option price is at/below intrinsic.
 */
export function impliedVolBlack76(
    price: number,
    forward: number,
    strike: number,
    timeYears: number,
    rate: number,
    isCall: boolean,
): number | null {
    if (
        !Number.isFinite(price) ||
        !Number.isFinite(forward) ||
        !Number.isFinite(strike) ||
        !Number.isFinite(timeYears) ||
        !Number.isFinite(rate) ||
        price <= 0 ||
        forward <= 0 ||
        strike <= 0 ||
        timeYears <= 0
    ) {
        return null;
    }

    const df = Math.exp(-rate * timeYears);
    const intrinsic = df * Math.max(0, isCall ? forward - strike : strike - forward);
    if (price <= intrinsic + 1e-6) return null;

    let lo = MIN_VOL;
    let hi = MAX_VOL;
    const fLo = black76Price(forward, strike, timeYears, rate, lo, isCall) - price;
    const fHi = black76Price(forward, strike, timeYears, rate, hi, isCall) - price;
    if (fLo > 0 || fHi < 0) return null;

    // Brenner-Subrahmanyam-style initial guess clamped inside [lo, hi]
    let vol = Math.sqrt((2 * Math.PI) / timeYears) * (price / forward);
    if (!Number.isFinite(vol) || vol <= lo || vol >= hi) {
        vol = 0.25;
    }

    for (let i = 0; i < IV_MAX_ITER; i++) {
        const diff = black76Price(forward, strike, timeYears, rate, vol, isCall) - price;
        if (Math.abs(diff) < IV_TOL) {
            return Number.isFinite(vol) ? vol * 100 : null;
        }
        if (diff < 0) lo = vol;
        else hi = vol;

        const vega = black76Vega(forward, strike, timeYears, rate, vol);
        const next = vega > 1e-8 ? vol - diff / vega : (lo + hi) * 0.5;
        if (!Number.isFinite(next) || next <= lo || next >= hi) {
            vol = (lo + hi) * 0.5;
        } else {
            vol = next;
        }
        if (hi - lo < IV_TOL) {
            return Number.isFinite(vol) ? vol * 100 : null;
        }
    }

    const fallback = (lo + hi) * 0.5;
    return Number.isFinite(fallback) ? fallback * 100 : null;
}

export function timeToExpiryYears(
    deliveryDate: string,
    barWallSec: number,
): number {
    const settlementSec = wallClockToUtc(`${deliveryDate} 13:30:00`);
    if (!Number.isFinite(settlementSec) || !Number.isFinite(barWallSec)) return 0;
    const diffSec = settlementSec - barWallSec;
    if (diffSec <= 0) return 0;
    return Math.max(diffSec, MIN_EXPIRY_SECONDS) / SECONDS_PER_YEAR;
}

export function optionMidPrice(
    snap: Pick<Snapshot, 'buy_price' | 'sell_price' | 'close'> | undefined,
): number | null {
    if (!snap) return null;
    if (
        snap.buy_price > 0 &&
        snap.sell_price > 0 &&
        snap.sell_price >= snap.buy_price
    ) {
        const mid = (snap.buy_price + snap.sell_price) / 2;
        if (mid > 0 && (snap.sell_price - snap.buy_price) / mid <= 0.35) {
            return mid;
        }
    }
    return snap.close > 0 ? snap.close : null;
}

export interface IvSeriesPoint {
    time: number;
    price: number;
    volume: number;
    callIv: number | null;
    putIv: number | null;
    atmIv: number | null;
    skew: number | null;
}

export function buildIntradayIvSeries(input: {
    futBars: Candle[];
    callBars: Candle[];
    putBars: Candle[];
    strike: number;
    deliveryDate: string;
    rate?: number;
}): IvSeriesPoint[] {
    const {
        futBars,
        callBars,
        putBars,
        strike,
        deliveryDate,
        rate = DEFAULT_RISK_FREE_RATE,
    } = input;

    const sortedFut = [...futBars].sort((a, b) => a.time - b.time);
    const sortedCall = [...callBars].sort((a, b) => a.time - b.time);
    const sortedPut = [...putBars].sort((a, b) => a.time - b.time);

    let ci = 0;
    let pi = 0;
    let lastCall: number | null = null;
    let lastPut: number | null = null;

    const out: IvSeriesPoint[] = [];
    for (const bar of sortedFut) {
        while (ci < sortedCall.length && sortedCall[ci]!.time <= bar.time) {
            const c = sortedCall[ci]!.close;
            if (c > 0) lastCall = c;
            ci += 1;
        }
        while (pi < sortedPut.length && sortedPut[pi]!.time <= bar.time) {
            const p = sortedPut[pi]!.close;
            if (p > 0) lastPut = p;
            pi += 1;
        }

        const tYears = timeToExpiryYears(deliveryDate, bar.time);
        const callIv =
            lastCall !== null
                ? impliedVolBlack76(lastCall, bar.close, strike, tYears, rate, true)
                : null;
        const putIv =
            lastPut !== null
                ? impliedVolBlack76(lastPut, bar.close, strike, tYears, rate, false)
                : null;

        let atmIv: number | null = null;
        if (callIv !== null && putIv !== null) {
            atmIv = (callIv + putIv) / 2;
        } else if (callIv !== null) {
            atmIv = callIv;
        } else if (putIv !== null) {
            atmIv = putIv;
        }

        const skew =
            callIv !== null && putIv !== null ? putIv - callIv : null;

        out.push({
            time: bar.time,
            price: bar.close,
            volume: bar.volume,
            callIv,
            putIv,
            atmIv,
            skew,
        });
    }

    return out;
}

export function computeRecentVolRatio(
    bars: { volume: number }[],
    lookback = 5,
): number | null {
    if (bars.length < 3 || lookback <= 0) return null;
    let total = 0;
    for (const b of bars) total += b.volume;
    const sessionAvg = total / bars.length;
    if (sessionAvg <= 0) return null;

    const n = Math.min(lookback, bars.length);
    let recent = 0;
    for (let i = bars.length - n; i < bars.length; i++) {
        recent += bars[i]!.volume;
    }
    return recent / n / sessionAvg;
}

export type DayTradeRegimeKind =
    | 'breakout'
    | 'panic'
    | 'squeeze'
    | 'crush'
    | 'neutral';

export interface DayTradeRegime {
    kind: DayTradeRegimeKind;
    label: string;
    hint: string;
    highVolume: boolean;
}

export function classifyDayTradeRegime(input: {
    priceChange: number | null;
    ivChange: number | null;
    volRatio: number | null;
}): DayTradeRegime {
    const { priceChange, ivChange, volRatio } = input;
    const highVolume = volRatio !== null && volRatio >= 1.5;

    if (ivChange !== null && priceChange !== null) {
        if (ivChange >= IV_DELTA_THRESHOLD && priceChange > 0) {
            return {
                kind: 'breakout',
                label: '突破擴張',
                hint: '價漲伴隨 IV 走升，追價買盤推升波動',
                highVolume,
            };
        }
        if (ivChange >= IV_DELTA_THRESHOLD && priceChange < 0) {
            return {
                kind: 'panic',
                label: '恐慌急殺',
                hint: '價跌＋IV 急升，避險買盤湧入防急跌',
                highVolume,
            };
        }
        if (ivChange <= -IV_DELTA_THRESHOLD && priceChange > 0) {
            return {
                kind: 'squeeze',
                label: '緩漲收斂',
                hint: '價漲但 IV 回落，偏軋空回補或動能鈍化',
                highVolume,
            };
        }
        if (ivChange <= -IV_DELTA_THRESHOLD && priceChange <= 0) {
            return {
                kind: 'crush',
                label: '波動收斂',
                hint: 'IV 持續下滑，偏盤整或賣方時間價值有利',
                highVolume,
            };
        }
    }

    return {
        kind: 'neutral',
        label: '波動平穩',
        hint: 'IV 變化有限，觀察量能與關鍵價突破',
        highVolume,
    };
}

export type TradeBias = 'bull' | 'bear' | 'neutral';

export interface DayTradeOpportunity {
    bias: TradeBias;
    title: string;
    action: string;
    reasons: string[];
    caution: string;
    strength: 1 | 2 | 3;
}

function clampStrength(n: number): 1 | 2 | 3 {
    if (n >= 3) return 3;
    if (n <= 1) return 1;
    return 2;
}

export function evaluateDayTradeOpportunity(input: {
    priceChange: number | null;
    ivChange: number | null;
    volRatio: number | null;
    skew: number | null;
    recentPriceChange?: number | null;
    recentIvChange?: number | null;
    symbol?: string;
}): DayTradeOpportunity {
    const {
        priceChange,
        ivChange,
        volRatio,
        skew,
        recentPriceChange = null,
        recentIvChange = null,
        symbol = 'TXFR1',
    } = input;

    if (priceChange === null || ivChange === null) {
        return {
            bias: 'neutral',
            title: '等待資料',
            action: '尚無足夠價量或 IV 數據，暫不評估多空',
            reasons: [],
            caution: '確認盤中 1 分 K 與近價平選擇權報價是否已載入',
            strength: 1,
        };
    }

    const highVol = volRatio !== null && volRatio >= 1.5;

    // 1. 價漲 + IV 擴張 => 偏多突破
    if (ivChange >= IV_DELTA_THRESHOLD && priceChange > 0) {
        const reasons = [
            `${symbol} +${priceChange.toFixed(0)}`,
            `ATM IV +${ivChange.toFixed(1)}%`,
        ];
        let s = 1;
        if (highVol && volRatio !== null) {
            reasons.push(`5m量比 ${volRatio.toFixed(1)}x`);
            s += 1;
        }
        if (skew !== null && skew <= 0.5) {
            reasons.push(`Call 買氣強 (Skew ${skew.toFixed(1)}%)`);
            s += 1;
        }
        return {
            bias: 'bull',
            title: highVol ? '偏多突破（帶量）' : '偏多順勢',
            action: `順勢偏多 ${symbol} 或買進價平／微價外 Call`,
            reasons,
            caution: '若漲勢停滯且 ATM IV 急挫，留意假突破拉回',
            strength: clampStrength(s),
        };
    }

    // 2. 日內下跌但近 5 分止跌回升 + IV 自高檔回落 => 恐慌止穩短多契機
    if (
        ivChange >= IV_DELTA_THRESHOLD &&
        priceChange < 0 &&
        recentPriceChange !== null &&
        recentPriceChange > 0 &&
        recentIvChange !== null &&
        recentIvChange <= -0.2
    ) {
        return {
            bias: 'bull',
            title: '急殺止穩（短多契機）',
            action: `可輕倉試多 ${symbol} 搶反彈，或改以賣權多頭價差`,
            reasons: [
                `近5分止跌 +${recentPriceChange.toFixed(0)}`,
                `近5分 IV 回落 ${recentIvChange.toFixed(1)}%`,
            ],
            caution: '日內仍處跌勢且整體 IV 偏高，務必嚴守前低停損',
            strength: 2,
        };
    }

    // 3. 價跌 + IV 擴張 => 偏空加速
    if (ivChange >= IV_DELTA_THRESHOLD && priceChange < 0) {
        const reasons = [
            `${symbol} ${priceChange.toFixed(0)}`,
            `ATM IV +${ivChange.toFixed(1)}%`,
        ];
        let s = 1;
        if (highVol && volRatio !== null) {
            reasons.push(`5m帶量 ${volRatio.toFixed(1)}x`);
            s += 1;
        }
        if (skew !== null && skew >= 1.5) {
            reasons.push(`Put 避險升溫 (Skew +${skew.toFixed(1)}%)`);
            s += 1;
        }
        return {
            bias: 'bear',
            title: highVol ? '偏空急殺（帶量）' : '偏空防禦',
            action: `順勢偏空 ${symbol} 或買進價平／微價外 Put，暫不摸底`,
            reasons,
            caution: '若爆量止跌且 Put IV 開始回落，空單宜分批減碼',
            strength: clampStrength(s),
        };
    }

    // 4. 價漲 + IV 收斂 => 緩漲／賣 Put 較有利
    if (ivChange <= -IV_DELTA_THRESHOLD && priceChange > 0) {
        const reasons = [
            `${symbol} +${priceChange.toFixed(0)}`,
            `ATM IV ${ivChange.toFixed(1)}%`,
        ];
        if (volRatio !== null && volRatio >= 1.2) {
            reasons.push(`5m量比 ${volRatio.toFixed(1)}x`);
        }
        return {
            bias: 'bull',
            title: '緩漲收斂（偏多／賣 Put）',
            action: `${symbol} 多單續抱；選擇權宜做 Sell Put，不追高 Call`,
            reasons,
            caution: '波動持續收斂，追價買方容易賺指數賠時間價值',
            strength: volRatio !== null && volRatio >= 1.2 ? 2 : 1,
        };
    }

    // 5. 價平或小跌 + IV 收斂 => 盤整收租
    if (ivChange <= -IV_DELTA_THRESHOLD && priceChange <= 0) {
        return {
            bias: 'neutral',
            title: '波動收斂（區間／賣方）',
            action: '區間高低來回或選擇權賣方策略為主，不追突破單',
            reasons: [
                `${symbol} ${priceChange.toFixed(0)}`,
                `ATM IV ${ivChange.toFixed(1)}%`,
            ],
            caution: '若突然爆量且 IV 由降轉升，需提防整理結束後噴出',
            strength: 1,
        };
    }

    // 6. IV 尚未達顯著門檻，但 Skew 或近 5 分帶量出現明確傾向
    if (skew !== null && skew >= 2.0 && priceChange < 0) {
        return {
            bias: 'bear',
            title: '偏空警戒（高 Skew）',
            action: '下檔避險買盤偏重，反彈遇壓宜偏空或保守因應',
            reasons: [
                `${symbol} ${priceChange.toFixed(0)}`,
                `Skew +${skew.toFixed(1)}%`,
            ],
            caution: 'ATM IV 總幅尚未破 +0.4%，留意假跌破反抽',
            strength: 1,
        };
    }

    if (
        highVol &&
        volRatio !== null &&
        recentPriceChange !== null &&
        Math.abs(recentPriceChange) >= 20
    ) {
        const up = recentPriceChange > 0;
        return {
            bias: up ? 'bull' : 'bear',
            title: up ? '帶量試探偏多' : '帶量試探偏空',
            action: up
                ? '近 5 分帶量走高，確認 ATM IV 站上開盤 +0.4% 再加碼'
                : '近 5 分帶量走低，確認 ATM IV 擴張再順勢追空',
            reasons: [
                `近5分 ${up ? '+' : ''}${recentPriceChange.toFixed(0)}`,
                `5m量比 ${volRatio.toFixed(1)}x`,
            ],
            caution: '波動率尚未正式打開，先以輕倉試單為主',
            strength: 1,
        };
    }

    return {
        bias: 'neutral',
        title: '觀望等待方向',
        action: '價量與 IV 均在常態區間，等待爆量或 ΔIV 突破 ±0.4%',
        reasons: [
            `${symbol} ${priceChange > 0 ? '+' : ''}${priceChange.toFixed(0)}`,
            `ΔIV ${ivChange > 0 ? '+' : ''}${ivChange.toFixed(1)}%`,
        ],
        caution: '盤整期頻繁進出易磨損手續費與滑價',
        strength: 1,
    };
}

export function median(values: number[]): number | null {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1
        ? sorted[mid]!
        : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function computeSessionVwap(
    bars: { price: number; volume: number }[],
): (number | null)[] {
    const out: (number | null)[] = [];
    let pv = 0;
    let vol = 0;
    let pSum = 0;
    let count = 0;
    for (const b of bars) {
        if (!Number.isFinite(b.price) || b.price <= 0) {
            out.push(out.length > 0 ? out[out.length - 1]! : null);
            continue;
        }
        const v = Number.isFinite(b.volume) && b.volume > 0 ? b.volume : 0;
        pv += b.price * v;
        vol += v;
        pSum += b.price;
        count += 1;
        out.push(vol > 0 ? pv / vol : pSum / count);
    }
    return out;
}

export function smoothRollingMedian(
    values: (number | null)[],
    window = 5,
): (number | null)[] {
    const w = Math.max(1, Math.floor(window));
    const out: (number | null)[] = [];
    for (let i = 0; i < values.length; i++) {
        const buf: number[] = [];
        const start = Math.max(0, i - w + 1);
        for (let j = start; j <= i; j++) {
            const v = values[j];
            if (v !== null && v !== undefined && Number.isFinite(v)) {
                buf.push(v);
            }
        }
        out.push(median(buf));
    }
    return out;
}

export function computeBaselineMedian(
    values: (number | null)[],
    firstN = 5,
): number | null {
    const buf: number[] = [];
    for (const v of values) {
        if (v !== null && v !== undefined && Number.isFinite(v)) {
            buf.push(v);
            if (buf.length >= firstN) break;
        }
    }
    return median(buf);
}

export interface StabilizedOpportunity extends DayTradeOpportunity {
    score: number;
    pendingBias: TradeBias | null;
    pendingCount: number;
    confirmBars: number;
    vwap: number | null;
    priceVsVwap: number | null;
    smoothAtmIv: number | null;
    baselineIv: number | null;
    ivChange: number | null;
    skewChange: number | null;
    regime: DayTradeRegime;
}

function clamp(v: number, lo: number, hi: number): number {
    return Math.min(hi, Math.max(lo, v));
}

const SCORE_ENTER = 35;
const SCORE_EXIT = 15;

export function computeStabilizedOpportunity(
    series: IvSeriesPoint[],
    opts?: { confirmBars?: number; smoothWindow?: number; symbol?: string },
): StabilizedOpportunity {
    const confirmBars = Math.max(1, Math.floor(opts?.confirmBars ?? 3));
    const smoothWindow = Math.max(1, Math.floor(opts?.smoothWindow ?? 5));
    const symbol = opts?.symbol ?? 'TXFR1';

    if (series.length === 0) {
        return {
            bias: 'neutral',
            title: '等待資料',
            action: '尚無足夠收定 1 分 K 與 IV 數據，暫不評估多空',
            reasons: [],
            caution: '確認盤中 1 分 K 與近價平選擇權報價是否已載入',
            strength: 1,
            score: 0,
            pendingBias: null,
            pendingCount: 0,
            confirmBars,
            vwap: null,
            priceVsVwap: null,
            smoothAtmIv: null,
            baselineIv: null,
            ivChange: null,
            skewChange: null,
            regime: {
                kind: 'neutral',
                label: '波動平穩',
                hint: 'IV 變化有限，觀察量能與關鍵價突破',
                highVolume: false,
            },
        };
    }

    const vwaps = computeSessionVwap(series);
    const smoothIvs = smoothRollingMedian(
        series.map((p) => p.atmIv),
        smoothWindow,
    );
    const smoothSkews = smoothRollingMedian(
        series.map((p) => p.skew),
        smoothWindow,
    );
    const baselineIv = computeBaselineMedian(
        series.map((p) => p.atmIv),
        smoothWindow,
    );
    const baselineSkew = computeBaselineMedian(
        series.map((p) => p.skew),
        smoothWindow,
    );

    let confirmed: TradeBias = 'neutral';
    let pendingBias: TradeBias | null = null;
    let pendingCount = 0;

    let cumVol = 0;
    let lastScore = 0;
    let lastVwap: number | null = null;
    let lastPriceVsVwap: number | null = null;
    let lastSmoothIv: number | null = null;
    let lastIvDelta: number | null = null;
    let lastSkewDelta: number | null = null;
    let lastVolRatio: number | null = null;

    for (let i = 0; i < series.length; i++) {
        const bar = series[i]!;
        cumVol += bar.volume;
        const vwap = vwaps[i] ?? null;
        const priceVsVwap = vwap !== null ? bar.price - vwap : null;

        let vwapScore = 0;
        if (priceVsVwap !== null && Math.abs(priceVsVwap) >= 15) {
            vwapScore =
                Math.sign(priceVsVwap) *
                clamp((Math.abs(priceVsVwap) - 15) / 60, 0, 1) *
                45;
        }

        const momBaseIdx = Math.max(0, i - 10);
        const mom10 = i >= 1 ? bar.price - series[momBaseIdx]!.price : 0;
        let momScore = 0;
        if (Math.abs(mom10) >= 15) {
            momScore =
                Math.sign(mom10) * clamp((Math.abs(mom10) - 15) / 55, 0, 1) * 25;
        }

        const sIv = smoothIvs[i] ?? null;
        const ivDelta =
            sIv !== null && baselineIv !== null ? sIv - baselineIv : null;

        let ivSlope10: number | null = null;
        if (sIv !== null && i >= 1) {
            for (let j = momBaseIdx; j < i; j++) {
                const prevIv = smoothIvs[j];
                if (prevIv !== null && prevIv !== undefined) {
                    ivSlope10 = sIv - prevIv;
                    break;
                }
            }
        }

        const priceDir = Math.sign(vwapScore + momScore);
        let ivScore = 0;
        if (priceDir !== 0 && ivDelta !== null) {
            if (
                ivDelta >= IV_DELTA_THRESHOLD ||
                (ivSlope10 !== null && ivSlope10 >= 0.25)
            ) {
                ivScore =
                    priceDir *
                    clamp(
                        Math.max(ivDelta, (ivSlope10 ?? 0) * 1.5) / 1.2,
                        0,
                        1,
                    ) *
                    20;
            }
        }

        const sSkew = smoothSkews[i] ?? null;
        const skewDelta =
            sSkew !== null && baselineSkew !== null
                ? sSkew - baselineSkew
                : null;
        let skewScore = 0;
        if (skewDelta !== null && Math.abs(skewDelta) >= 0.35) {
            skewScore =
                -Math.sign(skewDelta) *
                clamp((Math.abs(skewDelta) - 0.35) / 1.5, 0, 1) *
                15;
        }

        let raw = vwapScore + momScore + ivScore + skewScore;
        if (ivDelta !== null && ivDelta <= -IV_DELTA_THRESHOLD) {
            raw *= 0.85;
        }

        let volRatio: number | null = null;
        if (i >= 2) {
            const avgVol = cumVol / (i + 1);
            if (avgVol > 0) {
                const n = Math.min(5, i + 1);
                let recent = 0;
                for (let k = i + 1 - n; k <= i; k++) {
                    recent += series[k]!.volume;
                }
                volRatio = recent / n / avgVol;
                if (volRatio >= 1.5) raw *= 1.15;
                else if (volRatio < 0.6) raw *= 0.8;
            }
        }

        const score = Math.round(clamp(raw, -100, 100));

        let target: TradeBias = confirmed;
        if (confirmed === 'bull') {
            if (score <= -SCORE_ENTER) target = 'bear';
            else if (score <= SCORE_EXIT) target = 'neutral';
        } else if (confirmed === 'bear') {
            if (score >= SCORE_ENTER) target = 'bull';
            else if (score >= -SCORE_EXIT) target = 'neutral';
        } else {
            if (score >= SCORE_ENTER) target = 'bull';
            else if (score <= -SCORE_ENTER) target = 'bear';
        }

        if (target === confirmed) {
            pendingBias = null;
            pendingCount = 0;
        } else {
            if (pendingBias === target) {
                pendingCount += 1;
            } else {
                pendingBias = target;
                pendingCount = 1;
            }
            if (pendingCount >= confirmBars) {
                confirmed = target;
                pendingBias = null;
                pendingCount = 0;
            }
        }

        lastScore = score;
        lastVwap = vwap;
        lastPriceVsVwap = priceVsVwap;
        lastSmoothIv = sIv;
        lastIvDelta = ivDelta;
        lastSkewDelta = skewDelta;
        lastVolRatio = volRatio;
    }

    const regime = classifyDayTradeRegime({
        priceChange: lastPriceVsVwap,
        ivChange: lastIvDelta,
        volRatio: lastVolRatio,
    });

    const reasons: string[] = [];
    if (lastPriceVsVwap !== null) {
        reasons.push(
            `VWAP ${lastPriceVsVwap >= 0 ? '+' : ''}${lastPriceVsVwap.toFixed(0)}`,
        );
    }
    if (lastIvDelta !== null) {
        reasons.push(
            `平滑ΔIV ${lastIvDelta >= 0 ? '+' : ''}${lastIvDelta.toFixed(1)}%`,
        );
    }
    if (lastSkewDelta !== null) {
        reasons.push(
            `ΔSkew ${lastSkewDelta >= 0 ? '+' : ''}${lastSkewDelta.toFixed(1)}%`,
        );
    }
    if (lastVolRatio !== null) {
        reasons.push(`5m量比 ${lastVolRatio.toFixed(1)}x`);
    }

    const strength =
        confirmed === 'neutral'
            ? 1
            : clampStrength(
                  Math.abs(lastScore) >= 65
                      ? 3
                      : Math.abs(lastScore) >= 45
                        ? 2
                        : 1,
              );

    if (confirmed === 'bull') {
        if (lastIvDelta !== null && lastIvDelta >= IV_DELTA_THRESHOLD) {
            return {
                bias: 'bull',
                title: '偏多突破（已確認）',
                action: `順勢偏多 ${symbol} 或買進價平／微價外 Call`,
                reasons,
                caution: '若跌破 VWAP 或評分回落 +15 以下再退場觀望',
                strength,
                score: lastScore,
                pendingBias,
                pendingCount,
                confirmBars,
                vwap: lastVwap,
                priceVsVwap: lastPriceVsVwap,
                smoothAtmIv: lastSmoothIv,
                baselineIv,
                ivChange: lastIvDelta,
                skewChange: lastSkewDelta,
                regime,
            };
        }
        if (lastIvDelta !== null && lastIvDelta <= -IV_DELTA_THRESHOLD) {
            return {
                bias: 'bull',
                title: '緩漲收斂（偏多／賣 Put）',
                action: `${symbol} 多單續抱；選擇權宜做 Sell Put，不追高 Call`,
                reasons,
                caution: '波動持續收斂，追價買方容易賺指數賠時間價值',
                strength,
                score: lastScore,
                pendingBias,
                pendingCount,
                confirmBars,
                vwap: lastVwap,
                priceVsVwap: lastPriceVsVwap,
                smoothAtmIv: lastSmoothIv,
                baselineIv,
                ivChange: lastIvDelta,
                skewChange: lastSkewDelta,
                regime,
            };
        }
        return {
            bias: 'bull',
            title: '偏多趨勢（已確認）',
            action: '價格站穩 VWAP 上方，順勢偏多操作',
            reasons,
            caution: '留意 VWAP 支撐與量能是否維持',
            strength,
            score: lastScore,
            pendingBias,
            pendingCount,
            confirmBars,
            vwap: lastVwap,
            priceVsVwap: lastPriceVsVwap,
            smoothAtmIv: lastSmoothIv,
            baselineIv,
            ivChange: lastIvDelta,
            skewChange: lastSkewDelta,
            regime,
        };
    }

    if (confirmed === 'bear') {
        if (lastIvDelta !== null && lastIvDelta >= IV_DELTA_THRESHOLD) {
            return {
                bias: 'bear',
                title: '偏空急殺（已確認）',
                action: `順勢偏空 ${symbol} 或買進價平／微價外 Put，暫不摸底`,
                reasons,
                caution: '若放量站回 VWAP 且 Put IV 回落，空單宜分批減碼',
                strength,
                score: lastScore,
                pendingBias,
                pendingCount,
                confirmBars,
                vwap: lastVwap,
                priceVsVwap: lastPriceVsVwap,
                smoothAtmIv: lastSmoothIv,
                baselineIv,
                ivChange: lastIvDelta,
                skewChange: lastSkewDelta,
                regime,
            };
        }
        return {
            bias: 'bear',
            title: '偏空趨勢（已確認）',
            action: '價格壓在 VWAP 下方，反彈遇壓偏空因應',
            reasons,
            caution: '留意反彈站回 VWAP 的空單回補訊號',
            strength,
            score: lastScore,
            pendingBias,
            pendingCount,
            confirmBars,
            vwap: lastVwap,
            priceVsVwap: lastPriceVsVwap,
            smoothAtmIv: lastSmoothIv,
            baselineIv,
            ivChange: lastIvDelta,
            skewChange: lastSkewDelta,
            regime,
        };
    }

    if (lastIvDelta !== null && lastIvDelta <= -IV_DELTA_THRESHOLD) {
        return {
            bias: 'neutral',
            title: '波動收斂（區間／賣方）',
            action: '區間高低操作或選擇權賣方為主，不追突破單',
            reasons,
            caution: '若突然爆量且 IV 由降轉升，需提防盤整結束後噴出',
            strength: 1,
            score: lastScore,
            pendingBias,
            pendingCount,
            confirmBars,
            vwap: lastVwap,
            priceVsVwap: lastPriceVsVwap,
            smoothAtmIv: lastSmoothIv,
            baselineIv,
            ivChange: lastIvDelta,
            skewChange: lastSkewDelta,
            regime,
        };
    }

    return {
        bias: 'neutral',
        title: '觀望等待確認',
        action: '評分尚在中性區間，等待連續 3 根 1 分 K 確認突破',
        reasons,
        caution: '盤整期頻繁進出易磨損手續費與滑價',
        strength: 1,
        score: lastScore,
        pendingBias,
        pendingCount,
        confirmBars,
        vwap: lastVwap,
        priceVsVwap: lastPriceVsVwap,
        smoothAtmIv: lastSmoothIv,
        baselineIv,
        ivChange: lastIvDelta,
        skewChange: lastSkewDelta,
        regime,
    };
}

const MINUTES_PER_TRADING_YEAR = 252 * 1140;

/**
 * Annualized realized volatility (%) computed from 1-minute log returns
 * over the trailing `window` bars.
 */
export function computeRealizedVol(
    bars: { price: number }[],
    window = 20,
): number | null {
    const slice = bars.slice(-Math.max(2, window));
    const rets: number[] = [];
    for (let i = 1; i < slice.length; i++) {
        const prev = slice[i - 1]!.price;
        const curr = slice[i]!.price;
        if (prev > 0 && curr > 0 && Number.isFinite(prev) && Number.isFinite(curr)) {
            rets.push(Math.log(curr / prev));
        }
    }
    if (rets.length < 5) return null;
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const variance =
        rets.reduce((acc, r) => acc + (r - mean) * (r - mean), 0) /
        (rets.length - 1);
    return Math.sqrt(Math.max(0, variance) * MINUTES_PER_TRADING_YEAR) * 100;
}

export interface OptionVolumeWalls {
    resistance: { strike: number; volume: number } | null;
    support: { strike: number; volume: number } | null;
}

export function findOptionVolumeWalls(
    rows: { strike: number; callVolume: number; putVolume: number }[],
    atmStrike: number,
): OptionVolumeWalls {
    let resistance: { strike: number; volume: number } | null = null;
    let support: { strike: number; volume: number } | null = null;
    for (const r of rows) {
        if (r.strike >= atmStrike && r.callVolume > 0) {
            if (!resistance || r.callVolume > resistance.volume) {
                resistance = { strike: r.strike, volume: r.callVolume };
            }
        }
        if (r.strike <= atmStrike && r.putVolume > 0) {
            if (!support || r.putVolume > support.volume) {
                support = { strike: r.strike, volume: r.putVolume };
            }
        }
    }
    return { resistance, support };
}

export type FuturesOpportunityKind =
    | 'breakout_bull'
    | 'breakout_bear'
    | 'panic_exhaustion'
    | 'fakeout_bull'
    | 'pre_breakout'
    | 'vol_overpriced'
    | 'vol_underpriced'
    | 'none';

export type FuturesStructuralKind = Exclude<
    FuturesOpportunityKind,
    'none' | 'vol_overpriced' | 'vol_underpriced'
>;

export interface FuturesOpportunityEvent {
    time: number;
    price: number;
    kind: FuturesStructuralKind;
    bias: TradeBias;
    title: string;
    detail: string;
}

export interface FuturesOpportunitySnapshot {
    kind: FuturesOpportunityKind;
    bias: TradeBias;
    title: string;
    action: string;
    caution: string;
    reasons: string[];
    strength: 1 | 2 | 3;
    triggerTime: number | null;
    triggerPrice: number | null;
    vwap: number | null;
    smoothAtmIv: number | null;
    baselineIv: number | null;
    ivChange: number | null;
    skewChange: number | null;
    realizedVol: number | null;
    ivRvSpread: number | null;
    volRatio: number | null;
    events: FuturesOpportunityEvent[];
}

function slopeOver(
    arr: (number | null)[],
    idx: number,
    lookback: number,
): number | null {
    const curr = arr[idx];
    if (curr === null || curr === undefined) return null;
    const start = Math.max(0, idx - lookback);
    for (let j = start; j < idx; j++) {
        const prev = arr[j];
        if (prev !== null && prev !== undefined) {
            return curr - prev;
        }
    }
    return null;
}

export function detectFuturesOpportunities(
    series: IvSeriesPoint[],
    opts?: {
        smoothWindow?: number;
        lookback?: number;
        cooldownBars?: number;
        holdBars?: number;
        symbol?: string;
    },
): FuturesOpportunitySnapshot {
    const smoothWindow = Math.max(1, Math.floor(opts?.smoothWindow ?? 5));
    const lookback = Math.max(8, Math.floor(opts?.lookback ?? 20));
    const cooldownBars = Math.max(1, Math.floor(opts?.cooldownBars ?? 10));
    const holdBars = Math.max(1, Math.floor(opts?.holdBars ?? 5));
    const symbol = opts?.symbol ?? 'TXFR1';

    if (series.length === 0) {
        return {
            kind: 'none',
            bias: 'neutral',
            title: '等待資料',
            action: '尚無足夠收定 1 分 K 與 IV 數據，暫無交易機會提示',
            caution: '確認盤中 1 分 K 與近價平選擇權報價是否已載入',
            reasons: [],
            strength: 1,
            triggerTime: null,
            triggerPrice: null,
            vwap: null,
            smoothAtmIv: null,
            baselineIv: null,
            ivChange: null,
            skewChange: null,
            realizedVol: null,
            ivRvSpread: null,
            volRatio: null,
            events: [],
        };
    }

    const vwaps = computeSessionVwap(series);
    const smoothAtm = smoothRollingMedian(
        series.map((p) => p.atmIv),
        smoothWindow,
    );
    const smoothCall = smoothRollingMedian(
        series.map((p) => p.callIv),
        smoothWindow,
    );
    const smoothPut = smoothRollingMedian(
        series.map((p) => p.putIv),
        smoothWindow,
    );
    const smoothSkew = smoothRollingMedian(
        series.map((p) => p.skew),
        smoothWindow,
    );
    const baselineIv = computeBaselineMedian(
        series.map((p) => p.atmIv),
        smoothWindow,
    );
    const baselineSkew = computeBaselineMedian(
        series.map((p) => p.skew),
        smoothWindow,
    );

    const events: FuturesOpportunityEvent[] = [];
    const lastFiredBar = new Map<FuturesStructuralKind, number>();
    let activeEvent: {
        barIdx: number;
        event: FuturesOpportunityEvent;
        action: string;
        caution: string;
        strength: 1 | 2 | 3;
        reasons: string[];
    } | null = null;

    let preBreakoutStreak = 0;
    let panicExhaustStreak = 0;
    let cumVol = 0;
    let lastVolRatio: number | null = null;
    let lastIvSlope5: number | null = null;

    for (let i = 0; i < series.length; i++) {
        const bar = series[i]!;
        cumVol += bar.volume;

        let volRatio: number | null = null;
        if (i >= 2) {
            const avgVol = cumVol / (i + 1);
            if (avgVol > 0) {
                const n = Math.min(5, i + 1);
                let recent = 0;
                for (let k = i + 1 - n; k <= i; k++) recent += series[k]!.volume;
                volRatio = recent / n / avgVol;
            }
        }
        lastVolRatio = volRatio;

        const ivSlope5 = slopeOver(smoothAtm, i, 5);
        const callSlope5 = slopeOver(smoothCall, i, 5);
        const putSlope5 = slopeOver(smoothPut, i, 5);
        lastIvSlope5 = ivSlope5;

        if (i < 7) continue;

        const winStart = Math.max(0, i - lookback);
        let rangeHigh = -Infinity;
        let rangeLow = Infinity;
        let ivHigh: number | null = null;
        let putIvHigh: number | null = null;

        for (let j = winStart; j < i; j++) {
            const p = series[j]!.price;
            if (p > rangeHigh) rangeHigh = p;
            if (p < rangeLow) rangeLow = p;
            const aIv = smoothAtm[j];
            if (aIv !== null && aIv !== undefined) {
                ivHigh = ivHigh === null ? aIv : Math.max(ivHigh, aIv);
            }
            const pIv = smoothPut[j];
            if (pIv !== null && pIv !== undefined) {
                putIvHigh = putIvHigh === null ? pIv : Math.max(putIvHigh, pIv);
            }
        }
        const rangeWidth = rangeHigh - rangeLow;
        const currAtm = smoothAtm[i] ?? null;
        const currPut = smoothPut[i] ?? null;

        let matched: {
            kind: FuturesStructuralKind;
            bias: TradeBias;
            title: string;
            detail: string;
            action: string;
            caution: string;
            reasons: string[];
            strength: 1 | 2 | 3;
        } | null = null;

        const isFakeoutBull =
            bar.price > rangeHigh + 5 &&
            ivSlope5 !== null &&
            ivSlope5 <= -0.35 &&
            (callSlope5 === null || callSlope5 <= -0.25);

        const isBreakoutBull =
            bar.price > rangeHigh + 5 &&
            ((ivSlope5 !== null && ivSlope5 >= 0.35) ||
                (currAtm !== null && ivHigh !== null && currAtm >= ivHigh + 0.15)) &&
            (volRatio === null || volRatio >= 1.2);

        const isPanicExhaustion =
            bar.price <= rangeLow + 10 &&
            rangeHigh - bar.price >= 35 &&
            currPut !== null &&
            putIvHigh !== null &&
            putIvHigh - currPut >= 0.45 &&
            putSlope5 !== null &&
            putSlope5 <= -0.25;

        const isBreakoutBear =
            bar.price < rangeLow - 5 &&
            ((ivSlope5 !== null && ivSlope5 >= 0.35) ||
                (currAtm !== null && ivHigh !== null && currAtm >= ivHigh + 0.15)) &&
            (volRatio === null || volRatio >= 1.2);

        const isPreBreakout =
            rangeWidth <= 45 &&
            Math.abs(bar.price - (rangeHigh + rangeLow) / 2) <= 20 &&
            ivSlope5 !== null &&
            ivSlope5 >= 0.45;

        panicExhaustStreak = isPanicExhaustion ? panicExhaustStreak + 1 : 0;
        preBreakoutStreak = isPreBreakout ? preBreakoutStreak + 1 : 0;

        if (isFakeoutBull) {
            matched = {
                kind: 'fakeout_bull',
                bias: 'bear',
                title: '假突破警戒（價創高 IV 背離）',
                detail: `過前高 ${rangeHigh.toFixed(0)} 但 IV 降 ${ivSlope5!.toFixed(1)}%`,
                action: '價格創高但選擇權 IV 反向收縮，勿追多；若跌回前高內側留意短空回歸',
                caution: '若後續放量站穩且 IV 重新拉升，代表轉真突破，空單應立即停損',
                reasons: [
                    `突破前高 +${(bar.price - rangeHigh).toFixed(0)}`,
                    `5m IV ${ivSlope5!.toFixed(1)}%`,
                    ...(callSlope5 !== null
                        ? [`Call IV ${callSlope5.toFixed(1)}%`]
                        : []),
                ],
                strength: 2,
            };
        } else if (isBreakoutBull) {
            const strongVol = volRatio !== null && volRatio >= 1.5;
            matched = {
                kind: 'breakout_bull',
                bias: 'bull',
                title: strongVol ? '真突破做多（價量 IV 齊揚）' : '真突破做多（IV 確認）',
                detail: `突破 ${rangeHigh.toFixed(0)} 且 IV 擴張`,
                action: `價量與 IV 同步擴張，可順勢偏多 ${symbol} 或等回測不破前高進場，停損守區間上緣`,
                caution: '若拉升後 IV 快速折返、跌回突破點下方，防範假突破',
                reasons: [
                    `突破區間上緣 ${rangeHigh.toFixed(0)}`,
                    ...(ivSlope5 !== null
                        ? [`5m IV ${ivSlope5 >= 0 ? '+' : ''}${ivSlope5.toFixed(1)}%`]
                        : []),
                    ...(volRatio !== null ? [`5m量比 ${volRatio.toFixed(1)}x`] : []),
                ],
                strength: strongVol ? 3 : 2,
            };
        } else if (panicExhaustStreak >= 2) {
            const dropFromPeak = putIvHigh! - currPut!;
            matched = {
                kind: 'panic_exhaustion',
                bias: 'bull',
                title: '恐慌力竭（Put IV 頂背離）',
                detail: `低檔但 Put IV 回落 ${dropFromPeak.toFixed(1)}%`,
                action: '價格低檔但 Put IV 自高點明顯回落，恐慌避險降溫；空單宜減碼，止跌可試多搶反彈並守前低',
                caution: '仍處急跌波段低檔，若 Put IV 再度飆高破前高必須嚴守停損',
                reasons: [
                    `距高點回落 -${(rangeHigh - bar.price).toFixed(0)}`,
                    `Put IV 自峰值 -${dropFromPeak.toFixed(1)}%`,
                ],
                strength: 2,
            };
        } else if (isBreakoutBear) {
            const strongVol = volRatio !== null && volRatio >= 1.5;
            matched = {
                kind: 'breakout_bear',
                bias: 'bear',
                title: strongVol ? '真跌破做空（價量 IV 急升）' : '真跌破做空（IV 確認）',
                detail: `跌破 ${rangeLow.toFixed(0)} 且 IV 拉升`,
                action: `跌破區間且 IV 同步拉升，賣壓擴散；順勢偏空 ${symbol}、避免摸底，停損守區間下緣`,
                caution: '急殺後若出現爆量止跌且 Put IV 回落，空單宜分批獲利',
                reasons: [
                    `跌破區間下緣 ${rangeLow.toFixed(0)}`,
                    ...(ivSlope5 !== null
                        ? [`5m IV ${ivSlope5 >= 0 ? '+' : ''}${ivSlope5.toFixed(1)}%`]
                        : []),
                    ...(volRatio !== null ? [`5m量比 ${volRatio.toFixed(1)}x`] : []),
                ],
                strength: strongVol ? 3 : 2,
            };
        } else if (preBreakoutStreak >= 2) {
            const lean =
                callSlope5 !== null && putSlope5 !== null
                    ? callSlope5 - putSlope5
                    : 0;
            const bias: TradeBias =
                lean >= 0.3 ? 'bull' : lean <= -0.3 ? 'bear' : 'neutral';
            const title =
                bias === 'bull'
                    ? '變盤前兆（Call IV 領漲）'
                    : bias === 'bear'
                      ? '變盤前兆（Put IV 領漲）'
                      : '變盤前兆（雙向警戒）';
            const action =
                bias === 'bull'
                    ? `盤整壓縮中 Call IV 先行拉升，掛單留意向上突破 ${rangeHigh.toFixed(0)} 的做多機會`
                    : bias === 'bear'
                      ? `盤整壓縮中 Put IV 先行拉升，警戒向下跌破 ${rangeLow.toFixed(0)} 的做空機會`
                      : `${symbol} 狹幅盤整（${rangeLow.toFixed(0)}–${rangeHigh.toFixed(0)}）但 IV 急升，準備順應突破方向跟單`;
            matched = {
                kind: 'pre_breakout',
                bias,
                title,
                detail: `盤整幅 ${rangeWidth.toFixed(0)} 點・5m IV +${ivSlope5!.toFixed(1)}%`,
                action,
                caution: '尚未真正突破區間邊界，勿在區間中軸提前重倉猜邊',
                reasons: [
                    `20m 振幅 ${rangeWidth.toFixed(0)} 點`,
                    `5m IV +${ivSlope5!.toFixed(1)}%`,
                    ...(callSlope5 !== null && putSlope5 !== null
                        ? [`C/P Δ ${callSlope5.toFixed(1)}/${putSlope5.toFixed(1)}%`]
                        : []),
                ],
                strength: 2,
            };
        }

        if (matched) {
            const prevBar = lastFiredBar.get(matched.kind);
            if (prevBar === undefined || i - prevBar >= cooldownBars) {
                lastFiredBar.set(matched.kind, i);
                const ev: FuturesOpportunityEvent = {
                    time: bar.time,
                    price: bar.price,
                    kind: matched.kind,
                    bias: matched.bias,
                    title: matched.title,
                    detail: matched.detail,
                };
                events.unshift(ev);
                if (events.length > 6) events.length = 6;
                activeEvent = {
                    barIdx: i,
                    event: ev,
                    action: matched.action,
                    caution: matched.caution,
                    strength: matched.strength,
                    reasons: matched.reasons,
                };
            }
        }
    }

    const lastIdx = series.length - 1;
    const lastVwap = vwaps[lastIdx] ?? null;
    const lastSmoothIv = smoothAtm[lastIdx] ?? null;
    const lastIvDelta =
        lastSmoothIv !== null && baselineIv !== null
            ? lastSmoothIv - baselineIv
            : null;
    const lastSmoothSkew = smoothSkew[lastIdx] ?? null;
    const lastSkewDelta =
        lastSmoothSkew !== null && baselineSkew !== null
            ? lastSmoothSkew - baselineSkew
            : null;
    const realizedVol = computeRealizedVol(series, lookback);
    const ivRvSpread =
        lastSmoothIv !== null && realizedVol !== null
            ? lastSmoothIv - realizedVol
            : null;

    if (activeEvent && lastIdx - activeEvent.barIdx <= holdBars) {
        return {
            kind: activeEvent.event.kind,
            bias: activeEvent.event.bias,
            title: activeEvent.event.title,
            action: activeEvent.action,
            caution: activeEvent.caution,
            reasons: activeEvent.reasons,
            strength: activeEvent.strength,
            triggerTime: activeEvent.event.time,
            triggerPrice: activeEvent.event.price,
            vwap: lastVwap,
            smoothAtmIv: lastSmoothIv,
            baselineIv,
            ivChange: lastIvDelta,
            skewChange: lastSkewDelta,
            realizedVol,
            ivRvSpread,
            volRatio: lastVolRatio,
            events,
        };
    }

    const baseReasons: string[] = [];
    if (ivRvSpread !== null) {
        baseReasons.push(
            `IV-RV ${ivRvSpread >= 0 ? '+' : ''}${ivRvSpread.toFixed(1)}%`,
        );
    }
    if (lastIvDelta !== null) {
        baseReasons.push(
            `平滑ΔIV ${lastIvDelta >= 0 ? '+' : ''}${lastIvDelta.toFixed(1)}%`,
        );
    }
    if (lastVolRatio !== null) {
        baseReasons.push(`5m量比 ${lastVolRatio.toFixed(1)}x`);
    }

    if (
        ivRvSpread !== null &&
        ivRvSpread >= 6 &&
        (lastIvSlope5 === null || lastIvSlope5 <= -0.1)
    ) {
        return {
            kind: 'vol_overpriced',
            bias: 'neutral',
            title: 'IV 過熱回落（區間思維）',
            action: '選擇權 IV 顯著高於 20m 實際波動且正在降溫，期貨以區間高低回歸操作為主，避免追突破',
            caution: '若重新爆量突破區間且 IV 翻升，應切換回順勢思維',
            reasons: baseReasons,
            strength: 1,
            triggerTime: null,
            triggerPrice: null,
            vwap: lastVwap,
            smoothAtmIv: lastSmoothIv,
            baselineIv,
            ivChange: lastIvDelta,
            skewChange: lastSkewDelta,
            realizedVol,
            ivRvSpread,
            volRatio: lastVolRatio,
            events,
        };
    }

    if (ivRvSpread !== null && ivRvSpread <= -3) {
        return {
            kind: 'vol_underpriced',
            bias: 'neutral',
            title: '實際波動超車（趨勢思維）',
            action: `${symbol} 20m 實際震幅大於市場 IV 定價，行情容易延伸；順勢單可拉大移動停利、忌逆勢摸頭抄底`,
            caution: '波動放大時點差與滑價也較大，務必嚴格控管部位',
            reasons: baseReasons,
            strength: 2,
            triggerTime: null,
            triggerPrice: null,
            vwap: lastVwap,
            smoothAtmIv: lastSmoothIv,
            baselineIv,
            ivChange: lastIvDelta,
            skewChange: lastSkewDelta,
            realizedVol,
            ivRvSpread,
            volRatio: lastVolRatio,
            events,
        };
    }

    return {
        kind: 'none',
        bias: 'neutral',
        title: '無明顯 IV 交易機會',
        action: '價量、IV 斜率與波動溢價均在常態區間，維持觀望等待變盤前兆或背離訊號',
        caution: '無訊號時減少頻繁進出，等待高非對稱機會再出手',
        reasons: baseReasons,
        strength: 1,
        triggerTime: null,
        triggerPrice: null,
        vwap: lastVwap,
        smoothAtmIv: lastSmoothIv,
        baselineIv,
        ivChange: lastIvDelta,
        skewChange: lastSkewDelta,
        realizedVol,
        ivRvSpread,
        volRatio: lastVolRatio,
        events,
    };
}
