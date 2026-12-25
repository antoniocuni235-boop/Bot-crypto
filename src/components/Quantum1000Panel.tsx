import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Cpu, Search, ShieldCheck } from 'lucide-react';
import { Quantum1000Report, QuantumSignal, QuantumSignalVote } from '../engine/types';
import { fmtAgo } from '../utils/format';

interface Quantum1000PanelProps {
  report: Quantum1000Report | null | undefined;
  compact?: boolean;
}

export function Quantum1000Panel({ report, compact = false }: Quantum1000PanelProps) {
  const [expanded, setExpanded] = useState(!compact);
  const [signals, setSignals] = useState<QuantumSignal[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDivision, setSelectedDivision] = useState<string>('');
  const [selectedVote, setSelectedVote] = useState<QuantumSignalVote | ''>('');
  const [query, setQuery] = useState('');

  const loadSignals = useCallback(async (div: string, vote: string, q: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (div) params.set('division', div);
      if (vote) params.set('vote', vote);
      if (q.trim()) params.set('q', q.trim());
      const res = await fetch(`/api/ai/quantum-1000?${params.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Impossibile caricare i 1.000 segnali');
      setSignals(data.signals ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore caricamento segnali');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const t = setTimeout(() => {
      void loadSignals(selectedDivision, selectedVote, query);
    }, 120);
    return () => clearTimeout(t);
  }, [expanded, selectedDivision, selectedVote, query, loadSignals]);

  if (!report) {
    return (
      <section className="panel-surface rounded-xl p-5 flex items-center gap-3">
        <Cpu className="w-5 h-5 text-[#E8CA64] shrink-0" />
        <div className="text-xs text-[#9BA3B0]">
          <p className="font-semibold text-[#F2F4F7]">1.000 IA Quantitative in inizializzazione…</p>
          <p>Premi “Avvia Tutto in 1 Click” per lanciare tutte le 10 divisioni (100 segnali reali ciascuna).</p>
        </div>
      </section>
    );
  }

  const regimeColor =
    report.verdict === 'FAVOREVOLE'
      ? 'text-[#10B981]'
      : report.verdict === 'SELETTIVO'
      ? 'text-[#E8CA64]'
      : 'text-[#F87171]';

  const approvePct = Math.round((report.approveCount / Math.max(report.totalSignals, 1)) * 100);
  const cautionPct = Math.round((report.cautionCount / Math.max(report.totalSignals, 1)) * 100);
  const blockPct = Math.max(0, 100 - approvePct - cautionPct);

  const openDivision = (divId: string) => {
    setSelectedDivision(divId);
    setSelectedVote('');
    setExpanded(true);
  };

  return (
    <section className="panel-surface gold-hairline rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-bold text-[#F2F4F7] inline-flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#E8CA64]" />
              {report.totalSignals.toLocaleString('it-IT')} IA Reali — Ensemble Quantitativo
            </h2>
            <span className={`font-mono text-xs font-semibold ${regimeColor}`}>
              · Consenso {report.consensusScore}/100 ({report.verdict})
            </span>
          </div>
          <p className="text-xs text-[#9BA3B0]">
            10 divisioni istituzionali × 100 controlli reali ciascuna su dati live Solana, Jupiter e Morpho · Aggiornato {fmtAgo(report.generatedAt)}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-[#D4AF37]/40 text-[#E8CA64] hover:bg-[#D4AF37]/10 transition-colors whitespace-nowrap shrink-0"
        >
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          {expanded ? 'Nascondi lista 1.000 IA' : 'Esplora tutti i 1.000 segnali'}
        </button>
      </div>

      {/* Consensus Vote Bar (always sums strictly to 1,000) */}
      <div className="space-y-2">
        <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-[#0A0D12] border border-white/[0.06]">
          <div
            className="bg-[#10B981] h-full transition-all"
            style={{ width: `${approvePct}%` }}
            title={`Approva: ${report.approveCount}`}
          />
          <div
            className="bg-[#D4AF37] h-full transition-all"
            style={{ width: `${cautionPct}%` }}
            title={`Cautela: ${report.cautionCount}`}
          />
          <div
            className="bg-[#EF4444] h-full transition-all"
            style={{ width: `${blockPct}%` }}
            title={`Blocca: ${report.blockCount}`}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-[#10B981] font-mono font-semibold">
              APPROVA: {report.approveCount}
            </span>
            <span className="text-[#E8CA64] font-mono font-semibold">
              CAUTELA: {report.cautionCount}
            </span>
            <span className="text-[#F87171] font-mono font-semibold">
              BLOCCA: {report.blockCount}
            </span>
          </div>
          <span className="text-[#9BA3B0]">
            Top: <strong className="text-[#F2F4F7]">{report.topDivision}</strong>
            {report.topOpportunitySymbol ? ` · Miglior setup: ${report.topOpportunitySymbol}` : ''}
          </span>
        </div>
      </div>

      {/* 10 Institutional Divisions (100 real signals each) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        {report.divisions.map((div) => {
          const active = selectedDivision === div.id && expanded;
          const barColor =
            div.avgScore >= 66 ? 'bg-[#10B981]' : div.avgScore >= 45 ? 'bg-[#D4AF37]' : 'bg-[#EF4444]';
          const scoreColor =
            div.avgScore >= 66 ? 'text-[#10B981]' : div.avgScore >= 45 ? 'text-[#E8CA64]' : 'text-[#F87171]';
          return (
            <button
              key={div.id}
              type="button"
              onClick={() => openDivision(div.id)}
              className={`text-left rounded-lg p-3 border transition-colors ${
                active
                  ? 'bg-[#141923] border-[#D4AF37]/60'
                  : 'bg-[#0A0D12] border-white/[0.07] hover:border-white/[0.16]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#F2F4F7] truncate">{div.label}</span>
                <span className={`font-mono text-xs font-bold tabular-nums shrink-0 ${scoreColor}`}>
                  {div.avgScore}
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                <div className={`h-full ${barColor}`} style={{ width: `${div.avgScore}%` }} />
              </div>
              <p className="mt-1.5 font-mono text-[10px] text-[#7B8494] tabular-nums">
                {div.approveCount} OK · {div.cautionCount} CAU · {div.blockCount} STOP
              </p>
            </button>
          );
        })}
      </div>

      {/* Expandable Explorer over All 1,000 Real Live Signals */}
      {expanded && (
        <div className="rounded-xl bg-[#0A0D12] border border-white/[0.08] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#7B8494] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Cerca tra 1.000 IA (es. Jupiter, LP, Morpho)…"
                  className="bg-[#0E1219] border border-white/[0.12] rounded-lg pl-8 pr-3 py-1.5 text-xs text-[#F2F4F7] w-60 max-w-full focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <select
                value={selectedDivision}
                onChange={(e) => setSelectedDivision(e.target.value)}
                aria-label="Filtra divisione IA"
                className="bg-[#0E1219] border border-white/[0.12] rounded-lg px-2.5 py-1.5 text-xs text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
              >
                <option value="">Tutte le 10 divisioni (1.000 IA)</option>
                {report.divisions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label} (100)
                  </option>
                ))}
              </select>

              <div className="inline-flex rounded-lg bg-[#0E1219] border border-white/[0.1] p-0.5 text-[11px]">
                {(['', 'APPROVA', 'CAUTELA', 'BLOCCA'] as const).map((v) => (
                  <button
                    key={v || 'ALL'}
                    type="button"
                    onClick={() => setSelectedVote(v)}
                    className={`px-2 py-1 rounded-md font-medium transition-colors ${
                      selectedVote === v
                        ? 'bg-[#D4AF37] text-[#07080A]'
                        : 'text-[#9BA3B0] hover:text-[#F2F4F7]'
                    }`}
                  >
                    {v === '' ? 'Tutte' : v}
                  </button>
                ))}
              </div>
            </div>

            <span className="font-mono text-[11px] text-[#9BA3B0] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#10B981]" />
              {loading ? 'Calcolo…' : `${signals.length} segnali mostrati`}
            </span>
          </div>

          {error && <p className="text-xs text-[#F87171]">{error}</p>}

          <div className="max-h-[380px] overflow-auto rounded-lg border border-white/[0.06]">
            <table className="w-full text-left text-xs min-w-[880px]">
              <thead className="sticky top-0 bg-[#10141C] border-b border-white/[0.08] text-[#7B8494]">
                <tr>
                  <th className="py-2 px-3 w-14">#</th>
                  <th className="py-2 px-3">Modello & Funzione</th>
                  <th className="py-2 px-3">Dati utilizzati</th>
                  <th className="py-2 px-3 text-right">Risultato</th>
                  <th className="py-2 px-3 text-right">Conf.</th>
                  <th className="py-2 px-3 text-right">Stato</th>
                  <th className="py-2 px-3 text-right">Voto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {signals.slice(0, 250).map((sig) => (
                  <tr key={sig.id} className="hover:bg-white/[0.02]">
                    <td className="py-2 px-3 font-mono text-[11px] text-[#7B8494] tabular-nums">
                      #{sig.index}
                    </td>
                    <td className="py-2 px-3">
                      <p className="text-[#E5E7EB] font-medium">{sig.name}</p>
                      <p className="text-[10px] text-[#9BA3B0] mt-0.5">{sig.functionDesc}</p>
                      {sig.error && (
                        <p className="text-[10px] text-[#F59E0B] mt-0.5">Nota: {sig.error}</p>
                      )}
                    </td>
                    <td className="py-2 px-3 text-[#9BA3B0] text-[11px]">
                      <p>{sig.dataUsed}</p>
                      <p className="text-[10px] text-[#7B8494]">{sig.divisionLabel}</p>
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-[11px] text-[#C7CDD8] tabular-nums">
                      <p>{sig.metricLabel}</p>
                      <p className="text-[10px] text-[#F2F4F7] font-semibold">Score {sig.score}</p>
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-[11px] text-[#C7CDD8] tabular-nums">
                      {sig.confidence}%
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-[10px] font-semibold">
                      <span
                        className={
                          sig.status === 'OPERATIVO'
                            ? 'text-[#10B981]'
                            : sig.status === 'DEGRADATO'
                            ? 'text-[#E8CA64]'
                            : 'text-[#F87171]'
                        }
                      >
                        {sig.status}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-[11px] font-semibold">
                      <span
                        className={
                          sig.vote === 'APPROVA'
                            ? 'text-[#10B981]'
                            : sig.vote === 'CAUTELA'
                            ? 'text-[#E8CA64]'
                            : 'text-[#F87171]'
                        }
                      >
                        {sig.vote}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {signals.length > 250 && (
              <p className="text-[11px] text-[#7B8494] text-center py-2 bg-[#0D1016] border-t border-white/[0.06]">
                Mostrati i primi 250 di {signals.length} modelli reali — filtra per divisione o voto per ispezionarli tutti.
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
