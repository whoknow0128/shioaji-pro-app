// src/lib/indicator-defs.ts — indicator registry, instances, persistence.
// Each definition declares its params, output series (with render hints)
// and a compute() over candles; candle-chart renders overlays on the main
// pane and gives every oscillator instance its own sub-pane.

import {
    atr,
    bias,
    bollinger,
    cci,
    dmi,
    donchian,
    ema,
    hma,
    keltner,
    macd,
    mfi,
    obv,
    roc,
    rsi,
    sar,
    sma,
    stoch,
    stochRsi,
    supertrend,
    vwap,
    vwmacd,
    willr,
    wma,
    type IndicatorPoint,
} from './indicators';
import { CHART_INTERVAL_MAX_MINUTES } from './chart-interval';
import { computeFvgGaps, type PriceZone } from './fvg-gap';
import {
    computeSessionVolumeProfiles,
    POC_PERIOD_CALENDAR_DAY,
    POC_PERIOD_MONTH,
    POC_PERIOD_SESSION_SPLIT,
    POC_PERIOD_VISIBLE,
    POC_PERIOD_WEEK,
    type SessionVolumeProfileData,
} from './indicators-poc';
import type { Region, SecurityType } from './types/contract';
import type { Candle } from './types/market';

export type OutputKind = 'line' | 'dashed' | 'histogram' | 'points' | 'band' | 'boxes';

export interface ParamDef {
    key: string;
    label: string;
    def: number;
    min?: number;
    max?: number;
    step?: number;
    options?: { value: number; label: string }[];
}

export interface OutputDef {
    key: string;
    label: string;
    kind: OutputKind;
    color: string; // default color
    width?: 1 | 2;
    plot?: PlotKind;
    visible?: boolean;
    // histogram only: color positive/negative halves with up/down colors
    signed?: boolean;
    // band only: 上下緣線型（預設 solid）。band 輸出的下緣序列放在
    // compute 回傳的 `<key>_lo`，不另立 OutputDef。
    border?: 'solid' | 'dashed';
}

export interface IndicatorComputeContext {
    securityType?: SecurityType;
    region?: Region | string;
    supportsSessionSplit?: boolean;
    tfMinutes?: number;
    rawBars?: Candle[];
}

export type LevelLineStyle =
    | 'solid'
    | 'dashed'
    | 'dotted'
    | 'largeDashed'
    | 'sparseDotted';

export interface LevelDef {
    key: string;
    label: string;
    def: number;
    min?: number;
    max?: number;
    step?: number;
    lineStyle?: LevelLineStyle;
    color?: string;
    opacity?: number;
    width?: 1 | 2 | 3 | 4;
}

export interface LevelStyle {
    value?: number;
    lineStyle?: LevelLineStyle;
    visible?: boolean;
    color?: string;
    opacity?: number; // 0–100
    width?: 1 | 2 | 3 | 4;
}

export interface ResolvedLevelLine {
    key: string;
    label: string;
    value: number;
    lineStyle: LevelLineStyle;
    visible: boolean;
    color?: string;
    opacity: number;
    width: 1 | 2 | 3 | 4;
}

export const DEFAULT_LEVEL_OPACITY = 55;

export const LEVEL_LINE_STYLES: { value: LevelLineStyle; label: string }[] = [
    { value: 'solid', label: '實線' },
    { value: 'dashed', label: '虛線' },
    { value: 'dotted', label: '點線' },
    { value: 'largeDashed', label: '長虛線' },
    { value: 'sparseDotted', label: '疏點線' },
];

export interface IndicatorDef {
    type: string;
    label: string; // list label, e.g. "MA 移動平均"
    short: string; // legend label, e.g. "MA"
    desc: string; // one-line description shown in the picker
    aliases: string[]; // extra search keywords（中英文）
    category: 'overlay' | 'pane';
    params: ParamDef[];
    outputs: OutputDef[];
    // horizontal reference levels drawn in the sub-pane (e.g. RSI 30/70)
    levels?: number[];
    // user-adjustable reference levels shown in settings (overrides `levels` when present)
    levelDefs?: LevelDef[];
    /** 自訂指標的程式碼：有這一欄的不能呼叫 compute，要經由 CustomFeed 在背景計算。 */
    customSource?: string;
    compute: (
        bars: Candle[],
        p: Record<string, number>,
        ctx?: IndicatorComputeContext,
    ) => Record<string, IndicatorPoint[]>;
    computeBoxes?: (
        bars: Candle[],
        p: Record<string, number>,
        rawBars?: Candle[],
        tfMinutes?: number,
    ) => Record<string, PriceZone[]>;
    computeProfiles?: (
        bars: Candle[],
        p: Record<string, number>,
        ctx?: IndicatorComputeContext,
    ) => SessionVolumeProfileData;
}

