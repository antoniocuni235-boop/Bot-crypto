import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
} from 'recharts';
import { ArrowUpRight, CheckCircle2, Clock, Rocket, ShieldAlert, TrendingDown, TrendingUp } from 'lucide-react';
import { AutoSignerStatus, OneClickChecklistItem, PendingLiveOrder, PersistedSystemState, Position } from '../engine/types';
import { fmtAddr, fmtDateTime, fmtDuration, fmtEur, fmtPct, fmtPriceUsd, fmtUsdCompact } from '../utils/format';
import { AiCouncilSection } from './AiCouncilSection';
import { Quantum1000Panel } from './Quantum1000Panel';

export interface PortfolioMetrics {
  cashEur: number;
  investedEur: number;
  openValueEur: number;
  liveInvestedEur?: number;
  liveOpenValueEur?: number;
  equityEur: number;
  realizedPnlEur: number;
  unrealizedPnlEur: number;
  totalNetPnlEur: number;
  totalFeesEur: number;
  winRatePct: number;
  maxDrawdownPct: number;
  dailyLossPct: number;
  dailyPnlEur: number;
  weeklyPnlEur: number;
  monthlyPnlEur: number;
}

interface OverviewViewProps {
  state: PersistedSystemState;
  metrics: PortfolioMetrics;
  autoSigner: AutoSignerStatus | null;
  onManualSell: (positionId: string, fraction: number) => void;
  onOpenScanner: () => void;
  onOpenOwner: () => void;
  onOpenWallet: () => void;
  onStartAllSystems: () => void;
  onAuthorizeLiveOrder: (order: PendingLiveOrder) => void;
  onStudyCouncil: () => void;
  onInspectToken: (mint: string) => void;
  oneClickChecklist?: OneClickChecklistItem[] | null;
  busyAction: string | null;
}

