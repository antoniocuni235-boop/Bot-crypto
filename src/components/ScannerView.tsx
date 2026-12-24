import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  RefreshCw,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { EvaluatedToken, PersistedSystemState } from '../engine/types';
import { fmtAge, fmtAgo, fmtEur, fmtPct, fmtPriceUsd, fmtUsdCompact } from '../utils/format';

interface ScannerViewProps {
  tokens: EvaluatedToken[];
  state: PersistedSystemState;
  onScanNow: () => void;
  onEnrichToken: (mint: string) => void;
  onPaperBuy: (mint: string, amountEur: number) => void;
  onLiveSwapBuy: (evaluated: EvaluatedToken) => void;
  onInspectAi: (mint: string) => void;
  scanning: boolean;
  busyMint: string | null;
}

type VerdictFilter = 'ALL' | 'APPROVATO' | 'OSSERVAZIONE' | 'SCARTATO';

export function ScannerView({
  tokens,
  state,
  onScanNow,
  onEnrichToken,
  onPaperBuy,
  onLiveSwapBuy,
  onInspectAi,
  scanning,
  busyMint,
}: ScannerViewProps) {
  const [filter, setFilter] = useState<VerdictFilter>('ALL');
  const [query, setQuery] = useState('');
  const [selectedMint, setSelectedMint] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tokens.filter((item) => {
      if (filter !== 'ALL' && item.verdict !== filter) return false;
      if (!q) return true;
      return (
        item.token.symbol.toLowerCase().includes(q) ||
        item.token.name.toLowerCase().includes(q) ||
        item.token.address.toLowerCase().includes(q) ||
        item.token.dexId.toLowerCase().includes(q)
      );
    });
  }, [tokens, filter, query]);

  const selected =
    filtered.find((f) => f.token.address === selectedMint) ??
    tokens.find((f) => f.token.address === selectedMint) ??
    filtered[0] ??
    null;

  const counts = useMemo(
    () => ({
      ALL: tokens.length,
      APPROVATO: tokens.filter((t) => t.verdict === 'APPROVATO').length,
      OSSERVAZIONE: tokens.filter((t) => t.verdict === 'OSSERVAZIONE').length,
      SCARTATO: tokens.filter((t) => t.verdict === 'SCARTATO').length,
    }),
    [tokens]
  );

  return (
    <div className="space-y-5">
      {/* Scanner Summary Bar */}
      <div className="panel-surface rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5">
          <h2 className="font-display text-base font-semibold text-[#F2F4F7]">
            Motore di scansione Solana 24/7
          </h2>
          <p className="text-xs text-[#9BA3B0]">
            Fonte: {state.lastScanOrigin === 'live_dexscreener' ? 'DexScreener + Solana RPC + Jupiter live' : state.lastScanOrigin === 'fallback_reference' ? 'Cache di riferimento (API esterne non raggiungibili)' : 'Avvio in corso'} · Ultimo ciclo: {fmtAgo(state.lastScanAt)} · Cicli completati: {state.stats.scanCycles}
          </p>
        </div>

        <button
          onClick={onScanNow}
          disabled={scanning}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
          {scanning ? 'Scansione in corso…' : 'Scansiona ora'}
        </button>
      </div>

      {state.lastScanError && (
        <div className="rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-4 py-3 text-xs text-[#FCD34D]">
          {state.lastScanError}
        </div>
      )}

      {/* Filter & Search Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0D1015] border border-white/[0.08] overflow-x-auto">
          {([
            ['ALL', `Tutti (${counts.ALL})`],
            ['APPROVATO', `Approvati (${counts.APPROVATO})`],
            ['OSSERVAZIONE', `Osservazione (${counts.OSSERVAZIONE})`],
            ['SCARTATO', `Scartati (${counts.SCARTATO})`],
          ] as Array<[VerdictFilter, string]>).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                filter === key
                  ? 'bg-[#1A202B] text-[#E8CA64]'
                  : 'text-[#9BA3B0] hover:text-[#F2F4F7]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="relative flex items-center w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[#7B8494] absolute left-3 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cerca simbolo, DEX o mint…"
            aria-label="Cerca token nello scanner"
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0D1015] border border-white/[0.08] text-xs text-[#F2F4F7] placeholder:text-[#7B8494] focus:outline-none focus:border-[#D4AF37]/60"
          />
        </label>
      </div>

      {/* Main Split: Scanner List + 11-Step Execution Pipeline Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="panel-surface rounded-xl overflow-hidden xl:col-span-7">
          {filtered.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm text-[#9BA3B0]">Nessun token corrisponde ai filtri attuali.</p>
              <button
                onClick={() => { setFilter('ALL'); setQuery(''); }}
                className="mt-3 text-xs text-[#E8CA64] hover:underline"
              >
                Reimposta filtri
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[600px]">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[#7B8494] font-medium">
                    <th className="py-2.5 pl-4 pr-2">Token</th>
                    <th className="py-2.5 px-2 text-right">Prezzo</th>
                    <th className="py-2.5 px-2 text-right">Δ1h / Δ5m</th>
                    <th className="py-2.5 px-2 text-right">Liquidità</th>
                    <th className="py-2.5 px-2 text-right">Vol 1h</th>
                    <th className="py-2.5 px-2 text-right">Sic. / Opp.</th>
                    <th className="py-2.5 pl-2 pr-4">Esito</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {filtered.map((item) => {
                    const isSelected = selected?.token.address === item.token.address;
                    const t = item.token;
                    return (
                      <tr
                        key={t.address}
                        onClick={() => setSelectedMint(t.address)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#D4AF37]/10' : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <td className="py-3 pl-4 pr-2">
                          <div className="flex flex-col">
                            <span className="font-semibold text-[#F2F4F7]">{t.symbol}</span>
                            <span className="text-[11px] text-[#7B8494]">
                              {t.dexId} · {fmtAge(t.ageMinutes)}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-2 text-right font-mono tabular-nums text-[#F2F4F7]">
                          {fmtPriceUsd(t.priceUsd)}
                        </td>
                        <td className="py-3 px-2 text-right font-mono tabular-nums">
                          <span className={t.priceChange1h >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}>
                            {fmtPct(t.priceChange1h)}
                          </span>
                          <span className="text-[#7B8494] block text-[11px]">
                            5m {fmtPct(t.priceChange5m)}
                          </span>
                        </td>
                        <td className="py-3 px-2 text-right font-mono tabular-nums text-[#F2F4F7]">
                          {fmtUsdCompact(t.liquidityUsd)}
                        </td>
                        <td className="py-3 px-2 text-right font-mono tabular-nums text-[#9BA3B0]">
                          {fmtUsdCompact(t.volume1h)}
                        </td>
                        <td className="py-3 px-2 text-right font-mono tabular-nums">
                          <span className={item.safetyScore >= 70 ? 'text-[#10B981]' : item.safetyScore >= 50 ? 'text-[#F59E0B]' : 'text-[#EF4444]'}>
                            {item.safetyScore}
                          </span>
                          <span className="text-[#7B8494]"> / </span>
                          <span className="text-[#E8CA64]">{item.opportunityScore}</span>
                        </td>
                        <td className="py-3 pl-2 pr-4 font-medium whitespace-nowrap">
                          {item.verdict === 'APPROVATO' && (
                            <span className="text-[#10B981]">Approvato</span>
                          )}
                          {item.verdict === 'OSSERVAZIONE' && (
                            <span className="text-[#E8CA64]">Osserva</span>
                          )}
                          {item.verdict === 'SCARTATO' && (
                            <span className="text-[#EF4444]">Scartato</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Selected Token 11-Step Pipeline Inspector */}
        <aside className="panel-surface rounded-xl p-5 xl:col-span-5 xl:sticky xl:top-20 space-y-4">
          {!selected ? (
            <p className="text-xs text-[#9BA3B0] py-8 text-center">
              Seleziona un token dalla tabella per esaminare i controlli di sicurezza e i 11 passaggi di acquisto immediato.
            </p>
          ) : (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-lg font-bold text-[#F2F4F7] truncate">
                      {selected.token.symbol}
                    </h3>
                    <span
                      className={`text-xs font-semibold ${
                        selected.verdict === 'APPROVATO'
                          ? 'text-[#10B981]'
                          : selected.verdict === 'OSSERVAZIONE'
                          ? 'text-[#E8CA64]'
                          : 'text-[#EF4444]'
                      }`}
                    >
                      {selected.verdict}
                    </span>
                  </div>
                  <p className="text-xs text-[#7B8494] truncate">{selected.token.name}</p>
                </div>
                <a
                  href={selected.token.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Apri ${selected.token.symbol} su DexScreener`}
                  className="p-2 rounded-lg border border-white/[0.1] text-[#9BA3B0] hover:text-[#E8CA64] transition-colors shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/[0.06] text-xs">
                <div>
                  <p className="text-[#7B8494]">Sicurezza</p>
                  <p className="font-mono text-base font-semibold tabular-nums text-[#F2F4F7]">
                    {selected.safetyScore}/100
                  </p>
                </div>
                <div>
                  <p className="text-[#7B8494]">Opportunità</p>
                  <p className="font-mono text-base font-semibold tabular-nums text-[#E8CA64]">
                    {selected.opportunityScore}/100
                  </p>
                </div>
                <div>
                  <p className="text-[#7B8494]">Ordine stim.</p>
                  <p className="font-mono text-base font-semibold tabular-nums text-[#F2F4F7]">
                    {fmtEur(selected.suggestedSizeEur)}
                  </p>
                </div>
              </div>

              {/* Action buttons */}
              <div className="flex flex-wrap gap-2">
                {(() => {
                  const isHeld = state.positions.some((p) => p.tokenAddress === selected.token.address);
                  return (
                    <button
                      onClick={() => onPaperBuy(selected.token.address, Math.max(1, selected.suggestedSizeEur || state.riskConfig.maxSingleBuyEur))}
                      disabled={isHeld || busyMint === selected.token.address || state.emergencyStop || selected.token.jupiter?.sellable === false || selected.token.onChain?.freezeAuthorityRevoked === false}
                      className="flex-1 min-w-[140px] px-3 py-2 rounded-lg text-xs font-semibold bg-[#10B981] text-[#052016] hover:bg-[#34D399] transition-colors disabled:opacity-40 whitespace-nowrap"
                    >
                      {isHeld ? 'Già in portafoglio' : busyMint === selected.token.address ? 'Invio…' : 'Simula acquisto (€5)'}
                    </button>
                  );
                })()}
                <button
                  onClick={() => onLiveSwapBuy(selected)}
                  disabled={busyMint === selected.token.address || state.emergencyStop || selected.token.jupiter?.sellable === false}
                  className="flex-1 min-w-[140px] px-3 py-2 rounded-lg text-xs font-semibold border border-[#D4AF37]/50 text-[#E8CA64] hover:bg-[#D4AF37]/10 transition-colors disabled:opacity-40 whitespace-nowrap"
                >
                  Swap live Jupiter
                </button>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => onEnrichToken(selected.token.address)}
                  disabled={busyMint === selected.token.address}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-[#13171F] border border-white/[0.1] text-[#F2F4F7] hover:bg-white/[0.06] transition-colors disabled:opacity-50"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-[#E8CA64]" />
                  Verifica on-chain & Jupiter
                </button>
                <button
                  onClick={() => onInspectAi(selected.token.address)}
                  className="px-3 py-2 rounded-lg text-xs font-medium bg-[#13171F] border border-white/[0.1] text-[#F2F4F7] hover:bg-white/[0.06] transition-colors whitespace-nowrap"
                >
                  Apri 100 modelli
                </button>
              </div>

              {selected.criticalRisks.length > 0 && (
                <div className="rounded-lg border border-[#EF4444]/30 bg-[#EF4444]/10 p-3 text-xs space-y-1">
                  <p className="font-semibold text-[#F87171]">Rischi critici bloccanti</p>
                  {selected.criticalRisks.map((r, i) => (
                    <p key={i} className="text-[#F2F4F7]/80">· {r}</p>
                  ))}
                </div>
              )}

              {/* 11-Step Pipeline */}
              <div className="pt-2 border-t border-white/[0.06]">
                <h4 className="text-xs font-semibold text-[#F2F4F7] mb-2.5">
                  Pipeline di acquisto immediato (11 controlli)
                </h4>
                <ol className="space-y-2">
                  {selected.executionPipeline.map((step) => (
                    <li key={step.step} className="flex items-start gap-2.5 text-xs">
                      {step.status === 'PASS' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981] shrink-0 mt-0.5" />
                      ) : step.status === 'FAIL' ? (
                        <XCircle className="w-3.5 h-3.5 text-[#EF4444] shrink-0 mt-0.5" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-[#7B8494] shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <p className="font-medium text-[#F2F4F7]">
                          {step.step}. {step.label}
                        </p>
                        <p className="text-[11px] text-[#7B8494] leading-snug">{step.detail}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