export const INDICATOR_DEFS: IndicatorDef[] = [
    // ---- 主圖疊加 ----
    {
        type: 'sma',
        label: 'MA 移動平均',
        short: 'MA',
        desc: '簡單移動平均線，最常用的趨勢基準',
        aliases: ['ma', 'sma', 'moving average', '均線', '移動平均'],
        category: 'overlay',
        params: [{ key: 'period', label: '週期', def: 20, min: 1, max: 500 }],
        outputs: [{ key: 'line', label: 'MA', kind: 'line', color: '#e0a43c' }],
        compute: (b, p) => ({ line: sma(b, p.period!) }),
    },
    {
        type: 'ema',
        label: 'EMA 指數移動平均',
        short: 'EMA',
        desc: '加重近期價格的均線，反應比 MA 快',
        aliases: ['ema', 'exponential', '指數均線'],
        category: 'overlay',
        params: [{ key: 'period', label: '週期', def: 12, min: 1, max: 500 }],
        outputs: [{ key: 'line', label: 'EMA', kind: 'line', color: '#19b6c9' }],
        compute: (b, p) => ({ line: ema(b, p.period!) }),
    },
    {
        type: 'wma',
        label: 'WMA 加權移動平均',
        short: 'WMA',
        desc: '線性加權均線，越近的 K 棒權重越大',
        aliases: ['wma', 'weighted', '加權均線'],
        category: 'overlay',
        params: [{ key: 'period', label: '週期', def: 20, min: 1, max: 500 }],
        outputs: [{ key: 'line', label: 'WMA', kind: 'line', color: '#b06fff' }],
        compute: (b, p) => ({ line: wma(b, p.period!) }),
    },
    {
        type: 'multima',
        label: '多重移動平均',
        short: 'MMA',
        desc: '同時顯示多條移動平均線 (MA5, MA10, MA20, MA60, MA100, MA200)',
        aliases: ['mma', 'multiple moving average', '多重均線'],
        category: 'overlay',
        params: [
            {
                key: 'maType',
                label: '均線類型',
                def: 0,
                options: [
                    { value: 0, label: 'SMA (簡單)' },
                    { value: 1, label: 'EMA (指數)' },
                ],
            },
            { key: 'p1', label: 'MA1', def: 5, min: 1, max: 500 },
            { key: 'p2', label: 'MA2', def: 10, min: 1, max: 500 },
            { key: 'p3', label: 'MA3', def: 20, min: 1, max: 500 },
            { key: 'p4', label: 'MA4', def: 60, min: 1, max: 500 },
            { key: 'p5', label: 'MA5', def: 100, min: 1, max: 500 },
            { key: 'p6', label: 'MA6', def: 200, min: 1, max: 500 },
        ],
        outputs: [
            { key: 'ma1', label: 'MA1', kind: 'line', color: '#b06fff' },
            { key: 'ma2', label: 'MA2', kind: 'line', color: '#ff4d6a' },
            { key: 'ma3', label: 'MA3', kind: 'line', color: '#3d8bff' },
            { key: 'ma4', label: 'MA4', kind: 'line', color: '#1fd286' },
            { key: 'ma5', label: 'MA5', kind: 'line', color: '#e0a43c' },
            { key: 'ma6', label: 'MA6', kind: 'line', color: '#ff8a3d' },
        ],
        compute: (b, p) => {
            const isEma = p.maType === 1;
            const fn = isEma ? ema : sma;
            return {
                ma1: fn(b, p.p1!),
                ma2: fn(b, p.p2!),
                ma3: fn(b, p.p3!),
                ma4: fn(b, p.p4!),
                ma5: fn(b, p.p5!),
                ma6: fn(b, p.p6!),
            };
        },
    },
    {
        type: 'hma',
        label: 'HMA 赫爾移動平均',
        short: 'HMA',
        desc: '結合不同週期的 WMA 以降低落後，反應極快且平滑',
        aliases: ['hma', 'hull', '赫爾', '均線'],
        category: 'overlay',
        params: [{ key: 'period', label: '週期', def: 20, min: 2, max: 500 }],
        outputs: [{ key: 'line', label: 'HMA', kind: 'line', color: '#1fd286' }],
        compute: (b, p) => ({ line: hma(b, p.period!) }),
    },
    {
        type: 'boll',
        label: 'BOLL 布林通道',
        short: 'BOLL',
        desc: '均線 ± 標準差通道，衡量波動與乖離',
        aliases: ['boll', 'bollinger', 'bands', '布林', '保力加'],
        category: 'overlay',
        params: [
            { key: 'period', label: '週期', def: 20, min: 2, max: 200 },
            { key: 'mult', label: '標準差倍數', def: 2, min: 0.5, max: 5, step: 0.5 },
        ],
        outputs: [
            { key: 'mid', label: '中軌', kind: 'line', color: '#8b94a7' },
            { key: 'upper', label: '上軌', kind: 'line', color: '#5a89c9' },
            { key: 'lower', label: '下軌', kind: 'line', color: '#5a89c9' },
        ],
        compute: (b, p) => {
            const r = bollinger(b, p.period!, p.mult!);
            return { mid: r.mid, upper: r.upper, lower: r.lower };
        },
    },
    {
        type: 'vwap',
        label: 'VWAP 成交量加權均價',
        short: 'VWAP',
        desc: '當日成交量加權平均價，日內交易基準線（期選預設依 15:00 交易日重算）',
        aliases: ['vwap', 'volume weighted', '均價線'],
        category: 'overlay',
        params: [
            {
                key: 'mode',
                label: '重置基準 (期選)',
                def: 0,
                options: [
                    { value: 0, label: '交易日 (15:00 重算)' },
                    { value: 1, label: '分盤 (15:00 / 08:45 重算)' },
                    { value: 2, label: '日曆日 (00:00 重算)' },
                ],
            },
        ],
        outputs: [
            { key: 'line', label: 'VWAP', kind: 'line', color: '#cf7230', width: 2 },
        ],
        compute: (b, p, ctx) => ({
            line: vwap(b, {
                mode: p.mode,
                hasNightSession:
                    ctx?.region !== 'US' &&
                    (ctx?.securityType === 'FUT' || ctx?.securityType === 'OPT'),
                supportsSessionSplit: ctx?.supportsSessionSplit,
                tfMinutes: ctx?.tfMinutes,
            }),
        }),
    },
    {
        type: 'sar',
        label: 'SAR 拋物線',
        short: 'SAR',
        desc: '拋物線停損轉向點，追蹤趨勢的移動停損',
        aliases: ['sar', 'parabolic', '拋物線', '停損點'],
        category: 'overlay',
        params: [
            { key: 'step', label: '加速因子', def: 0.02, min: 0.01, max: 0.1, step: 0.01 },
            { key: 'max', label: '上限', def: 0.2, min: 0.1, max: 0.5, step: 0.05 },
        ],
        outputs: [
            { key: 'line', label: 'SAR', kind: 'points', color: '#e0a43c' },
        ],
        compute: (b, p) => ({ line: sar(b, p.step!, p.max!) }),
    },
    {
        type: 'supertrend',
        label: 'SuperTrend 超級趨勢',
        short: 'ST',
        desc: 'ATR 通道趨勢線，多空翻轉一目了然',
        aliases: ['supertrend', 'st', '超級趨勢'],
        category: 'overlay',
        params: [
            { key: 'period', label: 'ATR 週期', def: 10, min: 1, max: 100 },
            { key: 'mult', label: '倍數', def: 3, min: 0.5, max: 10, step: 0.5 },
        ],
        outputs: [
            { key: 'up', label: '多頭', kind: 'line', color: '#1fd286', width: 2 },
            { key: 'down', label: '空頭', kind: 'line', color: '#ff4d6a', width: 2 },
        ],
        compute: (b, p) => {
            const r = supertrend(b, p.period!, p.mult!);
            return { up: r.up, down: r.down };
        },
    },
    {
        type: 'donchian',
        label: 'Donchian 唐奇安通道',
        short: 'DC',
        desc: 'N 期最高/最低價通道，突破策略經典',
        aliases: ['donchian', 'channel', '唐奇安', '海龜'],
        category: 'overlay',
        params: [{ key: 'period', label: '週期', def: 20, min: 2, max: 200 }],
        outputs: [
            { key: 'upper', label: '上軌', kind: 'line', color: '#5a89c9' },
            { key: 'mid', label: '中軌', kind: 'dashed', color: '#8b94a7' },
            { key: 'lower', label: '下軌', kind: 'line', color: '#5a89c9' },
        ],
        compute: (b, p) => {
            const r = donchian(b, p.period!);
            return { upper: r.upper, mid: r.mid, lower: r.lower };
        },
    },
    {
        type: 'keltner',
        label: 'Keltner 肯特納通道',
        short: 'KC',
        desc: 'EMA ± ATR 通道，比布林更平滑的波動帶',
        aliases: ['keltner', 'kc', '肯特納'],
        category: 'overlay',
        params: [
            { key: 'period', label: 'EMA 週期', def: 20, min: 2, max: 200 },
            { key: 'atrPeriod', label: 'ATR 週期', def: 10, min: 1, max: 100 },
            { key: 'mult', label: 'ATR 倍數', def: 2, min: 0.5, max: 5, step: 0.5 },
        ],
        outputs: [
            { key: 'mid', label: '中軌', kind: 'line', color: '#8b94a7' },
            { key: 'upper', label: '上軌', kind: 'line', color: '#c9a25a' },
            { key: 'lower', label: '下軌', kind: 'line', color: '#c9a25a' },
        ],
        compute: (b, p) => {
            const r = keltner(b, p.period!, p.atrPeriod!, p.mult!);
            return { mid: r.mid, upper: r.upper, lower: r.lower };
        },
    },
    {
        type: 'fvg',
        label: 'FVG & 缺口區域',
        short: 'FVG',
        desc: '三棒失衡區 (FVG) 與相鄰跳空缺口，保留歷史已回補紀錄',
        aliases: ['fvg', 'fair value gap', 'gap', 'imbalance', '缺口', '跳空', '失衡'],
        category: 'overlay',
        params: [
            {
                key: 'mode',
                label: '偵測類型',
                def: 0,
                options: [
                    { value: 0, label: 'FVG + 跳空缺口' },
                    { value: 1, label: '僅 FVG 失衡區' },
                    { value: 2, label: '僅跳空缺口' },
                ],
            },
            { key: 'maxZones', label: '最大顯示數量', def: 20, min: 1, max: 200 },
            {
                key: 'showHistory',
                label: '歷史已回補',
                def: 1,
                options: [
                    { value: 1, label: '保留顯示 (淡化)' },
                    { value: 0, label: '僅顯示未回補' },
                ],
            },
            {
                key: 'mitigateMode',
                label: '回補判定',
                def: 0,
                options: [
                    { value: 0, label: '完全回補' },
                    { value: 1, label: '觸及邊緣即回補' },
                ],
            },
        ],
        outputs: [
            { key: 'bullFvg', label: '看漲 FVG', kind: 'boxes', color: '#1fd286' },
            { key: 'bearFvg', label: '看跌 FVG', kind: 'boxes', color: '#ff4d6a' },
            { key: 'bullGap', label: '向上跳空', kind: 'boxes', color: '#3d8bff' },
            { key: 'bearGap', label: '向下跳空', kind: 'boxes', color: '#b06fff' },
        ],
        compute: () => ({}),
        computeBoxes: (b, p) =>
            computeFvgGaps(b, {
                mode: p.mode ?? 0,
                maxZones: p.maxZones ?? 20,
                showHistory: (p.showHistory ?? 1) !== 0,
                mitigateMode: p.mitigateMode ?? 0,
            }),
    },
    {
        type: 'fvgvp',
        label: 'FVG VP 量能分佈',
        short: 'FVG-VP',
        desc: '3棒 FVG 內部 1m 量能分佈與 POC 控制價位（5m 以上週期）',
        aliases: ['fvg', 'volume profile', 'vp', 'poc', 'chartprime', '量能分佈', '失衡'],
        category: 'overlay',
        params: [
            { key: 'vpBins', label: '量能格數', def: 15, min: 5, max: 40 },
            { key: 'maxZones', label: '最大顯示數量', def: 10, min: 1, max: 100 },
            {
                key: 'showHistory',
                label: '歷史已回補',
                def: 1,
                options: [
                    { value: 1, label: '保留外框 (淡化)' },
                    { value: 0, label: '僅顯示未回補' },
                ],
            },
            {
                key: 'showPoc',
                label: 'POC 控制線',
                def: 1,
                options: [
                    { value: 1, label: '顯示' },
                    { value: 0, label: '隱藏' },
                ],
            },
            {
                key: 'mitigateMode',
                label: '回補判定',
                def: 0,
                options: [
                    { value: 0, label: '完全回補' },
                    { value: 1, label: '觸及邊緣即回補' },
                ],
            },
        ],
        outputs: [
            { key: 'bullFvg', label: '看漲 FVG', kind: 'boxes', color: '#1da370' },
            { key: 'bearFvg', label: '看跌 FVG', kind: 'boxes', color: '#bc25d6' },
        ],
        compute: () => ({}),
        computeBoxes: (b, p, rawBars, tfMinutes) =>
            computeFvgGaps(
                b,
                {
                    mode: 1,
                    maxZones: p.maxZones ?? 10,
                    showHistory: (p.showHistory ?? 1) !== 0,
                    mitigateMode: p.mitigateMode ?? 0,
                    showProfile: true,
                    vpBins: p.vpBins ?? 15,
                    tfMinutes: tfMinutes ?? 0,
                },
                rawBars,
            ),
    },
    {
        type: 'poc',
        label: 'POC 量能控制點 (Session VP)',
        short: 'POC',
        desc: '依週期繪製量能直方分佈、POC 控制線、VAH/VAL 價值區、HVN/LVN 節點與未觸及 Naked POC',
        aliases: [
            'poc',
            'svp',
            'point of control',
            'vpoc',
            'volume profile',
            'session volume profile',
            'value area',
            'vah',
            'val',
            'npoc',
            'naked poc',
            'hvn',
            'lvn',
            '量能分佈',
            '量能控制',
            '控制價',
            '價值區',
        ],
        category: 'overlay',
        params: [
            {
                key: 'periodMode',
                label: '週期',
                def: 0,
                min: 0,
                max: 5,
                options: [
                    { value: 0, label: '交易日 (期選 15:00 重算)' },
                    { value: 1, label: '分盤 (15:00 / 08:45 重算)' },
                    { value: 2, label: '日曆日 (00:00 重算)' },
                    { value: 3, label: '週 (Week)' },
                    { value: 4, label: '月 (Month)' },
                    { value: 5, label: '可視範圍 (Visible Range / VPVR)' },
                ],
            },
            {
                key: 'rows',
                label: '量能列數 (Rows)',
                def: 30,
                min: 10,
                max: 100,
            },
            {
                key: 'vaPct',
                label: '價值區比例 (%)',
                def: 70,
                min: 50,
                max: 95,
                step: 5,
            },
            {
                key: 'keepN',
                label: '保留已完成週期數',
                def: 8,
                min: 1,
                max: 15,
            },
            {
                key: 'showDev',
                label: '進行中週期 (Developing)',
                def: 1,
                min: 0,
                max: 1,
                options: [
                    { value: 1, label: '顯示' },
                    { value: 0, label: '隱藏' },
                ],
            },
            {
                key: 'showHist',
                label: '量能直方圖 (Histogram)',
                def: 1,
                min: 0,
                max: 1,
                options: [
                    { value: 1, label: '顯示' },
                    { value: 0, label: '隱藏' },
                ],
            },
            {
                key: 'histW',
                label: '直方圖寬度 (% 週期)',
                def: 35,
                min: 5,
                max: 100,
            },
            {
                key: 'showPOC',
                label: 'POC 控制線',
                def: 1,
                min: 0,
                max: 1,
                options: [
                    { value: 1, label: '顯示' },
                    { value: 0, label: '隱藏' },
                ],
            },
            {
                key: 'showVA',
                label: 'VAH / VAL 價值區線',
                def: 1,
                min: 0,
                max: 1,
                options: [
                    { value: 1, label: '顯示' },
                    { value: 0, label: '隱藏' },
                ],
            },
            {
                key: 'showNodes',
                label: '標示高低量節點 (HVN/LVN)',
                def: 1,
                min: 0,
                max: 1,
                options: [
                    { value: 1, label: '顯示' },
                    { value: 0, label: '隱藏' },
                ],
            },
            {
                key: 'showNaked',
                label: '未觸及 POC (Naked POC)',
                def: 1,
                min: 0,
                max: 1,
                options: [
                    { value: 1, label: '顯示' },
                    { value: 0, label: '隱藏' },
                ],
            },
            {
                key: 'nakedMax',
                label: '最多未觸及 POC 數',
                def: 10,
                min: 1,
                max: 50,
            },
            {
                key: 'nakedPct',
                label: '忽略距現價超過 (%)',
                def: 3,
                min: 0.5,
                max: 50,
                step: 0.5,
            },
        ],
        outputs: [
            { key: 'poc', label: 'POC 控制線', kind: 'line', color: '#F23645', width: 2 },
            { key: 'va', label: 'VAH / VAL 價值線', kind: 'line', color: '#2962FF', width: 1 },
            { key: 'vaRow', label: '價值區量能柱 (VA)', kind: 'boxes', color: '#2962FF' },
            { key: 'outRow', label: '區外量能柱', kind: 'boxes', color: '#787B86' },
            { key: 'hvn', label: '高量節點 (HVN)', kind: 'boxes', color: '#2962FF' },
            { key: 'lvn', label: '低量節點 (LVN)', kind: 'boxes', color: '#FF9800' },
            { key: 'naked', label: '未觸及 POC (nPOC)', kind: 'dashed', color: '#F23645', width: 1 },
        ],
        compute: () => ({}),
        computeProfiles: (b, p, ctx) =>
            computeSessionVolumeProfiles(b, {
                periodMode: p.periodMode,
                rows: p.rows,
                vaPct: p.vaPct,
                keepN: p.keepN,
                showDev: (p.showDev ?? 1) !== 0,
                showNaked: (p.showNaked ?? 1) !== 0,
                nakedMax: p.nakedMax,
                nakedPct: p.nakedPct,
                hasNightSession:
                    ctx?.region !== 'US' &&
                    (ctx?.securityType === 'FUT' || ctx?.securityType === 'OPT'),
                supportsSessionSplit: ctx?.supportsSessionSplit,
                tfMinutes: ctx?.tfMinutes,
                rawBars: ctx?.rawBars,
            }),
    },
    // ---- 副圖震盪 ----
    {
        type: 'macd',
        label: 'MACD 指數平滑異同',
        short: 'MACD',
        desc: 'DIF/DEA 交叉與柱狀動能，最經典的趨勢動能指標',
        aliases: ['macd', 'dif', 'dea', '指數平滑'],
        category: 'pane',
        params: [
            { key: 'fast', label: '快線', def: 12, min: 1, max: 100 },
            { key: 'slow', label: '慢線', def: 26, min: 2, max: 200 },
            { key: 'signal', label: '訊號線', def: 9, min: 1, max: 100 },
        ],
        outputs: [
            { key: 'hist', label: '柱狀', kind: 'histogram', color: '#8b94a7', signed: true },
            { key: 'macd', label: 'DIF', kind: 'line', color: '#3d8bff' },
            { key: 'signal', label: 'DEA', kind: 'line', color: '#e0a43c' },
        ],
        levels: [0],
        compute: (b, p) => {
            const r = macd(b, p.fast!, p.slow!, p.signal!);
            return { macd: r.macd, signal: r.signal, hist: r.hist };
        },
    },
    {
        type: 'vwmacd',
        label: 'VWMACD 量加權平滑異同',
        short: 'VWMACD',
        desc: '以成交量加權均線計算的 MACD，結合量能與趨勢動能',
        aliases: ['vwmacd', 'volume weighted macd', '量加權macd', '成交量加權macd'],
        category: 'pane',
        params: [
            { key: 'fast', label: '快線', def: 12, min: 1, max: 100 },
            { key: 'slow', label: '慢線', def: 26, min: 2, max: 200 },
            { key: 'signal', label: '訊號線', def: 9, min: 1, max: 100 },
        ],
        outputs: [
            { key: 'hist', label: '柱狀', kind: 'histogram', color: '#8b94a7', signed: true },
            { key: 'macd', label: 'DIF', kind: 'line', color: '#3d8bff' },
            { key: 'signal', label: 'DEA', kind: 'line', color: '#e0a43c' },
        ],
        levels: [0],
        compute: (b, p) => {
            const r = vwmacd(b, p.fast!, p.slow!, p.signal!);
            return { macd: r.macd, signal: r.signal, hist: r.hist };
        },
    },
    {
        type: 'rsi',
        label: 'RSI 相對強弱',
        short: 'RSI',
        desc: '漲跌力道比值 0-100，30/70 超賣超買',
        aliases: ['rsi', 'relative strength', '相對強弱'],
        category: 'pane',
        params: [{ key: 'period', label: '週期', def: 14, min: 2, max: 100 }],
        outputs: [{ key: 'line', label: 'RSI', kind: 'line', color: '#b06fff' }],
        levels: [30, 70],
        levelDefs: [
            {
                key: 'oversold',
                label: '超賣線',
                def: 30,
                min: 0,
                max: 100,
                step: 1,
                lineStyle: 'largeDashed',
                color: '#6adcd8',
                opacity: 100,
                width: 2,
            },
            {
                key: 'overbought',
                label: '超買線',
                def: 70,
                min: 0,
                max: 100,
                step: 1,
                lineStyle: 'largeDashed',
                color: '#ec3c3c',
                opacity: 100,
                width: 2,
            },
        ],
        compute: (b, p) => ({ line: rsi(b, p.period!) }),
    },
    {
        type: 'kd',
        label: 'KD 隨機指標',
        short: 'KD',
        desc: '台股慣用 (9,3,3)，K/D 交叉與 15/80 鈍化',
        aliases: ['kd', 'stochastic', 'stoch', '隨機', '威廉KD'],
        category: 'pane',
        params: [
            { key: 'period', label: 'RSV 週期', def: 9, min: 1, max: 100 },
            { key: 'k', label: 'K 平滑', def: 3, min: 1, max: 50 },
            { key: 'd', label: 'D 平滑', def: 3, min: 1, max: 50 },
        ],
        outputs: [
            { key: 'k', label: 'K', kind: 'line', color: '#3d8bff' },
            { key: 'd', label: 'D', kind: 'line', color: '#e0a43c' },
        ],
        levels: [15, 80],
        levelDefs: [
            {
                key: 'overbought',
                label: '超買線',
                def: 80,
                min: 0,
                max: 100,
                step: 1,
                lineStyle: 'largeDashed',
                color: '#ec3c3c',
                opacity: 100,
                width: 2,
            },
            {
                key: 'oversold',
                label: '超賣線',
                def: 15,
                min: 0,
                max: 100,
                step: 1,
                lineStyle: 'largeDashed',
                color: '#30cfc9',
                opacity: 100,
                width: 2,
            },
        ],
        compute: (b, p) => {
            const r = stoch(b, p.period!, p.k!, p.d!);
            return { k: r.k, d: r.d };
        },
    },
    {
        type: 'stochrsi',
        label: 'StochRSI 隨機相對強弱',
        short: 'SRSI',
        desc: '對 RSI 再取隨機值，靈敏度更高的擺盪指標',
        aliases: ['stochrsi', 'srsi', '隨機rsi'],
        category: 'pane',
        params: [
            { key: 'rsiPeriod', label: 'RSI 週期', def: 14, min: 2, max: 100 },
            { key: 'stochPeriod', label: 'Stoch 週期', def: 14, min: 2, max: 100 },
            { key: 'k', label: 'K 平滑', def: 3, min: 1, max: 50 },
            { key: 'd', label: 'D 平滑', def: 3, min: 1, max: 50 },
        ],
        outputs: [
            { key: 'k', label: 'K', kind: 'line', color: '#3d8bff' },
            { key: 'd', label: 'D', kind: 'line', color: '#e0a43c' },
        ],
        levels: [20, 80],
        compute: (b, p) => {
            const r = stochRsi(b, p.rsiPeriod!, p.stochPeriod!, p.k!, p.d!);
            return { k: r.k, d: r.d };
        },
    },
    {
        type: 'cci',
        label: 'CCI 順勢指標',
        short: 'CCI',
        desc: '價格偏離統計均值的程度，±100 為超買賣區',
        aliases: ['cci', 'commodity channel', '順勢'],
        category: 'pane',
        params: [{ key: 'period', label: '週期', def: 20, min: 2, max: 200 }],
        outputs: [{ key: 'line', label: 'CCI', kind: 'line', color: '#19b6c9' }],
        levels: [-100, 100],
        compute: (b, p) => ({ line: cci(b, p.period!) }),
    },
    {
        type: 'atr',
        label: 'ATR 真實波幅',
        short: 'ATR',
        desc: '平均真實波動範圍，衡量波動大小與停損距離',
        aliases: ['atr', 'average true range', '波幅', '真實波動'],
        category: 'pane',
        params: [{ key: 'period', label: '週期', def: 14, min: 1, max: 100 }],
        outputs: [{ key: 'line', label: 'ATR', kind: 'line', color: '#e0a43c' }],
        compute: (b, p) => ({ line: atr(b, p.period!) }),
    },
    {
        type: 'obv',
        label: 'OBV 能量潮',
        short: 'OBV',
        desc: '成交量累積方向，量先價行的量能指標',
        aliases: ['obv', 'on balance volume', '能量潮', '量能'],
        category: 'pane',
        params: [],
        outputs: [{ key: 'line', label: 'OBV', kind: 'line', color: '#5a89c9' }],
        compute: (b) => ({ line: obv(b) }),
    },
    {
        type: 'mfi',
        label: 'MFI 資金流量',
        short: 'MFI',
        desc: '帶量的 RSI，衡量資金流入流出強度',
        aliases: ['mfi', 'money flow', '資金流'],
        category: 'pane',
        params: [{ key: 'period', label: '週期', def: 14, min: 2, max: 100 }],
        outputs: [{ key: 'line', label: 'MFI', kind: 'line', color: '#1fd286' }],
        levels: [20, 80],
        compute: (b, p) => ({ line: mfi(b, p.period!) }),
    },
    {
        type: 'willr',
        label: 'W%R 威廉指標',
        short: 'W%R',
        desc: '收盤價在 N 期高低區間的位置，-20/-80 超買賣',
        aliases: ['willr', 'williams', '威廉'],
        category: 'pane',
        params: [{ key: 'period', label: '週期', def: 14, min: 2, max: 100 }],
        outputs: [{ key: 'line', label: 'W%R', kind: 'line', color: '#ff8a3d' }],
        levels: [-80, -20],
        compute: (b, p) => ({ line: willr(b, p.period!) }),
    },
    {
        type: 'dmi',
        label: 'DMI/ADX 趨向指標',
        short: 'DMI',
        desc: '+DI/-DI 多空方向與 ADX 趨勢強度',
        aliases: ['dmi', 'adx', 'di', '趨向'],
        category: 'pane',
        params: [
            { key: 'period', label: 'DI 週期', def: 14, min: 2, max: 100 },
            { key: 'adx', label: 'ADX 平滑', def: 14, min: 2, max: 100 },
        ],
        outputs: [
            { key: 'plus', label: '+DI', kind: 'line', color: '#1fd286' },
            { key: 'minus', label: '-DI', kind: 'line', color: '#ff4d6a' },
            { key: 'adx', label: 'ADX', kind: 'line', color: '#f5f7fa', width: 2 },
        ],
        levels: [25],
        compute: (b, p) => {
            const r = dmi(b, p.period!, p.adx!);
            return { plus: r.plus, minus: r.minus, adx: r.adx };
        },
    },
    {
        type: 'roc',
        label: 'ROC 變動率',
        short: 'ROC',
        desc: 'N 期價格變動百分比，動能與背離觀察',
        aliases: ['roc', 'rate of change', '變動率', '動能'],
        category: 'pane',
        params: [{ key: 'period', label: '週期', def: 12, min: 1, max: 200 }],
        outputs: [{ key: 'line', label: 'ROC', kind: 'line', color: '#b06fff' }],
        levels: [0],
        compute: (b, p) => ({ line: roc(b, p.period!) }),
    },
    {
        type: 'bias',
        label: 'BIAS 乖離率',
        short: 'BIAS',
        desc: '價格偏離均線的百分比，台股常用的回歸指標',
        aliases: ['bias', '乖離', '乖離率'],
        category: 'pane',
        params: [{ key: 'period', label: 'MA 週期', def: 20, min: 1, max: 200 }],
        outputs: [{ key: 'line', label: 'BIAS', kind: 'line', color: '#19b6c9' }],
        levels: [0],
        compute: (b, p) => ({ line: bias(b, p.period!) }),
    },
];

