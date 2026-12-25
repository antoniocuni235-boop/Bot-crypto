import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Filter, RefreshCw, ShieldAlert, TrendingUp } from 'lucide-react';
import {
  MorphoTierCheck,
  MultiplierCategory,
  OpportunityVerificationStatus,
  ProfitOpportunity,
} from '../engine/types';
import { fmtEur, fmtPriceUsd } from '../utils/format';

interface UltimateOpportunitiesViewProps {
  onOpenOwner: () => void;
  onOpenScanner: () => void;
  onInspectToken?: (mint: string) => void;
}

const MULTIPLIERS: Array<{ id: MultiplierCategory | ''; label: string }> = [
  { id: '', label: 'Tutti' },
  { id: 'x2', label: '×2' },
  { id: 'x5', label: '×5' },
  { id: 'x10', label: '×10' },
  { id: 'x20', label: '×20' },
  { id: 'x50', label: '×50' },
  { id: 'x100', label: '×100' },
  { id: 'x500', label: '×500' },
];

const STATUS_META: Record<OpportunityVerificationStatus, { label: string; color: string }> = {
  EXECUTED: { label: 'Eseguita e confermata', color: 'text-[#10B981]' },
  VERIFIED: { label: 'Opportunità verificata', color: 'text-[#E8CA64]' },
  RISKY: { label: 'Interessante ma rischiosa', color: 'text-[#F59E0B]' },
  UNPROFITABLE: { label: 'Non redditizia', color: 'text-[#9BA3B0]' },
  IMPOSSIBLE: { label: 'Impossibile da eseguire', color: 'text-[#F87171]' },
};

const ENGINE_LABEL: Record<ProfitOpportunity['engineType'], string> = {
  DEX_ARB: 'Arbitraggio DEX',
  FLASH_LOAN: 'Flash Loan Morpho',
  DEFI_INEFFICIENCY: 'Inefficienza DeFi',
  SOLANA_SPOT: 'Solana Spot',
  MULTI_HOP: 'Multi-Hop Routing',
};