export function OverviewView({
  state,
  metrics,
  autoSigner,
  onManualSell,
  onOpenScanner,
  onOpenOwner,
  onOpenWallet,
  onStartAllSystems,
  onAuthorizeLiveOrder,
  onStudyCouncil,
  onInspectToken,
  oneClickChecklist = null,
  busyAction,
}: OverviewViewProps) {
  const { riskConfig, positions, closedTrades, pendingLiveOrders, stats, equityHistory, operationalWallet, ownerFlash } = state;
  const activePending = pendingLiveOrders.filter((o) => o.status === 'AWAITING_SIGNATURE');
  const netPositive = metrics.totalNetPnlEur >= 0;
  const hasRealWallet = Boolean(operationalWallet.connectedAddress && operationalWallet.solBalance != null);
  const realSol = operationalWallet.solBalance ?? 0;
  const realSolEur = operationalWallet.solEurValue ?? 0;
  const liveSpendableEur = Math.max(0, realSol - riskConfig.solGasReserve) * riskConfig.solEurRate;
  const realWalletTotalEur = realSolEur + (metrics.liveOpenValueEur ?? 0);
  const solBotRunning = !state.emergencyStop && riskConfig.autoScannerEnabled && riskConfig.autoTradingEnabled;
  const flashMonitorRunning = !state.emergencyStop && (ownerFlash?.config.autoMonitorEnabled !== false);
  const flashScan = ownerFlash?.scan ?? null;
  const flashHistory = state.flashLoanHistory ?? [];
  const confirmedLoans = flashHistory.filter((l) => l.status === 'CONFIRMED');
  const confirmedLoanProfitEur = confirmedLoans.reduce((sum, l) => sum + l.netProfitEur, 0);
  const confirmedLoanVolumeUsdg = confirmedLoans.reduce((sum, l) => sum + l.amountUsdg, 0);
  const workingMs = state.systemUptime?.totalWorkingMs ?? 0;
  const ethBalance = ownerFlash?.config.ethBalance ?? null;
  const ethEurValue =
    ethBalance != null ? ethBalance * (flashScan?.ethPriceUsd ?? 1600) * riskConfig.usdEurRate : null;
  const hasEthGas = ethBalance != null && ethBalance >= 0.00005;
  const aiCount = state.aiCouncil?.agents?.length ?? 12;
  const allRunning = solBotRunning && flashMonitorRunning;

  return (
    <div className="space-y-6">
      {/* Unified Extreme Gold Executive Vault Banner */}
      <section
        aria-label="Avvio rapido sistema completo"
        className="panel-elevated rounded-2xl p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="font-display text-base sm:text-lg font-extrabold tracking-tight gold-text-metal">
                Sistema Automatico 24/7 — 1.000 IA · {aiCount} Strategist · Solana · Morpho
              </h2>
              <span
                className={`font-mono text-[11px] font-semibold ${
                  allRunning ? 'text-[#10B981]' : 'text-[#F59E0B]'
                }`}
              >
                {allRunning ? 'ATTIVO ANCHE SE CHIUDI PHANTOM' : 'PRONTO ALL’AVVIO'}
              </span>
            </div>
            <div className="gold-divider" />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[#C7B998]">
              <span>
                Bot Solana:{' '}
                <strong className={solBotRunning ? 'text-[#10B981]' : 'text-[#F59E0B]'}>
                  {solBotRunning ? `Attivo (${positions.length}/${riskConfig.maxOpenPositions})` : 'In pausa'}
                </strong>
              </span>
              <span aria-hidden="true" className="hidden sm:inline text-[#D4AF37]/45">·</span>
              <span>
                Ordine min/max:{' '}
                <strong className="font-mono text-[#F4D77B] tabular-nums">€{riskConfig.maxSingleBuyEur.toFixed(2)}</strong>
              </span>
              <span aria-hidden="true" className="hidden sm:inline text-[#D4AF37]/45">·</span>
              <span>
                Soglia sicurezza:{' '}
                <strong className="font-mono text-[#F4D77B] tabular-nums">{riskConfig.minSafetyScore}/100</strong>
              </span>
              <span aria-hidden="true" className="hidden sm:inline text-[#D4AF37]/45">·</span>
              <span>
                Ore lavorate:{' '}
                <strong className="font-mono text-[#10B981] tabular-nums">{fmtDuration(workingMs)}</strong>
              </span>
              <span aria-hidden="true" className="hidden sm:inline text-[#D4AF37]/45">·</span>
              <button
                type="button"
                onClick={onOpenOwner}
                className="hover:underline text-left"
              >
                Prestiti Morpho 0-Fee:{' '}
                <strong className={flashScan?.status === 'GO' ? 'text-[#10B981]' : confirmedLoans.length > 0 ? 'text-[#10B981]' : 'text-[#F4D77B]'}>
                  {flashScan?.status === 'GO'
                    ? `GO +€${flashScan.bestNetEur.toFixed(2)}`
                    : confirmedLoans.length > 0
                    ? `${confirmedLoans.length} presi · ${fmtEur(confirmedLoanProfitEur, true)}`
                    : `In attesa GO ≥€${ownerFlash?.config.minProfitEur ?? 0.5} (0 presi · €0 persi)`}
                </strong>
              </button>
              <span aria-hidden="true" className="hidden sm:inline text-[#D4AF37]/45">·</span>
              <button
                type="button"
                onClick={autoSigner?.evmConfigured ? onOpenOwner : onOpenWallet}
                className="hover:underline text-left"
              >
                Firma Automatica:{' '}
                <strong className={autoSigner?.solanaConfigured || autoSigner?.evmConfigured ? 'text-[#10B981]' : 'text-[#F59E0B]'}>
                  {autoSigner?.solanaConfigured || autoSigner?.evmConfigured
                    ? `ATTIVA (${autoSigner.solanaConfigured ? 'SOL' : ''}${autoSigner.solanaConfigured && autoSigner.evmConfigured ? '+' : ''}${autoSigner.evmConfigured ? 'Morpho' : ''})`
                    : 'Solo su Phantom (o secret server opzionali)'}
                </strong>
              </button>
              {autoSigner?.lastAutoSolTxHash && (
                <>
                  <span aria-hidden="true" className="hidden sm:inline text-[#D4AF37]/45">·</span>
                  <span className="font-mono text-[11px] text-[#10B981]">
                    Ultima auto-tx SOL: {fmtAddr(autoSigner.lastAutoSolTxHash, 5, 4)}
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onStartAllSystems}
            disabled={busyAction === 'start_all'}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold border border-[#D4AF37]/45 bg-[#D4AF37]/[0.08] text-[#F4D77B] hover:bg-[#D4AF37]/18 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Rocket className="w-3.5 h-3.5" />
            {busyAction === 'start_all'
              ? 'Verifica 14 punti…'
              : 'Esegui verifica 14 punti'}
          </button>
        </div>

        {oneClickChecklist && oneClickChecklist.length > 0 && (
          <div className="pt-3 border-t border-white/[0.08] grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {oneClickChecklist.map((item) => (
              <div
                key={item.id}
                className="rounded-lg bg-[#0A0D12] border border-white/[0.07] p-2.5 text-xs space-y-0.5"
              >
                <div className="flex items-center gap-1.5 font-semibold text-[#F2F4F7]">
                  <span
                    className={
                      item.status === 'OK'
                        ? 'text-[#10B981]'
                        : item.status === 'INFO'
                        ? 'text-[#E8CA64]'
                        : 'text-[#F59E0B]'
                    }
                  >
                    {item.status === 'OK' ? '✓' : '•'}
                  </span>
                  <span className="truncate">{item.label}</span>
                </div>
                <p className="text-[11px] text-[#9BA3B0] leading-snug">{item.detail}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Top 5 KPI Strip — Extreme Gold */}
      <section aria-label="Riepilogo portafoglio" className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="kpi-gold-card rounded-xl p-4">
          <p className="text-xs text-[#A89B7E]">
            {hasRealWallet ? 'Saldo Phantom reale' : 'Equity Paper (demo)'}
          </p>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums gold-text-metal">
            {hasRealWallet ? fmtEur(realWalletTotalEur) : fmtEur(metrics.equityEur)}
          </p>
          <p className="mt-1 text-[11px] sm:text-xs text-[#8C7F64] tabular-nums">
            {hasRealWallet
              ? `${realSol.toFixed(4)} SOL · Spend. ${fmtEur(liveSpendableEur)}`
              : `Disp. ${fmtEur(metrics.cashEur)} · Inv. ${fmtEur(metrics.investedEur)}`}
          </p>
          {ethBalance != null && (
            <p className="mt-0.5 text-[11px] text-[#A89B7E] tabular-nums">
              Gas Morpho ETH: {fmtEur(ethEurValue ?? 0)} ({hasEthGas ? 'ok' : 'basso'})
            </p>
          )}
        </div>

        <div className="kpi-gold-card rounded-xl p-4">
          <p className="text-xs text-[#A89B7E]">Prestiti Morpho reali</p>
          <p
            className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
              confirmedLoanProfitEur > 0 ? 'text-[#10B981]' : 'text-[#F7F3E9]'
            }`}
          >
            {fmtEur(confirmedLoanProfitEur, confirmedLoanProfitEur > 0)}
          </p>
          <button
            type="button"
            onClick={onOpenOwner}
            className="mt-1 text-xs text-[#8C7F64] hover:text-[#F4D77B] tabular-nums text-left"
          >
            {confirmedLoans.length} presi
            {confirmedLoanVolumeUsdg > 0 ? ` · ${fmtUsdCompact(confirmedLoanVolumeUsdg)}` : ' · 0 perdite'}
          </button>
        </div>

        <div className="kpi-gold-card rounded-xl p-4">
          <p className="text-xs text-[#A89B7E]">Profitto bot Solana</p>
          <p
            className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
              netPositive ? 'text-[#10B981]' : 'text-[#EF4444]'
            }`}
          >
            {fmtEur(metrics.totalNetPnlEur, true)}
          </p>
          <p className="mt-1 text-xs text-[#8C7F64] tabular-nums">
            {closedTrades.length} chiuse ({metrics.winRatePct.toFixed(0)}% win) · {positions.length}/{riskConfig.maxOpenPositions} aperte
          </p>
        </div>

        <div className="kpi-gold-card rounded-xl p-4">
          <p className="text-xs text-[#A89B7E]">Ore di lavoro H24</p>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#10B981]">
            {fmtDuration(workingMs)}
          </p>
          <p className="mt-1 text-xs text-[#8C7F64] tabular-nums">
            {riskConfig.dailyLossLimitPct > 0
              ? `Stop giornaliero: ${metrics.dailyLossPct.toFixed(1)}% / ${riskConfig.dailyLossLimitPct}%`
              : 'Stop giornaliero: Disattivato'}
          </p>
        </div>

        <div className="kpi-gold-card rounded-xl p-4 col-span-2 lg:col-span-1">
          <p className="text-xs text-[#A89B7E]">Scanner 24/7</p>
          <p className="mt-1.5 font-mono text-2xl font-bold tabular-nums text-[#F7F3E9]">
            {stats.totalAnalyzed.toLocaleString('it-IT')}
          </p>
          <p className="mt-1 text-xs text-[#8C7F64] tabular-nums">
            Approvati {stats.totalSelected} · Scartati {stats.totalRejected}
          </p>
        </div>
      </section>

      {/* Real 1,000-Signal Quantitative AI Ensemble */}
      <Quantum1000Panel report={state.aiCouncil?.quantum1000Summary} compact />

      {/* Multi-Agent AI Research & Profit Council */}
      <AiCouncilSection
        council={state.aiCouncil}
        onStudyNow={onStudyCouncil}
        onInspectToken={onInspectToken}
        busy={busyAction === 'council'}
        compact
      />

      {/* Pending Live Phantom Signatures (when in Live Assisted mode) */}
      {activePending.length > 0 && (
        <section className="panel-surface gold-hairline rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#E8CA64]">
                Ordini Live in attesa di firma Phantom ({activePending.length})
              </h2>
              <p className="text-xs text-[#9BA3B0]">
                Nessuna transazione viene inviata senza tua autorizzazione esplicita sul wallet operativo.
              </p>
            </div>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {activePending.map((ord) => (
              <div key={ord.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#F2F4F7]">
                    {ord.side} {ord.symbol}{' '}
                    <span className="font-mono text-xs text-[#9BA3B0] tabular-nums">
                      · {fmtEur(ord.amountEur)} @ {fmtPriceUsd(ord.expectedPriceUsd)}
                    </span>
                  </p>
                  <p className="text-xs text-[#7B8494] truncate max-w-xl">{ord.reason}</p>
                </div>
                <button
                  onClick={() => onAuthorizeLiveOrder(ord)}
                  disabled={busyAction === ord.id}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {busyAction === ord.id ? 'Attendere Phantom…' : 'Autorizza e firma'}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Main Split: Equity Curve + Risk Allocation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <section className="panel-surface rounded-xl p-5 lg:col-span-8 flex flex-col">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F2F4F7]">Curva di Equity</h2>
              <p className="text-xs text-[#9BA3B0]">
                Valore netto in euro dopo commissioni Solana, DEX fee e slippage stimato
              </p>
            </div>
            <div className="text-xs text-[#9BA3B0] flex items-center gap-3 tabular-nums">
              <span>Oggi: <strong className={metrics.dailyPnlEur >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}>{fmtEur(metrics.dailyPnlEur, true)}</strong></span>
              <span aria-hidden="true">·</span>
              <span>7g: <strong className={metrics.weeklyPnlEur >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}>{fmtEur(metrics.weeklyPnlEur, true)}</strong></span>
              <span aria-hidden="true">·</span>
              <span>30g: <strong className={metrics.monthlyPnlEur >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}>{fmtEur(metrics.monthlyPnlEur, true)}</strong></span>
            </div>
          </div>

          <div className="h-[240px] w-full flex-1">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={equityHistory} margin={{ top: 8, right: 10, left: 2, bottom: 0 }}>
                <defs>
                  <linearGradient id="goldEquityFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={netPositive ? '#10B981' : '#D4AF37'} stopOpacity={0.28} />
                    <stop offset="95%" stopColor={netPositive ? '#10B981' : '#D4AF37'} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#7B8494', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  minTickGap={30}
                />
                <YAxis
                  width={56}
                  domain={['auto', 'auto']}
                  tick={{ fill: '#7B8494', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => `€${Number(v).toFixed(2)}`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#12161E',
                    borderColor: 'rgba(255,255,255,0.12)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#F2F4F7',
                  }}
                  formatter={(value) => [fmtEur(Number(value)), 'Equity']}
                />
                <Area
                  type="monotone"
                  dataKey="equityEur"
                  stroke={netPositive ? '#10B981' : '#D4AF37'}
                  strokeWidth={2}
                  fill="url(#goldEquityFill)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Capital & Strategy Summary */}
        <section className="panel-surface rounded-xl p-5 lg:col-span-4 flex flex-col justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F2F4F7]">Parametri operativi</h2>
            <p className="text-xs text-[#9BA3B0] mt-0.5">
              Regole rigide non modificabili dai modelli AI
            </p>

            <dl className="mt-4 divide-y divide-white/[0.06] text-xs">
              <div className="py-2 flex items-center justify-between gap-2">
                <dt className="text-[#9BA3B0]">
                  {hasRealWallet ? 'Saldo Phantom collegato' : 'Capitale Paper (demo)'}
                </dt>
                <dd className="font-mono tabular-nums text-[#F2F4F7]">
                  {hasRealWallet ? `${fmtEur(realSolEur)} (${realSol.toFixed(4)} SOL)` : fmtEur(riskConfig.startingCapitalEur)}
                </dd>
              </div>
              {hasRealWallet && riskConfig.mode === 'paper' && (
                <div className="py-2 flex items-center justify-between gap-2">
                  <dt className="text-[#9BA3B0]">Equity Paper (test)</dt>
                  <dd className="font-mono tabular-nums text-[#9BA3B0]">{fmtEur(metrics.equityEur)}</dd>
                </div>
              )}
              <div className="py-2 flex items-center justify-between gap-2">
                <dt className="text-[#9BA3B0]">Max singolo acquisto</dt>
                <dd className="font-mono tabular-nums text-[#E8CA64]">{fmtEur(riskConfig.maxSingleBuyEur)}</dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <dt className="text-[#9BA3B0]">Posizioni massime</dt>
                <dd className="font-mono tabular-nums text-[#F2F4F7]">{positions.length} / {riskConfig.maxOpenPositions}</dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <dt className="text-[#9BA3B0]">Stop loss dinamico</dt>
                <dd className="font-mono tabular-nums text-[#EF4444]">-{riskConfig.stopLossPct}%</dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <dt className="text-[#9BA3B0]">Take profit progressivo</dt>
                <dd className="font-mono tabular-nums text-[#10B981]">+{riskConfig.tp1Pct}% / +{riskConfig.tp2Pct}% / +{riskConfig.tp3Pct}%</dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <dt className="text-[#9BA3B0]">Trailing stop</dt>
                <dd className="font-mono tabular-nums text-[#F2F4F7]">Att. +{riskConfig.trailingStopActivationPct}% · Trail {riskConfig.trailingStopDistancePct}%</dd>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <dt className="text-[#9BA3B0]">Riserva gas Solana</dt>
                <dd className="font-mono tabular-nums text-[#F2F4F7]">{riskConfig.solGasReserve} SOL</dd>
              </div>
            </dl>
          </div>

          <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between text-xs">
            <span className="text-[#9BA3B0]">Cambio di riferimento</span>
            <span className="font-mono tabular-nums text-[#E8CA64]">
              1 SOL ≈ {fmtEur(riskConfig.solEurRate)}
            </span>
          </div>
        </section>
      </div>

      {/* Open Positions */}
      <section className="panel-surface rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#F2F4F7]">
              Posizioni aperte ({positions.length})
            </h2>
            <p className="text-xs text-[#9BA3B0]">
              Monitoraggio continuo per stop loss, trailing stop, take profit progressivo e deterioramento liquidità
            </p>
          </div>
          <button
            onClick={onOpenScanner}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E8CA64] hover:text-[#F5E096] transition-colors whitespace-nowrap shrink-0"
          >
            Apri scanner opportunità
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {positions.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm text-[#9BA3B0]">Nessuna posizione aperta in questo momento.</p>
            <p className="text-xs text-[#7B8494] mt-1">
              Lo scanner 24/7 acquista automaticamente solo quando un token supera tutti i controlli di sicurezza, oppure puoi simulare un ordine dallo Scanner.
            </p>
            <button
              onClick={onOpenScanner}
              className="mt-4 px-4 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors"
            >
              Esplora token rilevati
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[740px]">
              <thead>
                <tr className="border-b border-white/[0.08] text-[#7B8494] font-medium">
                  <th className="py-2.5 pr-3">Token</th>
                  <th className="py-2.5 px-3 text-right">Ingresso</th>
                  <th className="py-2.5 px-3 text-right">Attuale</th>
                  <th className="py-2.5 px-3 text-right">Investito</th>
                  <th className="py-2.5 px-3 text-right">PnL Netto</th>
                  <th className="py-2.5 px-3">Strategia attiva</th>
                  <th className="py-2.5 pl-3 text-right">Azione</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {positions.map((pos) => (
                  <PositionRow
                    key={pos.id}
                    pos={pos}
                    stopLossPct={riskConfig.stopLossPct}
                    onManualSell={onManualSell}
                    busy={busyAction === pos.id}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recent Closed Trades */}
      <section className="panel-surface rounded-xl p-5">
        <h2 className="font-display text-base font-semibold text-[#F2F4F7] mb-3">
          Ultime operazioni concluse ({closedTrades.length})
        </h2>
        {closedTrades.length === 0 ? (
          <p className="text-xs text-[#7B8494] py-4">
            Le operazioni chiuse (con motivo di uscita, fee, slippage e profitto netto) compariranno qui.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[680px]">
              <thead>
                <tr className="border-b border-white/[0.08] text-[#7B8494] font-medium">
                  <th className="py-2 pr-3">Token</th>
                  <th className="py-2 px-3">Chiusura</th>
                  <th className="py-2 px-3 text-right">Quota</th>
                  <th className="py-2 px-3 text-right">Fee & costi</th>
                  <th className="py-2 px-3 text-right">PnL Netto</th>
                  <th className="py-2 pl-3">Motivo uscita</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {closedTrades.slice(0, 6).map((tr) => (
                  <tr key={tr.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3">
                      <span className="font-medium text-[#F2F4F7]">{tr.symbol}</span>
                      <span className="ml-1.5 text-[#7B8494]">{tr.mode === 'paper' ? 'Paper' : 'Live'}</span>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[#9BA3B0]">
                      {fmtDateTime(tr.closedAt)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#F2F4F7]">
                      {tr.sellPortionLabel}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[#9BA3B0]">
                      {fmtEur(tr.totalFeesEur)}
                    </td>
                    <td
                      className={`py-2.5 px-3 font-mono tabular-nums text-right font-medium ${
                        tr.netPnlEur >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'
                      }`}
                    >
                      {fmtEur(tr.netPnlEur, true)} ({fmtPct(tr.netPnlPct)})
                    </td>
                    <td className="py-2.5 pl-3 text-[#9BA3B0] max-w-[260px] truncate">{tr.exitReason}</td>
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

function PositionRow({
  pos,
  stopLossPct,
  onManualSell,
  busy,
}: {
  pos: Position;
  stopLossPct: number;
  onManualSell: (id: string, fraction: number) => void;
  busy: boolean;
}) {
  const up = pos.unrealizedPnlEur >= 0;
  return (
    <tr className="hover:bg-white/[0.02]">
      <td className="py-3 pr-3">
        <div className="flex flex-col">
          <span className="font-medium text-[#F2F4F7] text-sm">{pos.symbol}</span>
          <span className="text-[11px] text-[#7B8494]">
            {pos.dexId} · Sicurezza {pos.safetyScoreAtEntry}/100 · LP {fmtUsdCompact(pos.currentLiquidityUsd)}
          </span>
        </div>
      </td>
      <td className="py-3 px-3 font-mono tabular-nums text-right text-[#9BA3B0]">
        {fmtPriceUsd(pos.entryPriceUsd)}
      </td>
      <td className="py-3 px-3 font-mono tabular-nums text-right text-[#F2F4F7]">
        {fmtPriceUsd(pos.currentPriceUsd)}
      </td>
      <td className="py-3 px-3 font-mono tabular-nums text-right text-[#F2F4F7]">
        {fmtEur(pos.remainingCostBasisEur)}
      </td>
      <td className="py-3 px-3 font-mono tabular-nums text-right">
        <span className={`inline-flex items-center gap-1 font-medium ${up ? 'text-[#10B981]' : 'text-[#EF4444]'}`}>
          {up ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
          {fmtEur(pos.unrealizedPnlEur, true)} ({fmtPct(pos.unrealizedPnlPct)})
        </span>
      </td>
      <td className="py-3 px-3 text-[#9BA3B0]">
        <div className="flex items-center gap-2">
          {pos.tp1Hit ? (
            <span className="inline-flex items-center gap-1 text-[#10B981]">
              <CheckCircle2 className="w-3.5 h-3.5" /> TP1
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[#7B8494]">
              <Clock className="w-3.5 h-3.5" /> Attesa TP1
            </span>
          )}
          <span aria-hidden="true">·</span>
          <span>
            {pos.tp2Hit
              ? 'Stop +25%'
              : pos.trailingActive
              ? 'Trailing attivo'
              : pos.tp1Hit
              ? 'Stop +2%'
              : `SL -${stopLossPct}%`}
          </span>
        </div>
      </td>
      <td className="py-3 pl-3 text-right">
        <div className="inline-flex items-center gap-1.5">
          <button
            onClick={() => onManualSell(pos.id, 0.5)}
            disabled={busy}
            className="px-2.5 py-1.5 rounded-md border border-white/[0.12] text-[#F2F4F7] hover:bg-white/[0.06] transition-colors whitespace-nowrap disabled:opacity-50"
          >
            Vendi 50%
          </button>
          <button
            onClick={() => onManualSell(pos.id, 1)}
            disabled={busy}
            className="px-2.5 py-1.5 rounded-md bg-[#EF4444]/15 text-[#F87171] border border-[#EF4444]/30 hover:bg-[#EF4444]/25 transition-colors whitespace-nowrap disabled:opacity-50"
          >
            Chiudi 100%
          </button>
        </div>
      </td>
    </tr>
  );
}

export function EmergencyBanner({ reason, onRearm, busy }: { reason: string | null; onRearm: () => void; busy: boolean }) {
  return (
    <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 p-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-start gap-3">
        <ShieldAlert className="w-5 h-5 text-[#EF4444] shrink-0 mt-0.5" />
        <div>
          <p className="text-sm font-semibold text-[#F87171]">EMERGENCY STOP ATTIVO</p>
          <p className="text-xs text-[#F2F4F7]/80 mt-0.5">
            {reason || 'Tutti gli acquisti e le vendite automatiche sono sospesi.'}
          </p>
        </div>
      </div>
      <button
        onClick={onRearm}
        disabled={busy}
        className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#13171F] border border-white/[0.18] text-[#F2F4F7] hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
      >
        Riattiva sistema
      </button>
    </div>
  );
}