export const DEF_BY_TYPE = new Map(INDICATOR_DEFS.map((d) => [d.type, d]));

// ---- instances ----

// how one output is drawn（TradingView plot styles → lightweight-charts）
export type PlotKind = 'line' | 'step' | 'area' | 'histogram' | 'circles';

export interface OutputStyle {
    color?: string;
    width?: 1 | 2 | 3 | 4;
    visible?: boolean;
    opacity?: number; // 0–100
    plot?: PlotKind;
}

export interface IndicatorInstance {
    id: string;
    type: string;
    params: Record<string, number>;
    // output key -> color override（legacy，讀取時遷移到 styles）
    colors: Record<string, string>;
    // output key -> style overrides
    styles?: Record<string, OutputStyle>;
    // level key -> horizontal reference line overrides
    levelStyles?: Record<string, LevelStyle>;
    hidden?: boolean; // 眼睛暫時隱藏，不刪設定
    // 只在這些時框顯示（tf minutes）；undefined = 全部時框
    visibleTf?: number[];
    precision?: number; // 數值小數位數；undefined = 自動
    showLabels?: boolean; // 價格軸最新值標籤（預設 false）
    showValues?: boolean; // legend 顯示數值（預設 true）
}

// ---- 只在這些時框顯示（visibleTf）----
//
// visibleTf 是「要顯示的分鐘數」白名單（存法不變）。K 線週期放寬成 1–240 分＋日 K（#444）後，
// 設定清單只列預設＋常用＋目前週期，不是全集；所以白名單一律寫成「全集扣掉隱藏的」，
// 清單外的週期（沒放進常用的 7 分、之後才加的 45 分）維持顯示，不會被「清單全勾」或新週期默默改掉。