export function UltimateOpportunitiesView({
  onOpenOwner,
  onOpenScanner,
}: UltimateOpportunitiesViewProps) {
  const [opportunities, setOpportunities] = useState<ProfitOpportunity[]>([]);
  const [morphoTiers, setMorphoTiers] = useState<MorphoTierCheck[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [multFilter, setMultFilter] = useState<MultiplierCategory | ''>('');
  const [statusFilter, setStatusFilter] = useState<OpportunityVerificationStatus | ''>('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/opportunities');
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore caricamento opportunità');
      setOpportunities(data.opportunities ?? []);
      setMorphoTiers(data.morphoTiers ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore rete');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
    const id = setInterval(() => void loadData(), 20_000);
    return () => clearInterval(id);
  }, [loadData]);

  const filtered = useMemo(() => {
    return opportunities.filter((o) => {
      if (multFilter && o.multiplierCategory !== multFilter) return false;
      if (statusFilter && o.status !== statusFilter) return false;
      return true;
    });
  }, [opportunities, multFilter, statusFilter]);

  const counts = useMemo(() => {
    const map = { EXECUTED: 0, VERIFIED: 0, RISKY: 0, UNPROFITABLE: 0, IMPOSSIBLE: 0 };
    for (const o of opportunities) map[o.status] += 1;
    return map;
  }, [opportunities]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-4">
        <div>
          <p className="text-xs text-[#E8CA64] font-medium">Motore multi-strategia su dati reali</p>
          <h1 className="font-display text-2xl font-bold text-[#F2F4F7] mt-0.5">
            Ultimate Profit Opportunity Engine
          </h1>
          <p className="text-xs text-[#9BA3B0] mt-1 max-w-2xl">
            Classificazione trasparente di opportunità DEX, Flash Loan Morpho, DeFi e Solana Spot. I moltiplicatori sono scenari stimati, mai guadagni certi o profitti realizzati.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-[#D4AF37]/40 text-[#E8CA64] hover:bg-[#D4AF37]/10 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Aggiorna
          </button>
          <button
            type="button"
            onClick={onOpenOwner}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors"
          >
            Apri Morpho Flash
          </button>
        </div>
      </div>

      {/* Summary Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {(Object.keys(STATUS_META) as OpportunityVerificationStatus[]).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setStatusFilter((prev) => (prev === k ? '' : k))}
            className={`text-left rounded-xl p-3.5 border transition-colors ${
              statusFilter === k
                ? 'bg-[#141821] border-[#D4AF37]/60'
                : 'bg-[#0C0F14] border-white/[0.07] hover:border-white/[0.15]'
            }`}
          >
            <p className="text-[11px] text-[#9BA3B0] truncate">{STATUS_META[k].label}</p>
            <p className={`font-mono text-xl font-bold tabular-nums mt-1 ${STATUS_META[k].color}`}>
              {counts[k]}
            </p>
          </button>
        ))}
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-[#0C0F14] border border-white/[0.08]" role="group" aria-label="Filtro moltiplicatore">
          <span className="px-2 text-[11px] text-[#7B8494] inline-flex items-center gap-1">
            <Filter className="w-3 h-3" /> Categoria:
          </span>
          {MULTIPLIERS.map((m) => (
            <button
              key={m.id || 'all'}
              type="button"
              onClick={() => setMultFilter(m.id)}
              className={`px-2.5 py-1 rounded-md text-xs font-mono font-medium transition-colors whitespace-nowrap ${
                multFilter === m.id
                  ? 'bg-[#D4AF37] text-[#07080A]'
                  : 'text-[#9BA3B0] hover:text-[#F2F4F7]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <p className="text-xs text-[#7B8494] font-mono tabular-nums">
          {filtered.length} / {opportunities.length} opportunità mostrate
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 p-4 text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      {/* Opportunity Rows with full 16-field expandable matrix */}
      {loading && opportunities.length === 0 ? (
        <div className="panel-surface rounded-xl p-8 text-center text-xs text-[#9BA3B0]">
          Scansione multi-chain delle opportunità in corso…
        </div>
      ) : filtered.length === 0 ? (
        <div className="panel-surface rounded-xl p-8 text-center space-y-2">
          <p className="text-sm font-semibold text-[#F2F4F7]">Nessuna opportunità in questo filtro</p>
          <p className="text-xs text-[#9BA3B0]">
            Il motore non inventa setup. Rimuovi i filtri o avvia una scansione live.
          </p>
          <button
            type="button"
            onClick={() => {
              setMultFilter('');
              setStatusFilter('');
              onOpenScanner();
            }}
            className="mt-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A]"
          >
            Vai allo Scanner Live
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((opp) => {
            const isOpen = expandedId === opp.id;
            const stMeta = STATUS_META[opp.status];
            return (
              <article
                key={opp.id}
                className="rounded-xl bg-[#0C0F14] border border-white/[0.08] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isOpen ? null : opp.id)}
                  className="w-full text-left p-4 hover:bg-white/[0.015] transition-colors"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-display text-base font-bold text-[#F2F4F7]">
                          {opp.symbol}
                        </span>
                        <span className="text-[#7B8494]">·</span>
                        <span className="text-[#9BA3B0]">{ENGINE_LABEL[opp.engineType]}</span>
                        <span className="text-[#7B8494]">·</span>
                        <span className="text-[#9BA3B0]">{opp.network}</span>
                        <span className="text-[#7B8494]">·</span>
                        <span className={`font-semibold ${stMeta.color}`}>{stMeta.label}</span>
                      </div>
                      <p className="text-xs text-[#C7CDD8] line-clamp-1">{opp.pairLabel} — {opp.reason}</p>
                    </div>

                    <div className="flex items-center gap-5 shrink-0 tabular-nums">
                      <div className="text-right">
                        <p className="text-[10px] text-[#7B8494]">Scenario</p>
                        <p className="font-mono text-sm font-bold text-[#E8CA64]">
                          {opp.multiplierCategory.toUpperCase()} ({opp.potentialMultiplier.toFixed(1)}×)
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[10px] text-[#7B8494]">Netto stim.</p>
                        <p
                          className={`font-mono text-sm font-bold ${
                            opp.expectedNetProfitEur > 0 ? 'text-[#10B981]' : 'text-[#9BA3B0]'
                          }`}
                        >
                          {fmtEur(opp.expectedNetProfitEur, true)}
                        </p>
                      </div>
                      <div className="text-right hidden sm:block">
                        <p className="text-[10px] text-[#7B8494]">Probabilità</p>
                        <p className="font-mono text-sm font-semibold text-[#F2F4F7]">
                          {opp.estimatedProbabilityPct}%
                        </p>
                      </div>
                    </div>
                  </div>
                </button>

                {isOpen && (
                  <div className="border-t border-white/[0.07] bg-[#080A0E] p-4 space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                      <div>
                        <p className="text-[10px] text-[#7B8494]">1. Capitale necessario</p>
                        <p className="font-mono text-[#F2F4F7] font-semibold">{fmtEur(opp.capitalRequiredEur)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">2. Flash Loan finanziato</p>
                        <p className="font-mono text-[#E8CA64] font-semibold">
                          {opp.flashLoanFundedUsdg > 0
                            ? `${Math.round(opp.flashLoanFundedUsdg).toLocaleString('it-IT')} USDG`
                            : 'Nessuno'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">3. Prezzo ingresso</p>
                        <p className="font-mono text-[#F2F4F7]">{opp.entryPriceUsd > 0 ? fmtPriceUsd(opp.entryPriceUsd) : '—'}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">4. Prezzo uscita target</p>
                        <p className="font-mono text-[#F2F4F7]">{opp.targetExitPriceUsd > 0 ? fmtPriceUsd(opp.targetExitPriceUsd) : '—'}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">5. Rendimento lordo</p>
                        <p className="font-mono text-[#F2F4F7]">{opp.grossReturnPct.toFixed(2)}%</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">6. Costi totali</p>
                        <p className="font-mono text-[#F2F4F7]">{fmtEur(opp.totalCostsEur)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">7. Gas stimato</p>
                        <p className="font-mono text-[#F2F4F7]">{fmtEur(opp.gasEur)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">8. Slippage stimato</p>
                        <p className="font-mono text-[#F2F4F7]">{opp.slippagePct.toFixed(2)}%</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">9. Commissioni DEX</p>
                        <p className="font-mono text-[#F2F4F7]">{fmtEur(opp.feesEur)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">10. Profitto netto prev.</p>
                        <p className="font-mono text-[#10B981] font-semibold">{fmtEur(opp.expectedNetProfitEur, true)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">11. Probabilità stimata</p>
                        <p className="font-mono text-[#F2F4F7]">{opp.estimatedProbabilityPct}% (euristica)</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">13. Tempo esecuzione</p>
                        <p className="font-mono text-[#F2F4F7]">~{opp.estimatedExecutionSec}s</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">14. Fonte dati</p>
                        <p className="text-[#C7CDD8]">{opp.dataSource}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-[#7B8494]">15. Risultato simulazione</p>
                        <p className="font-mono font-semibold text-[#E8CA64]">{opp.simulationResult}</p>
                      </div>
                      <div className="col-span-2">
                        <p className="text-[10px] text-[#7B8494]">12. Peggior scenario</p>
                        <p className="text-[#FCA5A5]">{opp.worstCaseDescription}</p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.06] text-xs">
                      <div className="flex flex-wrap items-center gap-3 text-[#9BA3B0]">
                        {opp.riskFlags.length > 0 && (
                          <span className="inline-flex items-center gap-1 text-[#F59E0B]">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            {opp.riskFlags.join(' · ')}
                          </span>
                        )}
                      </div>
                      {opp.explorerUrl && (
                        <a
                          href={opp.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#E8CA64] hover:underline whitespace-nowrap"
                        >
                          Verifica su Explorer <ArrowUpRight className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Morpho 8-tier quick matrix */}
      {morphoTiers.length > 0 && (
        <section className="panel-surface rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-[#F2F4F7] inline-flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#E8CA64]" />
              Obiettivi Liquidità Flash Loan Morpho (1.000 – 10.000.000 USDG)
            </h2>
            <span className="text-[11px] text-[#7B8494]">
              Importi da verificare, mai prestiti forzati
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[680px]">
              <thead className="border-b border-white/[0.08] text-[#7B8494]">
                <tr>
                  <th className="py-2 pr-3">Tier USDG</th>
                  <th className="py-2 px-3">Morpho Disp.</th>
                  <th className="py-2 px-3 text-right">Copertura DEX</th>
                  <th className="py-2 px-3 text-right">Impatto Prezzo</th>
                  <th className="py-2 px-3 text-right">Netto Stim.</th>
                  <th className="py-2 px-3 text-right">MEV</th>
                  <th className="py-2 pl-3 text-right">Esito</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04] tabular-nums">
                {morphoTiers.map((t) => (
                  <tr key={t.tierUsdg}>
                    <td className="py-2 pr-3 font-mono font-semibold text-[#F2F4F7]">{t.label}</td>
                    <td className="py-2 px-3 text-[#C7CDD8]">
                      {t.availableInMorpho ? 'Sì (reale)' : 'No'}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-[#C7CDD8]">
                      {t.dexLiquidityCoveragePct.toFixed(1)}%
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-[#C7CDD8]">
                      {t.priceImpactPct.toFixed(2)}%
                    </td>
                    <td
                      className={`py-2 px-3 text-right font-mono font-semibold ${
                        t.expectedNetEur >= 10 ? 'text-[#10B981]' : 'text-[#9BA3B0]'
                      }`}
                    >
                      {fmtEur(t.expectedNetEur, true)}
                    </td>
                    <td className="py-2 px-3 text-right text-[#9BA3B0]">{t.mevCompetition}</td>
                    <td className="py-2 pl-3 text-right font-mono font-semibold">
                      <span
                        className={
                          t.verdict === 'GO'
                            ? 'text-[#10B981]'
                            : t.verdict === 'NO_GO'
                            ? 'text-[#E8CA64]'
                            : 'text-[#F87171]'
                        }
                      >
                        {t.verdict}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
