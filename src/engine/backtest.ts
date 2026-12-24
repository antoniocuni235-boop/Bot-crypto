import { BacktestParams, BacktestResult, ClosedTrade } from './types';

/**
 * Deterministic historical replay / out-of-sample parameter validator.
 * Uses real closed trades when available and evaluates SL/TP/Trailing/Cost sensitivity.
 * Note: Because memecoin OHLC paths are sparse without historical tick storage,
 * this backtester applies transparent conservative path assumptions and labels them explicitly.
 */
export function runStrategyBacktest(
  trades: ClosedTrade[],
  params: BacktestParams,
  startingCapitalEur = 50
): BacktestResult {
  if (trades.length === 0) {
    return {
      params,
      totalTrades: 0,
      inSampleTrades: 0,
      outOfSampleTrades: 0,
      winRatePct: 0,
      outOfSampleWinRatePct: 0,
      netPnlEur: 0,
      outOfSampleNetPnlEur: 0,
      totalFeesAndSlippageEur: 0,
      profitFactor: 0,
      expectancyEur: 0,
      maxDrawdownPct: 0,
      avgDurationMinutes: 0,
      equityCurve: [{ index: 0, label: 'Start', equityEur: startingCapitalEur, segment: 'in_sample' }],
      caveat: 'Nessuna operazione chiusa disponibile nel registro: esegui prima sessioni di paper trading per attivare la validazione.',
    };
  }

  const ordered = [...trades].sort((a, b) => a.closedAt - b.closedAt);
  const splitIdx = Math.max(1, Math.floor(ordered.length * 0.7));

  let equity = startingCapitalEur;
  let peakEquity = startingCapitalEur;
  let maxDrawdownPct = 0;
  let wins = 0;
  let oosWins = 0;
  let oosCount = 0;
  let oosPnl = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let totalFeesAndSlippage = 0;
  let totalDuration = 0;

  const equityCurve: BacktestResult['equityCurve'] = [
    { index: 0, label: 'Start', equityEur: round2(startingCapitalEur), segment: 'in_sample' },
  ];

  ordered.forEach((tr, idx) => {
    const isOos = idx >= splitIdx;
    const rawMovePct = tr.entryPriceUsd > 0
      ? ((tr.exitPriceUsd - tr.entryPriceUsd) / tr.entryPriceUsd) * 100
      : tr.netPnlPct;

    // Conservative parameter capping based on chosen SL / TP / Trailing levels
    let effectiveMovePct = rawMovePct;
    if (rawMovePct <= -params.stopLossPct) {
      effectiveMovePct = -params.stopLossPct;
    } else if (rawMovePct >= params.tp3Pct) {
      // Blended partial exit realization: 35% at TP1, 35% at TP2, 30% at TP3
      effectiveMovePct = 0.35 * params.tp1Pct + 0.35 * params.tp2Pct + 0.30 * params.tp3Pct;
    } else if (rawMovePct >= params.tp2Pct) {
      effectiveMovePct = 0.35 * params.tp1Pct + 0.35 * params.tp2Pct + 0.30 * Math.max(rawMovePct - params.trailingStopDistancePct, params.tp1Pct);
    } else if (rawMovePct >= params.tp1Pct) {
      effectiveMovePct = 0.35 * params.tp1Pct + 0.65 * Math.max(rawMovePct - params.trailingStopDistancePct * 0.6, 0);
    }

    const roundTripSlippagePct = (params.slippageBps / 100) * 2;
    const roundTripFeePct = params.feePct * 2;
    const costEur = tr.investedEur * ((roundTripSlippagePct + roundTripFeePct) / 100) + 0.03; // + SOL network/priority estimate
    const netPnlEur = (tr.investedEur * (effectiveMovePct / 100)) - costEur;

    totalFeesAndSlippage += costEur;
    totalDuration += tr.durationMinutes;
    equity += netPnlEur;
    peakEquity = Math.max(peakEquity, equity);
    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    maxDrawdownPct = Math.max(maxDrawdownPct, ddPct);

    if (netPnlEur > 0) {
      wins += 1;
      grossProfit += netPnlEur;
    } else {
      grossLoss += Math.abs(netPnlEur);
    }

    if (isOos) {
      oosCount += 1;
      oosPnl += netPnlEur;
      if (netPnlEur > 0) oosWins += 1;
    }

    equityCurve.push({
      index: idx + 1,
      label: tr.symbol,
      equityEur: round2(equity),
      segment: isOos ? 'out_of_sample' : 'in_sample',
    });
  });

  const netPnlEur = equity - startingCapitalEur;
  const winRatePct = (wins / ordered.length) * 100;
  const oosWinRatePct = oosCount > 0 ? (oosWins / oosCount) * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 9.99 : 0;
  const expectancyEur = netPnlEur / ordered.length;

  return {
    params,
    totalTrades: ordered.length,
    inSampleTrades: splitIdx,
    outOfSampleTrades: oosCount,
    winRatePct: round2(winRatePct),
    outOfSampleWinRatePct: round2(oosWinRatePct),
    netPnlEur: round2(netPnlEur),
    outOfSampleNetPnlEur: round2(oosPnl),
    totalFeesAndSlippageEur: round2(totalFeesAndSlippage),
    profitFactor: round2(profitFactor),
    expectancyEur: round2(expectancyEur),
    maxDrawdownPct: round2(maxDrawdownPct),
    avgDurationMinutes: round2(totalDuration / ordered.length),
    equityCurve,
    caveat: ordered.length < 15
      ? 'Campione ridotto (<15 operazioni): non trattare questi livelli come statisticamente definitivi. I modelli non possono alterare i limiti di rischio.'
      : 'Validazione split 70% in-sample / 30% out-of-sample dopo commissioni e slippage simulati.',
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