/** visibleTf 的全集：1–240 分＋日 K（1440）、週 K（10080）、月 K（43200） */
export const INDICATOR_TF_DOMAIN: readonly number[] = [
    ...Array.from({ length: CHART_INTERVAL_MAX_MINUTES }, (_, i) => i + 1),
    1440,
    10080,
    43200,
];
/** 改版前只有這五個週期 */
const LEGACY_TF = [1, 5, 15, 60, 1440];

// 新寫入的白名單一定包含 2、3… 這些非舊週期（設定清單最多十幾項，扣不完 1–240），
// 所以「全落在舊五個週期裡」（含 []）只會是改版前存的：只對舊五個週期有意義，其餘週期使用者沒設定過→顯示
const isLegacyVisibleTf = (list: readonly number[]) => list.every((m) => LEGACY_TF.includes(m));

/** visibleTf 正規化成全集白名單；undefined＝全部顯示 */
export function normalizeVisibleTf(list: readonly number[] | undefined): number[] | undefined {
    if (!list) return undefined;
    if (!isLegacyVisibleTf(list)) return [...list];
    return INDICATOR_TF_DOMAIN.filter((m) => !LEGACY_TF.includes(m) || list.includes(m));
}

/** 這個指標在 N 分（日 K＝1440）的圖上顯示嗎（不看 hidden 眼睛）；圖表每次重繪都會叫，不配置陣列 */
export function indicatorShownOnTf(inst: Pick<IndicatorInstance, 'visibleTf'>, minutes: number): boolean {
    const list = inst.visibleTf;
    if (!list) return true;
    if (isLegacyVisibleTf(list) && !LEGACY_TF.includes(minutes)) return true;
    return list.includes(minutes);
}

