import { useState } from 'react';
import { useScanTargets, useScannerHistory, clearScannerHistory, addScanTarget, removeScanTarget, toggleScanTargetActive, updateScanTarget, formatTargetConditions, formatSingleCondition, type ScanCondition } from '../lib/scanner-store';
import { normalizeOpeningTimeframe, type OpeningVolBaselineKind } from '../lib/opening-volume';
import { Trash2, Play, Pause, Plus, Repeat, Bell } from 'lucide-react';
import { notify } from '../lib/trade';
import * as c from './controls.css';
import * as s from './strategy-scanner-panel.css';

const MA_CONDITIONS = new Set(['ma_cross_up', 'ma_cross_down', 'ma_above', 'ma_below']);
const KD_CONDITIONS = new Set([
    'kd_cross_up', 'kd_cross_down',
    'kd_k_cross_up', 'kd_k_cross_down',
    'kd_d_cross_up', 'kd_d_cross_down',
    'kd_k_above', 'kd_k_below',
    'kd_d_above', 'kd_d_below',
]);
const RSI_CONDITIONS = new Set(['rsi_cross_up', 'rsi_cross_down', 'rsi_above', 'rsi_below']);
const INDICATOR_CONDITIONS = new Set([...MA_CONDITIONS, ...KD_CONDITIONS, ...RSI_CONDITIONS]);
const THRESHOLD_CONDITIONS = new Set([
    'above', 'below',
    'kd_k_cross_up', 'kd_k_cross_down',
    'kd_d_cross_up', 'kd_d_cross_down',
    'kd_k_above', 'kd_k_below',
    'kd_d_above', 'kd_d_below',
    'rsi_cross_up', 'rsi_cross_down',
    'rsi_above', 'rsi_below',
]);

