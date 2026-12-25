import { useEffect, useState } from 'react';
import { CheckCircle2, Circle, RotateCcw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { DEFAULT_RISK_CONFIG } from '../engine/risk';
import { PersistedSystemState, RiskConfig } from '../engine/types';
import { fmtTime } from '../utils/format';

interface SecurityViewProps {
  state: PersistedSystemState;
  onSaveConfig: (patch: Partial<RiskConfig>) => void;
  onToggleEmergencyStop: (active: boolean) => void;
  onResetPaper: () => void;
  busy: boolean;
}

export function SecurityView({
  state,
  onSaveConfig,
  onToggleEmergencyStop,
  onResetPaper,
  busy,
}: SecurityViewProps) {
  const [draft, setDraft] = useState<RiskConfig>(state.riskConfig);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraft(state.riskConfig);
  }, [state.riskConfig]);

  const flags = state.verificationFlags;
  const checklist: Array<{ label: string; done: boolean; note: string }> = [
    { label: '1. Connessione reale a Phantom', done: flags.realPhantomConnected, note: 'Collega il wallet dalla sezione Portafoglio.' },
    { label: '2. Lettura corretta del saldo', done: flags.realBalanceRead, note: 'Letto direttamente tramite Solana RPC.' },
    { label: '3. Scanner funzionante', done: flags.realScannerVerified, note: 'DexScreener Solana live verificato.' },
    { label: '4. Analisi di token reali', done: flags.realTokenAnalyzed, note: 'Valutati dai 100 analizzatori quantitativi.' },
    { label: '5. Riconoscimento token pericolosi', done: flags.rugDetectionTested, note: 'Token scartati per sicurezza o liquidità.' },
    { label: '6. Simulazione acquisti e vendite', done: flags.paperTradeSimulated, note: 'Esegui almeno una operazione Paper.' },
    { label: '7. Swap di prova autorizzato (wallet operativo)', done: flags.liveTestSwapAuthorized, note: 'Richiede tua firma esplicita su Phantom.' },
    { label: '8. Conferma acquisto on-chain', done: flags.onChainBuyConfirmed, note: 'Verificato via getSignatureStatuses.' },
    { label: '9. Vendita verificata on-chain', done: flags.onChainSellConfirmed, note: 'Verificato via getSignatureStatuses.' },
    { label: '10. Calcolo profitto netto dopo costi', done: flags.netProfitCalculated, note: 'Include fee Solana, DEX e slippage.' },
    { label: '11. Test EMERGENCY STOP', done: flags.emergencyStopTested, note: 'Premi il pulsante rosso per testare il blocco.' },
  ];

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveConfig({
      startingCapitalEur: draft.startingCapitalEur,
      maxSingleBuyEur: draft.maxSingleBuyEur,
      maxOpenPositions: draft.maxOpenPositions,
      solGasReserve: draft.solGasReserve,
      dailyLossLimitPct: draft.dailyLossLimitPct,
      stopLossPct: draft.stopLossPct,
      tp1Pct: draft.tp1Pct,
      tp2Pct: draft.tp2Pct,
      tp3Pct: draft.tp3Pct,
      trailingStopActivationPct: draft.trailingStopActivationPct,
      trailingStopDistancePct: draft.trailingStopDistancePct,
      liquidityDropExitPct: draft.liquidityDropExitPct,
      maxSlippageBps: draft.maxSlippageBps,
      priorityFeeSol: draft.priorityFeeSol,
      minLiquidityUsd: draft.minLiquidityUsd,
      minSafetyScore: draft.minSafetyScore,
      minOpportunityScore: draft.minOpportunityScore,
    });
    setSavedMsg('Parametri di rischio salvati e registrati nel registro di audit.');
    setTimeout(() => setSavedMsg(null), 3500);
  };

  const handleApplySafePro = () => {
    const preset: Partial<RiskConfig> = {
      maxSingleBuyEur: DEFAULT_RISK_CONFIG.maxSingleBuyEur,
      maxOpenPositions: DEFAULT_RISK_CONFIG.maxOpenPositions,
      dailyLossLimitPct: DEFAULT_RISK_CONFIG.dailyLossLimitPct,
      stopLossPct: DEFAULT_RISK_CONFIG.stopLossPct,
      tp1Pct: DEFAULT_RISK_CONFIG.tp1Pct,
      tp1SellShare: DEFAULT_RISK_CONFIG.tp1SellShare,
      tp2Pct: DEFAULT_RISK_CONFIG.tp2Pct,
      tp2SellShare: DEFAULT_RISK_CONFIG.tp2SellShare,
      tp3Pct: DEFAULT_RISK_CONFIG.tp3Pct,
      trailingStopActivationPct: DEFAULT_RISK_CONFIG.trailingStopActivationPct,
      trailingStopDistancePct: DEFAULT_RISK_CONFIG.trailingStopDistancePct,
      liquidityDropExitPct: DEFAULT_RISK_CONFIG.liquidityDropExitPct,
      maxSlippageBps: DEFAULT_RISK_CONFIG.maxSlippageBps,
      minLiquidityUsd: DEFAULT_RISK_CONFIG.minLiquidityUsd,
      minSafetyScore: DEFAULT_RISK_CONFIG.minSafetyScore,
      minOpportunityScore: DEFAULT_RISK_CONFIG.minOpportunityScore,
    };
    setDraft((prev) => ({ ...prev, ...preset }));
    onSaveConfig(preset);
    setSavedMsg('Profilo Sicuro Pro applicato: max 20 posizioni, stop giornaliero disattivato, SL -10%, TP1 +20% (40%), Trailing +15%/7%, LP minima $30k.');
    setTimeout(() => setSavedMsg(null), 4500);
  };

  const numField = (label: string, key: keyof RiskConfig, step = 1) => (
    <label className="block text-xs">
      <span className="text-[#9BA3B0]">{label}</span>
      <input
        type="number"
        step={step}
        value={Number(draft[key])}
        onChange={(e) => setDraft({ ...draft, [key]: Number(e.target.value) })}
        className="mt-1 w-full bg-[#13171F] border border-white/[0.12] rounded-lg px-3 py-2 font-mono text-xs tabular-nums text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
      />
    </label>
  );

  const completedCount = checklist.filter((c) => c.done).length;

  return (
    <div className="space-y-5">
      {/* Emergency Stop Control */}
      <section className="panel-surface rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 border-[#EF4444]/30">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-[#EF4444] shrink-0 mt-0.5" />
          <div>
            <h2 className="font-display text-base font-semibold text-[#F2F4F7]">
              Controllo di sicurezza e arresto d’emergenza
            </h2>
            <p className="text-xs text-[#9BA3B0] mt-0.5 max-w-2xl">
              L’EMERGENCY STOP interrompe istantaneamente lo scanner automatico, disattiva l’acquisto immediato, annulla gli ordini live in coda e registra l’evento nell’audit log. Nessun martingale e nessun prelievo esterno.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => onToggleEmergencyStop(!state.emergencyStop)}
            disabled={busy}
            className={`px-4 py-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50 ${
              state.emergencyStop
                ? 'bg-[#10B981] text-[#052016] hover:bg-[#34D399]'
                : 'bg-[#EF4444] text-white hover:bg-[#DC2626]'
            }`}
          >
            {state.emergencyStop ? 'Disattiva blocco e riarma' : 'Attiva EMERGENCY STOP'}
          </button>
          <button
            onClick={onResetPaper}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg text-xs font-medium border border-white/[0.14] text-[#F2F4F7] hover:bg-white/[0.06] transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Paper
          </button>
        </div>
      </section>

      {/* Risk Config Form + 11-Point Verification Checklist */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <form onSubmit={handleSave} className="panel-surface rounded-xl p-5 xl:col-span-7 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-[#F2F4F7]">
                Limiti capitale, esecuzione e protezione
              </h3>
              <p className="text-xs text-[#9BA3B0]">
                Tutti i valori sono configurabili e applicati rigorosamente dal motore server-side. Le uscite protettive restano sempre attive anche se Auto-Buy è in pausa.
              </p>
            </div>
            <button
              type="button"
              onClick={handleApplySafePro}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[#10B981]/40 bg-[#10B981]/10 text-[#6EE7B7] hover:bg-[#10B981]/20 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Applica profilo Sicuro Pro
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {numField('Capitale sperimentale (€)', 'startingCapitalEur', 5)}
            {numField('Max singolo acquisto (€)', 'maxSingleBuyEur', 1)}
            {numField('Max posizioni aperte', 'maxOpenPositions', 1)}
            {numField('Riserva gas (SOL)', 'solGasReserve', 0.01)}
            {numField('Limite perdita giorno (% · 0 = off)', 'dailyLossLimitPct', 0.5)}
            {numField('Stop Loss (%)', 'stopLossPct', 1)}
            {numField('Take Profit 1 (%)', 'tp1Pct', 5)}
            {numField('Take Profit 2 (%)', 'tp2Pct', 5)}
            {numField('Take Profit 3 (%)', 'tp3Pct', 5)}
            {numField('Attivazione Trailing (%)', 'trailingStopActivationPct', 5)}
            {numField('Distanza Trailing (%)', 'trailingStopDistancePct', 1)}
            {numField('Uscita calo liquidità (%)', 'liquidityDropExitPct', 5)}
            {numField('Slippage massimo (bps)', 'maxSlippageBps', 10)}
            {numField('Priority fee (SOL)', 'priorityFeeSol', 0.00005)}
            {numField('Liquidità minima ($)', 'minLiquidityUsd', 1000)}
            {numField('Sicurezza min (0-100)', 'minSafetyScore', 1)}
            {numField('Opportunità min (0-100)', 'minOpportunityScore', 1)}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors disabled:opacity-50"
            >
              Salva configurazione
            </button>
            {savedMsg && <span className="text-xs text-[#10B981]">{savedMsg}</span>}
          </div>
        </form>

        {/* 11-Point Verification Checklist */}
        <section className="panel-surface rounded-xl p-5 xl:col-span-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-[#F2F4F7]">
              Verifica operativa (11 criteri)
            </h3>
            <span className="font-mono text-xs tabular-nums text-[#E8CA64]">
              {completedCount} / {checklist.length}
            </span>
          </div>
          <p className="text-xs text-[#9BA3B0]">
            Stato reale delle prove completate: nessuna spunta viene simulata.
          </p>
          <ul className="space-y-2.5 pt-1">
            {checklist.map((item) => (
              <li key={item.label} className="flex items-start gap-2.5 text-xs">
                {item.done ? (
                  <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-4 h-4 text-[#4B5563] shrink-0 mt-0.5" />
                )}
                <div>
                  <p className={item.done ? 'font-medium text-[#F2F4F7]' : 'text-[#9BA3B0]'}>
                    {item.label}
                  </p>
                  <p className="text-[11px] text-[#7B8494]">{item.note}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* Audit Log */}
      <section className="panel-surface rounded-xl p-5">
        <h3 className="font-display text-sm font-semibold text-[#F2F4F7] mb-3">
          Registro di audit ({state.auditLogs.length})
        </h3>
        <div className="max-h-[340px] overflow-y-auto divide-y divide-white/[0.05] text-xs">
          {state.auditLogs.map((log) => (
            <div key={log.id} className="py-2.5 flex flex-wrap sm:flex-nowrap items-start justify-between gap-2">
              <div className="flex items-start gap-3 min-w-0">
                <span className="font-mono text-[11px] text-[#7B8494] tabular-nums shrink-0 mt-0.5">
                  {fmtTime(log.timestamp)}
                </span>
                <span
                  className={`font-mono text-[11px] font-medium shrink-0 mt-0.5 ${
                    log.level === 'CRITICAL'
                      ? 'text-[#EF4444]'
                      : log.level === 'WARN'
                      ? 'text-[#E8CA64]'
                      : log.level === 'EXECUTION'
                      ? 'text-[#10B981]'
                      : 'text-[#9BA3B0]'
                  }`}
                >
                  {log.level}
                </span>
                <div className="min-w-0">
                  <p className="text-[#F2F4F7]">
                    <span className="text-[#9BA3B0]">{log.category}:</span> {log.message}
                  </p>
                  {log.details && (
                    <p className="text-[11px] text-[#7B8494] break-all mt-0.5">{log.details}</p>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
