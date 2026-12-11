// src/components/iv-monitor-panel.tsx — 「價量＋IV 監控」當沖輔助面板
//
// 監控台指期家族（大台 TXFR1／小台 MXFR1／微台 TMFR1，預設 MXFR1）與臺指選擇權（TXO／週選）近價平合約：
// 1. 頂部摘要卡＋價量×IV 狀態燈（突破擴張／恐慌急殺／緩漲收斂／波動收斂／波動平穩）
// 2. 雙窗格同步走勢圖：上窗期貨 1 分 K 價＋量；下窗盤中 ATM IV / Call IV / Put IV 曲線
// 3. 近價平 ±3 檔（最多 7 檔）履約價表，點擊 Call / Put 可連動選取商品

import {
    ColorType,
    createChart,
    HistogramSeries,
    LineSeries,
    LineStyle,
    type AutoscaleInfo,
    type IChartApi,
    type IPriceLine,
    type ISeriesApi,
    type UTCTimestamp,
} from 'lightweight-charts';
import { Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { icon } from './controls.css';
import { useLiveSnapshots } from '../hooks/use-live-snapshots';
import { useQuery } from '../hooks/use-query';
import { useQuote } from '../hooks/use-stream';
import { ensureContract } from '../lib/contracts-cache';
import {
    CLOSE_GRACE,
    pickIntradayWindow,
    sessionNow,
    tickBucket,
} from '../lib/intraday-session';
import {
    buildExpiries,
    contractsForExpiry,
    msUntilNextBoundary,
    resolveExpiry,
    taipeiClock,
    type ChainContract,
    type ExpiryClock,
} from '../lib/option-expiry';
import {
    buildIntradayIvSeries,
    computeRecentVolRatio,
    computeSessionVwap,
    DEFAULT_RISK_FREE_RATE,
    detectFuturesOpportunities,
    findOptionVolumeWalls,
    impliedVolBlack76,
    optionMidPrice,
    timeToExpiryYears,
    type IvSeriesPoint,
} from '../lib/option-iv';
import { fetchKbars, fetchSnapshots } from '../lib/shioaji';
import {
    playBearCue,
    playBullCue,
    playOrder,
    soundEnabled,
} from '../lib/sounds';
import {
    baseMode,
    getChartColors,
    useThemeSettings,
} from '../lib/theme-store';
import type { ContractInfo } from '../lib/types/contract';
import type { Candle, Snapshot } from '../lib/types/market';
import { fmtPrice } from '../lib/utils/format';
import {
    dateStrOffset,
    kbarsToCandles,
    nowWallClockUtc,
} from '../lib/utils/kbars';
import { AsyncStatus } from './async-status';
import * as styles from './iv-monitor-panel.css';
import { loadChainContracts } from './option-chain';
import { OptionExpiryPicker } from './option-expiry-picker';
import * as panel from './panel.css';
import { RefreshButton } from './refresh-button';

const EXPIRY_STORAGE_KEY = 'sj-pro-ivmonitor-expiry';
const SOUND_STORAGE_KEY = 'sj-pro-ivmonitor-sound';
const FUT_STORAGE_KEY = 'sj-pro-ivmonitor-fut';
const ALERT_COOLDOWN_MS = 15_000;

export const IV_MONITOR_FUTURES = [
    { code: 'TXFR1', label: '大台', title: '臺股期貨近月（TXFR1）' },
    { code: 'MXFR1', label: '小台', title: '小型臺指近月（MXFR1）' },
    { code: 'TMFR1', label: '微台', title: '微型臺指近月（TMFR1）' },
] as const;

export type IvMonitorFutCode = (typeof IV_MONITOR_FUTURES)[number]['code'];
export const DEFAULT_IV_MONITOR_FUT: IvMonitorFutCode = 'MXFR1';

function isIvMonitorFutCode(v: string | null): v is IvMonitorFutCode {
    return IV_MONITOR_FUTURES.some((f) => f.code === v);
}

function readStoredFut(): IvMonitorFutCode {
    try {
        const saved = localStorage.getItem(FUT_STORAGE_KEY);
        return isIvMonitorFutCode(saved) ? saved : DEFAULT_IV_MONITOR_FUT;
    } catch {
        return DEFAULT_IV_MONITOR_FUT;
    }
}

function saveStoredFut(code: IvMonitorFutCode) {
    try {
        localStorage.setItem(FUT_STORAGE_KEY, code);
    } catch {
        // ignore storage failures
    }
}

type SessionMode = 'auto' | 'day' | 'night';

function readStoredSound(): boolean {
    try {
        return localStorage.getItem(SOUND_STORAGE_KEY) !== 'off';
    } catch {
        return true;
    }
}

function saveStoredSound(on: boolean) {
    try {
        localStorage.setItem(SOUND_STORAGE_KEY, on ? 'on' : 'off');
    } catch {
        // ignore storage failures
    }
}

interface StrikeRow {
    strike: number;
    call?: ChainContract;
    put?: ChainContract;
}

function readStoredExpiry(): string | null {
    try {
        return localStorage.getItem(EXPIRY_STORAGE_KEY);
    } catch {
        return null;
    }
}

function saveStoredExpiry(key: string) {
    try {
        localStorage.setItem(EXPIRY_STORAGE_KEY, key);
    } catch {
        // ignore storage failures
    }
}

function isCallContract(c: ChainContract): boolean {
    return c.option_right.toUpperCase().startsWith('C');
}

function fmtIv(iv: number | null): string {
    return iv === null ? '—' : `${iv.toFixed(1)}%`;
}

function fmtSigned(v: number | null, suffix = '', digits = 1): string {
    if (v === null) return '—';
    const sign = v > 0 ? '+' : '';
    return `${sign}${v.toFixed(digits)}${suffix}`;
}

function fmtWallHm(sec: number): string {
    const d = new Date(sec * 1000);
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(
        d.getUTCMinutes(),
    ).padStart(2, '0')}`;
}

function fmtVol(v: number | undefined): string {
    if (v === undefined || !Number.isFinite(v)) return '—';
    return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

export function IvMonitorPanel({ onPick }: { onPick: (code: string) => void }) {
    const theme = useThemeSettings();
    const chartColors = useMemo(() => getChartColors(theme), [theme]);

    const [clock, setClock] = useState<ExpiryClock>(() => taipeiClock());
    useEffect(() => {
        const timer = setTimeout(
            () => setClock(taipeiClock()),
            msUntilNextBoundary() + 1000,
        );
        return () => clearTimeout(timer);
    }, [clock]);

    const [contracts, setContracts] = useState<ChainContract[]>([]);
    const [identified, setIdentified] = useState<string[]>([]);
    const [chainLoading, setChainLoading] = useState(true);
    const [chainError, setChainError] = useState(false);
    const [reloadSeq, setReloadSeq] = useState(0);
    const [choice, setChoice] = useState<string | null>(() => readStoredExpiry());
    const [futCode, setFutCode] = useState<IvMonitorFutCode>(() => readStoredFut());
    const [sessionMode, setSessionMode] = useState<SessionMode>('auto');
    const [soundAlertOn, setSoundAlertOn] = useState<boolean>(() => readStoredSound());

    useEffect(() => {
        let stale = false;
        setChainError(false);
        loadChainContracts(clock.date)
            .then((r) => {
                if (stale) return;
                setContracts(r.rows);
                setIdentified(r.identified);
            })
            .catch(() => {
                if (stale) return;
                setChainError(true);
            })
            .finally(() => {
                if (stale) return;
                setChainLoading(false);
            });
        return () => {
            stale = true;
        };
    }, [clock.date, reloadSeq]);

    const expiries = useMemo(
        () => buildExpiries(contracts, clock, { identified }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [contracts, identified, clock.date, clock.minutes],
    );
    const expiry = resolveExpiry(expiries, choice);
    const activeExpiry = useMemo(
        () => expiries.find((e) => e.key === expiry),
        [expiries, expiry],
    );

    const inExpiry = useMemo(
        () => contractsForExpiry(contracts, expiry),
        [contracts, expiry],
    );

    // 所選台指期貨（TXFR1 / MXFR1 / TMFR1）即時行情＋初始快照
    const txfQuote = useQuote(futCode);
    const txfContractQuery = useQuery<ContractInfo>(
        useCallback(() => ensureContract(futCode, 'FUT'), [futCode]),
        `ivmonitor-${futCode}-contract`,
    );
    const txfSnapQuery = useQuery<Snapshot[]>(
        useCallback(async () => {
            const c = await ensureContract(futCode, 'FUT');
            return fetchSnapshots([c]);
        }, [futCode]),
        `ivmonitor-${futCode}-snap`,
    );
    const txfSnap = txfSnapQuery.data?.[0];

    const txfPrice = useMemo(() => {
        const tickPrice = txfQuote?.tick ? Number(txfQuote.tick.close) : NaN;
        if (Number.isFinite(tickPrice) && tickPrice > 0) return tickPrice;
        return txfSnap && txfSnap.close > 0 ? txfSnap.close : null;
    }, [txfQuote?.tick, txfSnap]);

    const txfChange = useMemo(() => {
        const tickChg = txfQuote?.tick?.price_chg
            ? Number(txfQuote.tick.price_chg)
            : NaN;
        if (Number.isFinite(tickChg)) return tickChg;
        return txfSnap ? txfSnap.change_price : null;
    }, [txfQuote?.tick?.price_chg, txfSnap]);

    // 依履約價整理 Call/Put，取出價平上下各 3 檔（最多 7 檔）
    const rows = useMemo(() => {
        const byStrike = new Map<number, StrikeRow>();
        for (const c of inExpiry) {
            const row = byStrike.get(c.strike_price) ?? {
                strike: c.strike_price,
            };
            if (isCallContract(c)) row.call ??= c;
            else row.put ??= c;
            byStrike.set(c.strike_price, row);
        }
        return [...byStrike.values()].sort((a, b) => a.strike - b.strike);
    }, [inExpiry]);

    const quantizedAtm = txfPrice === null ? 0 : Math.round(txfPrice / 25);
    const atmIndex = useMemo(() => {
        if (rows.length === 0) return -1;
        if (txfPrice === null) return Math.floor(rows.length / 2);
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < rows.length; i++) {
            const d = Math.abs(rows[i]!.strike - txfPrice);
            if (d < bestDist) {
                bestDist = d;
                bestIdx = i;
            }
        }
        return bestIdx;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rows, quantizedAtm]);

    const atmRow = atmIndex >= 0 ? rows[atmIndex] : undefined;

    const nearRows = useMemo(() => {
        if (rows.length === 0 || atmIndex < 0) return [];
        const start = Math.max(0, atmIndex - 3);
        const end = Math.min(rows.length, start + 7);
        const adjStart = Math.max(0, end - 7);
        return rows.slice(adjStart, end);
    }, [rows, atmIndex]);

    const nearContracts = useMemo(
        () =>
            nearRows
                .flatMap((r) => [r.call, r.put])
                .filter((c): c is ChainContract => !!c),
        [nearRows],
    );

    const {
        snapshots: optSnaps,
        refresh: refreshOptSnaps,
        loading: optLoading,
    } = useLiveSnapshots(nearContracts);

    // 盤中 1 分 K 回補（所選期貨 + ATM Call + ATM Put）
    const [kbarState, setKbarState] = useState<{
        fut: Candle[];
        call: Candle[];
        put: Candle[];
    }>({ fut: [], call: [], put: [] });
    const [kbarLoading, setKbarLoading] = useState(false);

    const txfContract = txfContractQuery.data;
    const atmCallCode = atmRow?.call?.code ?? '';
    const atmPutCode = atmRow?.put?.code ?? '';

    useEffect(() => {
        if (!txfContract || !atmRow) {
            setKbarState({ fut: [], call: [], put: [] });
            return;
        }
        let cancelled = false;
        setKbarLoading(true);
        const start = dateStrOffset(5);
        const end = dateStrOffset(0);

        Promise.allSettled([
            fetchKbars(txfContract, start, end, { timeoutMs: 10_000 }),
            atmRow.call
                ? fetchKbars(atmRow.call, start, end, { timeoutMs: 10_000 })
                : Promise.resolve(null),
            atmRow.put
                ? fetchKbars(atmRow.put, start, end, { timeoutMs: 10_000 })
                : Promise.resolve(null),
        ])
            .then(([futRes, callRes, putRes]) => {
                if (cancelled) return;
                const fut =
                    futRes.status === 'fulfilled'
                        ? kbarsToCandles(futRes.value)
                        : [];
                const call =
                    callRes.status === 'fulfilled' && callRes.value
                        ? kbarsToCandles(callRes.value)
                        : [];
                const put =
                    putRes.status === 'fulfilled' && putRes.value
                        ? kbarsToCandles(putRes.value)
                        : [];
                setKbarState({ fut, call, put });
            })
            .finally(() => {
                if (!cancelled) setKbarLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [txfContract, atmCallCode, atmPutCode, expiry, reloadSeq]);

    const deliveryDate = activeExpiry?.date ?? '';
    const atmStrike = atmRow?.strike ?? 0;

    // 裁出目前時段 1 分 K + 即時跳動合併
    const { series, volRatio, isCurrentSession } = useMemo(() => {
        if (kbarState.fut.length === 0 || !deliveryDate || atmStrike <= 0) {
            return {
                series: [] as IvSeriesPoint[],
                volRatio: null as number | null,
                isCurrentSession: false,
            };
        }
        const futTimes = kbarState.fut.map((b) => b.time);
        const win = pickIntradayWindow(
            'FUT',
            futTimes,
            sessionMode,
            sessionNow('FUT'),
        );
        const inSession = (b: Candle) =>
            b.time > win.start && b.time <= win.end + CLOSE_GRACE;
        const futSession = kbarState.fut.filter(inSession);
        const callSession = kbarState.call.filter(inSession);
        const putSession = kbarState.put.filter(inSession);

        const baseSeries = buildIntradayIvSeries({
            futBars: futSession,
            callBars: callSession,
            putBars: putSession,
            strike: atmStrike,
            deliveryDate,
            rate: DEFAULT_RISK_FREE_RATE,
        });

        // 只有在觀看「進行中」時段且拿到即時價格時，把即時 tick 補到最新一分鐘
        const nowWall = nowWallClockUtc();
        const isCurrentSession =
            nowWall >= win.start && nowWall <= win.end + CLOSE_GRACE;
        if (isCurrentSession && txfPrice !== null && txfPrice > 0) {
            const bucket = tickBucket(win, nowWall);
            const tYears = timeToExpiryYears(deliveryDate, bucket);
            const callSnap = atmCallCode ? optSnaps.get(atmCallCode) : undefined;
            const putSnap = atmPutCode ? optSnaps.get(atmPutCode) : undefined;
            const callMid = optionMidPrice(callSnap);
            const putMid = optionMidPrice(putSnap);
            const liveCallIv =
                callMid !== null
                    ? impliedVolBlack76(
                          callMid,
                          txfPrice,
                          atmStrike,
                          tYears,
                          DEFAULT_RISK_FREE_RATE,
                          true,
                      )
                    : null;
            const livePutIv =
                putMid !== null
                    ? impliedVolBlack76(
                          putMid,
                          txfPrice,
                          atmStrike,
                          tYears,
                          DEFAULT_RISK_FREE_RATE,
                          false,
                      )
                    : null;

            let liveAtmIv: number | null = null;
            if (liveCallIv !== null && livePutIv !== null) {
                liveAtmIv = (liveCallIv + livePutIv) / 2;
            } else {
                liveAtmIv = liveCallIv ?? livePutIv;
            }
            const liveSkew =
                liveCallIv !== null && livePutIv !== null
                    ? livePutIv - liveCallIv
                    : null;

            const last = baseSeries[baseSeries.length - 1];
            const tickVol = txfQuote?.tick?.volume ?? 0;
            if (last && last.time === bucket) {
                baseSeries[baseSeries.length - 1] = {
                    time: bucket,
                    price: txfPrice,
                    volume: Math.max(last.volume, tickVol),
                    callIv: liveCallIv ?? last.callIv,
                    putIv: livePutIv ?? last.putIv,
                    atmIv: liveAtmIv ?? last.atmIv,
                    skew: liveSkew ?? last.skew,
                };
            } else if (!last || bucket > last.time) {
                baseSeries.push({
                    time: bucket,
                    price: txfPrice,
                    volume: tickVol,
                    callIv: liveCallIv,
                    putIv: livePutIv,
                    atmIv: liveAtmIv,
                    skew: liveSkew,
                });
            }
        }

        const ratio = computeRecentVolRatio(futSession, 5);
        return { series: baseSeries, volRatio: ratio, isCurrentSession };
    }, [
        kbarState,
        deliveryDate,
        atmStrike,
        sessionMode,
        txfPrice,
        txfQuote?.tick?.volume,
        atmCallCode,
        atmPutCode,
        optSnaps,
    ]);

    // IV 機會雷達（專注期貨當沖）：僅依已收定 1 分 K 偵測真突破／假突破／恐慌力竭／變盤前兆與 IV-RV 溢價
    const closedSeries = useMemo(
        () =>
            isCurrentSession && series.length > 1
                ? series.slice(0, -1)
                : series,
        [series, isCurrentSession],
    );

    const radar = useMemo(
        () => detectFuturesOpportunities(closedSeries, { symbol: futCode }),
        [closedSeries, futCode],
    );

    const vwapSeries = useMemo(() => computeSessionVwap(series), [series]);

    const openAtmIv = useMemo(() => {
        if (radar.baselineIv !== null) return radar.baselineIv;
        for (const p of series) {
            if (p.atmIv !== null) return p.atmIv;
        }
        return null;
    }, [radar.baselineIv, series]);

    const liveAtmMetrics = useMemo(() => {
        const last = series[series.length - 1];
        if (txfPrice !== null && deliveryDate && atmStrike > 0) {
            const tYears = timeToExpiryYears(deliveryDate, nowWallClockUtc());
            const callMid = atmCallCode
                ? optionMidPrice(optSnaps.get(atmCallCode))
                : null;
            const putMid = atmPutCode
                ? optionMidPrice(optSnaps.get(atmPutCode))
                : null;
            const callIv =
                callMid !== null
                    ? impliedVolBlack76(
                          callMid,
                          txfPrice,
                          atmStrike,
                          tYears,
                          DEFAULT_RISK_FREE_RATE,
                          true,
                      )
                    : (last?.callIv ?? null);
            const putIv =
                putMid !== null
                    ? impliedVolBlack76(
                          putMid,
                          txfPrice,
                          atmStrike,
                          tYears,
                          DEFAULT_RISK_FREE_RATE,
                          false,
                      )
                    : (last?.putIv ?? null);
            const atmIv =
                callIv !== null && putIv !== null
                    ? (callIv + putIv) / 2
                    : (callIv ?? putIv);
            const skew =
                callIv !== null && putIv !== null ? putIv - callIv : null;
            return { callIv, putIv, atmIv, skew };
        }
        return {
            callIv: last?.callIv ?? null,
            putIv: last?.putIv ?? null,
            atmIv: last?.atmIv ?? null,
            skew: last?.skew ?? null,
        };
    }, [
        series,
        txfPrice,
        deliveryDate,
        atmStrike,
        atmCallCode,
        atmPutCode,
        optSnaps,
    ]);

    const ivChange =
        radar.ivChange !== null
            ? radar.ivChange
            : liveAtmMetrics.atmIv !== null && openAtmIv !== null
              ? liveAtmMetrics.atmIv - openAtmIv
              : null;

    // 僅在「新出現結構性交易機會事件」時播放音效通知（首次載入、切契約／時段、無機會狀態均不響）
    const lastEventKeyRef = useRef<string | null>(null);
    const eventBaselineReadyRef = useRef(false);
    const lastSoundAtRef = useRef(0);

    useEffect(() => {
        lastEventKeyRef.current = null;
        eventBaselineReadyRef.current = false;
    }, [futCode, expiry, sessionMode, reloadSeq]);

    useEffect(() => {
        if (series.length === 0) return;
        const latest = radar.events[0];
        const key = latest ? `${latest.time}|${latest.kind}` : '';
        if (!eventBaselineReadyRef.current) {
            eventBaselineReadyRef.current = true;
            lastEventKeyRef.current = key;
            return;
        }
        if (!latest || key === lastEventKeyRef.current) return;

        lastEventKeyRef.current = key;
        const now = Date.now();
        if (!soundAlertOn || now - lastSoundAtRef.current < ALERT_COOLDOWN_MS) {
            return;
        }
        lastSoundAtRef.current = now;
        if (latest.bias === 'bull') playBullCue();
        else if (latest.bias === 'bear') playBearCue();
        else playOrder();
    }, [series.length, radar.events, soundAlertOn]);

    // 近價平 7 檔即時 IV 計算
    const nearTableRows = useMemo(() => {
        if (!deliveryDate) return [];
        const tYears = timeToExpiryYears(deliveryDate, nowWallClockUtc());
        return nearRows.map((row) => {
            const callSnap = row.call ? optSnaps.get(row.call.code) : undefined;
            const putSnap = row.put ? optSnaps.get(row.put.code) : undefined;
            const callMid = optionMidPrice(callSnap);
            const putMid = optionMidPrice(putSnap);
            const callIv =
                txfPrice !== null && callMid !== null
                    ? impliedVolBlack76(
                          callMid,
                          txfPrice,
                          row.strike,
                          tYears,
                          DEFAULT_RISK_FREE_RATE,
                          true,
                      )
                    : null;
            const putIv =
                txfPrice !== null && putMid !== null
                    ? impliedVolBlack76(
                          putMid,
                          txfPrice,
                          row.strike,
                          tYears,
                          DEFAULT_RISK_FREE_RATE,
                          false,
                      )
                    : null;
            const avgIv =
                callIv !== null && putIv !== null
                    ? (callIv + putIv) / 2
                    : (callIv ?? putIv);
            const skew =
                callIv !== null && putIv !== null ? putIv - callIv : null;
            return {
                ...row,
                callSnap,
                putSnap,
                callIv,
                putIv,
                avgIv,
                skew,
                isAtm: row.strike === atmStrike,
            };
        });
    }, [nearRows, deliveryDate, optSnaps, txfPrice, atmStrike]);

    const walls = useMemo(
        () =>
            findOptionVolumeWalls(
                nearTableRows.map((r) => ({
                    strike: r.strike,
                    callVolume: r.callSnap?.total_volume ?? 0,
                    putVolume: r.putSnap?.total_volume ?? 0,
                })),
                atmStrike,
            ),
        [nearTableRows, atmStrike],
    );

    // Lightweight Charts 雙窗格（價量 + IV）
    const [chartEl, setChartEl] = useState<HTMLDivElement | null>(null);
    const chartRef = useRef<IChartApi | null>(null);
    const seriesRef = useRef<{
        price: ISeriesApi<'Line'>;
        vwap: ISeriesApi<'Line'>;
        vol: ISeriesApi<'Histogram'>;
        atmIv: ISeriesApi<'Line'>;
        callIv: ISeriesApi<'Line'>;
        putIv: ISeriesApi<'Line'>;
    } | null>(null);
    const openLineRef = useRef<IPriceLine | null>(null);
    const atmLineRef = useRef<IPriceLine | null>(null);
    const atmLabelRef = useRef<HTMLDivElement | null>(null);
    const atmStrikeRef = useRef<number>(0);
    atmStrikeRef.current = atmStrike;

    const syncAtmLabel = useCallback(() => {
        const s = seriesRef.current;
        const chart = chartRef.current;
        const labelEl = atmLabelRef.current;
        const strike = atmStrikeRef.current;
        if (!s || !chart || !labelEl || strike <= 0) {
            if (labelEl) labelEl.style.display = 'none';
            return;
        }
        const y = s.price.priceToCoordinate(strike);
        let paneH = 120;
        try {
            paneH = chart.panes()[0]?.getHeight() ?? (chartEl ? Math.max(80, chartEl.clientHeight - 110) : 120);
        } catch {
            paneH = chartEl ? Math.max(80, chartEl.clientHeight - 110) : 120;
        }
        if (y === null || !Number.isFinite(y) || y < 2 || y > paneH - 2) {
            labelEl.style.display = 'none';
            return;
        }
        labelEl.style.display = 'block';
        labelEl.style.top = `${Math.max(30, Math.min(paneH - 10, y))}px`;
    }, [chartEl]);

    useEffect(() => {
        if (!chartEl) return;

        const chartFontSize = 10;
        const chart = createChart(chartEl, {
            width: chartEl.clientWidth || 400,
            height: chartEl.clientHeight || 220,
            layout: {
                background: { type: ColorType.Solid, color: 'transparent' },
                textColor: chartColors.text,
                fontFamily: 'JetBrains Mono, monospace',
                fontSize: chartFontSize,
            },
            grid: {
                vertLines: { color: chartColors.grid },
                horzLines: { color: chartColors.grid },
            },
            rightPriceScale: {
                borderColor: chartColors.border,
            },
            timeScale: {
                borderColor: chartColors.border,
                timeVisible: true,
                secondsVisible: false,
                rightOffset: 6,
            },
            crosshair: {
                vertLine: { color: chartColors.crosshair, labelBackgroundColor: chartColors.labelBg },
                horzLine: { color: chartColors.crosshair, labelBackgroundColor: chartColors.labelBg },
            },
        });

        const price = chart.addSeries(
            LineSeries,
            {
                color: chartColors.crosshair,
                lineWidth: 2,
                priceLineVisible: false,
                lastValueVisible: true,
                autoscaleInfoProvider: (
                    baseImplementation: () => AutoscaleInfo | null,
                ): AutoscaleInfo | null => {
                    const base = baseImplementation();
                    const strike = atmStrikeRef.current;
                    if (!base?.priceRange || strike <= 0) return base;
                    const mid =
                        (base.priceRange.minValue + base.priceRange.maxValue) / 2;
                    if (Math.abs(strike - mid) > 300) return base;
                    return {
                        ...base,
                        priceRange: {
                            minValue: Math.min(base.priceRange.minValue, strike - 10),
                            maxValue: Math.max(base.priceRange.maxValue, strike + 10),
                        },
                    };
                },
            },
            0,
        );
        const vwapLine = chart.addSeries(
            LineSeries,
            {
                color: '#b06fff',
                lineWidth: 1,
                lineStyle: LineStyle.Dotted,
                priceLineVisible: false,
                lastValueVisible: false,
            },
            0,
        );
        const vol = chart.addSeries(
            HistogramSeries,
            {
                priceFormat: { type: 'volume' },
                priceScaleId: '',
                priceLineVisible: false,
                lastValueVisible: false,
            },
            0,
        );
        vol.priceScale().applyOptions({
            scaleMargins: { top: 0.76, bottom: 0 },
        });

        const ivFmt = {
            type: 'custom' as const,
            formatter: (v: number) => `${v.toFixed(1)}%`,
            minMove: 0.1,
        };
        const atmIv = chart.addSeries(
            LineSeries,
            {
                color: '#e0a43c',
                lineWidth: 2,
                priceFormat: ivFmt,
                priceLineVisible: false,
                lastValueVisible: true,
            },
            1,
        );
        const callIv = chart.addSeries(
            LineSeries,
            {
                color: chartColors.up,
                lineWidth: 1,
                lineStyle: LineStyle.Dashed,
                priceFormat: ivFmt,
                priceLineVisible: false,
                lastValueVisible: false,
            },
            1,
        );
        const putIv = chart.addSeries(
            LineSeries,
            {
                color: chartColors.down,
                lineWidth: 1,
                lineStyle: LineStyle.Dashed,
                priceFormat: ivFmt,
                priceLineVisible: false,
                lastValueVisible: false,
            },
            1,
        );

        try {
            chart.panes()[1]?.setHeight(110);
        } catch {
            // ignore if pane resize unavailable in test env
        }

        chartRef.current = chart;
        seriesRef.current = { price, vwap: vwapLine, vol, atmIv, callIv, putIv };

        const ro = new ResizeObserver((entries) => {
            const rect = entries[0]?.contentRect;
            if (!rect || rect.width <= 0 || rect.height <= 0) return;
            chart.applyOptions({
                width: Math.floor(rect.width),
                height: Math.floor(rect.height),
            });
            syncAtmLabel();
        });
        ro.observe(chartEl);
        chart.timeScale().subscribeVisibleLogicalRangeChange(syncAtmLabel);

        return () => {
            chart.timeScale().unsubscribeVisibleLogicalRangeChange(syncAtmLabel);
            ro.disconnect();
            openLineRef.current = null;
            atmLineRef.current = null;
            seriesRef.current = null;
            chartRef.current = null;
            chart.remove();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chartEl]);

    // 主題切換時更新圖表配色
    useEffect(() => {
        const chart = chartRef.current;
        const s = seriesRef.current;
        if (!chart || !s) return;
        chart.applyOptions({
            layout: { textColor: chartColors.text },
            grid: {
                vertLines: { color: chartColors.grid },
                horzLines: { color: chartColors.grid },
            },
            rightPriceScale: { borderColor: chartColors.border },
            timeScale: { borderColor: chartColors.border },
            crosshair: {
                vertLine: {
                    color: chartColors.crosshair,
                    labelBackgroundColor: chartColors.labelBg,
                },
                horzLine: {
                    color: chartColors.crosshair,
                    labelBackgroundColor: chartColors.labelBg,
                },
            },
        });
        s.price.applyOptions({ color: chartColors.crosshair });
        s.callIv.applyOptions({ color: chartColors.up });
        s.putIv.applyOptions({ color: chartColors.down });
    }, [chartEl, chartColors, theme, baseMode(theme)]);

    // 資料更新時重設序列與開盤 IV 基準線
    useEffect(() => {
        const s = seriesRef.current;
        const chart = chartRef.current;
        if (!s || !chart) return;

        s.price.setData(
            series.map((p) => ({
                time: p.time as UTCTimestamp,
                value: p.price,
            })),
        );
        s.vwap.setData(
            series.map((p, idx) => {
                const v = vwapSeries[idx];
                return v === null || v === undefined
                    ? { time: p.time as UTCTimestamp }
                    : { time: p.time as UTCTimestamp, value: v };
            }),
        );
        s.vol.setData(
            series.map((p, idx) => {
                const prev = idx > 0 ? series[idx - 1]!.price : p.price;
                return {
                    time: p.time as UTCTimestamp,
                    value: p.volume,
                    color:
                        p.price >= prev
                            ? chartColors.upVol
                            : chartColors.downVol,
                };
            }),
        );
        s.atmIv.setData(
            series.map((p) =>
                p.atmIv === null
                    ? { time: p.time as UTCTimestamp }
                    : { time: p.time as UTCTimestamp, value: p.atmIv },
            ),
        );
        s.callIv.setData(
            series.map((p) =>
                p.callIv === null
                    ? { time: p.time as UTCTimestamp }
                    : { time: p.time as UTCTimestamp, value: p.callIv },
            ),
        );
        s.putIv.setData(
            series.map((p) =>
                p.putIv === null
                    ? { time: p.time as UTCTimestamp }
                    : { time: p.time as UTCTimestamp, value: p.putIv },
            ),
        );

        if (openLineRef.current) {
            s.atmIv.removePriceLine(openLineRef.current);
            openLineRef.current = null;
        }
        if (openAtmIv !== null) {
            openLineRef.current = s.atmIv.createPriceLine({
                price: openAtmIv,
                color: 'rgba(126, 135, 152, 0.55)',
                lineWidth: 1,
                lineStyle: LineStyle.Dashed,
                axisLabelVisible: false,
                title: '',
            });
        }

        if (atmLineRef.current) {
            s.price.removePriceLine(atmLineRef.current);
            atmLineRef.current = null;
        }
        if (atmStrike > 0 && series.length > 0) {
            atmLineRef.current = s.price.createPriceLine({
                price: atmStrike,
                color: 'rgba(224, 164, 60, 0.78)',
                lineWidth: 1,
                lineStyle: LineStyle.Dashed,
                axisLabelVisible: false,
                title: '',
            });
        }

        if (series.length > 0) {
            chart.timeScale().fitContent();
        }
        syncAtmLabel();
        const raf = requestAnimationFrame(syncAtmLabel);
        return () => cancelAnimationFrame(raf);
    }, [chartEl, series, vwapSeries, openAtmIv, atmStrike, chartColors, syncAtmLabel]);

    const handleRefresh = () => {
        setReloadSeq((n) => n + 1);
        void txfSnapQuery.refresh();
        void refreshOptSnaps();
    };

    const priceDir =
        txfChange === null || txfChange === 0
            ? 'flat'
            : txfChange > 0
              ? 'up'
              : 'down';

    if (chainLoading && contracts.length === 0) {
        return (
            <div className={styles.empty}>
                <AsyncStatus phase="loading" text="載入臺指選擇權契約…" />
            </div>
        );
    }

    if (chainError && contracts.length === 0) {
        return (
            <div className={styles.empty}>
                <AsyncStatus
                    phase="error"
                    text="選擇權契約載入失敗"
                    action={
                        <button
                            type="button"
                            className={panel.btn}
                            onClick={handleRefresh}
                        >
                            重試
                        </button>
                    }
                />
            </div>
        );
    }

    return (
        <div className={styles.root}>
            <div className={styles.toolbar}>
                <OptionExpiryPicker
                    expiries={expiries}
                    value={expiry}
                    onChange={(k) => {
                        setChoice(k);
                        saveStoredExpiry(k);
                    }}
                />
                <div className={styles.sessionGroup} role="group" aria-label="期貨標的">
                    {IV_MONITOR_FUTURES.map((f) => (
                        <button
                            key={f.code}
                            type="button"
                            className={
                                styles.sessionBtn[
                                    futCode === f.code ? 'active' : 'normal'
                                ]
                            }
                            aria-pressed={futCode === f.code}
                            title={f.title}
                            onClick={() => {
                                setFutCode(f.code);
                                saveStoredFut(f.code);
                            }}
                        >
                            {f.label}
                        </button>
                    ))}
                </div>
                <div className={styles.sessionGroup} role="group" aria-label="時段">
                    {(
                        [
                            ['auto', '自動'],
                            ['day', '日盤'],
                            ['night', '夜盤'],
                        ] as const
                    ).map(([mode, label]) => (
                        <button
                            key={mode}
                            type="button"
                            className={
                                styles.sessionBtn[
                                    sessionMode === mode ? 'active' : 'normal'
                                ]
                            }
                            onClick={() => setSessionMode(mode)}
                        >
                            {label}
                        </button>
                    ))}
                </div>
                {atmStrike > 0 && (
                    <span className={styles.atmBadge}>
                        ATM {atmStrike.toLocaleString('en-US')}
                    </span>
                )}
                <div className={styles.toolbarRight}>
                    <button
                        type="button"
                        className={styles.soundBtn[soundAlertOn ? 'active' : 'muted']}
                        aria-label={soundAlertOn ? '關閉狀態變化音效' : '開啟狀態變化音效'}
                        aria-pressed={soundAlertOn}
                        title={
                            soundAlertOn
                                ? soundEnabled()
                                    ? '狀態變化音效通知：開啟（點此靜音）'
                                    : '面板音效已開啟，但全域設定目前靜音'
                                : '狀態變化音效通知：關閉（點此開啟並測試音效）'
                        }
                        onClick={() => {
                            const next = !soundAlertOn;
                            setSoundAlertOn(next);
                            saveStoredSound(next);
                            if (next) playOrder();
                        }}
                    >
                        {soundAlertOn ? (
                            <Volume2 className={icon.sm} aria-hidden="true" />
                        ) : (
                            <VolumeX className={icon.sm} aria-hidden="true" />
                        )}
                    </button>
                    <RefreshButton
                        label="更新"
                        loading={optLoading || kbarLoading}
                        onClick={handleRefresh}
                        iconSize={12}
                    />
                </div>
            </div>

            <div className={styles.summaryGrid}>
                <div className={styles.card}>
                    <div className={styles.cardLabel}>{futCode} 價量</div>
                    <div className={styles.cardRow}>
                        <span className={`${styles.cardValue} ${panel.dirText[priceDir]}`}>
                            {txfPrice !== null ? fmtPrice(txfPrice) : '—'}
                        </span>
                        <span className={`${styles.cardSub} ${panel.dirText[priceDir]}`}>
                            {fmtSigned(txfChange, '', 0)}
                        </span>
                    </div>
                    <div className={styles.cardSub}>
                        VWAP{' '}
                        {radar.vwap !== null ? fmtPrice(radar.vwap) : '—'} ·
                        5m量比{' '}
                        {volRatio !== null ? `${volRatio.toFixed(1)}x` : '—'}
                    </div>
                </div>

                <div className={styles.card}>
                    <div className={styles.cardLabel}>ATM IV vs 20m RV</div>
                    <div className={styles.cardRow}>
                        <span className={styles.cardValue}>
                            {fmtIv(liveAtmMetrics.atmIv)}
                        </span>
                        <span
                            className={`${styles.cardSub} ${
                                ivChange === null || Math.abs(ivChange) < 0.05
                                    ? panel.dirText.flat
                                    : ivChange > 0
                                      ? panel.dirText.up
                                      : panel.dirText.down
                            }`}
                        >
                            Δ{fmtSigned(ivChange, '%')}
                        </span>
                    </div>
                    <div className={styles.cardSub}>
                        20m RV {fmtIv(radar.realizedVol)} · 溢價{' '}
                        {fmtSigned(radar.ivRvSpread, '%')}
                    </div>
                </div>

                <div className={styles.card}>
                    <div className={styles.cardLabel}>Skew · 選擇權量牆</div>
                    <div className={styles.cardRow}>
                        <span className={styles.cardValue}>
                            {fmtSigned(liveAtmMetrics.skew, '%')}
                        </span>
                        <span className={styles.cardSub}>
                            Δ{fmtSigned(radar.skewChange, '%')}
                        </span>
                    </div>
                    <div className={styles.cardSub}>
                        撐{' '}
                        {walls.support
                            ? walls.support.strike.toLocaleString('en-US')
                            : '—'}{' '}
                        / 壓{' '}
                        {walls.resistance
                            ? walls.resistance.strike.toLocaleString('en-US')
                            : '—'}
                    </div>
                </div>
            </div>

            <div
                className={styles.oppBar[radar.bias]}
                title="以選擇權 IV 斜率／背離／IV-RV 溢價偵測期貨交易機會，僅供盤中輔助參考"
            >
                <div className={styles.oppHeader}>
                    <span className={styles.biasPill[radar.bias]}>
                        {radar.bias === 'bull'
                            ? '偏多機會'
                            : radar.bias === 'bear'
                              ? '偏空機會'
                              : radar.kind === 'pre_breakout'
                                ? '變盤警示'
                                : radar.kind === 'vol_overpriced' ||
                                    radar.kind === 'vol_underpriced'
                                  ? '波動環境'
                                  : '觀望'}
                    </span>
                    <span className={styles.oppTitle}>{radar.title}</span>
                    {radar.triggerTime !== null && radar.triggerPrice !== null && (
                        <span className={styles.oppScore}>
                            {fmtWallHm(radar.triggerTime)} @
                            {fmtPrice(radar.triggerPrice)}
                        </span>
                    )}
                    <span
                        className={styles.oppStrength}
                        aria-label={`訊號強度 ${radar.strength} / 3`}
                    >
                        {'●'.repeat(radar.strength)}
                        {'○'.repeat(3 - radar.strength)}
                    </span>
                    <div className={styles.oppLinks}>
                        <button
                            type="button"
                            className={styles.oppLinkBtn}
                            onClick={() => onPick(futCode)}
                            title={`切換連動商品至 ${futCode}`}
                        >
                            {futCode}
                        </button>
                    </div>
                </div>
                <div className={styles.oppAction}>{radar.action}</div>
                <div className={styles.oppMetaRow}>
                    {radar.reasons.map((reason) => (
                        <span key={reason} className={styles.oppReasonTag}>
                            {reason}
                        </span>
                    ))}
                    <span className={styles.oppCaution}>
                        留意：{radar.caution}
                    </span>
                </div>
                {radar.events.length > 0 && (
                    <div className={styles.eventList}>
                        {radar.events.slice(0, 4).map((ev) => (
                            <span
                                key={`${ev.time}-${ev.kind}`}
                                className={styles.eventChip}
                                title={ev.detail}
                            >
                                <span>{fmtWallHm(ev.time)}</span>
                                <span>{ev.title.split('（')[0]}</span>
                                <span>@{fmtPrice(ev.price)}</span>
                            </span>
                        ))}
                    </div>
                )}
            </div>

            <div className={styles.chartWrap}>
                <div className={styles.chartLegend}>
                    <span>
                        <i
                            className={styles.legendDot}
                            style={{ background: chartColors.crosshair }}
                        />
                        {futCode}
                    </span>
                    <span>
                        <i
                            className={styles.legendDot}
                            style={{
                                background: 'transparent',
                                borderTop: '1px dotted #b06fff',
                                height: 0,
                            }}
                        />
                        VWAP
                    </span>
                    <span>
                        <i
                            className={styles.legendDot}
                            style={{ background: '#e0a43c' }}
                        />
                        ATM IV
                    </span>
                    <span>
                        <i
                            className={styles.legendDot}
                            style={{ background: chartColors.up }}
                        />
                        Call IV
                    </span>
                    <span>
                        <i
                            className={styles.legendDot}
                            style={{ background: chartColors.down }}
                        />
                        Put IV
                    </span>
                    {openAtmIv !== null && (
                        <span>
                            <i
                                className={styles.legendDot}
                                style={{
                                    background: 'transparent',
                                    borderTop: '1px dashed rgba(126, 135, 152, 0.85)',
                                    height: 0,
                                }}
                            />
                            開盤IV {fmtIv(openAtmIv)}
                        </span>
                    )}
                </div>
                <div ref={atmLabelRef} className={styles.atmPriceLabel}>
                    {atmStrike > 0 ? `ATM ${atmStrike.toLocaleString('en-US')}` : ''}
                </div>
                <div ref={setChartEl} className={styles.chartCanvas} />
            </div>

            <div className={styles.tableWrap}>
                <table className={styles.table}>
                    <thead>
                        <tr>
                            <th className={styles.th}>C 量</th>
                            <th className={styles.th}>C 成交</th>
                            <th className={styles.th}>C IV</th>
                            <th className={styles.thCenter}>履約價</th>
                            <th className={styles.th}>P IV</th>
                            <th className={styles.th}>P 成交</th>
                            <th className={styles.th}>P 量</th>
                            <th className={styles.th}>均 IV</th>
                            <th className={styles.th}>Skew</th>
                        </tr>
                    </thead>
                    <tbody>
                        {nearTableRows.map((r) => (
                            <tr
                                key={r.strike}
                                className={r.isAtm ? styles.atmRow : undefined}
                            >
                                <td className={styles.td}>
                                    {fmtVol(r.callSnap?.total_volume)}
                                </td>
                                <td
                                    className={
                                        r.call ? styles.clickableCell : styles.td
                                    }
                                    title={
                                        r.call
                                            ? `切換至 ${r.call.code}`
                                            : undefined
                                    }
                                    onClick={() => r.call && onPick(r.call.code)}
                                >
                                    {r.callSnap && r.callSnap.close > 0
                                        ? fmtPrice(r.callSnap.close)
                                        : '—'}
                                </td>
                                <td className={styles.td}>{fmtIv(r.callIv)}</td>
                                <td className={styles.strikeCell}>
                                    {r.strike.toLocaleString('en-US')}
                                </td>
                                <td className={styles.td}>{fmtIv(r.putIv)}</td>
                                <td
                                    className={
                                        r.put ? styles.clickableCell : styles.td
                                    }
                                    title={
                                        r.put
                                            ? `切換至 ${r.put.code}`
                                            : undefined
                                    }
                                    onClick={() => r.put && onPick(r.put.code)}
                                >
                                    {r.putSnap && r.putSnap.close > 0
                                        ? fmtPrice(r.putSnap.close)
                                        : '—'}
                                </td>
                                <td className={styles.td}>
                                    {fmtVol(r.putSnap?.total_volume)}
                                </td>
                                <td className={styles.td}>{fmtIv(r.avgIv)}</td>
                                <td className={styles.td}>
                                    {fmtSigned(r.skew, '%')}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
