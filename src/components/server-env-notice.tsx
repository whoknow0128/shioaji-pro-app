// src/components/server-env-notice.tsx — the header's reading of a pending
// environment change (#370). Desktop: the switch in progress, or what is left
// for the user to press. Web: this page cannot control the server, so all it
// can do is say where the change has to be made.

import { CircleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { fetchCaExpire, fetchHealth } from '../lib/shioaji';
import type { ServerEnvNotice as Notice } from '../lib/server-env-notice';
import type { StreamStatus } from '../lib/stream';
import type { Health } from '../lib/types/health';
import { Orb } from './orb';
import { icon } from './controls.css';
import * as styles from './hud-header.css';

export function ServerEnvNotice({ notice, onOpen }: { notice: Notice; onOpen: () => void }) {
    return (
        <button type='button' className={styles.serverEnvNotice} role='status' onClick={onOpen}>
            {notice.tone === 'progress'
                ? <Orb size={12} variant='ring' />
                : <CircleAlert size={13} aria-hidden />}
            {notice.text}
        </button>
    );
}

export function WebServerHint({ status }: { status: StreamStatus }) {
    // a reconnect attempt reads as connecting for a moment: stay until LIVE
    const lost = useRef(false);
    lost.current = status === 'down' || (status !== 'live' && lost.current);
    if (!lost.current) return null;
    return (
        <span className={styles.webServerHint} role='status'>
            <CircleAlert size={13} aria-hidden />
            伺服器未連線；切換模擬／正式環境後，請重新啟動 Shioaji server
        </span>
    );
}

const CA_EXPIRING_WARN_DAYS = 30;
const MS_PER_DAY = 86_400_000;

interface WebCaWarning {
    label: string;
    title: string;
}

function isCaNotActivatedError(reason: unknown): boolean {
    const status =
        typeof reason === 'object' && reason !== null && 'status' in reason
            ? (reason as { status?: unknown }).status
            : undefined;
    const message = reason instanceof Error ? reason.message : String(reason ?? '');
    return status === 400 || /ca not activated/i.test(message);
}

function classifyWebCaWarning(
    health: Health | null,
    caResult: PromiseSettledResult<{ person_id: string; expire_time: string }> | null,
): WebCaWarning | null {
    if (health?.ca_expired === true) {
        return {
            label: 'CA 已過期',
            title: '正式環境 CA 憑證已過期（僅看盤不受影響，實單下單將會被拒，請更新 Sinopac.pfx 後重啟 Shioaji server）',
        };
    }
    if (caResult?.status === 'fulfilled') {
        const expRaw = caResult.value.expire_time;
        const expMs = new Date(expRaw).getTime();
        const expDate = expRaw.slice(0, 10);
        if (Number.isFinite(expMs) && expMs <= Date.now()) {
            return {
                label: 'CA 已過期',
                title: `正式環境 CA 憑證已過期（到期日：${expDate}；僅看盤不受影響，實單下單將會被拒，請更新 Sinopac.pfx 後重啟 Shioaji server）`,
            };
        }
        const days =
            typeof health?.ca_expires_in_days === 'number'
                ? health.ca_expires_in_days
                : Number.isFinite(expMs)
                  ? Math.floor((expMs - Date.now()) / MS_PER_DAY)
                  : null;
        if (days !== null && days <= CA_EXPIRING_WARN_DAYS) {
            return {
                label: `CA ${days} 天後到期`,
                title: `正式環境 CA 憑證將於 ${days} 天後到期（到期日：${expDate}），請留意更新`,
            };
        }
        return null;
    }
    if (caResult?.status === 'rejected' && isCaNotActivatedError(caResult.reason)) {
        return {
            label: 'CA 未啟用（僅可看盤）',
            title: '目前為正式環境，但 CA 憑證尚未啟用；看盤不受影響，實單下單將會失敗（400）。請檢查 .env 的 SJ_CA_PATH / SJ_CA_PASSWD 後重啟 Shioaji server',
        };
    }
    if (typeof health?.ca_expires_in_days === 'number' && health.ca_expires_in_days <= CA_EXPIRING_WARN_DAYS) {
        return {
            label: `CA ${health.ca_expires_in_days} 天後到期`,
            title: `正式環境 CA 憑證將於 ${health.ca_expires_in_days} 天後到期，請留意更新`,
        };
    }
    return null;
}

/** 網頁版（非 Tauri）在正式環境下檢查 CA 狀態，僅作非阻斷警示。 */
export function WebCaHint({
    simulation,
    streamStatus,
    personId,
}: {
    simulation: boolean | null;
    streamStatus: StreamStatus;
    personId?: string;
}) {
    const [warning, setWarning] = useState<WebCaWarning | null>(null);

    useEffect(() => {
        if (simulation !== false) {
            setWarning(null);
            return;
        }
        if (streamStatus === 'down') return;
        let cancelled = false;
        void (async () => {
            const [healthRes, caRes] = await Promise.all([
                fetchHealth().catch(() => null),
                personId
                    ? fetchCaExpire(personId).then(
                          (value): PromiseSettledResult<{ person_id: string; expire_time: string }> => ({
                              status: 'fulfilled',
                              value,
                          }),
                          (reason): PromiseSettledResult<{ person_id: string; expire_time: string }> => ({
                              status: 'rejected',
                              reason,
                          }),
                      )
                    : Promise.resolve(null),
            ]);
            if (cancelled) return;
            setWarning(classifyWebCaWarning(healthRes, caRes));
        })();
        return () => {
            cancelled = true;
        };
    }, [simulation, streamStatus === 'live', streamStatus === 'down', personId]);

    if (simulation !== false || !warning) return null;
    return (
        <span className={styles.webServerHint} role='status' title={warning.title}>
            <CircleAlert className={icon.inline} aria-hidden />
            {warning.label}
        </span>
    );
}
