// src/lib/fvg-gap.ts — FVG (Fair Value Gap) 與跳空缺口偵測及回補追蹤，
// 並支援在 5m 以上週期從原始 1m K 棒計算每個未回補 FVG 衝擊棒的內部量能分佈與 POC。

import type { Candle } from './types/market';

export type ZoneOutputKey = 'bullFvg' | 'bearFvg' | 'bullGap' | 'bearGap';

export interface ZoneVolumeProfile {
    /** 由下緣往上緣排列的成交量陣列（長度 = resolution） */
    bins: number[];
    maxVol: number;
    totalVol: number;
    pocIndex: number;
    pocPrice: number;
}

export interface PriceZone {
    kind: 'fvg' | 'gap';
    dir: 'bull' | 'bear';
    outputKey: ZoneOutputKey;
    startIndex: number;
    endIndex: number;
    formedIndex: number;
    startTime: number;
    endTime: number;
    top: number;
    bottom: number;
    mitigated: boolean;
    profile?: ZoneVolumeProfile;
}

export interface FvgGapOptions {
    /** 0 = FVG + 跳空缺口, 1 = 僅 FVG, 2 = 僅跳空缺口 */
    mode?: number;
    /** 最多顯示幾個區域（預設 20；優先保留未回補，再補最新已回補） */
    maxZones?: number;
    /** true = 保留已回補的歷史缺口；false = 僅顯示未回補 */
    showHistory?: boolean;
    /** 0 = 完全回補（穿透缺口另一側），1 = 觸及邊緣即算回補 */
    mitigateMode?: number;
    /** 是否計算 FVG 衝擊棒內部的 Volume Profile（僅在 5m 以上週期且未回補時啟用） */
    showProfile?: boolean;
    /** 量能分佈格數（預設 15） */
    vpBins?: number;
    /** 目前圖表時框分鐘數；低於 5m 不計算細粒度 Volume Profile */
    tfMinutes?: number;
}

const EPS = 1e-9;

function isValidBar(b: Candle): boolean {
    return (
        Number.isFinite(b.time) &&
        Number.isFinite(b.high) &&
        Number.isFinite(b.low)
    );
}

