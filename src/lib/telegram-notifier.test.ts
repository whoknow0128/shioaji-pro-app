import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    main: true,
    child: false,
    localListeners: new Set<(n: { kind: 'ok' | 'err' | 'info'; title: string; body: string }) => void>(),
    uiListeners: new Set<(n: { kind: 'ok' | 'err' | 'info'; title: string; body: string }) => void>(),
}));

vi.mock('./main-window-commands', () => ({
    isMainWindow: () => state.main,
}));

vi.mock('./window-role', () => ({
    isChildWindow: () => state.child,
}));

vi.mock('./trade', () => ({
    onLocalNotice: (l: (n: { kind: 'ok' | 'err' | 'info'; title: string; body: string }) => void) => {
        state.localListeners.add(l);
        return () => state.localListeners.delete(l);
    },
    onNotice: (l: (n: { kind: 'ok' | 'err' | 'info'; title: string; body: string }) => void) => {
        state.uiListeners.add(l);
        return () => state.uiListeners.delete(l);
    },
}));

beforeEach(() => {
    vi.resetModules();
    state.main = true;
    state.child = false;
    state.localListeners.clear();
    state.uiListeners.clear();
    vi.stubEnv('VITE_TG_BOT_TOKEN', 'test-token');
    vi.stubEnv('VITE_TG_CHAT_ID', 'test-chat');
    vi.stubGlobal('window', { location: { host: '127.0.0.1:5173' } });
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe('telegram-notifier', () => {
    it('does not subscribe in child/popout windows', async () => {
        state.main = false;
        state.child = true;
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const { initTelegramNotifier } = await import('./telegram-notifier');
        initTelegramNotifier();

        expect(state.localListeners.size).toBe(0);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('sends local strategy notices with source host and ignores mirrored UI-only notices', async () => {
        const fetchMock = vi.fn().mockResolvedValue({ ok: true });
        vi.stubGlobal('fetch', fetchMock);

        const { initTelegramNotifier } = await import('./telegram-notifier');
        initTelegramNotifier();
        initTelegramNotifier(); // idempotent

        expect(state.localListeners.size).toBe(1);
        expect(state.uiListeners.size).toBe(0);

        // Mirrored UI notice does not fire localListeners -> no duplicate Telegram send
        state.uiListeners.forEach(l => l({ kind: 'ok', title: '策略監控條件成立！', body: 'mirrored' }));
        expect(fetchMock).not.toHaveBeenCalled();

        // Local strategy notice sends with source host tag
        state.localListeners.forEach(l => l({ kind: 'ok', title: '策略監控條件成立！', body: '0050 triggered' }));
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [, init] = fetchMock.mock.calls[0]!;
        const payload = JSON.parse(String(init.body));
        expect(payload.chat_id).toBe('test-chat');
        expect(payload.text).toContain('策略監控條件成立！');
        expect(payload.text).toContain('(來源: 127.0.0.1:5173)');
    });
});