export function StrategyScannerPanel() {
    const targets = useScanTargets();
    const history = useScannerHistory();
    const [code, setCode] = useState('2330');
    
    // 建立策略的暫存條件列表
    const [stagedConditions, setStagedConditions] = useState<ScanCondition[]>([]);
    
    // 目前表單的單一條件
    const [threshold, setThreshold] = useState('1000');
    const [conditionType, setConditionType] = useState('above');
    const [action, setAction] = useState<'alert'|'trade'>('alert');
    const [quantity, setQuantity] = useState('1');
    const [maPeriod, setMaPeriod] = useState('5');
    const [kdPeriod, setKdPeriod] = useState('9');
    const [rsiPeriod, setRsiPeriod] = useState('14');
    const [timeframe, setTimeframe] = useState('1');
    const [lookbackDays, setLookbackDays] = useState('20');
    const [volBaseline, setVolBaseline] = useState<OpeningVolBaselineKind>('p90');
    const [volMultiplier, setVolMultiplier] = useState('1.6');
    const [repeat, setRepeat] = useState(false);
    const [session, setSession] = useState<'all'|'day'|'night'>('all');

    const handleAddCondition = () => {
        const needsThreshold = THRESHOLD_CONDITIONS.has(conditionType);
        if (needsThreshold && (threshold.trim() === '' || !Number.isFinite(Number(threshold)))) return;
        const thresholdNum = Number(threshold);
        if (RSI_CONDITIONS.has(conditionType) && (thresholdNum < 0 || thresholdNum > 100)) return;
        
        const params: Record<string, any> = {};
        if (MA_CONDITIONS.has(conditionType)) params.ma_period = Math.max(1, Math.floor(Number(maPeriod) || 5));
        if (KD_CONDITIONS.has(conditionType)) params.kd_period = Math.max(1, Math.floor(Number(kdPeriod) || 9));
        if (RSI_CONDITIONS.has(conditionType)) params.rsi_period = Math.max(2, Math.floor(Number(rsiPeriod) || 14));
        
        if (INDICATOR_CONDITIONS.has(conditionType)) {
            params.timeframe = Number(timeframe);
        } else if (conditionType === 'opening_vol_spike') {
            params.timeframe = normalizeOpeningTimeframe(timeframe);
            params.lookback_days = Math.max(1, Math.floor(Number(lookbackDays) || 20));
            params.baseline = volBaseline;
            params.multiplier = Math.max(0.1, Number(volMultiplier) || 1.6);
        }

        setStagedConditions([...stagedConditions, {
            id: `cond-${Date.now()}`,
            type: conditionType,
            threshold: needsThreshold ? thresholdNum : undefined,
            params
        }]);
    };

    const handleCreateStrategy = () => {
        if (!code || stagedConditions.length === 0) return;

        addScanTarget({
            code,
            conditions: stagedConditions,
            action,
            active: true,
            quantity: action === 'trade' ? Number(quantity) : undefined,
            repeat,
            session,
        });
        
        setCode('');
        setStagedConditions([]); // 重置暫存區
    };

    const isIndicator = INDICATOR_CONDITIONS.has(conditionType);
    const isOpeningVol = conditionType === 'opening_vol_spike';
    const isRsi = RSI_CONDITIONS.has(conditionType);
    const needsThresholdInput = THRESHOLD_CONDITIONS.has(conditionType);

    return (
        <div className={s.root}>
            <h3 className={s.heading}>新增策略監控</h3>
            
            <div className={s.rowMb}>
                <input
                    aria-label="股票代號"
                    placeholder="股票代號"
                    value={code}
                    onChange={e => setCode(e.target.value)}
                    className={`${c.input({ size: 'sm' })} ${s.inputSm}`}
                />
            </div>

            {/* 條件設計區 */}
            <div className={s.dashedCard}>
                <div className={s.sectionTitle}>1. 設計條件 (可疊加)</div>
                <div className={s.row}>
                    <select
                        aria-label="條件類型"
                        value={conditionType}
                        onChange={e => {
                            const next = e.target.value;
                            setConditionType(next);
                            if (next === 'opening_vol_spike' && !['15', '30', '60', '1440'].includes(timeframe)) {
                                setTimeframe('15');
                            }
                            if (RSI_CONDITIONS.has(next)) {
                                const curr = Number(threshold);
                                if (threshold.trim() === '' || !Number.isFinite(curr) || curr < 0 || curr > 100) {
                                    setThreshold(next === 'rsi_cross_up' || next === 'rsi_below' ? '30' : '70');
                                }
                            }
                        }}
                        className={`${c.select} ${s.selectAuto}`}
                    >
                        <optgroup label="瞬間觸發 (Trigger)">
                            <option value="above">突破 (大於價位)</option>
                            <option value="below">跌破 (小於價位)</option>
                            <option value="ma_cross_up">突破 MA</option>
                            <option value="ma_cross_down">跌破 MA</option>
                            <option value="kd_cross_up">KD 黃金交叉</option>
                            <option value="kd_cross_down">KD 死亡交叉</option>
                            <option value="kd_k_cross_up">K值向上突破</option>
                            <option value="kd_k_cross_down">K值向下跌破</option>
                            <option value="kd_d_cross_up">D值向上突破</option>
                            <option value="kd_d_cross_down">D值向下跌破</option>
                            <option value="rsi_cross_up">RSI 向上突破</option>
                            <option value="rsi_cross_down">RSI 向下跌破</option>
                        </optgroup>
                        <optgroup label="持續狀態 (State/Filter)">
                            <option value="ma_above">價格大於 MA</option>
                            <option value="ma_below">價格小於 MA</option>
                            <option value="kd_k_above">K值大於</option>
                            <option value="kd_k_below">K值小於</option>
                            <option value="kd_d_above">D值大於</option>
                            <option value="kd_d_below">D值小於</option>
                            <option value="rsi_above">RSI 大於</option>
                            <option value="rsi_below">RSI 小於</option>
                        </optgroup>
                        <optgroup label="量能異常 (Volume)">
                            <option value="opening_vol_spike">開盤首棒爆量 (現貨 09:00)</option>
                        </optgroup>
                    </select>
                    
                    {needsThresholdInput && (
                        <input
                            inputMode="decimal"
                            aria-label={conditionType.startsWith('kd_') || isRsi ? "觸發值" : "觸發價"}
                            placeholder={conditionType.startsWith('kd_') || isRsi ? "觸發值" : "觸發價"}
                            value={threshold}
                            onChange={e => setThreshold(e.target.value)}
                            className={`${c.input({ size: 'sm', numeric: true })} ${s.inputSm}`}
                        />
                    )}
                    
                    {isIndicator && (
                        <label className={s.inlineGroup}>
                            <span>週期:</span>
                            <select value={timeframe} onChange={e => setTimeframe(e.target.value)} className={`${c.select} ${s.selectAuto}`}>
                                <option value="1">1分</option>
                                <option value="5">5分</option>
                                <option value="15">15分</option>
                                <option value="30">30分</option>
                                <option value="60">60分</option>
                                <option value="1440">日線</option>
                                <option value="10080">周線</option>
                            </select>
                        </label>
                    )}

                    {isOpeningVol && (
                        <>
                            <label className={s.inlineGroup}>
                                <span>週期:</span>
                                <select value={timeframe} onChange={e => setTimeframe(e.target.value)} className={`${c.select} ${s.selectAuto}`}>
                                    <option value="15">15分 (09:15收K)</option>
                                    <option value="30">30分 (09:30收K)</option>
                                    <option value="60">60分 (10:00收K)</option>
                                    <option value="1440">日收盤 (13:05檢查)</option>
                                </select>
                            </label>
                            <label className={s.inlineGroup}>
                                <span>比較天數:</span>
                                <input
                                    inputMode="numeric"
                                    value={lookbackDays}
                                    onChange={e => setLookbackDays(e.target.value)}
                                    className={`${c.input({ size: 'sm', numeric: true })} ${s.inputXs}`}
                                />
                                <span>日</span>
                            </label>
                            <div className={s.inlineGroup}>
                                <span>顯著倍數:</span>
                                <input
                                    inputMode="decimal"
                                    aria-label="顯著倍數"
                                    value={volMultiplier}
                                    onChange={e => setVolMultiplier(e.target.value)}
                                    className={`${c.input({ size: 'sm', numeric: true })} ${s.inputXs}`}
                                />
                                <span>x</span>
                                <select
                                    aria-label="量能基準"
                                    value={volBaseline}
                                    onChange={e => {
                                        const next = e.target.value as OpeningVolBaselineKind;
                                        setVolBaseline(next);
                                        if (next === 'p90' && volMultiplier === '2') setVolMultiplier('1.6');
                                        if (next === 'p50' && volMultiplier === '1.6') setVolMultiplier('2');
                                    }}
                                    className={`${c.select} ${s.selectAuto}`}
                                >
                                    <option value="p90">P90高標 (近10%高量)</option>
                                    <option value="p50">P50中位數</option>
                                </select>
                            </div>
                        </>
                    )}

                    {(conditionType.startsWith('ma_')) && (
                        <label className={s.inlineGroup}>
                            <span>MA天數:</span>
                            <input
                                inputMode="numeric"
                                value={maPeriod}
                                onChange={e => setMaPeriod(e.target.value)}
                                className={`${c.input({ size: 'sm', numeric: true })} ${s.inputXs}`}
                            />
                        </label>
                    )}
                    
                    {(conditionType.startsWith('kd_')) && (
                        <label className={s.inlineGroup}>
                            <span>KD天數:</span>
                            <input
                                inputMode="numeric"
                                value={kdPeriod}
                                onChange={e => setKdPeriod(e.target.value)}
                                className={`${c.input({ size: 'sm', numeric: true })} ${s.inputXs}`}
                            />
                        </label>
                    )}

                    {isRsi && (
                        <label className={s.inlineGroup}>
                            <span>RSI天數:</span>
                            <input
                                inputMode="numeric"
                                value={rsiPeriod}
                                onChange={e => setRsiPeriod(e.target.value)}
                                className={`${c.input({ size: 'sm', numeric: true })} ${s.inputXs}`}
                            />
                        </label>
                    )}

                    <button type="button" onClick={handleAddCondition} className={c.button({ tone: 'neutral', size: 'sm' })}>
                        <Plus className={c.icon.sm} aria-hidden /> 加入條件
                    </button>
                </div>

                {stagedConditions.length > 0 && (
                    <div className={s.stagedBox}>
                        <strong>已加入的條件 (全部滿足才觸發):</strong>
                        <ul className={s.stagedList}>
                            {stagedConditions.map(cond => (
                                <li key={cond.id} className={s.stagedItem}>
                                    <span>{formatSingleCondition(cond)}</span>
                                    <button
                                        type="button"
                                        onClick={() => setStagedConditions(stagedConditions.filter(x => x.id !== cond.id))}
                                        className={`${c.button({ tone: 'ghost', size: 'sm' })} ${s.removeBtn}`}
                                    >
                                        移除
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>

            {/* 策略動作區 */}
            {stagedConditions.length > 0 && (
                <div className={s.actionCard}>
                    <div className={s.sectionTitle}>2. 觸發動作</div>
                    <div className={s.row}>
                        <select aria-label="觸發動作" value={action} onChange={e => setAction(e.target.value as any)} className={`${c.select} ${s.selectAuto}`}>
                            <option value="alert">僅提醒</option>
                            <option value="trade">自動下單(買進)</option>
                        </select>
                        
                        {action === 'trade' && (
                            <input
                                inputMode="numeric"
                                aria-label="委託數量"
                                placeholder="數量"
                                value={quantity}
                                onChange={e => setQuantity(e.target.value)}
                                className={`${c.input({ size: 'sm', numeric: true })} ${s.inputXs}`}
                            />
                        )}

                        <select aria-label="監控盤別" value={session} onChange={e => setSession(e.target.value as any)} className={`${c.select} ${s.selectAuto}`}>
                            <option value="all">全盤</option>
                            <option value="day">僅日盤</option>
                            <option value="night">僅夜盤</option>
                        </select>

                        <label className={s.checkLabel}>
                            <input type="checkbox" className={c.checkbox} checked={repeat} onChange={e => setRepeat(e.target.checked)} />
                            允許重複觸發
                        </label>
                        
                        <button type="button" onClick={handleCreateStrategy} className={c.button({ tone: 'primary', size: 'sm' })}>
                            建立策略
                        </button>
                    </div>
                </div>
            )}

            <h3 className={s.heading}>監控清單</h3>
            <div className={s.listStack}>
                {targets.length === 0 && <div className={s.emptyText}>目前沒有監控目標</div>}
                {targets.map(t => (
                    <div key={t.id} className={s.targetCard}>
                        <div className={s.targetSummary}>
                            <strong>
                                {t.session === 'day' ? '(僅日盤) ' : t.session === 'night' ? '(僅夜盤) ' : ''}
                                {t.code}
                            </strong>
                            {t.id.startsWith('file-') && <span className={c.tag({ tone: 'neutral' })}>檔案配置</span>}
                            <span>- {formatTargetConditions(t)}</span>
                            <span className={s.metaTag[t.action === 'trade' ? 'trade' : 'alert']}>
                                [{t.action === 'trade' ? `自動買進 ${t.quantity} 張` : '提醒'}{t.repeat ? ' / 重複' : ' / 單次'}]
                            </span>
                            <span className={s.metaTag[t.status === 'monitoring' ? 'monitoring' : t.status === 'error' ? 'error' : 'triggered']}>
                                ({t.status === 'monitoring' ? '監控中' : t.status === 'error' ? '失敗' : '已觸發'})
                            </span>
                        </div>
                        <div className={s.targetActions}>
                            <button
                                type="button"
                                onClick={() => {
                                    notify({
                                        kind: 'ok',
                                        title: '策略監控條件成立！',
                                        body: `(測試) ${t.code} 滿足條件：\n${formatTargetConditions(t)}\n發出警示！`,
                                        channel: 'strategy-scanner',
                                    });
                                }}
                                aria-label="發送測試推播"
                                title="發送測試推播"
                                className={`${c.iconButton({ size: 'sm' })} ${s.iconColor.warning}`}
                            >
                                <Bell className={c.icon.sm} aria-hidden />
                            </button>
                            <button
                                type="button"
                                onClick={() => updateScanTarget(t.id, { repeat: !t.repeat })}
                                aria-label={t.repeat ? '切換為單次觸發' : '切換為重複觸發'}
                                aria-pressed={t.repeat}
                                title={t.repeat ? '切換為單次觸發' : '切換為重複觸發'}
                                className={`${c.iconButton({ size: 'sm' })} ${s.iconColor[t.repeat ? 'active' : 'muted']}`}
                            >
                                <Repeat className={c.icon.sm} aria-hidden />
                            </button>
                            <button
                                type="button"
                                onClick={() => toggleScanTargetActive(t.id, !t.active)}
                                aria-label={t.active ? '暫停監控' : '啟用監控'}
                                aria-pressed={t.active}
                                title={t.active ? '暫停監控' : '啟用監控'}
                                className={c.iconButton({ size: 'sm' })}
                            >
                                {t.active ? <Pause className={c.icon.sm} aria-hidden /> : <Play className={c.icon.sm} aria-hidden />}
                            </button>
                            <button
                                type="button"
                                onClick={() => removeScanTarget(t.id)}
                                aria-label="刪除策略"
                                title="刪除策略"
                                className={`${c.iconButton({ size: 'sm' })} ${s.iconColor.danger}`}
                            >
                                <Trash2 className={c.icon.sm} aria-hidden />
                            </button>
                        </div>
                    </div>
                ))}
            </div>

            <div className={s.historyHeader}>
                <h3 className={s.historyHeading}>最近觸發紀錄</h3>
                {history.length > 0 && (
                    <button
                        type="button"
                        onClick={clearScannerHistory}
                        className={c.button({ tone: 'neutral', size: 'sm' })}
                    >
                        清除紀錄
                    </button>
                )}
            </div>
            <div className={s.historyList}>
                {history.length === 0 && <div className={s.emptyText}>尚無策略觸發紀錄</div>}
                {history.map(item => (
                    <div key={item.id} className={s.historyCard}>
                        <div className={s.historyMeta}>
                            <strong>{item.code} ({item.price})</strong>
                            <span className={s.historyTime}>{new Date(item.ts).toLocaleString('zh-TW', { hour12: false })}</span>
                        </div>
                        <div className={s.historySummary}>{item.summary}</div>
                    </div>
                ))}
            </div>
        </div>
    );
}
