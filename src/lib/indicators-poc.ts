// src/lib/indicators-poc.ts — 主圖 Session Volume Profile & POC 計算。
// 依交易日／分盤／日曆日／週／月切分週期，計算每個完成週期與進行中週期的
// Volume Profile（含 POC、VAH/VAL 價值區、HVN/LVN 高低量節點）與 Naked POC 延伸線；
// 在 5m 以上週期若提供 1m rawBars，優先以 1m 原始 K 棒分配量能。

import { vwapBucketKey } from './indicators';
import type { Candle } from './types/market';
import { macroBucketTime, type MacroBucketOptions } from './utils/kbars';

export const POC_PERIOD_TRADING_DAY = 0;
export const POC_PERIOD_SESSION_SPLIT = 1;
export const POC_PERIOD_CALENDAR_DAY = 2;
export const POC_PERIOD_WEEK = 3;
export const POC_PERIOD_MONTH = 4;
export const POC_PERIOD_VISIBLE = 5;

export interface SessionPocOptions {
    /** 0=交易日(期選15:00), 1=分盤(15:00/08:45), 2=日曆日(00:00), 3=週, 4=月 */
    periodMode?: number;
    /** 價格分組格數（10..100，預設 30） */
    rows?: number;
    /** 價值區間成交量比例（50..95，預設 70） */
    vaPct?: number;
    /** 保留最近幾個已完成週期（1..15，預設 8） */
    keepN?: number;
    /** 是否計算進行中週期（預設 true） */
    showDev?: boolean;
    /** 是否計算未觸及 Naked POC 延伸線（預設 true） */
    showNaked?: boolean;
    /** 最多保留幾條未觸及 Naked POC（預設 10） */
    nakedMax?: number;
    /** 超過現價多少 % 的遠距 Naked POC 移除（預設 3.0） */
    nakedPct?: number;
    /** 台股期貨／選擇權（含夜盤商品）才套用 15:00／分盤重置 */
    hasNightSession?: boolean;
    /** 08:45–13:45/15:00–05:00 標準期選為 true；長日盤為 false */
    supportsSessionSplit?: boolean;
    /** 目前圖表週期（分鐘） */
    tfMinutes?: number;
    /** 1m 原始 K 棒（5m 以上週期用來提升量能分佈精度） */
    rawBars?: readonly Candle[];
}

export interface VolumeProfilePeriod {
    startIndex: number;
    endIndex: number;
    startTime: number;
    endTime: number;
    top: number;
    bot: number;
    step: number;
    vols: number[];
    maxVol: number;
    medianVol: number;
    pocIdx: number;
    pocPrice: number;
    vaLo: number;
    vaHi: number;
    vahPrice: number;
    valPrice: number;
    developing: boolean;
}

export interface NakedPocLine {
    startIndex: number;
    startTime: number;
    endIndex?: number;
    endTime?: number;
    price: number;
    touched: boolean;
}

export interface SessionVolumeProfileData {
    profiles: VolumeProfilePeriod[];
    nakedPocs: NakedPocLine[];
    latest: {
        poc?: number;
        vah?: number;
        val?: number;
    };
    visibleRange?: {
        barCount: number;
        computeRange: (
            fromIndex: number,
            toIndex: number,
        ) => VolumeProfilePeriod | null;
    };
}

function barBucketOfRaw(
    rawTime: number,
    tfMinutes: number,
    macroOpts: number | MacroBucketOptions = 0,
): number {
    if (tfMinutes >= 1440) return macroBucketTime(rawTime, tfMinutes, macroOpts);
    const sec = tfMinutes * 60;
    return Math.ceil(rawTime / sec) * sec;
}

function periodBucketKey(
    time: number,
    periodMode: number,
    opts: SessionPocOptions,
): number {
    if (periodMode === POC_PERIOD_WEEK) return macroBucketTime(time, 10080);
    if (periodMode === POC_PERIOD_MONTH) return macroBucketTime(time, 43200);
    return vwapBucketKey(time, {
        mode: periodMode,
        hasNightSession: opts.hasNightSession,
        supportsSessionSplit: opts.supportsSessionSplit,
        tfMinutes: opts.tfMinutes,
    });
}

