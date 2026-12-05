// src/lib/poc-profile-primitive.ts — series primitive：在主圖繪製 Session Volume Profile
// （含直方量能柱、VA / 區外 / HVN / LVN 著色、POC / VAH / VAL 水平線，與 Naked POC 延伸線）。

import type {
    IChartApi,
    IPrimitivePaneRenderer,
    IPrimitivePaneView,
    ISeriesApi,
    ISeriesPrimitive,
    Logical,
    PrimitivePaneViewZOrder,
    SeriesAttachedParameter,
    SeriesType,
    Time,
} from 'lightweight-charts';
import { measureXAxis, xOfLogical } from './chart-drawing-geometry';
import { colorWithOpacity } from './indicator-defs';
import type { SessionVolumeProfileData } from './indicators-poc';

export interface ProfileStyleItem {
    color: string;
    opacity: number; // 0-100
    width: number;
    visible: boolean;
}

export interface SessionVolumeProfileOptions {
    data: SessionVolumeProfileData;
    showHist: boolean;
    histW: number;
    showPOC: boolean;
    showVA: boolean;
    showNodes: boolean;
    showNaked: boolean;
    formatPrice: (price: number) => string;
    styles: {
        poc: ProfileStyleItem;
        va: ProfileStyleItem;
        vaRow: ProfileStyleItem;
        outRow: ProfileStyleItem;
        hvn: ProfileStyleItem;
        lvn: ProfileStyleItem;
        naked: ProfileStyleItem;
    };
}

const OPACITY_VA_ROW = 30;
const OPACITY_OUT_ROW = 20;
const OPACITY_HVN = 58;
const OPACITY_LVN = 42;
const OPACITY_DEV_FACTOR = 0.6;
const OPACITY_NAKED = 75;

function scaledColor(item: ProfileStyleItem, baseOpacity: number): string {
    const pct = Math.round(
        (Math.max(0, Math.min(item.opacity, 100)) / 100) * baseOpacity,
    );
    return colorWithOpacity(item.color, Math.max(1, pct));
}

type DrawTarget = Parameters<IPrimitivePaneRenderer['draw']>[0];

class SessionVolumeProfileRenderer implements IPrimitivePaneRenderer {
    constructor(
        private readonly _opts: SessionVolumeProfileOptions,
        private readonly _series: ISeriesApi<SeriesType> | null,
        private readonly _chart: IChartApi | null,
    ) {}