/** 設定裡勾／取消勾一個週期後的 visibleTf；清單外的週期不動，全集都顯示才存 undefined */
export function toggleVisibleTf(list: readonly number[] | undefined, minutes: number): number[] | undefined {
    const cur = normalizeVisibleTf(list) ?? [...INDICATOR_TF_DOMAIN];
    const next = cur.includes(minutes) ? cur.filter((m) => m !== minutes) : [...cur, minutes].sort((a, b) => a - b);
    return INDICATOR_TF_DOMAIN.every((m) => next.includes(m)) ? undefined : next;
}

// merged effective style for one output
export function outputStyle(
    inst: IndicatorInstance,
    def: IndicatorDef,
    key: string,
): Required<Omit<OutputStyle, 'plot'>> & { plot: PlotKind } {
    const out = def.outputs.find((o) => o.key === key);
    const s = inst.styles?.[key] ?? {};
    return {
        color: s.color ?? inst.colors[key] ?? out?.color ?? '#8b94a7',
        width: s.width ?? out?.width ?? 1,
        visible: s.visible ?? out?.visible ?? true,
        opacity: s.opacity ?? 100,
        plot:
            s.plot ??
            out?.plot ??
            (out?.kind === 'histogram'
                ? 'histogram'
                : out?.kind === 'points'
                  ? 'circles'
                  : 'line'),
    };
}

