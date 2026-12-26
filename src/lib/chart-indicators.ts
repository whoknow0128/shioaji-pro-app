// src/lib/chart-indicators.ts — 把使用者目前的指標設定（與主圖同一份
// sj-pro-indicators-v2）渲染到任意 lightweight-charts 實例上。
// 回測面板的進出場 K 線用它取得與主圖一致的指標畫面；呼叫端整個
// chart 重建時序列一起銷毀，不需要個別清理。

import {
    AreaSeries,
    HistogramSeries,
    type IChartApi,
    type ISeriesApi,
    type SeriesDataItemTypeMap,
    type UTCTimestamp,
} from 'lightweight-charts';
import type { CustomFeed } from './custom-compute';
import {
    addIndicatorLineSeries,
    createPaneLevelLines,
    levelAutoscaleOption,
} from './gapped-line';
import {
    colorWithOpacity,
    DEF_BY_TYPE,
    indicatorShownOnTf,
    instanceLabel,
    loadInstances,
    outputStyle,
    resolvePaneLevels,
} from './indicator-defs';
import type { IndicatorPoint } from './indicators';
import {
    hasNightSession,
    supportsSessionSplit,
    type SessionContractLike,
} from './intraday-session';
import type { ChartColors } from './theme-store';
import type { Candle } from './types/market';

export interface IndicatorLegendItem {
    label: string; // e.g. "MA(20)"
    color: string;
    pane: number; // 0 = 主圖
    error?: string; // 自訂指標算不出來的原因；沒有畫線
}

// 依目前儲存的指標實例把序列加到 chart 上；回傳 legend 標籤清單
export function renderIndicatorSeries(
    chart: IChartApi,
    bars: Candle[],
    tfMinutes: number,
    colors: ChartColors,
    contract?: SessionContractLike & { region?: string },
    // 自訂指標在背景計算：算好後 feed 會通知呼叫端重畫；沒給就不畫自訂指標
    custom?: { feed: CustomFeed; dataKey: string; version: unknown },
): IndicatorLegendItem[] {
    const legend: IndicatorLegendItem[] = [];
    if (bars.length === 0) return legend;
    const toLineData = (pts: IndicatorPoint[]) =>
        pts.map((p) =>
            p.value === undefined
                ? { time: p.time as UTCTimestamp }
                : { time: p.time as UTCTimestamp, value: p.value },
        ) as SeriesDataItemTypeMap['Line'][];

    let paneIdx = 1;
    for (const inst of loadInstances()) {
        const def = DEF_BY_TYPE.get(inst.type);
        if (!def) continue;
        if (inst.hidden) continue;
        if (!indicatorShownOnTf(inst, tfMinutes)) continue;
        const params: Record<string, number> = {};
        for (const p of def.params) {
            params[p.key] = inst.params[p.key] ?? p.def;
        }
        let out: Record<string, IndicatorPoint[]>;
        try {
            if (def.customSource !== undefined) {
                if (!custom) continue;
                const res = custom.feed.read(inst.id, def, bars, params, custom.dataKey, custom.version);
                if (res.error) {
                    legend.push({ label: instanceLabel(inst), color: outputStyle(inst, def, def.outputs[0]!.key).color, pane: 0, error: res.error });
                    continue;
                }
                out = res.points;
            } else {
                out = def.compute(bars, params, {
                    securityType: contract?.security_type,
                    region: contract?.region,
                    supportsSessionSplit: contract
                        ? hasNightSession(contract.security_type) && supportsSessionSplit(contract)
                        : undefined,
                    tfMinutes,
                });
            }
        } catch {
            continue; // 壞參數/壞自訂碼不能拖垮圖表
        }
        const pane = def.category === 'pane' ? paneIdx++ : 0;
        const visibleLevels =
            pane > 0
                ? resolvePaneLevels(inst, def).filter((l) => l.visible)
                : [];
        const levelValues = visibleLevels.map((l) => l.value);
        let firstSeries: ISeriesApi<'Line' | 'Histogram' | 'Area'> | null =
            null;
        const priceFormatOpt =
            inst.precision !== undefined
                ? {
                      priceFormat: {
                          type: 'price' as const,
                          precision: inst.precision,
                          minMove: Math.pow(10, -inst.precision),
                      },
                  }
                : {};
        const quiet = { priceLineVisible: false, lastValueVisible: false };
        for (const o of def.outputs) {
            const pts = out[o.key];
            if (!pts) continue;
            const st = outputStyle(inst, def, o.key);
            if (!st.visible) continue;
            const color = colorWithOpacity(st.color, st.opacity);
            // 價格帶 / 區域框只在主圖（candle-chart）繪製；回測進出場小圖略過，
            // 不然 `<key>_lo` 下緣也沒意義。跳過避免 band/boxes 輸出被當線畫。
            if (o.kind === 'band' || o.kind === 'boxes') continue;
            const levelAutoscale =
                pane > 0 && !firstSeries
                    ? levelAutoscaleOption(levelValues)
                    : {};
            let s: ISeriesApi<'Line' | 'Histogram' | 'Area'>;
            if (st.plot === 'histogram') {
                s = chart.addSeries(
                    HistogramSeries,
                    { color, ...quiet, ...priceFormatOpt, ...levelAutoscale },
                    pane,
                );
                s.setData(
                    pts
                        .filter((p) => p.value !== undefined)
                        .map((p) => ({
                            time: p.time as UTCTimestamp,
                            value: p.value!,
                            color: o.signed
                                ? p.value! >= 0
                                    ? colors.upVol
                                    : colors.downVol
                                : color,
                        })),
                );
            } else if (st.plot === 'area') {
                s = chart.addSeries(
                    AreaSeries,
                    {
                        lineColor: color,
                        lineWidth: st.width,
                        topColor: colorWithOpacity(
                            st.color,
                            Math.min(st.opacity, 28),
                        ),
                        bottomColor: 'rgba(0, 0, 0, 0)',
                        crosshairMarkerVisible: false,
                        ...quiet,
                        ...priceFormatOpt,
                        ...levelAutoscale,
                    },
                    pane,
                );
                s.setData(toLineData(pts));
            } else {
                s = addIndicatorLineSeries(chart, pane, pts, toLineData(pts), {
                    color,
                    width: st.width,
                    dashed: o.kind === 'dashed',
                    plot: st.plot,
                    extraOptions: { ...quiet, ...priceFormatOpt, ...levelAutoscale },
                });
            }
            firstSeries ??= s;
        }
        if (firstSeries) {
            legend.push({
                label: instanceLabel(inst),
                color: outputStyle(inst, def, def.outputs[0]!.key).color,
                pane,
            });
            if (pane > 0 && visibleLevels.length > 0) {
                createPaneLevelLines(
                    firstSeries,
                    visibleLevels,
                    colors,
                    colorWithOpacity(colors.text, 55),
                );
            }
            // 副圖 pane 給個合理的初始高度
            if (pane > 0) {
                try {
                    chart.panes()[pane]?.setHeight(70);
                } catch {
                    // pane API 差異不致命
                }
            }
        }
    }
    return legend;
}
