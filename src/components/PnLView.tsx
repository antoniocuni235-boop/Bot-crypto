import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PersistedSystemState } from '../engine/types';
import { PortfolioMetrics } from './OverviewView';
import { fmtEur } from '../utils/format';

interface PnLViewProps {
  state: PersistedSystemState;
  metrics: PortfolioMetrics;
}

export function PnLView({ state, metrics }: PnLViewProps) {
  const flashHistory = state.flashLoanHistory ?? [];
  const flashAttempted = flashHistory.length;
  const flashConfirmed = flashHistory.filter((f) => f.status === 'CONFIRMED');
  const flashFailed = flashHistory.filter((f) => f.status === 'FAILED' || f.status === 'REVERTED_GUARD');
  const flashRealProfitEur = flashConfirmed.reduce((s, f) => s + f.netProfitEur, 0);
  const flashGasEur = flashHistory.reduce((s, f) => s + f.gasEur, 0);

  const realizedWins = state.closedTrades.filter((t) => t.netPnlEur > 0).reduce((s, t) => s + t.netPnlEur, 0);
  const realizedLosses = state.closedTrades.filter((t) => t.netPnlEur <= 0).reduce((s, t) => s + t.netPnlEur, 0);

  const kpis = [
    { label: 'Saldo iniziale (Paper)', value: fmtEur(state.riskConfig.startingCapitalEur), color: 'text-[#F2F4F7]' },
    { label: 'Saldo attuale (Equity)', value: fmtEur(metrics.equityEur), color: 'text-[#E8CA64]' },
    { label: 'Capitale impegnato', value: fmtEur(metrics.investedEur), color: 'text-[#C7CDD8]' },
    { label: 'Capitale disponibile', value: fmtEur(metrics.cashEur), color: 'text-[#10B981]' },
    { label: 'Profitti realizzati', value: fmtEur(realizedWins, true), color: 'text-[#10B981]' },
    { label: 'Perdite realizzate', value: fmtEur(realizedLosses, true), color: 'text-[#F87171]' },
    { label: 'Commissioni totali', value: fmtEur(metrics.totalFeesEur), color: 'text-[#9BA3B0]' },
    { label: 'Gas Flash (4663)', value: fmtEur(flashGasEur), color: 'text-[#9BA3B0]' },
    { label: 'Profitto netto totale', value: fmtEur(metrics.totalNetPnlEur + flashRealProfitEur, true), color: metrics.totalNetPnlEur + flashRealProfitEur >= 0 ? 'text-[#10B981]' : 'text-[#F87171]' },
    { label: 'Operazioni aperte / chiuse', value: `${state.positions.length} / ${state.closedTrades.length}`, color: 'text-[#F2F4F7]' },
    { label: 'Prestiti tentati / confermati', value: `${flashAttempted} / ${flashConfirmed.length}`, color: 'text-[#E8CA64]' },
    { label: 'Prestiti falliti / bloccati', value: `${flashFailed.length}`, color: 'text-[#C7CDD8]' },
  ];

  return (
    <div className="space-y-5">
      <div className="border-b border-white/[0.07] pb-4">
        <p className="text-xs text-[#E8CA64] font-medium">Contabilità netta reale dopo fee, slippage e gas</p>
        <h1 className="font-display text-2xl font-bold text-[#F2F4F7] mt-0.5">
          Profit & Loss
        </h1>
        <p className="text-xs text-[#9BA3B0] mt-1">
          Il capitale preso in prestito tramite Flash Loan non viene mai sommato come profitto. I test Paper restano chiaramente separati dai risultati on-chain.
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 tabular-nums">
        {kpis.map((k) => (
          <div key={k.label} className="panel-surface rounded-xl p-4">
            <p className="text-[11px] text-[#9BA3B0]">{k.label}</p>
            <p className={`font-mono text-lg font-bold mt-1 ${k.color}`}>{k.value}</p>
          </div>
        ))}
      </div>

      <section className="panel-surface rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-sm font-bold text-[#F2F4F7]">Curva Equity Netta (EUR)</h2>
          <span className="font-mono text-xs text-[#9BA3B0] tabular-nums">
            Oggi {fmtEur(metrics.dailyPnlEur, true)} · 7g {fmtEur(metrics.weeklyPnlEur, true)} · 30g {fmtEur(metrics.monthlyPnlEur, true)}
          </span>
        </div>
        <div className="h-[280px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={state.equityHistory} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="goldEquityFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#D4AF37" stopOpacity={0.28} />
                  <stop offset="100%" stopColor="#D4AF37" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
              <XAxis dataKey="label" stroke="#7B8494" fontSize={10} />
              <YAxis stroke="#7B8494" fontSize={10} domain={['auto', 'auto']} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0C0F14',
                  borderColor: 'rgba(212,175,55,0.35)',
                  borderRadius: '8px',
                  fontSize: '12px',
                }}
              />
              <Area
                type="monotone"
                dataKey="equityEur"
                name="Equity EUR"
                stroke="#D4AF37"
                strokeWidth={2}
                fill="url(#goldEquityFill)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}
