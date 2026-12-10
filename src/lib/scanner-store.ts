import { useSyncExternalStore } from 'react';
import { normalizeOpeningBaseline, normalizeOpeningTimeframe } from './opening-volume';

export interface ScanCondition {
    id: string; // 單一條件的唯一 ID
    type: string; // 條件類型
    threshold?: number;
    params?: Record<string, any>; // timeframe, ma_period, kd_period, rsi_period
}

export interface ScanTarget {
    id: string; // 唯一識別碼
    code: string; // 股票代號
    conditions: ScanCondition[]; // 多個條件，全部達成才觸發 (AND 邏輯)
    action: 'alert' | 'trade'; // 動作：提醒或交易
    active: boolean; // 是否啟用監控
    status: 'monitoring' | 'triggered' | 'error'; // 當前狀態
    quantity?: number; // 若為 trade，代表下單數量
    repeat?: boolean; // 是否允許重複觸發
    session?: 'all' | 'day' | 'night'; // 期貨監控時段
}

export interface ScannerTriggerRecord {
    id: string;
    ts: number;
    targetId: string;
    code: string;
    price: number;
    action: 'alert' | 'trade';
    summary: string;
}

const STORAGE_KEY = 'sj-pro-scanner-targets';
const HISTORY_KEY = 'sj-pro-scanner-history';
const HISTORY_LIMIT = 50;

let targets: ScanTarget[] = [];
let triggerHistory: ScannerTriggerRecord[] = [];
let mutatedLocally = false;
const listeners = new Set<() => void>();
const historyListeners = new Set<() => void>();

function normalizeTarget(raw: unknown, idx: number): ScanTarget | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    if (typeof obj.code !== 'string' || !obj.code.trim() || !Array.isArray(obj.conditions)) {
        return null;
    }
    const active = obj.active !== undefined ? Boolean(obj.active) : true;
    const status =
        obj.status === 'monitoring' || obj.status === 'triggered' || obj.status === 'error'
            ? obj.status
            : active
              ? 'monitoring'
              : 'triggered';
    return {
        id: typeof obj.id === 'string' && obj.id ? obj.id : `scan-legacy-${idx}`,
        code: obj.code.trim(),
        conditions: obj.conditions as ScanCondition[],
        action: obj.action === 'trade' ? 'trade' : 'alert',
        active,
        status,
        quantity: typeof obj.quantity === 'number' ? obj.quantity : undefined,
        repeat: typeof obj.repeat === 'boolean' ? obj.repeat : undefined,
        session:
            obj.session === 'day' || obj.session === 'night' || obj.session === 'all'
                ? obj.session
                : undefined,
    };
}

function parseTargetsJson(parsed: unknown): ScanTarget[] | null {
    if (!Array.isArray(parsed)) return null;
    const out: ScanTarget[] = [];
    for (let i = 0; i < parsed.length; i++) {
        const norm = normalizeTarget(parsed[i], i);
        if (norm) out.push(norm);
    }
    return out;
}

function parseHistoryJson(parsed: unknown): ScannerTriggerRecord[] | null {
    if (!Array.isArray(parsed)) return null;
    if (!parsed.every(r => r && typeof r === 'object' && typeof r.id === 'string' && typeof r.ts === 'number' && typeof r.code === 'string')) {
        return null;
    }
    return parsed as ScannerTriggerRecord[];
}

function writeTargetsLocal(next: ScanTarget[]) {
    try {
        globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
        // quota limit / storage unavailable
    }
}

function saveTargets() {
    writeTargetsLocal(targets);
    if (import.meta.env.DEV && import.meta.env.MODE !== 'test' && typeof fetch === 'function') {
        fetch('/dev-api/save-strategies', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(targets)
        }).catch(() => {});
    }
}

function notifyTargetListeners() {
    listeners.forEach(l => l());
}

