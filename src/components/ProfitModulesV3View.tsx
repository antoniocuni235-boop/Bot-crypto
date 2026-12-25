import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Layers,
  Power,
  RefreshCw,
  Search,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { ModuleStatus, ProfitModuleRecord, V3ModulesPayload } from '../engine/v3/types';
import { fmtEur } from '../utils/format';

interface ProfitModulesV3ViewProps {
  onOpenWallet: () => void;
  onOpenOwner: () => void;
}

const STATUS_META: Record<ModuleStatus, { label: string; cls: string }> = {
  PAPER_VALIDATED: { label: 'PAPER_VALIDATED', cls: 'text-[#10B981]' },
  TESTING: { label: 'TESTING', cls: 'text-[#93C5FD]' },
  DEVELOPMENT: { label: 'DEVELOPMENT', cls: 'text-[#E8CA64]' },
  NOT_IMPLEMENTED: { label: 'NOT_IMPLEMENTED', cls: 'text-[#9BA3B0]' },
  DISABLED: { label: 'DISABLED', cls: 'text-[#6B7280]' },
  BLOCKED: { label: 'BLOCKED', cls: 'text-[#F87171]' },
  LIVE_APPROVED: { label: 'LIVE_APPROVED', cls: 'text-[#34D399]' },
};

const SIGNAL_META: Record<ProfitModuleRecord['signal'], { label: string; cls: string }> = {
  OPPORTUNITY: { label: 'OPP', cls: 'text-[#10B981]' },
  NEUTRAL: { label: 'NEU', cls: 'text-[#9BA3B0]' },
  WARNING: { label: 'WARN', cls: 'text-[#F59E0B]' },
  BLOCK: { label: 'BLOCK', cls: 'text-[#F87171]' },
};

