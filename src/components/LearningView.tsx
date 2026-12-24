import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Brain, Play, Lock } from 'lucide-react';
import { BacktestResult, PersistedSystemState } from '../engine/types';
import { fmtDateTime, fmtEur, fmtPct } from '../utils/format';
import { PortfolioMetrics } from './OverviewView';

interface LearningViewProps {
  state: PersistedSystemState;
  metrics: PortfolioMetrics;
  backtestResult: BacktestResult | null;
  onRunBacktest: (params: {
    stopLossPct: number;
    tp1Pct: number;
    tp2Pct: number;
    tp3Pct: number;
    trailingStopDistancePct: number;
    slippageBps: number;
    feePct: number;
  }) => void;
  onRequestLearningReport: () => void;
  geminiAvailable: boolean;
  busyBacktest: boolean;
  busyAi: boolean;
  aiError: string | null;
}

export function LearningView({
  state,
  metrics,
  backtestResult,
  onRunBacktest,
  onRequestLearningReport,
  geminiAvailable,
  busyBacktest,
  busyAi,
  aiError,
}: LearningViewProps) {
  const [sl, setSl] = useState(state.riskConfig.stopLossPct);
  const [tp1, setTp1] = useState(state.riskConfig.tp1Pct);
  const [tp2, setTp2] = useState(state.riskConfig.tp2Pct);
  const [tp3, setTp3] = useState(state.riskConfig.tp3Pct);
  const [trail, setTrail] = useState(state.riskConfig.trailingStopDistancePct);
  const [slippageBps, setSlippageBps] = useState(state.riskConfig.maxSlippageBps);

  const tradeBars = useMemo(
    () =>
      [...state.closedTrades]
        .slice(0, 20)
        .reverse()
        .map((t, i) => ({
          idx: `${i + 1}. ${t.symbol}`,
          pnl: Number(t.netPnlEur.toFixed(2)),
        })),
    [state.closedTrades]
  );

  return (
    <div className="space-y-5">
      {/* Performance Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="panel-surface rounded-xl p-4">
          <p className="text-xs text-[#9BA3B0]">Profitto 24h</p>
          <p className={`mt-1 font-mono text-xl font-semibold tabular-nums ${metrics.dailyPnlEur >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}`}>
            {fmtEur(metrics.dailyPnlEur, true)}
          </p>
        </div>
        <div className="panel-surface rounded-xl p-4">
          <p className="text-xs text-[#9BA3B0]">Profitto 7 giorni</p>
          <p className={`mt-1 font-mono text-xl font-semibold tabular-nums ${metrics.weeklyPnlEur >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}`}>
            {fmtEur(metrics.weeklyPnlEur, true)}
          </p>
        </div>
        <div className="panel-surface rounded-xl p-4">
          <p className="text-xs text-[#9BA3B0]">Profitto 30 giorni</p>
          <p className={`mt-1 font-mono text-xl font-semibold tabular-nums ${metrics.monthlyPnlEur >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}`}>
            {fmtEur(metrics.monthlyPnlEur, true)}
          </p>
        </div>
        <div className="panel-surface rounded-xl p-4">
          <p className="text-xs text-[#9BA3B0]">Win rate</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#E8CA64]">
            {metrics.winRatePct.toFixed(1)}%
          </p>
        </div>
        <div className="panel-surface rounded-xl p-4 col-span-2 lg:col-span-1">
          <p className="text-xs text-[#9BA3B0]">Drawdown max</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F2F4F7]">
            {metrics.maxDrawdownPct.toFixed(1)}%
          </p>
        </div>
      </section>

      {/* Backtesting & Out-of-Sample Validation */}
      <section className="panel-surface rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F2F4F7]">
              Backtesting e validazione fuori campione (70% / 30%)
            </h2>
            <p className="text-xs text-[#9BA3B0] mt-0.5">
              Testa nuovi livelli di stop loss, take profit e slippage sullo storico reale registrato dopo tutti i costi.
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 text-xs text-[#E8CA64]">
            <Lock className="w-3.5 h-3.5" />
            <span>I modelli non possono modificare i limiti di rischio</span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            ['Stop Loss %', sl, setSl, 3, 50],
            ['TP1 %', tp1, setTp1, 5, 200],
            ['TP2 %', tp2, setTp2, 10, 400],
            ['TP3 %', tp3, setTp3, 20, 1000],
            ['Trailing %', trail, setTrail, 2, 40],
            ['Slippage bps', slippageBps, setSlippageBps, 25, 500],
          ].map(([label, val, setter, min, max]) => (
            <label key={label as string} className="block text-xs">
              <span className="text-[#9BA3B0]">{label as string}</span>
              <input
                type="number"
                value={val as number}
                min={min as number}
                max={max as number}
                onChange={(e) => (setter as (n: number) => void)(Number(e.target.value))}
                className="mt-1 w-full bg-[#13171F] border border-white/[0.12] rounded-lg px-2.5 py-2 font-mono text-xs tabular-nums text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
              />
            </label>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            onClick={() =>
              onRunBacktest({
                stopLossPct: sl,
                tp1Pct: tp1,
                tp2Pct: tp2,
                tp3Pct: tp3,
                trailingStopDistancePct: trail,
                slippageBps,
                feePct: state.riskConfig.dexFeePct,
              })
            }
            disabled={busyBacktest}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {busyBacktest ? 'Calcolo…' : 'Esegui backtest'}
          </button>

          {backtestResult && (
            <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
              <span className="text-[#9BA3B0]">
                PnL simulato: <strong className={backtestResult.netPnlEur >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}>{fmtEur(backtestResult.netPnlEur, true)}</strong>
              </span>
              <span className="text-[#9BA3B0]">
                OOS PnL: <strong className={backtestResult.outOfSampleNetPnlEur >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}>{fmtEur(backtestResult.outOfSampleNetPnlEur, true)}</strong>
              </span>
              <span className="text-[#9BA3B0]">
                Profit Factor: <strong className="text-[#E8CA64]">{backtestResult.profitFactor.toFixed(2)}</strong>
              </span>
              <span className="text-[#9BA3B0]">
                Aspettativa/trade: <strong className="text-[#F2F4F7]">{fmtEur(backtestResult.expectancyEur, true)}</strong>
              </span>
            </div>
          )}
        </div>

        {backtestResult && (
          <div className="pt-3 border-t border-white/[0.06] space-y-3">
            <div className="h-[190px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={backtestResult.equityCurve} margin={{ top: 8, right: 10, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: '#7B8494', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#7B8494', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => `€${v}`} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#12161E',
                      borderColor: 'rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#F2F4F7',
                    }}
                    formatter={(v) => [fmtEur(Number(v)), 'Equity Backtest']}
                  />
                  <Line type="monotone" dataKey="equityEur" stroke="#D4AF37" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="text-xs text-[#7B8494]">{backtestResult.caveat}</p>
          </div>
        )}
      </section>

      {/* PnL Distribution & Gemini Learning Review */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="panel-surface rounded-xl p-5 lg:col-span-7">
          <h3 className="font-display text-sm font-semibold text-[#F2F4F7] mb-3">
            Distribuzione PnL netto per operazione (€)
          </h3>
          {tradeBars.length === 0 ? (
            <p className="text-xs text-[#7B8494] py-12 text-center">
              Chiudi almeno una posizione in Paper o Live per visualizzare la distribuzione dei rendimenti netti.
            </p>
          ) : (
            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={tradeBars} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="idx" tick={{ fill: '#7B8494', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#7B8494', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => `€${v}`} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#12161E',
                      borderColor: 'rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#F2F4F7',
                    }}
                    formatter={(v) => [fmtEur(Number(v), true), 'PnL Netto']}
                  />
                  <Bar dataKey="pnl" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                    {tradeBars.map((b, i) => (
                      <Cell key={i} fill={b.pnl >= 0 ? '#10B981' : '#EF4444'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="panel-surface rounded-xl p-5 lg:col-span-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#F2F4F7] inline-flex items-center gap-1.5">
                  <Brain className="w-4 h-4 text-[#E8CA64]" />
                  Revisione post-trade AI
                </h3>
                <p className="text-xs text-[#9BA3B0]">Suggerimenti read-only sulle operazioni chiuse</p>
              </div>
              <button
                onClick={onRequestLearningReport}
                disabled={busyAi || !geminiAvailable || state.closedTrades.length === 0}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#13171F] border border-[#D4AF37]/40 text-[#E8CA64] hover:bg-[#D4AF37]/10 transition-colors disabled:opacity-40 whitespace-nowrap"
              >
                {busyAi ? 'Analisi…' : 'Genera report'}
              </button>
            </div>

            {aiError && (
              <p className="text-xs text-[#F87171] border border-[#EF4444]/30 bg-[#EF4444]/10 rounded-lg p-3">{aiError}</p>
            )}

            {state.learningReport ? (
              <div className="space-y-2.5 text-xs">
                <p className="text-[#E5E7EB] leading-relaxed">{state.learningReport.summary}</p>
                <ul className="space-y-1.5 text-[#C7CDD8]">
                  {state.learningReport.actions.map((a, i) => (
                    <li key={i}>· {a}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-xs text-[#7B8494] py-4">
                Ogni trade chiuso registra indicatori di ingresso, gruppi approvanti, fee, slippage, durata e risultato netto per alimentare questo report.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Full Learning Journal Table */}
      <section className="panel-surface rounded-xl p-5">
        <h3 className="font-display text-sm font-semibold text-[#F2F4F7] mb-3">
          Registro di apprendimento ({state.closedTrades.length} operazioni)
        </h3>
        {state.closedTrades.length === 0 ? (
          <p className="text-xs text-[#7B8494] py-6">Ancora nessun trade registrato nel diario.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[780px]">
              <thead>
                <tr className="border-b border-white/[0.08] text-[#7B8494] font-medium">
                  <th className="py-2 pr-2">Token</th>
                  <th className="py-2 px-2">Chiuso il</th>
                  <th className="py-2 px-2 text-right">Durata</th>
                  <th className="py-2 px-2 text-right">Sic. / Opp.</th>
                  <th className="py-2 px-2 text-right">Slippage</th>
                  <th className="py-2 px-2 text-right">Fee</th>
                  <th className="py-2 px-2 text-right">PnL Netto</th>
                  <th className="py-2 pl-2">Motivo acquisto / uscita</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {state.closedTrades.map((t) => (
                  <tr key={t.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-2 font-medium text-[#F2F4F7]">{t.symbol}</td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-[#9BA3B0] whitespace-nowrap">{fmtDateTime(t.closedAt)}</td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-right text-[#9BA3B0]">{t.durationMinutes.toFixed(1)}m</td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-right text-[#F2F4F7]">{t.safetyScoreAtEntry}/{t.opportunityScoreAtEntry}</td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-right text-[#9BA3B0]">{(t.entrySlippagePct + t.exitSlippagePct).toFixed(2)}%</td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-right text-[#9BA3B0]">{fmtEur(t.totalFeesEur)}</td>
                    <td className={`py-2.5 px-2 font-mono tabular-nums text-right font-medium ${t.netPnlEur >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}`}>
                      {fmtEur(t.netPnlEur, true)} ({fmtPct(t.netPnlPct)})
                    </td>
                    <td className="py-2.5 pl-2 text-[#9BA3B0] max-w-[260px]">
                      <p className="truncate text-[#C7CDD8]">{t.exitReason}</p>
                      <p className="truncate text-[11px] text-[#7B8494]">In: {t.buyReasons.slice(0, 2).join(', ') || 'Manuale'}</p>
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