/** 二分搜尋第一個 time > target 的索引 */
function upperBoundTime(bars: readonly Candle[], target: number): number {
    let lo = 0;
    let hi = bars.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (bars[mid]!.time <= target) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

/**
 * 以 1m 子 K 棒計算單一 FVG 在 [bottom, top] 內的成交量分佈與 POC。
 * 依子 K 棒 [low, high] 與每個 price bin 的重疊比例分配成交量。
 */
export function computeZoneVolumeProfile(
    bottom: number,
    top: number,
    subBars: readonly Candle[],
    resolution: number,
): ZoneVolumeProfile | undefined {
    const span = top - bottom;
    if (!(span > 0) || resolution < 1 || subBars.length === 0) return undefined;
    const bins = new Array<number>(resolution).fill(0);
    const binSize = span / resolution;

    for (const sub of subBars) {
        if (!isValidBar(sub) || !Number.isFinite(sub.volume) || sub.volume <= 0) continue;
        const barSpan = sub.high - sub.low;
        if (!(barSpan > 0)) {
            if (sub.close >= bottom && sub.close <= top) {
                const idx = Math.min(
                    resolution - 1,
                    Math.max(0, Math.floor((sub.close - bottom) / binSize)),
                );
                bins[idx]! += sub.volume;
            }
            continue;
        }
        const startBin = Math.max(0, Math.floor((sub.low - bottom) / binSize));
        const endBin = Math.min(resolution - 1, Math.floor((sub.high - bottom) / binSize));
        for (let k = startBin; k <= endBin; k++) {
            const bLo = bottom + k * binSize;
            const bHi = bLo + binSize;
            const overlap = Math.min(sub.high, bHi) - Math.max(sub.low, bLo);
            if (overlap > 0) {
                bins[k]! += sub.volume * (overlap / barSpan);
            }
        }
    }

    let maxVol = 0;
    let totalVol = 0;
    let pocIndex = 0;
    for (let k = 0; k < resolution; k++) {
        const v = bins[k]!;
        totalVol += v;
        if (v > maxVol) {
            maxVol = v;
            pocIndex = k;
        }
    }
    if (!(totalVol > 0) || !(maxVol > 0)) return undefined;
    return {
        bins,
        maxVol,
        totalVol,
        pocIndex,
        pocPrice: bottom + (pocIndex + 0.5) * binSize,
    };
}

/**
 * 從 K 棒序列偵測 FVG 與跳空缺口，並計算每個區域的回補狀態與起迄區間。
 * 當 showProfile=true 且時框 >= 5m 且提供 rawBars（1m 原始 K 棒）時，
 * 會為未回補的 FVG 附加衝擊棒內部量能分佈與 POC 價位。
 */
export function computeFvgGaps(
    bars: readonly Candle[],
    opts: FvgGapOptions = {},
    rawBars?: readonly Candle[],
): Record<ZoneOutputKey, PriceZone[]> {
    const empty: Record<ZoneOutputKey, PriceZone[]> = {
        bullFvg: [],
        bearFvg: [],
        bullGap: [],
        bearGap: [],
    };
    const n = bars.length;
    if (n < 2) return empty;

    const mode = opts.mode ?? 0;
    const includeFvg = mode !== 2;
    const includeGap = mode !== 1;
    const maxZones = Math.max(1, Math.floor(opts.maxZones ?? 20));
    const showHistory = opts.showHistory ?? true;
    const touchMitigate = opts.mitigateMode === 1;
    const wantProfile =
        opts.showProfile === true &&
        (opts.tfMinutes ?? 0) >= 5 &&
        !!rawBars &&
        rawBars.length > 0;
    const vpBins = Math.min(40, Math.max(5, Math.floor(opts.vpBins ?? 15)));

    const rawZones: PriceZone[] = [];
    // 記錄每個 bar index 形成的 2-bar 跳空，用來在 mode=0 時避免重複畫出
    // 與 2-bar 跳空範圍完全重疊的 3-bar FVG
    const gapAtBar = new Map<number, { dir: 'bull' | 'bear'; top: number; bottom: number }>();

    if (includeGap) {
        for (let i = 1; i < n; i++) {
            const prev = bars[i - 1]!;
            const curr = bars[i]!;
            if (!isValidBar(prev) || !isValidBar(curr)) continue;

            if (curr.low > prev.high) {
                gapAtBar.set(i, { dir: 'bull', top: curr.low, bottom: prev.high });
                rawZones.push({
                    kind: 'gap',
                    dir: 'bull',
                    outputKey: 'bullGap',
                    startIndex: i - 1,
                    endIndex: n - 1,
                    formedIndex: i,
                    startTime: prev.time,
                    endTime: bars[n - 1]!.time,
                    top: curr.low,
                    bottom: prev.high,
                    mitigated: false,
                });
            } else if (curr.high < prev.low) {
                gapAtBar.set(i, { dir: 'bear', top: prev.low, bottom: curr.high });
                rawZones.push({
                    kind: 'gap',
                    dir: 'bear',
                    outputKey: 'bearGap',
                    startIndex: i - 1,
                    endIndex: n - 1,
                    formedIndex: i,
                    startTime: prev.time,
                    endTime: bars[n - 1]!.time,
                    top: prev.low,
                    bottom: curr.high,
                    mitigated: false,
                });
            }
        }
    }

    if (includeFvg && n >= 3) {
        for (let i = 2; i < n; i++) {
            const b0 = bars[i - 2]!;
            const b1 = bars[i - 1]!;
            const b2 = bars[i]!;
            if (!isValidBar(b0) || !isValidBar(b1) || !isValidBar(b2)) continue;

            if (b2.low > b0.high) {
                const top = b2.low;
                const bottom = b0.high;
                const dupGap = gapAtBar.get(i - 1) ?? gapAtBar.get(i);
                if (
                    dupGap &&
                    dupGap.dir === 'bull' &&
                    Math.abs(dupGap.top - top) <= EPS &&
                    Math.abs(dupGap.bottom - bottom) <= EPS
                ) {
                    continue;
                }
                rawZones.push({
                    kind: 'fvg',
                    dir: 'bull',
                    outputKey: 'bullFvg',
                    startIndex: i - 2,
                    endIndex: n - 1,
                    formedIndex: i,
                    startTime: b0.time,
                    endTime: bars[n - 1]!.time,
                    top,
                    bottom,
                    mitigated: false,
                });
            } else if (b2.high < b0.low) {
                const top = b0.low;
                const bottom = b2.high;
                const dupGap = gapAtBar.get(i - 1) ?? gapAtBar.get(i);
                if (
                    dupGap &&
                    dupGap.dir === 'bear' &&
                    Math.abs(dupGap.top - top) <= EPS &&
                    Math.abs(dupGap.bottom - bottom) <= EPS
                ) {
                    continue;
                }
                rawZones.push({
                    kind: 'fvg',
                    dir: 'bear',
                    outputKey: 'bearFvg',
                    startIndex: i - 2,
                    endIndex: n - 1,
                    formedIndex: i,
                    startTime: b0.time,
                    endTime: bars[n - 1]!.time,
                    top,
                    bottom,
                    mitigated: false,
                });
            }
        }
    }

    // 追蹤每個缺口的回補時間
    for (const z of rawZones) {
        for (let k = z.formedIndex + 1; k < n; k++) {
            const bar = bars[k]!;
            if (!isValidBar(bar)) continue;
            const hit =
                z.dir === 'bull'
                    ? touchMitigate
                        ? bar.low <= z.top
                        : bar.low <= z.bottom
                    : touchMitigate
                      ? bar.high >= z.bottom
                      : bar.high >= z.top;
            if (hit) {
                z.mitigated = true;
                z.endIndex = k;
                z.endTime = bar.time;
                break;
            }
        }
    }

    const active = rawZones
        .filter((z) => !z.mitigated)
        .sort((a, b) => b.formedIndex - a.formedIndex);
    const mitigated = showHistory
        ? rawZones
              .filter((z) => z.mitigated)
              .sort((a, b) => b.formedIndex - a.formedIndex)
        : [];

    const selected = active.slice(0, maxZones);
    if (selected.length < maxZones && mitigated.length > 0) {
        selected.push(...mitigated.slice(0, maxZones - selected.length));
    }

    // 僅對選中且未回補的 FVG 計算 1m 內部 Volume Profile
    if (wantProfile && rawBars) {
        for (const z of selected) {
            if (z.mitigated || z.kind !== 'fvg') continue;
            const b0 = bars[z.formedIndex - 2];
            const b1 = bars[z.formedIndex - 1];
            if (!b0 || !b1) continue;
            const lo = upperBoundTime(rawBars, b0.time);
            const hi = upperBoundTime(rawBars, b1.time);
            if (hi > lo) {
                z.profile = computeZoneVolumeProfile(
                    z.bottom,
                    z.top,
                    rawBars.slice(lo, hi),
                    vpBins,
                );
            }
        }
    }

    for (const z of selected) {
        empty[z.outputKey].push(z);
    }
    return empty;
}
