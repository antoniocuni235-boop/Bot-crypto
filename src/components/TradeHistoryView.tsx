import { PersistedSystemState } from '../engine/types';
import { fmtAddr, fmtDateTime, fmtEur, fmtPct, fmtPriceUsd } from '../utils/format';
import { ArrowUpRight } from 'lucide-react';

interface TradeHistoryViewProps {
  state: PersistedSystemState;
  onManualSell: (positionId: string, fraction: number) => void;
  busyAction: string | null;
}

export function TradeHistoryView({ state, onManualSell, busyAction }: TradeHistoryViewProps) {
  return (
    <div className="space-y-5">
      <div className="border-b border-white/[0.07] pb-4">
        <p className="text-xs text-[#E8CA64] font-medium">Posizioni aperte & storico chiusure verificato</p>
        <h1 className="font-display text-2xl font-bold text-[#F2F4F7] mt-0.5">
          Trade History
        </h1>
      </div>

      {/* Open Positions */}
      <section className="panel-surface rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
          <h2 className="font-display text-sm font-bold text-[#F2F4F7]">
            Posizioni aperte ({state.positions.length} / {state.riskConfig.maxOpenPositions})
          </h2>
        </div>
        {state.positions.length === 0 ? (
          <p className="p-6 text-xs text-[#9BA3B0]">Nessuna posizione aperta in questo momento.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[740px]">
              <thead className="bg-[#080A0E] border-b border-white/[0.07] text-[#7B8494]">
                <tr>
                  <th className="py-2.5 px-4">Token</th>
                  <th className="py-2.5 px-3 text-right">Ingresso</th>
                  <th className="py-2.5 px-3 text-right">Attuale</th>
                  <th className="py-2.5 px-3 text-right">Investito</th>
                  <th className="py-2.5 px-3 text-right">PnL Netto</th>
                  <th className="py-2.5 px-4 text-right">Azioni</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04] tabular-nums">
                {state.positions.map((pos) => (
                  <tr key={pos.id} className="hover:bg-white/[0.015]">
                    <td className="py-2.5 px-4">
                      <p className="font-semibold text-[#F2F4F7]">
                        {pos.symbol} <span className="text-[10px] font-mono text-[#7B8494]">· {pos.mode === 'paper' ? 'PAPER' : 'LIVE'}</span>
                      </p>
                      <p className="text-[10px] text-[#9BA3B0]">{pos.dexId} · Sic. {pos.safetyScoreAtEntry}/100</p>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-[#C7CDD8]">{fmtPriceUsd(pos.entryPriceUsd)}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-[#F2F4F7]">{fmtPriceUsd(pos.currentPriceUsd)}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-[#C7CDD8]">{fmtEur(pos.remainingCostBasisEur)}</td>
                    <td className={`py-2.5 px-3 text-right font-mono font-semibold ${pos.unrealizedPnlEur >= 0 ? 'text-[#10B981]' : 'text-[#F87171]'}`}>
                      {fmtEur(pos.unrealizedPnlEur, true)} ({fmtPct(pos.unrealizedPnlPct)})
                    </td>
                    <td className="py-2.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onManualSell(pos.id, 0.5)}
                        disabled={busyAction === pos.id}
                        className="px-2.5 py-1 rounded-md border border-white/[0.15] text-[11px] text-[#E5E7EB] hover:border-[#D4AF37]"
                      >
                        50%
                      </button>
                      <button
                        type="button"
                        onClick={() => onManualSell(pos.id, 1)}
                        disabled={busyAction === pos.id}
                        className="px-2.5 py-1 rounded-md border border-[#EF4444]/40 text-[11px] text-[#FCA5A5] hover:bg-[#EF4444]/20"
                      >
                        Chiudi
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Closed Trades */}
      <section className="panel-surface rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.08]">
          <h2 className="font-display text-sm font-bold text-[#F2F4F7]">
            Operazioni concluse ({state.closedTrades.length})
          </h2>
        </div>
        {state.closedTrades.length === 0 ? (
          <p className="p-6 text-xs text-[#9BA3B0]">Nessuna operazione chiusa nello storico.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[780px]">
              <thead className="bg-[#080A0E] border-b border-white/[0.07] text-[#7B8494]">
                <tr>
                  <th className="py-2.5 px-4">Token / Modalità</th>
                  <th className="py-2.5 px-3">Chiusura</th>
                  <th className="py-2.5 px-3 text-right">Fee</th>
                  <th className="py-2.5 px-3 text-right">PnL Netto</th>
                  <th className="py-2.5 px-3">Motivo</th>
                  <th className="py-2.5 px-4 text-right">Tx</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04] tabular-nums">
                {state.closedTrades.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.015]">
                    <td className="py-2.5 px-4">
                      <span className="font-semibold text-[#F2F4F7]">{t.symbol}</span>
                      <span className="text-[10px] font-mono text-[#7B8494] ml-1.5">{t.mode === 'paper' ? 'PAPER' : 'LIVE'}</span>
                    </td>
                    <td className="py-2.5 px-3 text-[#9BA3B0]">{fmtDateTime(t.closedAt)}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-[#9BA3B0]">{fmtEur(t.totalFeesEur)}</td>
                    <td className={`py-2.5 px-3 text-right font-mono font-semibold ${t.netPnlEur >= 0 ? 'text-[#10B981]' : 'text-[#F87171]'}`}>
                      {fmtEur(t.netPnlEur, true)} ({fmtPct(t.netPnlPct)})
                    </td>
                    <td className="py-2.5 px-3 text-[#C7CDD8] max-w-[260px] truncate">{t.exitReason}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-[11px]">
                      {t.txSignature ? (
                        <a
                          href={`https://solscan.io/tx/${t.txSignature}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#E8CA64] hover:underline"
                        >
                          {fmtAddr(t.txSignature, 4, 4)} <ArrowUpRight className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-[#7B8494]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
