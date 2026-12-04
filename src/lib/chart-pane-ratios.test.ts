import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    applyPaneRatios,
    capturePaneRatios,
    deletePanelPaneRatio,
    loadPanelPaneRatios,
    savePanelPaneRatios,
    type PaneLike,
} from './chart-pane-ratios';

class MemoryStorage implements Storage {
    private data = new Map<string, string>();
    get length() { return this.data.size; }
    clear() { this.data.clear(); }
    getItem(key: string) { return this.data.get(key) ?? null; }
    key(i: number) { return [...this.data.keys()][i] ?? null; }
    removeItem(key: string) { this.data.delete(key); }
    setItem(key: string, value: string) { this.data.set(key, String(value)); }
}

function makePane(sf: number, height: number): PaneLike & { setHeightSpy: ReturnType<typeof vi.fn> } {
    let stretch = sf;
    const setHeightSpy = vi.fn();
    return {
        getStretchFactor: () => stretch,
        setStretchFactor: (next: number) => { stretch = next; },
        getHeight: () => height,
        setHeightSpy,
    };
}

let storage: MemoryStorage;

beforeEach(() => {
    storage = new MemoryStorage();
    vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('chart-pane-ratios', () => {
    it('preserves existing sub-pane ratio when a second sub-pane is added and never calls setHeight', () => {
        const panes = [makePane(2, 300), makePane(1, 0), makePane(1, 0)];
        const assign = new Map([['kd-1', 1], ['macd-2', 2]]);
        const ratios = new Map([['kd-1', 0.6]]);

        const added = applyPaneRatios(panes, assign, ratios, 500);
        expect(added).toBe(true);

        // Main is normalized to 1, kd-1 keeps exact 0.6 relative to main, macd-2 gets initial ratio
        expect(panes[0]!.getStretchFactor()).toBe(1);
        expect(panes[1]!.getStretchFactor()).toBeCloseTo(0.6, 5);
        expect(panes[2]!.getStretchFactor()).toBeGreaterThan(0.3);
        expect(ratios.get('macd-2')).toBeCloseTo(panes[2]!.getStretchFactor(), 5);
        for (const p of panes) expect(p.setHeightSpy).not.toHaveBeenCalled();
    });

    it('captures relative ratios and skips empty or unlaid-out panes', () => {
        const panes = [makePane(2.5, 250), makePane(1.25, 125)];
        expect(capturePaneRatios(panes, new Map())).toBeNull();

        const assign = new Map([['kd-1', 1]]);
        const captured = capturePaneRatios(panes, assign, { requireHeight: true });
        expect(captured?.get('kd-1')).toBeCloseTo(0.5, 5);

        // Unlaid-out (height = 0) sub-pane must not overwrite saved ratios under requireHeight
        const unlaidOut = [makePane(2, 250), makePane(1, 0)];
        expect(capturePaneRatios(unlaidOut, assign, { requireHeight: true })).toBeNull();

        // Non-numeric test mocks are safely ignored
        const mockPane = { getStretchFactor: (() => {}) as any, setStretchFactor: () => {}, getHeight: (() => {}) as any };
        expect(capturePaneRatios([mockPane, mockPane], assign)).toBeNull();
    });

    it('persists ratios per panel in localStorage without clobbering sibling panels or temporarily hidden indicators', () => {
        savePanelPaneRatios('chart-a', new Map([['kd-1', 0.75], ['rsi-2', 0.35]]));
        savePanelPaneRatios('chart-b', new Map([['kd-9', 0.4]]));

        // Saving updated kd-1 on chart-a preserves temporarily hidden rsi-2 and sibling chart-b
        savePanelPaneRatios('chart-a', new Map([['kd-1', 0.8]]));

        expect(loadPanelPaneRatios('chart-a').get('kd-1')).toBeCloseTo(0.8, 5);
        expect(loadPanelPaneRatios('chart-a').get('rsi-2')).toBeCloseTo(0.35, 5);
        expect(loadPanelPaneRatios('chart-b').get('kd-9')).toBeCloseTo(0.4, 5);

        deletePanelPaneRatio('chart-a', 'rsi-2');
        expect(loadPanelPaneRatios('chart-a').has('rsi-2')).toBe(false);
        expect(loadPanelPaneRatios('chart-a').get('kd-1')).toBeCloseTo(0.8, 5);
    });
});