    draw(target: DrawTarget): void {
        const series = this._series;
        const chart = this._chart;
        if (!series || !chart) return;
        const o = this._opts;
        const { profiles, nakedPocs, visibleRange } = o.data;
        if (profiles.length === 0 && nakedPocs.length === 0 && !visibleRange) {
            return;
        }

        const ts = chart.timeScale();
        const axis = measureXAxis((logical) =>
            ts.logicalToCoordinate(logical as Logical),
        );
        if (!axis) return;

        let activeProfiles = profiles;
        const isVisibleMode = !!visibleRange;
        if (visibleRange) {
            const vr = ts.getVisibleLogicalRange();
            const from = vr && Number.isFinite(vr.from) ? vr.from : 0;
            const to =
                vr && Number.isFinite(vr.to)
                    ? vr.to
                    : visibleRange.barCount - 1;
            const dyn = visibleRange.computeRange(from, to);
            activeProfiles = dyn ? [dyn] : [];
        }
        if (activeProfiles.length === 0 && nakedPocs.length === 0) return;

        target.useBitmapCoordinateSpace((scope) => {
            const ctx = scope.context;
            const hr = scope.horizontalPixelRatio;
            const vr = scope.verticalPixelRatio;
            const bw = scope.bitmapSize.width;
            const halfSpacing = axis.barSpacing * 0.45;
            const snap = (v: number, lw: number) => {
                const h = lw % 2 === 1 ? 0.5 : 0;
                return Math.round(v - h) + h;
            };

            for (const prof of activeProfiles) {
                if (prof.step <= 0) continue;
                const baseX1 =
                    (ts.timeToCoordinate(prof.startTime as Time) ??
                        xOfLogical(axis, prof.startIndex)) - halfSpacing;
                const baseX2 =
                    (ts.timeToCoordinate(prof.endTime as Time) ??
                        xOfLogical(axis, prof.endIndex)) + halfSpacing;

                const rawLeft = baseX1 * hr;
                const rawRight = baseX2 * hr;
                const x1 = isVisibleMode ? Math.max(0, rawLeft) : rawLeft;
                const x2 = isVisibleMode
                    ? Math.min(bw, Math.max(rawRight, x1 + Math.max(hr * 2, 2)))
                    : Math.max(rawRight, x1 + Math.max(hr * 2, 2));
                if (x2 < 0 || x1 > bw) continue;

                const periodWidth = x2 - x1;
                const wid = Math.max(1, periodWidth * (o.histW / 100));
                const devFactor = prof.developing ? OPACITY_DEV_FACTOR : 1;

                // 1. 直方圖量能分佈（VA / 區外 / HVN / LVN）
                if (o.showHist && prof.maxVol > 0) {
                    for (let r = 0; r < prof.vols.length; r++) {
                        const vol = prof.vols[r]!;
                        if (!(vol > 0)) continue;
                        const inVA = r >= prof.vaLo && r <= prof.vaHi;
                        let styleItem = inVA ? o.styles.vaRow : o.styles.outRow;
                        let baseOp = inVA ? OPACITY_VA_ROW : OPACITY_OUT_ROW;

                        if (
                            o.showNodes &&
                            o.styles.hvn.visible &&
                            prof.medianVol > 0 &&
                            vol >= 1.5 * prof.medianVol &&
                            r !== prof.pocIdx
                        ) {
                            styleItem = o.styles.hvn;
                            baseOp = OPACITY_HVN;
                        } else if (
                            o.showNodes &&
                            o.styles.lvn.visible &&
                            inVA &&
                            prof.medianVol > 0 &&
                            vol <= 0.5 * prof.medianVol
                        ) {
                            styleItem = o.styles.lvn;
                            baseOp = OPACITY_LVN;
                        }

                        if (!styleItem.visible) continue;

                        const rBot = prof.bot + r * prof.step;
                        const rTop = rBot + prof.step;
                        const yT = series.priceToCoordinate(rTop);
                        const yB = series.priceToCoordinate(rBot);
                        if (yT === null || yB === null) continue;

                        const topY = yT * vr;
                        const botY = yB * vr;
                        const rawH = Math.max(1, botY - topY);
                        const rowH = rawH >= 4 * vr ? rawH - 1 * vr : rawH;
                        const barW = Math.min(
                            periodWidth,
                            Math.max(1, wid * (vol / prof.maxVol)),
                        );

                        const drawLeft = Math.max(0, x1);
                        const drawRight = Math.min(bw, x1 + barW);
                        if (drawRight <= drawLeft) continue;

                        ctx.fillStyle = scaledColor(
                            styleItem,
                            Math.round(baseOp * devFactor),
                        );
                        ctx.fillRect(
                            drawLeft,
                            topY,
                            drawRight - drawLeft,
                            rowH,
                        );
                    }
                }

                const cx1 = Math.max(0, x1);
                const cx2 = Math.min(bw, x2);
                if (cx2 <= cx1) continue;

                // 2. POC 控制線（已完成為實線，進行中為虛線）
                if (o.showPOC && o.styles.poc.visible) {
                    const yPoc = series.priceToCoordinate(prof.pocPrice);
                    if (yPoc !== null) {
                        const lw = Math.max(
                            1,
                            Math.round(o.styles.poc.width * hr),
                        );
                        const py = snap(yPoc * vr, lw);
                        ctx.strokeStyle = scaledColor(o.styles.poc, 100);
                        ctx.lineWidth = lw;
                        ctx.setLineDash(
                            prof.developing ? [4 * hr, 3 * hr] : [],
                        );
                        ctx.beginPath();
                        ctx.moveTo(cx1, py);
                        ctx.lineTo(cx2, py);
                        ctx.stroke();
                    }
                }

                // 3. VAH / VAL 價值區上下緣線
                if (o.showVA && o.styles.va.visible) {
                    const lw = Math.max(1, Math.round(o.styles.va.width * hr));
                    ctx.strokeStyle = scaledColor(o.styles.va, 100);
                    ctx.lineWidth = lw;
                    ctx.setLineDash(prof.developing ? [4 * hr, 3 * hr] : []);
                    for (const price of [prof.vahPrice, prof.valPrice]) {
                        const yVal = series.priceToCoordinate(price);
                        if (yVal === null) continue;
                        const py = snap(yVal * vr, lw);
                        ctx.beginPath();
                        ctx.moveTo(cx1, py);
                        ctx.lineTo(cx2, py);
                        ctx.stroke();
                    }
                }
            }

            // 4. Naked POC 延伸線（未觸及延伸至右側並標示 nPOC 價位；已觸及停在觸及棒）
            if (o.showNaked && o.styles.naked.visible && nakedPocs.length > 0) {
                const lw = Math.max(1, Math.round(o.styles.naked.width * hr));
                ctx.strokeStyle = scaledColor(o.styles.naked, OPACITY_NAKED);
                ctx.fillStyle = scaledColor(o.styles.naked, 100);
                ctx.lineWidth = lw;
                ctx.setLineDash([2 * hr, 2 * hr]);
                ctx.font = `600 ${Math.round(10 * vr)}px 'JetBrains Mono', monospace`;
                ctx.textAlign = 'right';
                ctx.textBaseline = 'bottom';

                for (const n of nakedPocs) {
                    const yN = series.priceToCoordinate(n.price);
                    if (yN === null) continue;
                    const py = snap(yN * vr, lw);

                    const rawX1 =
                        (ts.timeToCoordinate(n.startTime as Time) ??
                            xOfLogical(axis, n.startIndex)) + halfSpacing;
                    const x1 = rawX1 * hr;
                    const x2 = n.touched
                        ? ((n.endTime !== undefined
                              ? ts.timeToCoordinate(n.endTime as Time)
                              : null) ??
                              xOfLogical(axis, n.endIndex ?? n.startIndex)) *
                          hr
                        : bw;

                    if (x2 < 0 || x1 > bw) continue;
                    const cx1 = Math.max(0, x1);
                    const cx2 = Math.min(bw, x2);
                    if (cx2 <= cx1) continue;

                    ctx.beginPath();
                    ctx.moveTo(cx1, py);
                    ctx.lineTo(cx2, py);
                    ctx.stroke();

                    if (!n.touched) {
                        const priceText = o.formatPrice(n.price);
                        if (priceText) {
                            ctx.fillText(
                                `nPOC ${priceText}`,
                                bw - 6 * hr,
                                py - 2 * vr,
                            );
                        }
                    }
                }
            }

            ctx.setLineDash([]);
        });
    }
}