export function resolvePaneLevels(
    inst: IndicatorInstance,
    def: IndicatorDef,
): ResolvedLevelLine[] {
    if (def.levelDefs && def.levelDefs.length > 0) {
        return def.levelDefs.map((ld) => {
            const ov = inst.levelStyles?.[ld.key];
            const rawVal = ov?.value;
            const value =
                typeof rawVal === 'number' && Number.isFinite(rawVal)
                    ? Math.min(
                          ld.max ?? Infinity,
                          Math.max(ld.min ?? -Infinity, rawVal),
                      )
                    : ld.def;
            const color = ov?.color ?? ld.color;
            return {
                key: ld.key,
                label: ld.label,
                value,
                lineStyle: ov?.lineStyle ?? ld.lineStyle ?? 'dashed',
                visible: ov?.visible ?? true,
                ...(color ? { color } : {}),
                opacity: ov?.opacity ?? ld.opacity ?? DEFAULT_LEVEL_OPACITY,
                width: ov?.width ?? ld.width ?? 1,
            };
        });
    }
    return (def.levels ?? []).map((v, idx) => ({
        key: `level_${idx}`,
        label: `水平線 ${v}`,
        value: v,
        lineStyle: 'dashed' as const,
        visible: true,
        opacity: DEFAULT_LEVEL_OPACITY,
        width: 1 as const,
    }));
}

