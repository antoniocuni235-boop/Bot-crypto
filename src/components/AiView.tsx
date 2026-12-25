import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Cell,
} from 'recharts';
import { Brain, Info, RefreshCw } from 'lucide-react';
import { ANALYZER_GROUPS } from '../engine/analyzers';
import { AiCouncilReport, AnalyzerGroupId, EvaluatedToken, GeminiInsight } from '../engine/types';
import { AiCouncilSection } from './AiCouncilSection';
import { Quantum1000Panel } from './Quantum1000Panel';

interface AiViewProps {
  tokens: EvaluatedToken[];
  selectedMint: string | null;
  detailToken: EvaluatedToken | null;
  loadingDetail: boolean;
  onSelectMint: (mint: string) => void;
  aiInsights: Record<string, GeminiInsight>;
  aiCouncil: AiCouncilReport | null | undefined;
  onStudyCouncil: () => void;
  studyingCouncil: boolean;
  geminiAvailable: boolean;
  onRequestGemini: (mint: string) => void;
  geminiBusy: boolean;
  geminiError: string | null;
}

export function AiView({
  tokens,
  selectedMint,
  detailToken,
  loadingDetail,
  onSelectMint,
  aiInsights,
  aiCouncil,
  onStudyCouncil,
  studyingCouncil,
  geminiAvailable,
  onRequestGemini,
  geminiBusy,
  geminiError,
}: AiViewProps) {
  const [groupFilter, setGroupFilter] = useState<'ALL' | AnalyzerGroupId>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PASS' | 'WARN' | 'FAIL' | 'UNAVAILABLE'>('ALL');

  const summaryToken =
    tokens.find((t) => t.token.address === selectedMint) ?? tokens[0] ?? null;

  const current =
    detailToken && summaryToken && detailToken.token.address === summaryToken.token.address
      ? detailToken
      : summaryToken;

  const visibleAnalyzers = useMemo(() => {
    if (!current) return [];
    return current.analyzers.filter((a) => {
      if (groupFilter !== 'ALL' && a.group !== groupFilter) return false;
      if (statusFilter !== 'ALL' && a.status !== statusFilter) return false;
      return true;
    });
  }, [current, groupFilter, statusFilter]);

  const insight = current ? aiInsights[current.token.address] : undefined;

  return (
    <div className="space-y-5">
      {/* Real 1,000-Signal Quantitative AI Ensemble */}
      <Quantum1000Panel report={aiCouncil?.quantum1000Summary} />

      {/* Multi-Agent AI Research Council */}
      <AiCouncilSection
        council={aiCouncil}
        onStudyNow={onStudyCouncil}
        onInspectToken={onSelectMint}
        busy={studyingCouncil}
      />

      {/* Honest Architecture Notice */}
      <div className="panel-surface gold-hairline rounded-xl p-4 flex items-start gap-3">
        <Info className="w-4 h-4 text-[#E8CA64] shrink-0 mt-0.5" />
        <div className="text-xs text-[#C7CDD8] leading-relaxed">
          <strong className="text-[#F2F4F7]">Architettura trasparente: 1.000 IA quantitative + 12 strategist + 100 controlli/token:</strong>{' '}
          ogni ciclo calcola <strong>1.000 segnali deterministici reali</strong> divisi in 10 divisioni istituzionali (Liquidità, Momentum, Flusso Ordini, Whale, Anti-Rug, Microstruttura Jupiter, Volatilità, Edge Storico, Morpho 0-Fee e Rischio) su dati live verificabili. Quando disponibile, Gemini AI elabora la sintesi strategica senza poter disattivare gli stop di sicurezza.
        </div>
      </div>

      {/* Token Selector & Gemini Verdict */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <section className="panel-surface rounded-xl p-5 lg:col-span-7 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F2F4F7]">
                Punteggio per dominio (12 gruppi)
              </h2>
              <p className="text-xs text-[#9BA3B0]">
                {current ? `${current.token.symbol} · Sicurezza ${current.safetyScore}/100 · Opportunità ${current.opportunityScore}/100` : 'Nessun token selezionato'}
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-[#9BA3B0]">
              <span>Token:</span>
              <select
                value={current?.token.address ?? ''}
                onChange={(e) => onSelectMint(e.target.value)}
                aria-label="Seleziona token da analizzare"
                className="bg-[#13171F] border border-white/[0.12] rounded-lg px-3 py-1.5 text-xs text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
              >
                {tokens.map((t) => (
                  <option key={t.token.address} value={t.token.address}>
                    {t.token.symbol} — {t.verdict} ({t.compositeScore})
                  </option>
                ))}
              </select>
            </label>
          </div>

          {current ? (
            <div className="h-[360px] w-full flex-1">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={current.groupSummaries}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 4, bottom: 4 }}
                >
                  <XAxis type="number" domain={[0, 100]} tick={{ fill: '#7B8494', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={168}
                    interval={0}
                    tickFormatter={(v: string) =>
                      v.replace(' Intelligence', '').replace(' Detection', '')
                    }
                    tick={{ fill: '#C7CDD8', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#12161E',
                      borderColor: 'rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#F2F4F7',
                    }}
                    formatter={(val) => [`${val}/100`, 'Punteggio']}
                  />
                  <Bar dataKey="averageScore" radius={[0, 4, 4, 0]} barSize={15} isAnimationActive={false}>
                    {current.groupSummaries.map((g) => (
                      <Cell
                        key={g.group}
                        fill={g.criticalFailed || g.averageScore < 45 ? '#EF4444' : g.averageScore >= 70 ? '#10B981' : '#D4AF37'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-xs text-[#7B8494] py-12 text-center">Attesa scansione token…</p>
          )}
        </section>

        {/* Gemini Qualitative Synthesis */}
        <section className="panel-surface rounded-xl p-5 lg:col-span-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F2F4F7] inline-flex items-center gap-2">
                  <Brain className="w-4 h-4 text-[#E8CA64]" />
                  Sintesi qualitativa AI
                </h2>
                <p className="text-xs text-[#9BA3B0]">
                  {geminiAvailable ? 'Revisione server-side Gemini sui dati reali del token' : 'Motore qualitativo non configurato sul server'}
                </p>
              </div>
              {current && (
                <button
                  onClick={() => onRequestGemini(current.token.address)}
                  disabled={geminiBusy || !geminiAvailable}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3 h-3 ${geminiBusy ? 'animate-spin' : ''}`} />
                  {geminiBusy ? 'Analisi…' : 'Analizza'}
                </button>
              )}
            </div>

            {geminiError && (
              <p className="text-xs text-[#F87171] border border-[#EF4444]/30 bg-[#EF4444]/10 rounded-lg p-3">
                {geminiError}
              </p>
            )}

            {insight ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
                  <span className="text-[#9BA3B0]">Raccomandazione prudenziale</span>
                  <span
                    className={`font-semibold ${
                      insight.recommendation === 'PROCEDERE_CAUTELA'
                        ? 'text-[#10B981]'
                        : insight.recommendation === 'EVITARE'
                        ? 'text-[#EF4444]'
                        : 'text-[#E8CA64]'
                    }`}
                  >
                    {insight.recommendation.replace('_', ' ')}
                  </span>
                </div>
                <p className="text-[#E5E7EB] leading-relaxed">{insight.summary}</p>
                {insight.strengths.length > 0 && (
                  <div>
                    <p className="text-[#10B981] font-medium mb-1">Punti a favore</p>
                    <ul className="space-y-1 text-[#C7CDD8]">
                      {insight.strengths.map((s, i) => <li key={i}>· {s}</li>)}
                    </ul>
                  </div>
                )}
                {insight.risks.length > 0 && (
                  <div>
                    <p className="text-[#EF4444] font-medium mb-1">Rischi principali</p>
                    <ul className="space-y-1 text-[#C7CDD8]">
                      {insight.risks.map((r, i) => <li key={i}>· {r}</li>)}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-8 text-xs text-[#7B8494]">
                {current
                  ? `Premi "Analizza" per generare una sintesi qualitativa su ${current.token.symbol} basata sull’esito dei 100 analizzatori quantitativi.`
                  : 'Seleziona un token dallo scanner.'}
              </div>
            )}
          </div>

          {current && current.buyReasons.length > 0 && (
            <div className="pt-3 border-t border-white/[0.06] text-xs">
              <p className="text-[#7B8494] mb-1">Domini favorevoli rilevati</p>
              <p className="text-[#10B981]">{current.buyReasons.join(' · ')}</p>
            </div>
          )}
        </section>
      </div>

      {/* Full 100-Analyzer Matrix */}
      <section className="panel-surface rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F2F4F7]">
              Registro completo dei 100 analizzatori ({visibleAnalyzers.length})
            </h2>
            <p className="text-xs text-[#9BA3B0]">
              Formula, soglia, valore misurato, fonte dati e stato verificabile per ciascun controllo
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value as 'ALL' | AnalyzerGroupId)}
              aria-label="Filtra per gruppo di analizzatori"
              className="bg-[#13171F] border border-white/[0.12] rounded-lg px-2.5 py-1.5 text-xs text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
            >
              <option value="ALL">Tutti i 12 gruppi</option>
              {ANALYZER_GROUPS.map((g) => (
                <option key={g.id} value={g.id}>{g.label}</option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              aria-label="Filtra per stato analizzatore"
              className="bg-[#13171F] border border-white/[0.12] rounded-lg px-2.5 py-1.5 text-xs text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
            >
              <option value="ALL">Tutti gli stati</option>
              <option value="PASS">PASS</option>
              <option value="WARN">WARN</option>
              <option value="FAIL">FAIL</option>
              <option value="UNAVAILABLE">N/D (non verificato)</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
          <table className="w-full text-left text-xs min-w-[780px]">
            <thead className="sticky top-0 bg-[#0D1015] z-10">
              <tr className="border-b border-white/[0.08] text-[#7B8494] font-medium">
                <th className="py-2 pr-2">ID</th>
                <th className="py-2 px-2">Analizzatore</th>
                <th className="py-2 px-2">Gruppo</th>
                <th className="py-2 px-2">Fonte</th>
                <th className="py-2 px-2 text-right">Valore</th>
                <th className="py-2 px-2 text-right">Soglia</th>
                <th className="py-2 px-2 text-right">Score</th>
                <th className="py-2 pl-2">Esito</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {loadingDetail && visibleAnalyzers.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-[#7B8494]">
                    Caricamento dei 100 analizzatori verificabili…
                  </td>
                </tr>
              )}
              {visibleAnalyzers.map((a) => (
                <tr key={a.id} className="hover:bg-white/[0.02]">
                  <td className="py-2.5 pr-2 font-mono text-[11px] text-[#7B8494] whitespace-nowrap">
                    {a.id}
                  </td>
                  <td className="py-2.5 px-2">
                    <p className="font-medium text-[#F2F4F7]">{a.name}</p>
                    <p className="text-[11px] text-[#7B8494]">{a.explanation}</p>
                  </td>
                  <td className="py-2.5 px-2 text-[#9BA3B0] whitespace-nowrap">{a.groupLabel}</td>
                  <td className="py-2.5 px-2 font-mono text-[11px] text-[#7B8494] whitespace-nowrap">
                    {a.dataSource}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#F2F4F7] whitespace-nowrap">
                    {a.valueLabel}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#7B8494] whitespace-nowrap">
                    {a.thresholdLabel}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums font-medium text-[#F2F4F7]">
                    {a.status === 'UNAVAILABLE' ? '—' : a.score}
                  </td>
                  <td className="py-2.5 pl-2 font-medium whitespace-nowrap">
                    {a.status === 'PASS' && <span className="text-[#10B981]">PASS</span>}
                    {a.status === 'WARN' && <span className="text-[#E8CA64]">WARN</span>}
                    {a.status === 'FAIL' && <span className="text-[#EF4444]">FAIL</span>}
                    {a.status === 'UNAVAILABLE' && <span className="text-[#7B8494]">N/D</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