function mergeFileStrategies(fileStrategies: ScanTarget[]) {
    if (mutatedLocally) return;

    const fileIds = new Set(fileStrategies.map(f => f.id));
    let changed = false;

    // 僅移除「已不在檔案裡」的 file- 前綴策略；其餘策略與檔案聯集顯示，確保設定檔有什麼 GUI 就一定看得到且刪得掉
    const next = targets.filter(t => {
        const keep = !t.id.startsWith('file-') || fileIds.has(t.id);
        if (!keep) changed = true;
        return keep;
    });

    for (const fs of fileStrategies) {
        const idx = next.findIndex(t => t.id === fs.id);
        if (idx >= 0) {
            if (fs.id.startsWith('file-')) {
                const existing = next[idx]!;
                next[idx] = {
                    ...existing,
                    code: fs.code,
                    conditions: fs.conditions,
                    action: fs.action,
                    quantity: fs.quantity,
                    repeat: fs.repeat,
                    session: fs.session,
                };
                changed = true;
            }
        } else {
            next.push(fs);
            changed = true;
        }
    }

    if (changed) {
        targets = next;
        writeTargetsLocal(targets);
        notifyTargetListeners();
    }
}

async function loadDevFileStrategies() {
    try {
        const res = await fetch('/dev-api/strategies');
        if (!res.ok) return;
        const parsed = parseTargetsJson(await res.json());
        if (!parsed) return;
        mergeFileStrategies(parsed);
    } catch {
        // dev file backup optional
    }
}

function loadTargets() {
    try {
        const raw = globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
        if (raw !== null) {
            const parsed = parseTargetsJson(JSON.parse(raw));
            targets = parsed ?? [];
        }
    } catch {
        // storage not available
    }

    if (import.meta.env.DEV && import.meta.env.MODE !== 'test' && typeof fetch === 'function') {
        void loadDevFileStrategies();
    }
}

function loadHistory() {
    try {
        const raw = globalThis.localStorage?.getItem(HISTORY_KEY) ?? null;
        if (raw !== null) {
            triggerHistory = parseHistoryJson(JSON.parse(raw)) ?? [];
        }
    } catch {
        // storage not available
    }
}

function saveHistory() {
    try {
        globalThis.localStorage?.setItem(HISTORY_KEY, JSON.stringify(triggerHistory));
    } catch {
        // quota limit
    }
}

function notifyHistoryListeners() {
    historyListeners.forEach(l => l());
}

// 初始載入
loadTargets();
loadHistory();

// 同 origin 多分頁/彈出視窗即時同步清單與觸發紀錄
if (typeof globalThis.window?.addEventListener === 'function') {
    globalThis.window.addEventListener('storage', (ev) => {
        if (ev.key === STORAGE_KEY) {
            try {
                targets = ev.newValue ? (parseTargetsJson(JSON.parse(ev.newValue)) ?? []) : [];
            } catch {
                targets = [];
            }
            notifyTargetListeners();
        } else if (ev.key === HISTORY_KEY) {
            try {
                triggerHistory = ev.newValue ? (parseHistoryJson(JSON.parse(ev.newValue)) ?? []) : [];
            } catch {
                triggerHistory = [];
            }
            notifyHistoryListeners();
        }
    });
}

function emit() {
    saveTargets();
    notifyTargetListeners();
}

export function getScanTargets() {
    return targets;
}