function addIntervalToRows(
    vols: Float64Array,
    bot: number,
    step: number,
    lo: number,
    hi: number,
    close: number,
    volume: number,
): void {
    if (!(volume > 0)) return;
    const rows = vols.length;
    const span = hi - lo;
    if (!(span > 0)) {
        const idx = Math.min(
            rows - 1,
            Math.max(0, Math.floor((close - bot) / step)),
        );
        vols[idx]! += volume;
        return;
    }
    const a = Math.min(
        rows - 1,
        Math.max(0, Math.floor((lo - bot) / step)),
    );
    const b = Math.min(
        rows - 1,
        Math.max(0, Math.floor((hi - bot) / step)),
    );
    for (let r = a; r <= b; r++) {
        const rLo = bot + r * step;
        const rHi = rLo + step;
        const overlap = Math.min(hi, rHi) - Math.max(lo, rLo);
        if (overlap > 0) {
            vols[r]! += volume * (overlap / span);
        }
    }
}

function medianOf(values: readonly number[]): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    if (sorted.length % 2 === 1) return sorted[mid]!;
    return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

interface MicroProfile {
    low: number;
    binSize: number;
    vols: Float64Array;
}

type BarVolumeSource =
    | { kind: 'bar'; low: number; high: number; close: number; volume: number }
    | { kind: 'raw'; start: number; end: number; low: number; high: number }
    | { kind: 'micro'; profile: MicroProfile; low: number; high: number };

const MICRO_BINS = 64;
const DIRECT_RAW_LIMIT = 64;

function buildBarVolumeSources(
    bars: readonly Candle[],
    rawBars: readonly Candle[] | undefined,
    tfMinutes: number,
    macroOpts: number | MacroBucketOptions = 0,
): BarVolumeSource[] {
    const useRaw = tfMinutes >= 5 && !!rawBars && rawBars.length > 0;
    const sources: BarVolumeSource[] = new Array(bars.length);
    let r = 0;
    const m = rawBars?.length ?? 0;

    for (let i = 0; i < bars.length; i++) {
        const b = bars[i]!;
        const bLo = Math.min(b.low, b.high);
        const bHi = Math.max(b.low, b.high);
        const fallback: BarVolumeSource = {
            kind: 'bar',
            low: bLo,
            high: bHi,
            close: b.close,
            volume: Number.isFinite(b.volume) && b.volume > 0 ? b.volume : 0,
        };

        if (!useRaw || !rawBars) {
            sources[i] = fallback;
            continue;
        }

        const bt = b.time;
        while (r < m && barBucketOfRaw(rawBars[r]!.time, tfMinutes, macroOpts) < bt) {
            r++;
        }
        const start = r;
        while (r < m && barBucketOfRaw(rawBars[r]!.time, tfMinutes, macroOpts) === bt) {
            r++;
        }
        const end = r;

        let rawVolSum = 0;
        let rLo = Infinity;
        let rHi = -Infinity;
        for (let k = start; k < end; k++) {
            const sub = rawBars[k]!;
            if (
                Number.isFinite(sub.low) &&
                Number.isFinite(sub.high) &&
                Number.isFinite(sub.volume) &&
                sub.volume > 0
            ) {
                rawVolSum += sub.volume;
                rLo = Math.min(rLo, sub.low, sub.high);
                rHi = Math.max(rHi, sub.low, sub.high);
            }
        }

        if (!(rawVolSum > 0) || !Number.isFinite(rLo) || !Number.isFinite(rHi)) {
            sources[i] = fallback;
            continue;
        }

        if (end - start <= DIRECT_RAW_LIMIT) {
            sources[i] = { kind: 'raw', start, end, low: rLo, high: rHi };
            continue;
        }

        const span = rHi - rLo;
        if (!(span > 0)) {
            sources[i] = {
                kind: 'bar',
                low: rLo,
                high: rHi,
                close: rawBars[end - 1]!.close,
                volume: rawVolSum,
            };
            continue;
        }

        const vols = new Float64Array(MICRO_BINS);
        const binSize = span / MICRO_BINS;
        for (let k = start; k < end; k++) {
            const sub = rawBars[k]!;
            if (!Number.isFinite(sub.volume) || sub.volume <= 0) continue;
            addIntervalToRows(
                vols,
                rLo,
                binSize,
                Math.min(sub.low, sub.high),
                Math.max(sub.low, sub.high),
                sub.close,
                sub.volume,
            );
        }
        sources[i] = {
            kind: 'micro',
            profile: { low: rLo, binSize, vols },
            low: rLo,
            high: rHi,
        };
    }

    return sources;
}

