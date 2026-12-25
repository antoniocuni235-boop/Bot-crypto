import { CheckCircle2, Clock, KeyRound } from 'lucide-react';
import {
  AutoSignerStatus,
  OneClickChecklistItem,
  PendingLiveOrder,
  PersistedSystemState,
} from '../engine/types';
import { fmtAddr, fmtDateTime, fmtEur } from '../utils/format';

interface AutonomousExecutionViewProps {
  state: PersistedSystemState;
  autoSigner: AutoSignerStatus | null;
  checklist: OneClickChecklistItem[] | null;
  onStartAutonomous: () => void;
  onEmergencyStop: (active: boolean) => void;
  onAuthorizeLiveOrder: (order: PendingLiveOrder) => void;
  busyAction: string | null;
}

export function AutonomousExecutionView({
  state,
  autoSigner,
  checklist,
  onStartAutonomous,
  onEmergencyStop,
  onAuthorizeLiveOrder,
  busyAction,
}: AutonomousExecutionViewProps) {
  const awaitingOrders = state.pendingLiveOrders.filter((o) => o.status === 'AWAITING_SIGNATURE');
  const isRunning = !state.emergencyStop && state.riskConfig.autoScannerEnabled && state.riskConfig.autoTradingEnabled;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-4">
        <div>
          <p className="text-xs text-[#E8CA64] font-medium">Controllo centrale automazione 24/7</p>
          <h1 className="font-display text-2xl font-bold text-[#F2F4F7] mt-0.5">
            Autonomous Execution
          </h1>
          <p className="text-xs text-[#9BA3B0] mt-1 max-w-2xl">
            Monitora i 14 sottosistemi verificati dal vivo. Il server continua a lavorare anche quando chiudi il browser o spegni lo schermo.
          </p>
        </div>

        <span
          className={`font-mono text-xs font-semibold inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border ${
            state.emergencyStop
              ? 'border-[#EF4444]/40 bg-[#EF4444]/10 text-[#F87171]'
              : isRunning
              ? 'border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]'
              : 'border-[#E8CA64]/35 bg-[#E8CA64]/10 text-[#E8CA64]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              state.emergencyStop ? 'bg-[#EF4444]' : isRunning ? 'bg-[#10B981]' : 'bg-[#E8CA64]'
            }`}
          />
          {state.emergencyStop
            ? 'BLOCCO EMERGENZA ATTIVO'
            : isRunning
            ? 'MODALITÀ AUTONOMA ATTIVA 24/7'
            : 'IN ATTESA DI AVVIO'}
        </span>
      </div>

      {/* Primary Autonomous Status Card */}
      <section className="panel-surface gold-hairline rounded-xl p-5 space-y-2">
        <h2 className="font-display text-base font-bold text-[#F2F4F7]">
          Sequenza Reale in 14 Punti
        </h2>
        <p className="text-xs text-[#C7CDD8] leading-relaxed">
          Premi <strong className="text-[#E8CA64]">START PHANTOM HUNTER — AUTONOMOUS MODE</strong> nella barra in alto per avviare e verificare: server, scanner multi-chain, fonti RPC, wallet autorizzati, saldi, 1.000 IA quantitative, 12 strategist, motore Solana, Morpho Flash Loan, arbitraggio, Profit Engine, auto-esecuzione autorizzata, registro audit e controllo rischi.
        </p>
      </section>

      {/* 14-Step Live Checklist */}
      <section className="panel-surface rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-bold text-[#F2F4F7]">
            Sequenza Autonoma in 14 Punti (verifica reale)
          </h2>
          <span className="text-[11px] text-[#7B8494]">
            {checklist ? `${checklist.filter((c) => c.status === 'OK').length}/14 verificati OK` : 'Premi START per eseguire il controllo'}
          </span>
        </div>

        {checklist && checklist.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {checklist.map((item) => (
              <div
                key={item.id}
                className="rounded-lg bg-[#080A0E] border border-white/[0.06] px-3.5 py-2.5 flex items-start justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#F2F4F7]">{item.label}</p>
                  <p className="text-[11px] text-[#9BA3B0] mt-0.5 leading-snug">{item.detail}</p>
                </div>
                <span
                  className={`font-mono text-[10px] font-bold shrink-0 inline-flex items-center gap-1 ${
                    item.status === 'OK'
                      ? 'text-[#10B981]'
                      : item.status === 'INFO'
                      ? 'text-[#93C5FD]'
                      : 'text-[#E8CA64]'
                  }`}
                >
                  {item.status === 'OK' ? <CheckCircle2 className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                  {item.status}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[#9BA3B0] py-4">
            Premi il pulsante <strong className="text-[#E8CA64]">START PHANTOM HUNTER — AUTONOMOUS MODE</strong> per verificare dal vivo tutti i 14 sottosistemi.
          </p>
        )}
      </section>

      {/* Server Auto-Signer Status (Zero private key inputs in UI) */}
      <section className="panel-surface rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#E8CA64]" />
          <h2 className="font-display text-sm font-bold text-[#F2F4F7]">
            Firma Automatica Server H24 (Secrets protetti)
          </h2>
        </div>
        <p className="text-xs text-[#9BA3B0]">
          L&apos;app non estrae mai seed phrase o chiavi private da Phantom. Per l&apos;automazione a schermo spento usa solo un wallet operativo dedicato configurato nei Secrets server (<span className="font-mono text-[#E8CA64]">SOLANA_BOT_PRIVATE_KEY</span> e <span className="font-mono text-[#E8CA64]">EVM_BOT_PRIVATE_KEY</span>).
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs tabular-nums">
          <div className="rounded-lg bg-[#080A0E] border border-white/[0.06] p-4 space-y-1">
            <p className="font-semibold text-[#F2F4F7]">Signer Solana Bot</p>
            <p className={`font-mono font-semibold ${autoSigner?.solanaConfigured ? 'text-[#10B981]' : 'text-[#E8CA64]'}`}>
              {autoSigner?.solanaConfigured ? 'CONFIGURATO' : 'NON CONFIGURATO (usa Phantom assistito)'}
            </p>
            {autoSigner?.solanaPublicKey && (
              <p className="font-mono text-[11px] text-[#9BA3B0]">
                Wallet: {fmtAddr(autoSigner.solanaPublicKey, 6, 4)} · {autoSigner.solanaBalanceSol?.toFixed(4) ?? '—'} SOL
              </p>
            )}
            {autoSigner?.lastAutoSolTxHash && (
              <p className="text-[11px] text-[#C7CDD8]">Ultimo tx: {fmtAddr(autoSigner.lastAutoSolTxHash, 6, 4)}</p>
            )}
          </div>

          <div className="rounded-lg bg-[#080A0E] border border-white/[0.06] p-4 space-y-1">
            <p className="font-semibold text-[#F2F4F7]">Signer EVM Morpho (4663)</p>
            <p className={`font-mono font-semibold ${autoSigner?.evmConfigured ? 'text-[#10B981]' : 'text-[#E8CA64]'}`}>
              {autoSigner?.evmConfigured ? 'CONFIGURATO' : 'NON CONFIGURATO (usa firma Phantom EVM)'}
            </p>
            {autoSigner?.evmPublicKey && (
              <p className="font-mono text-[11px] text-[#9BA3B0]">
                Wallet: {fmtAddr(autoSigner.evmPublicKey, 6, 4)} · {autoSigner.evmBalanceEth?.toFixed(6) ?? '—'} ETH
              </p>
            )}
            {autoSigner?.lastAutoFlashTxHash && (
              <p className="text-[11px] text-[#C7CDD8]">Ultimo tx: {fmtAddr(autoSigner.lastAutoFlashTxHash, 6, 4)}</p>
            )}
          </div>
        </div>
      </section>

      {/* Pending Live Signature Queue */}
      <section className="panel-surface rounded-xl p-5 space-y-3">
        <h2 className="font-display text-sm font-bold text-[#F2F4F7]">
          Coda Ordini Live in Attesa di Firma ({awaitingOrders.length})
        </h2>
        {awaitingOrders.length === 0 ? (
          <p className="text-xs text-[#9BA3B0]">
            Nessun ordine live in attesa di firma manuale in questo momento.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {awaitingOrders.map((ord) => (
              <div key={ord.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs min-w-0">
                  <p className="font-semibold text-[#F2F4F7]">
                    {ord.side} {ord.symbol} · {fmtEur(ord.amountEur)}
                    <span className="text-[#7B8494] font-normal ml-2">{fmtDateTime(ord.createdAt)}</span>
                  </p>
                  <p className="text-[#9BA3B0] mt-0.5 truncate">{ord.reason}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onAuthorizeLiveOrder(ord)}
                  disabled={busyAction === ord.id}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors disabled:opacity-50"
                >
                  {busyAction === ord.id ? 'Preparazione…' : 'Firma in Phantom'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
