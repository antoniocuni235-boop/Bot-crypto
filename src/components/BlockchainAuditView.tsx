import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, RefreshCw, Search } from 'lucide-react';
import { UnifiedAuditRecord, UnifiedAuditStatus } from '../engine/types';
import { fmtAddr, fmtDateTime, fmtEur } from '../utils/format';

const STATUS_OPTIONS: Array<UnifiedAuditStatus | ''> = [
  '',
  'CONFIRMED',
  'PAPER',
  'SIMULATED',
  'PENDING',
  'REVERTED',
  'FAILED',
];

const STATUS_COLOR: Record<UnifiedAuditStatus, string> = {
  CONFIRMED: 'text-[#10B981]',
  PAPER: 'text-[#E8CA64]',
  SIMULATED: 'text-[#93C5FD]',
  PENDING: 'text-[#F59E0B]',
  REVERTED: 'text-[#F87171]',
  FAILED: 'text-[#EF4444]',
};

export function BlockchainAuditView() {
  const [records, setRecords] = useState<UnifiedAuditRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<UnifiedAuditStatus | ''>('');
  const [query, setQuery] = useState('');

  const loadLedger = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/audit/ledger');
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore caricamento audit ledger');
      setRecords(data.records ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore rete');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return records.filter((r) => {
      if (statusFilter && r.status !== statusFilter) return false;
      if (
        q &&
        !r.id.toLowerCase().includes(q) &&
        !r.tokenOrPair.toLowerCase().includes(q) &&
        !r.strategy.toLowerCase().includes(q) &&
        !(r.txHash ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [records, statusFilter, query]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-4">
        <div>
          <p className="text-xs text-[#E8CA64] font-medium">Tracciabilità completa con ID univoci</p>
          <h1 className="font-display text-2xl font-bold text-[#F2F4F7] mt-0.5">
            Blockchain Audit & Registro Operazioni
          </h1>
          <p className="text-xs text-[#9BA3B0] mt-1">
            Separazione rigorosa tra PAPER, SIMULATED, PENDING, CONFIRMED, REVERTED e FAILED. Nessun capitale prestato viene contato come profitto.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadLedger()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-[#D4AF37]/40 text-[#E8CA64] hover:bg-[#D4AF37]/10 transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Aggiorna registro
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#7B8494] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cerca ID, token, strategia o tx hash…"
              className="bg-[#0C0F14] border border-white/[0.12] rounded-lg pl-8 pr-3 py-1.5 text-xs text-[#F2F4F7] w-64 max-w-full focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#0C0F14] border border-white/[0.08]">
            {STATUS_OPTIONS.map((st) => (
              <button
                key={st || 'ALL'}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2 py-1 rounded-md text-[11px] font-mono font-medium transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-[#D4AF37] text-[#07080A]'
                    : 'text-[#9BA3B0] hover:text-[#F2F4F7]'
                }`}
              >
                {st || 'TUTTI'}
              </button>
            ))}
          </div>
        </div>

        <span className="font-mono text-xs text-[#7B8494] tabular-nums">
          {filtered.length} record verificati
        </span>
      </div>

      {error && (
        <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 p-4 text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      <section className="panel-surface rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#9BA3B0]">
            Nessuna operazione registrata con questo filtro. Ogni trade o tentativo Flash Loan reale comparirà qui con ID univoco e stato verificato.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[920px]">
              <thead className="bg-[#080A0E] border-b border-white/[0.07] text-[#7B8494]">
                <tr>
                  <th className="py-2.5 px-4">ID / Data</th>
                  <th className="py-2.5 px-3">Strategia / Rete</th>
                  <th className="py-2.5 px-3">Token / Coppia</th>
                  <th className="py-2.5 px-3 text-right">Importo</th>
                  <th className="py-2.5 px-3 text-right">Gas / Fee / Slip</th>
                  <th className="py-2.5 px-3 text-right">Netto</th>
                  <th className="py-2.5 px-3 text-right">Stato</th>
                  <th className="py-2.5 px-4 text-right">Tx</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04] tabular-nums">
                {filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-white/[0.015]">
                    <td className="py-2.5 px-4">
                      <p className="font-mono text-[11px] text-[#C7CDD8]">{r.id.slice(0, 14)}</p>
                      <p className="text-[10px] text-[#7B8494]">{fmtDateTime(r.timestamp)}</p>
                    </td>
                    <td className="py-2.5 px-3">
                      <p className="text-[#F2F4F7] font-medium">{r.strategy}</p>
                      <p className="text-[10px] text-[#7B8494]">{r.network}</p>
                    </td>
                    <td className="py-2.5 px-3 font-semibold text-[#F2F4F7]">{r.tokenOrPair}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-[#C7CDD8]">{r.amountLabel}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-[11px] text-[#9BA3B0]">
                      {fmtEur(r.gasEur)} / {fmtEur(r.feesEur)} / {r.slippagePct.toFixed(1)}%
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono font-semibold ${
                        r.netProfitEur > 0
                          ? 'text-[#10B981]'
                          : r.netProfitEur < 0
                          ? 'text-[#F87171]'
                          : 'text-[#9BA3B0]'
                      }`}
                    >
                      {fmtEur(r.netProfitEur, true)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-[11px] font-semibold">
                      <span className={STATUS_COLOR[r.status]}>{r.status}</span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-[11px]">
                      {r.explorerUrl && r.txHash ? (
                        <a
                          href={r.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#E8CA64] hover:underline"
                        >
                          {fmtAddr(r.txHash, 4, 4)} <ArrowUpRight className="w-3 h-3" />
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
