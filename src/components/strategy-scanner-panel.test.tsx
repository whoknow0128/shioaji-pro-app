import { createElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class MemoryStorage implements Storage {
    private data = new Map<string, string>();
    get length() { return this.data.size; }
    clear() { this.data.clear(); }
    getItem(key: string) { return this.data.get(key) ?? null; }
    key(i: number) { return [...this.data.keys()][i] ?? null; }
    removeItem(key: string) { this.data.delete(key); }
    setItem(key: string, value: string) { this.data.set(key, String(value)); }
}

function text(node: ReactTestInstance | string): string {
    return typeof node === 'string' ? node : node.children.map(text).join('');
}

let view: ReactTestRenderer | undefined;

describe('StrategyScannerPanel RSI controls', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        vi.stubGlobal('localStorage', new MemoryStorage());
        vi.stubGlobal('window', { addEventListener: vi.fn() });
    });

    afterEach(() => {
        view?.unmount();
        view = undefined;
        vi.unstubAllGlobals();
    });

    it('lets user configure an RSI condition with period, timeframe, and threshold', async () => {
        const { StrategyScannerPanel } = await import('./strategy-scanner-panel');
        const store = await import('../lib/scanner-store');

        await act(async () => {
            view = create(createElement(StrategyScannerPanel));
        });

        const selects = view!.root.findAllByType('select');
        const conditionSelect = selects[0]!;

        // Switch from default 'above' (threshold 1000) to 'rsi_cross_up' -> auto-defaults threshold to 30
        await act(async () => {
            conditionSelect.props.onChange({ target: { value: 'rsi_cross_up' } });
        });

        const allTextAfterSelect = text(view!.root);
        expect(allTextAfterSelect).toContain('RSI天數:');
        expect(allTextAfterSelect).toContain('週期:');

        // Threshold input should now default to '30', RSI period to '14'
        const inputs = view!.root.findAllByType('input');
        const thresholdInput = inputs.find((i) => i.props.placeholder === '觸發值');
        expect(thresholdInput?.props.value).toBe('30');

        const rsiPeriodInput = inputs.find((i) => i.props.value === '14');
        expect(rsiPeriodInput).toBeDefined();

        // Change RSI period to 6 and timeframe to 15m, then click 加入條件
        await act(async () => {
            rsiPeriodInput!.props.onChange({ target: { value: '6' } });
            const tfSelect = view!.root.findAllByType('select')[1]!;
            tfSelect.props.onChange({ target: { value: '15' } });
        });

        const addBtn = view!.root.findAllByType('button').find((b) => text(b).includes('加入條件'))!;
        await act(async () => {
            addBtn.props.onClick();
        });

        expect(text(view!.root)).toContain('[15分K] RSI(6) 向上突破 30');

        const createBtn = view!.root.findAllByType('button').find((b) => text(b).includes('建立策略'))!;
        await act(async () => {
            createBtn.props.onClick();
        });

        const saved = store.getScanTargets();
        expect(saved).toHaveLength(1);
        expect(saved[0]).toMatchObject({
            code: '2330',
            action: 'alert',
            active: true,
            conditions: [
                {
                    type: 'rsi_cross_up',
                    threshold: 30,
                    params: {
                        timeframe: 15,
                        rsi_period: 6,
                    },
                },
            ],
        });
    });
});