class SessionVolumeProfileView implements IPrimitivePaneView {
    constructor(private readonly _prim: SessionVolumeProfilePrimitive) {}
    zOrder(): PrimitivePaneViewZOrder {
        return 'bottom';
    }
    renderer(): IPrimitivePaneRenderer {
        return new SessionVolumeProfileRenderer(
            this._prim.options,
            this._prim.series,
            this._prim.chart,
        );
    }
}

export class SessionVolumeProfilePrimitive implements ISeriesPrimitive<Time> {
    series: ISeriesApi<SeriesType> | null = null;
    chart: IChartApi | null = null;
    private readonly _views: SessionVolumeProfileView[];
    private _requestUpdate: (() => void) | null = null;

    constructor(public options: SessionVolumeProfileOptions) {
        this._views = [new SessionVolumeProfileView(this)];
    }

    attached(param: SeriesAttachedParameter<Time>): void {
        this.series = param.series;
        this.chart = param.chart;
        this._requestUpdate = param.requestUpdate;
        this._requestUpdate();
    }

    detached(): void {
        this.series = null;
        this.chart = null;
        this._requestUpdate = null;
    }

    applyOptions(opts: Partial<SessionVolumeProfileOptions>): void {
        this.options = { ...this.options, ...opts };
        this._requestUpdate?.();
    }

    paneViews(): readonly IPrimitivePaneView[] {
        return this._views;
    }
}
