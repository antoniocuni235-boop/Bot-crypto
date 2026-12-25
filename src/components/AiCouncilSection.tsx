import { Brain, RefreshCw, Sparkles, Target, TrendingUp } from 'lucide-react';
import { AiCouncilReport } from '../engine/types';
import { fmtAgo, fmtEur } from '../utils/format';

interface AiCouncilSectionProps {
  council: AiCouncilReport | null | undefined;
  onStudyNow: () => void;
  onInspectToken?: (mint: string) => void;
  busy?: boolean;
  compact?: boolean;
}

export function AiCouncilSection({
  council,
  onStudyNow,
  onInspectToken,
  busy = false,
  compact = false,
}: AiCouncilSectionProps) {
  if (!council) {
    return (
      <section className="panel-surface rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-[#F2F4F7] inline-flex items-center gap-2">
            <Brain className="w-4 h-4 text-[#E8CA64]" />
            Team Multi-IA di Ricerca & Profitto
          </h2>
          <p className="text-xs text-[#9BA3B0]">
            12 agenti IA specializzati + 100 analizzatori quantitativi in avvio sul mercato Solana e Robinhood Chain live.
          </p>
        </div>
        <button
          type="button"
          onClick={onStudyNow}
          disabled={busy}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
          {busy ? 'Studio in corso…' : 'Avvia studio IA'}
        </button>
      </section>
    );
  }

  const regimeColor =
    council.marketRegime === 'FAVOREVOLE'
      ? 'text-[#10B981]'
      : council.marketRegime === 'SELETTIVO'
      ? 'text-[#E8CA64]'
      : 'text-[#F87171]';

  return (
    <section className="panel-surface gold-hairline rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-semibold text-[#F2F4F7] inline-flex items-center gap-2">
              <Brain className="w-4 h-4 text-[#E8CA64]" />
              Team Multi-IA al lavoro ({council.agents.length} IA · {council.analyzersPerToken} controlli/token)
            </h2>
            <span className={`font-mono text-[11px] font-semibold ${regimeColor}`}>
              · Regime {council.marketRegime}
            </span>
          </div>
          <p className="text-xs text-[#9BA3B0] mt-0.5">
            Studiano in continuo pool live, flussi acquirenti, spread Jupiter e storico chiusure · Aggiornato {fmtAgo(council.generatedAt)}
          </p>
        </div>

        <button
          type="button"
          onClick={onStudyNow}
          disabled={busy}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
          {busy ? 'Studio multi-IA…' : 'Fai studiare tutte le IA'}
        </button>
      </div>

      {/* Top Setup + Learned Profit Pattern */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="rounded-lg bg-[#0A0D12] border border-white/[0.07] p-3.5 lg:col-span-5 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-[#E8CA64] font-medium inline-flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5" />
              Migliore opportunità trovata dalle IA
            </span>
            {council.topSetup && (
              <span className="font-mono text-[11px] text-[#10B981]">
                Sic. {council.topSetup.safetyScore} · Opp. {council.topSetup.opportunityScore}
              </span>
            )}
          </div>
          {council.topSetup ? (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <p className="font-display text-base font-bold text-[#F2F4F7]">
                  {council.topSetup.symbol}
                </p>
                <span className="font-mono text-xs text-[#9BA3B0]">
                  Taglia sicura {fmtEur(council.topSetup.suggestedOrderEur)}
                </span>
              </div>
              <p className="text-xs text-[#C7CDD8] line-clamp-2">{council.topSetup.reason}</p>
              {onInspectToken && (
                <button
                  type="button"
                  onClick={() => onInspectToken(council.topSetup!.address)}
                  className="self-start text-xs font-medium text-[#E8CA64] hover:underline"
                >
                  Apri analisi 100 controlli →
                </button>
              )}
            </>
          ) : (
            <p className="text-xs text-[#7B8494] py-2">
              Nessun token supera ancora tutte le soglie di sicurezza in questo ciclo: le IA restano in difesa.
            </p>
          )}
        </div>

        <div className="rounded-lg bg-[#0A0D12] border border-white/[0.07] p-3.5 lg:col-span-7 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-[#10B981] font-medium inline-flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5" />
              Strategie di profitto studiate dal team IA
            </span>
            {council.geminiPlaybook && (
              <span className="text-[11px] text-[#9BA3B0] inline-flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-[#E8CA64]" />
                Gemini Stratega attivo
              </span>
            )}
          </div>
          <p className="text-xs text-[#E5E7EB]">
            {council.geminiPlaybook ? council.geminiPlaybook.summary : council.learnedPattern}
          </p>
          <ul className="space-y-1 text-xs text-[#9BA3B0]">
            {(compact ? council.profitIdeas.slice(0, 2) : council.profitIdeas).map((idea, idx) => (
              <li key={idx} className="leading-snug">
                · {idea}
              </li>
            ))}
          </ul>
          {council.geminiPlaybook?.caution && (
            <p className="text-[11px] text-[#E8CA64]/90 pt-1 border-t border-white/[0.06]">
              Cautela: {council.geminiPlaybook.caution}
            </p>
          )}
        </div>
      </div>

      {/* Individual Specialized AI Agents Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
        {council.agents.map((ag) => (
          <article
            key={ag.id}
            className={`rounded-lg bg-[#0B0E14] border p-3.5 flex flex-col justify-between gap-2 ${
              ag.vetoActive ? 'border-[#EF4444]/60' : 'border-white/[0.07]'
            }`}
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#F2F4F7]">{ag.name}</h3>
                <span
                  className={`font-mono text-[10px] font-semibold shrink-0 ${
                    ag.status === 'VETO_ATTIVO'
                      ? 'text-[#F87171]'
                      : ag.status === 'ATTIVO'
                      ? 'text-[#10B981]'
                      : ag.status === 'IN_STUDIO'
                      ? 'text-[#E8CA64]'
                      : 'text-[#7B8494]'
                  }`}
                >
                  {ag.status === 'VETO_ATTIVO'
                    ? 'VETO ATTIVO'
                    : ag.status === 'ATTIVO'
                    ? `${ag.confidence}%`
                    : ag.status.replace('_', ' ')}
                </span>
              </div>
              <p className="text-[11px] text-[#7B8494] mt-0.5">
                {ag.division ? `${ag.division} · ` : ''}
                {ag.role}
              </p>
              <p className="text-xs text-[#D1D5DB] mt-2 leading-relaxed">{ag.finding}</p>
            </div>
            <div className="space-y-1 pt-2 border-t border-white/[0.05]">
              {!compact && (
                <p className="text-[11px] text-[#E8CA64]/90 leading-relaxed">
                  Edge: {ag.profitIdea}
                </p>
              )}
              {ag.lastCheckNote && (
                <p className="font-mono text-[10px] text-[#7B8494]">
                  {ag.lastCheckNote}
                  {ag.canVeto ? ' · Diritto di veto' : ''}
                </p>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