// 這個輸出畫在圖上的線型（樣式對話框的預覽用）：dashed 輸出、或
// 上下緣設成虛線的 band，預覽也要是虛線
export function outputLineStyle(o: OutputDef): 'solid' | 'dashed' {
    if (o.kind === 'dashed') return 'dashed';
    if (o.kind === 'band' && o.border === 'dashed') return 'dashed';
    return 'solid';
}

// hex + 0-100 opacity → rgba()（100% 直接回傳 hex，保住主題原色）
export function colorWithOpacity(hex: string, opacity: number): string {
    if (opacity >= 100 || !/^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${(opacity / 100).toFixed(2)})`;
}

export function instanceLabel(inst: IndicatorInstance): string {
    const def = DEF_BY_TYPE.get(inst.type);
    if (!def) return inst.type;
    if (def.type === 'vwap') {
        const mode = inst.params.mode ?? def.params[0]?.def ?? 0;
        return mode === 1 ? 'VWAP(分盤)' : mode === 2 ? 'VWAP(日曆)' : 'VWAP';
    }
    if (def.type === 'poc') {
        const periodMode = inst.params.periodMode ?? 0;
        if (periodMode === POC_PERIOD_SESSION_SPLIT) return 'POC(分盤)';
        if (periodMode === POC_PERIOD_CALENDAR_DAY) return 'POC(日曆)';
        if (periodMode === POC_PERIOD_WEEK) return 'POC(週)';
        if (periodMode === POC_PERIOD_MONTH) return 'POC(月)';
        if (periodMode === POC_PERIOD_VISIBLE) return 'POC(可視)';
        return 'POC';
    }
    const args = def.params.map((p) => inst.params[p.key] ?? p.def);
    return args.length > 0 ? `${def.short}(${args.join(',')})` : def.short;
}

export function newInstance(type: string): IndicatorInstance {
    const def = DEF_BY_TYPE.get(type);
    const params: Record<string, number> = {};
    for (const p of def?.params ?? []) params[p.key] = p.def;
    const saved = loadTypeDefaults()[type];
    return {
        id: `${type}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        type,
        params: { ...params, ...saved?.params },
        colors: {},
        ...(saved?.styles ? { styles: saved.styles } : {}),
        ...(saved?.levelStyles ? { levelStyles: saved.levelStyles } : {}),
        ...(saved?.precision !== undefined
            ? { precision: saved.precision }
            : {}),
        ...(saved?.showLabels !== undefined
            ? { showLabels: saved.showLabels }
            : {}),
        ...(saved?.showValues !== undefined
            ? { showValues: saved.showValues }
            : {}),
    };
}