function accumulateBarSource(
    volsArr: Float64Array,
    bot: number,
    step: number,
    src: BarVolumeSource,
    rawBars: readonly Candle[] | undefined,
): void {
    if (src.kind === 'bar') {
        addIntervalToRows(
            volsArr,
            bot,
            step,
            src.low,
            src.high,
            src.close,
            src.volume,
        );
        return;
    }
    if (src.kind === 'raw' && rawBars) {
        for (let k = src.start; k < src.end; k++) {
            const sub = rawBars[k]!;
            if (!Number.isFinite(sub.volume) || sub.volume <= 0) continue;
            addIntervalToRows(
                volsArr,
                bot,
                step,
                Math.min(sub.low, sub.high),
                Math.max(sub.low, sub.high),
                sub.close,
                sub.volume,
            );
        }
        return;
    }
    if (src.kind === 'micro') {
        const { low, binSize, vols } = src.profile;
        for (let k = 0; k < vols.length; k++) {
            const v = vols[k]!;
            if (!(v > 0)) continue;
            const lo = low + k * binSize;
            const hi = lo + binSize;
            addIntervalToRows(volsArr, bot, step, lo, hi, (lo + hi) / 2, v);
        }
    }
}

function buildPeriodProfile(
    bars: readonly Candle[],
    sources: readonly BarVolumeSource[],
    rawBars: readonly Candle[] | undefined,
    startIndex: number,
    endIndex: number,
    rows: number,
    vaPct: number,
    developing: boolean,
): VolumeProfilePeriod | null {
    if (endIndex < startIndex) return null;

    let top = -Infinity;
    let bot = Infinity;
    for (let i = startIndex; i <= endIndex; i++) {
        const b = bars[i]!;
        if (!Number.isFinite(b.high) || !Number.isFinite(b.low)) continue;
        const lo = Math.min(b.low, b.high);
        const hi = Math.max(b.low, b.high);
        if (lo < bot) bot = lo;
        if (hi > top) top = hi;
    }
    if (!Number.isFinite(bot) || !Number.isFinite(top)) return null;

    const span = top - bot;
    const step = span > 0 ? span / rows : 0;
    const volsArr = new Float64Array(rows);

    if (step > 0) {
        for (let i = startIndex; i <= endIndex; i++) {
            accumulateBarSource(volsArr, bot, step, sources[i]!, rawBars);
        }
    } else {
        let totalZeroSpanVol = 0;
        for (let i = startIndex; i <= endIndex; i++) {
            const v = bars[i]!.volume;
            if (Number.isFinite(v) && v > 0) totalZeroSpanVol += v;
        }
        if (!(totalZeroSpanVol > 0)) return null;
        const mid = Math.floor(rows / 2);
        volsArr[mid] = totalZeroSpanVol;
        return {
            startIndex,
            endIndex,
            startTime: bars[startIndex]!.time,
            endTime: bars[endIndex]!.time,
            top,
            bot,
            step: 0,
            vols: Array.from(volsArr),
            maxVol: totalZeroSpanVol,
            medianVol: medianOf(Array.from(volsArr)),
            pocIdx: mid,
            pocPrice: bot,
            vaLo: mid,
            vaHi: mid,
            vahPrice: bot,
            valPrice: bot,
            developing,
        };
    }

    let maxVol = 0;
    let totalVol = 0;
    for (let r = 0; r < rows; r++) {
        const v = volsArr[r]!;
        totalVol += v;
        if (v > maxVol) maxVol = v;
    }
    if (!(totalVol > 0) || !(maxVol > 0)) return null;

    const midIdx = (rows - 1) / 2;
    const tieTol = maxVol * (1 - 1e-12);
    let pocIdx = 0;
    let bestDist = Infinity;
    for (let r = 0; r < rows; r++) {
        if (volsArr[r]! >= tieTol) {
            const dist = Math.abs(r - midIdx);
            if (dist < bestDist) {
                bestDist = dist;
                pocIdx = r;
            }
        }
    }

    const targetVol = totalVol * Math.min(1, Math.max(0.05, vaPct / 100));
    let lo = pocIdx;
    let hi = pocIdx;
    let acc = volsArr[pocIdx]!;
    while (acc < targetVol - 1e-12 && (lo > 0 || hi < rows - 1)) {
        const up = hi < rows - 1 ? volsArr[hi + 1]! : -1;
        const dn = lo > 0 ? volsArr[lo - 1]! : -1;
        if (up >= dn) {
            hi++;
            acc += up;
        } else {
            lo--;
            acc += dn;
        }
    }

    const vols = Array.from(volsArr);
    const nonZero = vols.filter((v) => v > 0);
    const medianVol = medianOf(nonZero.length > 0 ? nonZero : vols);

    return {
        startIndex,
        endIndex,
        startTime: bars[startIndex]!.time,
        endTime: bars[endIndex]!.time,
        top,
        bot,
        step,
        vols,
        maxVol,
        medianVol,
        pocIdx,
        pocPrice: bot + (pocIdx + 0.5) * step,
        vaLo: lo,
        vaHi: hi,
        vahPrice: bot + (hi + 1) * step,
        valPrice: bot + lo * step,
        developing,
    };
}

