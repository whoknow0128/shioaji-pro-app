import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    fetchHealth: vi.fn(),
    fetchCaExpire: vi.fn(),
}));

vi.mock('../lib/shioaji', () => ({
    fetchHealth: mocks.fetchHealth,
    fetchCaExpire: mocks.fetchCaExpire,
}));

import { ServerEnvNotice, WebCaHint, WebServerHint } from './server-env-notice';

describe('server env notices', () => {
    let view: ReactTestRenderer;
    afterEach(async () => { await act(async () => view.unmount()); vi.unstubAllGlobals(); });
    const render = async (node: ReturnType<typeof createElement>) => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        await act(async () => { view = create(node); });
    };
    it('opens the server panel from the main-screen notice', async () => {
        const onOpen = vi.fn();
        await render(createElement(ServerEnvNotice, { notice: { tone: 'action', text: '設定已儲存，請按「啟動」套用' }, onOpen }));
        expect(JSON.stringify(view.toJSON())).toContain('請按「啟動」套用');
        await act(async () => view.root.findByType('button').props.onClick());
        expect(onOpen).toHaveBeenCalledOnce();
    });
    it('tells a Web user that the server has to be restarted by hand, only while LOST', async () => {
        await render(createElement(WebServerHint, { status: 'down' }));
        expect(JSON.stringify(view.toJSON())).toContain('請重新啟動 Shioaji server');
        for (const status of ['live', 'connecting', 'stale'] as const) {
            await act(async () => view.update(createElement(WebServerHint, { status })));
            expect(view.toJSON()).toBeNull();
        }
    });
    it('keeps the Web hint through reconnect attempts until the stream is LIVE again', async () => {
        await render(createElement(WebServerHint, { status: 'connecting' }));
        expect(view.toJSON()).toBeNull();
        await act(async () => view.update(createElement(WebServerHint, { status: 'down' })));
        for (const status of ['connecting', 'down', 'stale', 'connecting'] as const) {
            await act(async () => view.update(createElement(WebServerHint, { status })));
            expect(JSON.stringify(view.toJSON())).toContain('請重新啟動 Shioaji server');
        }
        await act(async () => view.update(createElement(WebServerHint, { status: 'live' })));
        expect(view.toJSON()).toBeNull();
    });
});

describe('WebCaHint', () => {
    let view: ReactTestRenderer;
    beforeEach(() => {
        mocks.fetchHealth.mockReset();
        mocks.fetchCaExpire.mockReset();
    });
    afterEach(async () => {
        if (view) await act(async () => view.unmount());
        vi.unstubAllGlobals();
    });
    const render = async (node: ReturnType<typeof createElement>) => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        await act(async () => { view = create(node); });
    };

    it('renders nothing and skips CA checks in simulation or unknown mode', async () => {
        await render(createElement(WebCaHint, { simulation: true, streamStatus: 'live', personId: 'A123456789' }));
        expect(view.toJSON()).toBeNull();
        expect(mocks.fetchHealth).not.toHaveBeenCalled();
        expect(mocks.fetchCaExpire).not.toHaveBeenCalled();
    });

    it('warns when production CA is not activated (HTTP 400)', async () => {
        mocks.fetchHealth.mockResolvedValue({ status: 'healthy', version: '1.8.0', timestamp: '', token_expires_in_seconds: 3600, token_stale: false, next_maintenance: '' });
        mocks.fetchCaExpire.mockRejectedValue(Object.assign(new Error('400 CA not activated'), { status: 400 }));
        await render(createElement(WebCaHint, { simulation: false, streamStatus: 'live', personId: 'A123456789' }));
        expect(JSON.stringify(view.toJSON())).toContain('CA 未啟用（僅可看盤）');
    });

    it('warns when production CA is expired', async () => {
        mocks.fetchHealth.mockResolvedValue({ status: 'healthy', version: '1.8.0', timestamp: '', token_expires_in_seconds: 3600, token_stale: false, next_maintenance: '', ca_expired: true });
        mocks.fetchCaExpire.mockResolvedValue({ person_id: 'A123456789', expire_time: '2025-01-01T00:00:00' });
        await render(createElement(WebCaHint, { simulation: false, streamStatus: 'live', personId: 'A123456789' }));
        expect(JSON.stringify(view.toJSON())).toContain('CA 已過期');
    });

    it('warns when production CA expires within 30 days and stays silent when valid', async () => {
        const futureExpire = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 19);
        mocks.fetchHealth.mockResolvedValue({ status: 'healthy', version: '1.8.0', timestamp: '', token_expires_in_seconds: 3600, token_stale: false, next_maintenance: '', ca_expired: false, ca_expires_in_days: 7 });
        mocks.fetchCaExpire.mockResolvedValue({ person_id: 'A123456789', expire_time: futureExpire });
        await render(createElement(WebCaHint, { simulation: false, streamStatus: 'live', personId: 'A123456789' }));
        expect(JSON.stringify(view.toJSON())).toContain('CA 7 天後到期');

        mocks.fetchHealth.mockResolvedValue({ status: 'healthy', version: '1.8.0', timestamp: '', token_expires_in_seconds: 3600, token_stale: false, next_maintenance: '', ca_expired: false, ca_expires_in_days: 120 });
        mocks.fetchCaExpire.mockResolvedValue({ person_id: 'A123456789', expire_time: '2027-04-04T00:00:00' });
        await act(async () => view.update(createElement(WebCaHint, { simulation: false, streamStatus: 'live', personId: 'B123456789' })));
        expect(view.toJSON()).toBeNull();
    });
});
