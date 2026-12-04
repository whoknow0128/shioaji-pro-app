// src/lib/chart-pane-ratios.ts — persist and restore K-line sub-pane height
// proportions relative to the main pane (ratio = subStretchFactor / mainStretchFactor).
//
// Storing relative stretch ratios instead of raw px heights or absolute stretch
// factors avoids three lightweight-charts pitfalls:
// 1. Calling setHeight() synchronously on newly added panes reads 0px heights
//    from sibling panes that have not painted yet, crushing them to 30px min.
// 2. Absolute stretch factors shift whenever another sub-pane is added/hidden.
// 3. In-memory refs are lost on reload, symbol switch resets, or layout edits.

const STORAGE_KEY = 'sj-pro-chart-pane-ratios';

export const DEFAULT_SUBPANE_PX = 110;
const TIME_SCALE_RESERVE_PX = 26;
const MIN_MAIN_PX = 80;
const MIN_RATIO = 0.04;
const MAX_RATIO = 4;

export interface PaneLike {
    getStretchFactor(): number;
    setStretchFactor(factor: number): void;
    getHeight(): number;
}

export function clampPaneRatio(ratio: number): number {
    return Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
}

function isPositiveFinite(v: unknown): v is number {
    return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

/**
 * Compute an initial relative ratio (sub / main) that targets `targetPx` inside
 * a chart container of `hostHeight` given `existingTotalRatio` (main = 1 +
 * already-assigned sub-pane ratios).
 */
export function defaultSubPaneRatio(
    hostHeight: number,
    existingTotalRatio: number,
    targetPx = DEFAULT_SUBPANE_PX,
): number {
    const safeTotal = isPositiveFinite(existingTotalRatio) ? existingTotalRatio : 1;
    const usable =
        isPositiveFinite(hostHeight) && hostHeight > targetPx + MIN_MAIN_PX
            ? hostHeight - TIME_SCALE_RESERVE_PX
            : 400;
    const remaining = Math.max(MIN_MAIN_PX, usable - targetPx);
    return clampPaneRatio(safeTotal * (targetPx / remaining));
}

/**
 * Capture relative ratios (`subStretchFactor / mainStretchFactor`) for every
 * currently rendered sub-pane. Returns `null` when no sub-panes exist or
 * stretch factors are not valid numbers (or unlaid-out when `requireHeight`).
 */
export function capturePaneRatios(
    panes: readonly PaneLike[],
    paneAssign: ReadonlyMap<string, number>,
    opts?: { requireHeight?: boolean },
): Map<string, number> | null {
    if (paneAssign.size === 0 || panes.length < 2) return null;
    const mainPane = panes[0];
    if (!mainPane) return null;
    const mainSf = mainPane.getStretchFactor();
    if (!isPositiveFinite(mainSf)) return null;
    if (opts?.requireHeight && !isPositiveFinite(mainPane.getHeight())) {
        return null;
    }

    const out = new Map<string, number>();
    for (const [instId, paneIdx] of paneAssign.entries()) {
        const pane = panes[paneIdx];
        if (!pane) continue;
        const sf = pane.getStretchFactor();
        if (!isPositiveFinite(sf)) continue;
        if (opts?.requireHeight && !isPositiveFinite(pane.getHeight())) {
            return null;
        }
        out.set(instId, clampPaneRatio(sf / mainSf));
    }
    return out.size > 0 ? out : null;
}

/**
 * Apply relative ratios via `setStretchFactor` only (never `setHeight`),
 * keeping main pane normalized to 1 so sibling sub-panes never disturb each
 * other. Mutates `ratios` with initial ratios for newly added sub-panes and
 * returns whether any new defaults were added.
 */
export function applyPaneRatios(
    panes: readonly PaneLike[],
    paneAssign: ReadonlyMap<string, number>,
    ratios: Map<string, number>,
    hostHeight: number,
): boolean {
    if (paneAssign.size === 0 || !panes[0]) return false;

    let existingTotal = 1;
    const missing: [string, number][] = [];
    for (const [instId, paneIdx] of paneAssign.entries()) {
        const saved = ratios.get(instId);
        if (isPositiveFinite(saved)) {
            existingTotal += clampPaneRatio(saved);
        } else {
            missing.push([instId, paneIdx]);
        }
    }

    let addedDefault = false;
    for (const [instId] of missing) {
        const ratio = defaultSubPaneRatio(hostHeight, existingTotal);
        ratios.set(instId, ratio);
        existingTotal += ratio;
        addedDefault = true;
    }

    panes[0].setStretchFactor(1);
    for (const [instId, paneIdx] of paneAssign.entries()) {
        const ratio = ratios.get(instId);
        if (isPositiveFinite(ratio)) {
            panes[paneIdx]?.setStretchFactor(clampPaneRatio(ratio));
        }
    }
    return addedDefault;
}

function readAllStored(): Record<string, Record<string, number>> {
    try {
        const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return {};
        }
        return parsed as Record<string, Record<string, number>>;
    } catch {
        return {};
    }
}

function writeAllStored(all: Record<string, Record<string, number>>) {
    try {
        globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch {
        // ignore quota/storage errors
    }
}

export function loadPanelPaneRatios(panelKey: string): Map<string, number> {
    const out = new Map<string, number>();
    const panelMap = readAllStored()[panelKey];
    if (!panelMap || typeof panelMap !== 'object') return out;
    for (const [instId, val] of Object.entries(panelMap)) {
        if (isPositiveFinite(val)) out.set(instId, clampPaneRatio(val));
    }
    return out;
}

export function savePanelPaneRatios(
    panelKey: string,
    ratios: ReadonlyMap<string, number>,
): void {
    const all = readAllStored();
    const prev = all[panelKey] && typeof all[panelKey] === 'object' ? { ...all[panelKey] } : {};
    for (const [instId, val] of ratios.entries()) {
        if (isPositiveFinite(val)) prev[instId] = clampPaneRatio(val);
    }
    all[panelKey] = prev;
    writeAllStored(all);
}

export function deletePanelPaneRatio(panelKey: string, instId: string): void {
    const all = readAllStored();
    const prev = all[panelKey];
    if (!prev || !(instId in prev)) return;
    delete prev[instId];
    if (Object.keys(prev).length === 0) delete all[panelKey];
    writeAllStored(all);
}