export function ProfitModulesV3View({ onOpenWallet, onOpenOwner }: ProfitModulesV3ViewProps) {
  const [data, setData] = useState<V3ModulesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phaseFilter, setPhaseFilter] = useState<0 | 1 | 2 | 3 | 4 | 5>(0);
  const [statusFilter, setStatusFilter] = useState<'ALL' | ModuleStatus>('ALL');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>('M100');
  const [showReport, setShowReport] = useState(false);
  const [showOpenSource, setShowOpenSource] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const loadModules = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetch(forceRefresh ? '/api/v3/refresh' : '/api/v3/modules', {
        method: forceRefresh ? 'POST' : 'GET',
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Impossibile caricare i 100 moduli V3.0');
      setData(json as V3ModulesPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore di rete');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadModules(false);
  }, [loadModules]);

  const handleToggleModule = async (mod: ProfitModuleRecord) => {
    if (mod.id === 'M096' || mod.id === 'M100') return;
    setTogglingId(mod.id);
    try {
      const res = await fetch(`/api/v3/modules/${encodeURIComponent(mod.id)}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: mod.status === 'DISABLED' }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Errore aggiornamento modulo');
      setData(json as V3ModulesPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore toggle');
    } finally {
      setTogglingId(null);
    }
  };

  const filteredModules = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.modules.filter((m) => {
      if (phaseFilter !== 0 && m.phase !== phaseFilter) return false;
      if (statusFilter !== 'ALL' && m.status !== statusFilter) return false;
      if (q) {
        const hay = `${m.id} ${m.name} ${m.divisionName} ${m.description} ${m.dataSource} ${m.measuredValue}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, phaseFilter, statusFilter, query]);

  if (loading && !data) {
    return (
      <div className="panel-surface rounded-xl p-10 text-center space-y-2">
        <p className="font-display text-sm font-semibold text-[#F2F4F7]">
          Caricamento 100 Moduli Professionali V3.0…
        </p>
        <p className="text-xs text-[#9BA3B0]">
          Verifica saldi reali, Morpho 4663, DeFiLlama TVL/Stablecoins e Master Profit Command Center.
        </p>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="panel-surface rounded-xl p-6 space-y-3 border border-[#EF4444]/40">
        <p className="text-sm font-semibold text-[#FCA5A5]">{error}</p>
        <button
          type="button"
          onClick={() => void loadModules(false)}
          className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#050608] hover:bg-[#E8CA64]"
        >
          Riprova
        </button>
      </div>
    );
  }

  if (!data) return null;

  const { master, realCapital, statusCounts, dailyReport, externalIntel } = data;
  const masterTone =
    master.decision === 'BLOCKED_SAFETY'
      ? 'border-[#EF4444]/40 bg-[#EF4444]/8'
      : master.decision === 'CANDIDATES_READY'
      ? 'border-[#10B981]/40 bg-[#10B981]/8'
      : 'gold-hairline panel-surface';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-4">
        <div>
          <p className="text-xs text-[#E8CA64] font-medium">Ultimate Expansion Pack — Versione 3.0</p>
          <h1 className="font-display text-2xl font-bold text-[#F2F4F7] mt-0.5">
            100 Profit Modules & Master Command Center
          </h1>
          <p className="text-xs text-[#9BA3B0] mt-1 max-w-2xl">
            100 moduli distinti in 5 fasi e 10 divisioni (senza duplicare i 1.000 controlli quantitativi). Ogni modulo espone codice dedicato, stato reale e risultati misurati.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowReport((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-white/[0.12] text-[#E5E7EB] hover:bg-white/[0.05] transition-colors"
          >
            <FileText className="w-3.5 h-3.5 text-[#E8CA64]" />
            Report Giornaliero (M099)
          </button>
          <button
            type="button"
            onClick={() => setShowOpenSource((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-white/[0.12] text-[#E5E7EB] hover:bg-white/[0.05] transition-colors"
          >
            <Layers className="w-3.5 h-3.5 text-[#E8CA64]" />
            Open Source (10)
          </button>
          <button
            type="button"
            onClick={() => void loadModules(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-[#D4AF37] text-[#050608] hover:bg-[#E8CA64] transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Aggiornamento…' : 'Aggiorna Live'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-2 text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      {/* M100 — MASTER PROFIT COMMAND CENTER */}
      <section className={`rounded-xl border p-5 space-y-4 ${masterTone}`}>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#E8CA64]" />
              <span className="font-mono text-[11px] font-bold text-[#E8CA64]">
                M100 · MASTER PROFIT COMMAND CENTER
              </span>
              <span className="text-[11px] text-[#9BA3B0]">· Regime {master.activeStrategyRegime}</span>
            </div>
            <h2 className="font-display text-lg font-bold text-[#F2F4F7]">{master.decisionLabel}</h2>
            <p className="text-xs text-[#C7CDD8] max-w-3xl leading-relaxed">{master.decisionReason}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenWallet}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-[#D4AF37]/40 text-[#E8CA64] hover:bg-[#D4AF37]/10"
            >
              <Wallet className="w-3.5 h-3.5" />
              {realCapital.activeMode === 'REAL_CONNECTED' ? 'Saldo Reale Attivo' : 'Collega Wallet Reale'}
            </button>
            <button
              type="button"
              onClick={onOpenOwner}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-white/[0.12] text-[#F2F4F7] hover:bg-white/[0.05]"
            >
              Apri Morpho 4663
            </button>
          </div>
        </div>

        {/* Real Capital Basis Bar */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs tabular-nums">
          <div className="rounded-lg bg-[#080A0E] border border-white/[0.06] p-3">
            <p className="text-[#9BA3B0]">Base Capitale</p>
            <p className={`font-display text-sm font-bold mt-0.5 ${realCapital.activeMode === 'REAL_CONNECTED' ? 'text-[#10B981]' : 'text-[#E8CA64]'}`}>
              {realCapital.activeMode === 'REAL_CONNECTED' ? 'Saldo Reale' : 'Paper Demo'}
            </p>
            <p className="text-[11px] text-[#7B8494] mt-0.5">
              Disp. {fmtEur(realCapital.effectiveBankrollEur)}
            </p>
          </div>
          <div className="rounded-lg bg-[#080A0E] border border-white/[0.06] p-3">
            <p className="text-[#9BA3B0]">Solana / ETH Gas</p>
            <p className="font-mono text-sm font-bold text-[#F2F4F7] mt-0.5">
              {realCapital.solanaConnected ? `${realCapital.solanaBalanceSol.toFixed(3)} SOL` : 'SOL N/C'}
            </p>
            <p className="text-[11px] text-[#7B8494] mt-0.5">
              {realCapital.evmConnected ? `${realCapital.evmBalanceEth.toFixed(5)} ETH` : 'ETH 4663 N/C'}
            </p>
          </div>
          <div className="rounded-lg bg-[#080A0E] border border-white/[0.06] p-3">
            <p className="text-[#9BA3B0]">Filtrati / Duplicati</p>
            <p className="font-mono text-sm font-bold text-[#F2F4F7] mt-0.5">
              {master.blockedByRiskOrLiquidity} / {master.duplicatesRemoved}
            </p>
            <p className="text-[11px] text-[#7B8494] mt-0.5">
              Su {master.rawSignalsSeen} segnali analizzati
            </p>
          </div>
          <div className="rounded-lg bg-[#080A0E] border border-white/[0.06] p-3">
            <p className="text-[#9BA3B0]">TVL DeFiLlama Live</p>
            <p className="font-mono text-sm font-bold text-[#F2F4F7] mt-0.5">
              {externalIntel?.defiLlamaOk ? `$${(externalIntel.totalTvlUsd / 1e9).toFixed(1)}B` : 'In attesa'}
            </p>
            <p className="text-[11px] text-[#7B8494] mt-0.5">
              {externalIntel?.stablecoinsOk ? `${externalIntel.stablecoins.length} stablecoin verificate` : 'DeFiLlama feed'}
            </p>
          </div>
          <div className="rounded-lg bg-[#080A0E] border border-white/[0.06] p-3 col-span-2 lg:col-span-1">
            <p className="text-[#9BA3B0]">Stato 100 Moduli</p>
            <p className="font-mono text-sm font-bold text-[#10B981] mt-0.5">
              {statusCounts.PAPER_VALIDATED} validati · {statusCounts.LIVE_APPROVED} live
            </p>
            <p className="text-[11px] text-[#7B8494] mt-0.5">
              {statusCounts.TESTING} test · {statusCounts.DEVELOPMENT} dev · {statusCounts.NOT_IMPLEMENTED} N/I
            </p>
          </div>
        </div>

        <p className="text-[11px] text-[#9BA3B0]">{realCapital.note}</p>

        {/* Deduplicated Top Candidates */}
        {master.topCandidates.length > 0 && (
          <div className="pt-2 border-t border-white/[0.07]">
            <p className="text-[11px] font-semibold text-[#E8CA64] mb-2">
              Candidati deduplicati ordinati dal Master ({master.topCandidates.length})
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
              {master.topCandidates.slice(0, 4).map((c) => (
                <div
                  key={c.id}
                  className="rounded-lg bg-[#080A0E] border border-white/[0.06] p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#F2F4F7] truncate">{c.symbol}</span>
                    <span
                      className={`font-mono text-[10px] font-bold shrink-0 ${
                        c.verdict === 'APPROVATA_TEST'
                          ? 'text-[#10B981]'
                          : c.verdict === 'ATTESA_DATI'
                          ? 'text-[#E8CA64]'
                          : 'text-[#F87171]'
                      }`}
                    >
                      {c.verdict === 'APPROVATA_TEST' ? 'PRONTA' : c.verdict === 'ATTESA_DATI' ? 'ATTESA' : 'BLOCCATA'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#9BA3B0] truncate">{c.strategyType} · {c.network}</p>
                  <p className="font-mono text-[11px] text-[#C7CDD8] tabular-nums">
                    Score {c.riskAdjustedScore}/100 · Taglia {fmtEur(c.recommendedSizeEur)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Optional M099 Daily Intelligence Report */}
      {showReport && (
        <section className="panel-surface gold-hairline rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-[#F2F4F7]">
              M099 · Report Giornaliero di Intelligenza Operativa ({dailyReport.dateLabel})
            </h2>
            <button
              type="button"
              onClick={() => setShowReport(false)}
              className="text-xs text-[#9BA3B0] hover:text-[#F2F4F7]"
            >
              Chiudi
            </button>
          </div>
          <p className="text-xs text-[#C7CDD8] leading-relaxed">{dailyReport.summary}</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
            <div className="rounded-lg bg-[#080A0E] p-3">
              <p className="text-[#9BA3B0]">Capitale</p>
              <p className="text-[#E8CA64] font-semibold mt-0.5 truncate">{realCapital.activeMode === 'REAL_CONNECTED' ? 'Saldo Reale' : 'Paper Demo'}</p>
            </div>
            <div className="rounded-lg bg-[#080A0E] p-3">
              <p className="text-[#9BA3B0]">Trade / Prestiti</p>
              <p className="text-[#F2F4F7] font-mono font-semibold mt-0.5">
                {dailyReport.tradesExecuted} / {dailyReport.morphoConfirmedLoans}
              </p>
            </div>
            <div className="rounded-lg bg-[#080A0E] p-3">
              <p className="text-[#9BA3B0]">Profitto Netto / Perdite</p>
              <p className="font-mono font-semibold mt-0.5 text-[#10B981]">
                {fmtEur(dailyReport.netProfitEur, true)} / {fmtEur(dailyReport.realizedLossEur)}
              </p>
            </div>
            <div className="rounded-lg bg-[#080A0E] p-3">
              <p className="text-[#9BA3B0]">Commissioni / Errori</p>
              <p className="font-mono font-semibold mt-0.5 text-[#F2F4F7]">
                {fmtEur(dailyReport.totalFeesEur)} / {dailyReport.errorsCount}
              </p>
            </div>
          </div>
          <div className="text-[11px] text-[#9BA3B0] space-y-1">
            <p><strong className="text-[#E8CA64]">Top modulo:</strong> {dailyReport.topModule}</p>
            <p><strong className="text-[#E8CA64]">Modulo più debole:</strong> {dailyReport.weakestModule}</p>
            <ul className="list-disc pl-4 space-y-0.5 pt-1 text-[#C7CDD8]">
              {dailyReport.recommendations.map((rec, i) => (
                <li key={i}>{rec}</li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* Optional Open-Source Compatibility Matrix */}
      {showOpenSource && (
        <section className="panel-surface rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-[#F2F4F7]">
              Audit Open Source — Licenze, Sicurezza e Compatibilità (10 ecosistemi)
            </h2>
            <button
              type="button"
              onClick={() => setShowOpenSource(false)}
              className="text-xs text-[#9BA3B0] hover:text-[#F2F4F7]"
            >
              Chiudi
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[680px]">
              <thead className="border-b border-white/[0.08] text-[#9BA3B0]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Progetto</th>
                  <th className="py-2 pr-3 font-medium">Licenza</th>
                  <th className="py-2 pr-3 font-medium">Stato</th>
                  <th className="py-2 pr-3 font-medium">Utilizzo / Sicurezza</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {data.openSource.map((os) => (
                  <tr key={os.id}>
                    <td className="py-2.5 pr-3">
                      <a
                        href={os.repoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[#F2F4F7] hover:text-[#E8CA64] inline-flex items-center gap-1"
                      >
                        {os.name}
                        <ExternalLink className="w-3 h-3 text-[#7B8494]" />
                      </a>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[#C7CDD8]">{os.license}</td>
                    <td className="py-2.5 pr-3 font-mono text-[11px]">
                      <span
                        className={
                          os.compatibility === 'INTEGRATO'
                            ? 'text-[#10B981]'
                            : os.compatibility === 'COMPATIBILE_PARZIALE'
                            ? 'text-[#E8CA64]'
                            : 'text-[#9BA3B0]'
                        }
                      >
                        {os.compatibility}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-[#9BA3B0] leading-snug">
                      {os.usageInApp} <span className="text-[#7B8494]">({os.securityNote})</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 5 Phase Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        {data.phases.map((p) => {
          const active = phaseFilter === p.phase;
          return (
            <button
              key={p.phase}
              type="button"
              onClick={() => setPhaseFilter(active ? 0 : p.phase)}
              className={`text-left rounded-xl p-3.5 border transition-colors ${
                active
                  ? 'bg-[#D4AF37]/12 border-[#D4AF37]/50'
                  : 'panel-surface border-white/[0.07] hover:border-white/[0.18]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-bold text-[#E8CA64]">{p.range}</span>
                <span className="font-mono text-xs font-bold text-[#F2F4F7] tabular-nums">{p.avgScore}/100</span>
              </div>
              <p className="text-xs font-semibold text-[#F2F4F7] mt-1 leading-snug">
                {p.title.replace(/^Fase \d+ — /, '')}
              </p>
              <p className="text-[10px] text-[#9BA3B0] mt-1.5 font-mono tabular-nums">
                {p.paperValidated} VAL · {p.testing} TEST · {p.notImplemented} N/I
              </p>
            </button>
          );
        })}
      </div>

      {/* Filters & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#7B8494] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cerca modulo (es. M051, Kelly, DeFiLlama…)"
              className="pl-8 pr-3 py-2 rounded-lg bg-[#0B0E13] border border-white/[0.08] text-xs text-[#F2F4F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]/50 w-64"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ModuleStatus)}
            className="px-3 py-2 rounded-lg bg-[#0B0E13] border border-white/[0.08] text-xs text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]/50"
          >
            <option value="ALL">Tutti gli stati (100)</option>
            <option value="PAPER_VALIDATED">PAPER_VALIDATED ({statusCounts.PAPER_VALIDATED})</option>
            <option value="TESTING">TESTING ({statusCounts.TESTING})</option>
            <option value="DEVELOPMENT">DEVELOPMENT ({statusCounts.DEVELOPMENT})</option>
            <option value="NOT_IMPLEMENTED">NOT_IMPLEMENTED ({statusCounts.NOT_IMPLEMENTED})</option>
            <option value="BLOCKED">BLOCKED ({statusCounts.BLOCKED})</option>
            <option value="DISABLED">DISABLED ({statusCounts.DISABLED})</option>
            <option value="LIVE_APPROVED">LIVE_APPROVED ({statusCounts.LIVE_APPROVED})</option>
          </select>

          {phaseFilter !== 0 && (
            <button
              type="button"
              onClick={() => setPhaseFilter(0)}
              className="px-2.5 py-1.5 rounded-lg text-xs text-[#E8CA64] border border-[#D4AF37]/30 hover:bg-[#D4AF37]/10"
            >
              Mostra tutte le fasi
            </button>
          )}
        </div>

        <span className="font-mono text-xs text-[#9BA3B0] tabular-nums">
          {filteredModules.length} / {data.modules.length} moduli mostrati
        </span>
      </div>

      {/* 100 Modules List */}
      <div className="space-y-2">
        {filteredModules.map((mod) => {
          const isExpanded = expandedId === mod.id;
          const stMeta = STATUS_META[mod.status];
          const sigMeta = SIGNAL_META[mod.signal];
          const locked = mod.id === 'M096' || mod.id === 'M100';

          return (
            <div
              key={mod.id}
              className="panel-surface rounded-xl border border-white/[0.07] overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setExpandedId(isExpanded ? null : mod.id)}
                className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition-colors"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#E8CA64]">{mod.id}</span>
                    <span className="font-display text-sm font-bold text-[#F2F4F7]">{mod.name}</span>
                    <span className="text-[11px] text-[#7B8494]">· Div {mod.divisionNumber}: {mod.divisionName}</span>
                  </div>
                  <p className="text-xs text-[#9BA3B0] truncate">{mod.measuredValue} — {mod.description}</p>
                </div>

                <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] tabular-nums">
                  <span className={sigMeta.cls}>{sigMeta.label}</span>
                  <span className="text-[#F2F4F7] font-bold">{mod.score}/100</span>
                  <span className={`${stMeta.cls} hidden sm:inline`}>{stMeta.label}</span>
                  {isExpanded ? (
                    <ChevronUp className="w-4 h-4 text-[#7B8494]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#7B8494]" />
                  )}
                </div>
              </button>

              {isExpanded && (
                <div className="px-4 pb-4 pt-3 border-t border-white/[0.06] bg-[#07090D] space-y-3 text-xs">
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div>
                      <p className="text-[#7B8494] font-medium">File di codice dedicato</p>
                      <p className="font-mono text-[#E8CA64] mt-0.5 break-all">{mod.sourceFile}</p>
                    </div>
                    <div>
                      <p className="text-[#7B8494] font-medium">API / Fonte dati</p>
                      <p className="text-[#E5E7EB] mt-0.5">{mod.dataSource}</p>
                    </div>
                    <div>
                      <p className="text-[#7B8494] font-medium">Logica matematica</p>
                      <p className="font-mono text-[#C7CDD8] mt-0.5">{mod.mathLogic}</p>
                    </div>
                    <div>
                      <p className="text-[#7B8494] font-medium">Test & Storico</p>
                      <p className="text-[#E5E7EB] mt-0.5">{mod.testResult} · {mod.historySummary}</p>
                    </div>
                    <div>
                      <p className="text-[#7B8494] font-medium">Gestione errori</p>
                      <p className="text-[#C7CDD8] mt-0.5">{mod.errorHandling}</p>
                    </div>
                    <div>
                      <p className="text-[#7B8494] font-medium">Parametri configurabili</p>
                      <p className="font-mono text-[11px] text-[#9BA3B0] mt-0.5 break-words">
                        {Object.entries(mod.configurableParams)
                          .map(([k, v]) => `${k}=${String(v)}`)
                          .join(' · ')}
                      </p>
                    </div>
                  </div>

                  {mod.error && (
                    <p className="text-[11px] text-[#F59E0B] font-medium">
                      Nota operativa: {mod.error}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.05]">
                    <span className={`font-mono text-[11px] font-semibold ${stMeta.cls}`}>
                      Stato reale: {stMeta.label} · Valore misurato: {mod.measuredValue}
                    </span>

                    {!locked ? (
                      <button
                        type="button"
                        onClick={() => void handleToggleModule(mod)}
                        disabled={togglingId === mod.id}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold border border-white/[0.14] text-[#E5E7EB] hover:bg-white/[0.05] disabled:opacity-50"
                      >
                        <Power className="w-3 h-3" />
                        {mod.status === 'DISABLED' ? 'Riattiva modulo' : 'Disattiva modulo'}
                      </button>
                    ) : (
                      <span className="text-[11px] text-[#7B8494]">Modulo di sicurezza protetto (sempre attivo)</span>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