/**
 * 計算主圖 Session Volume Profile：各完成週期、進行中週期、POC / VAH / VAL 及 Naked POC。
 */
export function computeSessionVolumeProfiles(
    bars: readonly Candle[],
    opts: SessionPocOptions = {},
): SessionVolumeProfileData {
    if (bars.length === 0) {
        return { profiles: [], nakedPocs: [], latest: {} };
    }

    const periodMode = opts.periodMode ?? POC_PERIOD_TRADING_DAY;
    const rows = Math.min(100, Math.max(10, Math.floor(opts.rows ?? 30)));
    const vaPct = Math.min(95, Math.max(50, opts.vaPct ?? 70));
    const keepN = Math.min(15, Math.max(1, Math.floor(opts.keepN ?? 8)));
    const showDev = opts.showDev !== false;
    const showNaked = opts.showNaked !== false;
    const nakedMax = Math.min(50, Math.max(1, Math.floor(opts.nakedMax ?? 10)));
    const nakedPct = Math.min(50, Math.max(0.5, opts.nakedPct ?? 3.0));
    const tfMinutes = opts.tfMinutes ?? 1;

    // 5m 以上且有 1m rawBars 時，預建各 K 棒的量能來源（含 1m 子區間與 micro-profile 快取）
    const macroOpts: number | MacroBucketOptions = opts.hasNightSession
        ? { twFuturesResetHour: opts.supportsSessionSplit !== false ? 15 : 17 }
        : 0;
    const sources = buildBarVolumeSources(bars, opts.rawBars, tfMinutes, macroOpts);

    // 可視範圍 (VPVR) 模式：提供可依畫面邏輯區間即時計算並快取的引擎
    if (periodMode === POC_PERIOD_VISIBLE) {
        let cachedFrom = -1;
        let cachedTo = -1;
        let cachedProf: VolumeProfilePeriod | null = null;
        const computeRange = (
            fromIndex: number,
            toIndex: number,
        ): VolumeProfilePeriod | null => {
            const from = Math.max(0, Math.floor(fromIndex));
            const to = Math.min(bars.length - 1, Math.ceil(toIndex));
            if (to < from) return null;
            if (from === cachedFrom && to === cachedTo) return cachedProf;
            cachedFrom = from;
            cachedTo = to;
            cachedProf = buildPeriodProfile(
                bars,
                sources,
                opts.rawBars,
                from,
                to,
                rows,
                vaPct,
                false,
            );
            return cachedProf;
        };
        const initial = computeRange(0, bars.length - 1);
        return {
            profiles: [],
            nakedPocs: [],
            latest: initial
                ? {
                      poc: initial.pocPrice,
                      vah: initial.vahPrice,
                      val: initial.valPrice,
                  }
                : {},
            visibleRange: {
                barCount: bars.length,
                computeRange,
            },
        };
    }

    // 切分週期邊界
    const spans: { startIndex: number; endIndex: number }[] = [];
    let curBucket = -Infinity;
    let curStart = 0;
    for (let i = 0; i < bars.length; i++) {
        const b = bars[i]!;
        const key = periodBucketKey(b.time, periodMode, opts);
        if (key !== curBucket) {
            if (curBucket !== -Infinity) {
                spans.push({ startIndex: curStart, endIndex: i - 1 });
            }
            curBucket = key;
            curStart = i;
        }
    }
    const lastSpan = { startIndex: curStart, endIndex: bars.length - 1 };

    // 只保留最近 keepN 個已完成週期（但 Naked POC 會依序檢查所有完成週期直到被觸及）
    const completedProfilesAll: VolumeProfilePeriod[] = [];
    const nakeds: NakedPocLine[] = [];
    const touchedNakeds: NakedPocLine[] = [];

    // 追蹤每個完成週期的 Naked POC，並在後續 K 棒檢查是否回補觸及
    const maxRetainedCompletedStart = Math.max(0, spans.length - keepN);
    for (let s = 0; s < spans.length; s++) {
        const sp = spans[s]!;
        // 若需要計算 Naked POC，先檢查先前未觸及的 nPOC 是否在本週期內被價格穿越
        if (showNaked && nakeds.length > 0) {
            for (let ni = nakeds.length - 1; ni >= 0; ni--) {
                const n = nakeds[ni]!;
                for (let k = sp.startIndex; k <= sp.endIndex; k++) {
                    if (k <= n.startIndex) continue;
                    const bar = bars[k]!;
                    if (bar.low <= n.price && bar.high >= n.price) {
                        n.touched = true;
                        n.endIndex = k;
                        n.endTime = bar.time;
                        touchedNakeds.push(n);
                        nakeds.splice(ni, 1);
                        break;
                    }
                }
            }
        }
        // 若需要計算 Naked POC，或屬於最近 keepN 個週期，才建構 profile
        if (showNaked || s >= maxRetainedCompletedStart) {
            const prof = buildPeriodProfile(
                bars,
                sources,
                opts.rawBars,
                sp.startIndex,
                sp.endIndex,
                rows,
                vaPct,
                false,
            );
            if (prof) {
                if (s >= maxRetainedCompletedStart) {
                    completedProfilesAll.push(prof);
                }
                if (showNaked && prof.step > 0) {
                    nakeds.push({
                        startIndex: sp.endIndex,
                        startTime: bars[sp.endIndex]!.time,
                        price: prof.pocPrice,
                        touched: false,
                    });
                }
            }
        }
    }

    // 檢查最後進行中週期的 K 棒是否觸及任何尚未觸及的 Naked POC
    if (showNaked && nakeds.length > 0) {
        for (let ni = nakeds.length - 1; ni >= 0; ni--) {
            const n = nakeds[ni]!;
            for (let k = lastSpan.startIndex; k <= lastSpan.endIndex; k++) {
                if (k <= n.startIndex) continue;
                const bar = bars[k]!;
                if (bar.low <= n.price && bar.high >= n.price) {
                    n.touched = true;
                    n.endIndex = k;
                    n.endTime = bar.time;
                    touchedNakeds.push(n);
                    nakeds.splice(ni, 1);
                    break;
                }
            }
        }
        const lastClose = bars[bars.length - 1]!.close;
        const maxDist = Number.isFinite(lastClose) && lastClose > 0
            ? (lastClose * nakedPct) / 100
            : Infinity;
        for (let ni = nakeds.length - 1; ni >= 0; ni--) {
            if (Math.abs(nakeds[ni]!.price - lastClose) > maxDist) {
                nakeds.splice(ni, 1);
            }
        }
        if (nakeds.length > nakedMax) {
            nakeds.splice(0, nakeds.length - nakedMax);
        }
    }

    const profiles = [...completedProfilesAll];
    if (showDev) {
        const dev = buildPeriodProfile(
            bars,
            sources,
            opts.rawBars,
            lastSpan.startIndex,
            lastSpan.endIndex,
            rows,
            vaPct,
            true,
        );
        if (dev) profiles.push(dev);
    }

    // 保留最近 keepN 條已觸及的歷史 nPOC 短線 + 所有有效未觸及 nPOC
    const recentTouched = showNaked ? touchedNakeds.slice(-keepN) : [];
    const nakedPocs = showNaked ? [...recentTouched, ...nakeds] : [];

    const latestProf = profiles[profiles.length - 1];
    return {
        profiles,
        nakedPocs,
        latest: latestProf
            ? {
                  poc: latestProf.pocPrice,
                  vah: latestProf.vahPrice,
                  val: latestProf.valPrice,
              }
            : {},
    };
}