export function useScanTargets() {
    return useSyncExternalStore(
        (listener) => {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
        () => targets
    );
}

export function getScannerHistory(): ScannerTriggerRecord[] {
    return triggerHistory;
}

export function useScannerHistory(): ScannerTriggerRecord[] {
    return useSyncExternalStore(
        (listener) => {
            historyListeners.add(listener);
            return () => { historyListeners.delete(listener); };
        },
        () => triggerHistory
    );
}

export function recordScannerTrigger(entry: Omit<ScannerTriggerRecord, 'id' | 'ts'>) {
    const rec: ScannerTriggerRecord = {
        ...entry,
        id: `trig-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        ts: Date.now(),
    };
    triggerHistory = [rec, ...triggerHistory].slice(0, HISTORY_LIMIT);
    saveHistory();
    notifyHistoryListeners();
    return rec;
}

export function clearScannerHistory() {
    triggerHistory = [];
    saveHistory();
    notifyHistoryListeners();
}

export function addScanTarget(target: Omit<ScanTarget, 'id' | 'status'>) {
    mutatedLocally = true;
    const id = `scan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    targets = [...targets, { ...target, id, status: target.active ? 'monitoring' : 'triggered' }];
    emit();
    return id;
}

export function removeScanTarget(id: string) {
    mutatedLocally = true;
    targets = targets.filter(t => t.id !== id);
    emit();
}

export function updateScanTarget(id: string, patch: Partial<ScanTarget>) {
    mutatedLocally = true;
    targets = targets.map(t => (t.id === id ? { ...t, ...patch } : t));
    emit();
}

export function toggleScanTargetActive(id: string, active: boolean) {
    mutatedLocally = true;
    targets = targets.map(t => {
        if (t.id === id) {
            return { ...t, active, status: active ? 'monitoring' : 'triggered' };
        }
        return t;
    });
    emit();
}

export const timeframeLabel = (tf?: number) => {
    switch (tf) {
        case 1: return '1分K';
        case 5: return '5分K';
        case 15: return '15分K';
        case 30: return '30分K';
        case 60: return '60分K';
        case 1440: return '日K';
        case 10080: return '周K';
        default: return tf ? `${tf}分K` : '1分K';
    }
};

export const formatSingleCondition = (c: any) => {
    const prefix = c.params?.timeframe ? `[${timeframeLabel(c.params.timeframe)}] ` : '';
    switch (c.type) {
        case 'above': return `價格向上突破 ${c.threshold}`;
        case 'below': return `價格向下跌破 ${c.threshold}`;
        case 'ma_cross_up': return `${prefix}價格向上突破 ${c.params?.ma_period || 5}MA`;
        case 'ma_cross_down': return `${prefix}價格向下跌破 ${c.params?.ma_period || 5}MA`;
        case 'kd_cross_up': return `${prefix}KD(${c.params?.kd_period || 9}) 黃金交叉`;
        case 'kd_cross_down': return `${prefix}KD(${c.params?.kd_period || 9}) 死亡交叉`;
        case 'kd_k_cross_up': return `${prefix}K值向上突破 ${c.threshold} (KD:${c.params?.kd_period || 9})`;
        case 'kd_k_cross_down': return `${prefix}K值向下跌破 ${c.threshold} (KD:${c.params?.kd_period || 9})`;
        case 'kd_d_cross_up': return `${prefix}D值向上突破 ${c.threshold} (KD:${c.params?.kd_period || 9})`;
        case 'kd_d_cross_down': return `${prefix}D值向下跌破 ${c.threshold} (KD:${c.params?.kd_period || 9})`;
        case 'ma_above': return `${prefix}價格大於 ${c.params?.ma_period || 5}MA`;
        case 'ma_below': return `${prefix}價格小於 ${c.params?.ma_period || 5}MA`;
        case 'kd_k_above': return `${prefix}K值大於 ${c.threshold} (KD:${c.params?.kd_period || 9})`;
        case 'kd_k_below': return `${prefix}K值小於 ${c.threshold} (KD:${c.params?.kd_period || 9})`;
        case 'kd_d_above': return `${prefix}D值大於 ${c.threshold} (KD:${c.params?.kd_period || 9})`;
        case 'kd_d_below': return `${prefix}D值小於 ${c.threshold} (KD:${c.params?.kd_period || 9})`;
        case 'rsi_cross_up': return `${prefix}RSI(${c.params?.rsi_period || 14}) 向上突破 ${c.threshold}`;
        case 'rsi_cross_down': return `${prefix}RSI(${c.params?.rsi_period || 14}) 向下跌破 ${c.threshold}`;
        case 'rsi_above': return `${prefix}RSI(${c.params?.rsi_period || 14}) 大於 ${c.threshold}`;
        case 'rsi_below': return `${prefix}RSI(${c.params?.rsi_period || 14}) 小於 ${c.threshold}`;
        case 'opening_vol_spike': {
            const tf = normalizeOpeningTimeframe(c.params?.timeframe);
            const tfLabel = tf >= 1440 ? '日收盤 13:05檢查' : `${tf}分K收棒`;
            const days = Number(c.params?.lookback_days) || 20;
            const mult = Number(c.params?.multiplier) || 2;
            const baselineLabel = normalizeOpeningBaseline(c.params?.baseline) === 'p90' ? 'P90高標' : '中位數';
            return `[${tfLabel}] 開盤首棒量 >= 近${days}日${baselineLabel} ${mult}x`;
        }
        default: return c.type;
    }
};

export const formatTargetConditions = (t: ScanTarget) => {
    if (!t.conditions || t.conditions.length === 0) return '無條件 (請刪除)';
    return t.conditions.map(c => `[${formatSingleCondition(c)}]`).join(' AND ');
};