export function duplicateInstance(inst: IndicatorInstance): IndicatorInstance {
    return {
        ...JSON.parse(JSON.stringify(inst)),
        id: `${inst.type}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    };
}

// ---- per-type user defaults（設定視窗「存為我的預設」）----

export interface TypeDefaults {
    params?: Record<string, number>;
    styles?: Record<string, OutputStyle>;
    levelStyles?: Record<string, LevelStyle>;
    precision?: number;
    showLabels?: boolean;
    showValues?: boolean;
}

const DEFAULTS_KEY = 'sj-pro-ind-defaults-v1';

export function loadTypeDefaults(): Record<string, TypeDefaults> {
    try {
        const raw = localStorage.getItem(DEFAULTS_KEY);
        if (raw) return JSON.parse(raw) as Record<string, TypeDefaults>;
    } catch {
        // fresh
    }
    return {};
}

export function saveTypeDefault(inst: IndicatorInstance) {
    const all = loadTypeDefaults();
    all[inst.type] = {
        params: inst.params,
        ...(inst.styles ? { styles: inst.styles } : {}),
        ...(inst.levelStyles ? { levelStyles: inst.levelStyles } : {}),
        ...(inst.precision !== undefined ? { precision: inst.precision } : {}),
        ...(inst.showLabels !== undefined
            ? { showLabels: inst.showLabels }
            : {}),
        ...(inst.showValues !== undefined
            ? { showValues: inst.showValues }
            : {}),
    };
    try {
        localStorage.setItem(DEFAULTS_KEY, JSON.stringify(all));
    } catch {
        // keep in-memory
    }
}

// factory-reset one instance（清掉自訂參數與樣式，回到內建預設）
export function factoryInstance(inst: IndicatorInstance): IndicatorInstance {
    const def = DEF_BY_TYPE.get(inst.type);
    const params: Record<string, number> = {};
    for (const p of def?.params ?? []) params[p.key] = p.def;
    return {
        id: inst.id,
        type: inst.type,
        params,
        colors: {},
        ...(inst.hidden ? { hidden: inst.hidden } : {}),
        ...(inst.visibleTf ? { visibleTf: inst.visibleTf } : {}),
    };
}

// ---- persistence（全域，跨圖表共用；v1 Set 格式自動遷移）----

const STORE_KEY = 'sj-pro-indicators-v2';
const LEGACY_KEY = 'sj-pro-indicators';

function migrateLegacy(): IndicatorInstance[] {
    try {
        const raw = localStorage.getItem(LEGACY_KEY);
        if (!raw) return [];
        const keys = JSON.parse(raw) as string[];
        const out: IndicatorInstance[] = [];
        for (const k of keys) {
            if (k.startsWith('ma')) {
                const inst = newInstance('sma');
                inst.params.period = Number(k.slice(2)) || 20;
                out.push(inst);
            } else if (k === 'ema12') {
                out.push(newInstance('ema'));
            } else if (k === 'bb') {
                out.push(newInstance('boll'));
            } else if (k === 'vwap') {
                out.push(newInstance('vwap'));
            }
        }
        localStorage.removeItem(LEGACY_KEY);
        return out;
    } catch {
        return [];
    }
}

export function loadInstances(): IndicatorInstance[] {
    try {
        const raw = localStorage.getItem(STORE_KEY);
        if (raw) {
            const list = JSON.parse(raw) as IndicatorInstance[];
            return list.filter((i) => DEF_BY_TYPE.has(i.type));
        }
    } catch {
        // fresh start below
    }
    const migrated = migrateLegacy();
    if (migrated.length > 0) saveInstances(migrated);
    return migrated;
}

// 指標實例變更通知（回測面板的 K 線與主圖共用同一份設定）
const instanceListeners = new Set<() => void>();
export function subscribeInstances(fn: () => void): () => void {
    instanceListeners.add(fn);
    return () => instanceListeners.delete(fn);
}

export function saveInstances(list: IndicatorInstance[]) {
    try {
        localStorage.setItem(STORE_KEY, JSON.stringify(list));
    } catch {
        // storage full/unavailable — keep in-memory state
    }
    for (const l of instanceListeners) l();
}

// ---- favorites（指標選擇器的星號收藏）----

const FAV_KEY = 'sj-pro-ind-favs';

export function loadFavorites(): Set<string> {
    try {
        const raw = localStorage.getItem(FAV_KEY);
        if (raw) return new Set(JSON.parse(raw) as string[]);
    } catch {
        // default empty
    }
    return new Set();
}

export function saveFavorites(favs: Set<string>) {
    try {
        localStorage.setItem(FAV_KEY, JSON.stringify([...favs]));
    } catch {
        // keep in-memory
    }
}
