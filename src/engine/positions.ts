import { ClosedTrade, EvaluatedToken, Position, RiskConfig, TokenCandidate } from './types';
import { estimateTradeCostEur } from './risk';

export interface SellSignal {
  shouldSell: boolean;
  fractionToSell: number; // 0..1 of remaining position
  reason: string;
  label: 'STOP_LOSS' | 'TP1' | 'TP2' | 'TP3' | 'TRAILING_STOP' | 'LIQUIDITY_DROP' | 'RUG_ALERT' | 'MANUAL';
  markTp1?: boolean;
  markTp2?: boolean;
  markTp3?: boolean;
}

export function openPaperPosition(
  evaluated: EvaluatedToken,
  sizeEur: number,
  config: RiskConfig,
  now = Date.now()
): Position {
  const { token } = evaluated;
  const { feeEur, slippagePct } = estimateTradeCostEur(
    sizeEur,
    config,
    token.liquidityUsd,
    token.jupiter?.buyPriceImpactPct
  );
  // Apply adverse entry slippage to fill price
  const effectiveEntryPriceUsd = token.priceUsd * (1 + slippagePct / 100);
  const netInvestedUsd = (sizeEur - feeEur) / Math.max(config.usdEurRate, 0.01);
  const quantity = Math.max(0, netInvestedUsd / Math.max(effectiveEntryPriceUsd, 1e-12));

  return {
    id: `pos_${now}_${token.address.slice(0, 6)}`,
    mode: 'paper',
    tokenAddress: token.address,
    symbol: token.symbol,
    name: token.name,
    pairAddress: token.pairAddress,
    dexId: token.dexId,
    entryPriceUsd: effectiveEntryPriceUsd,
    currentPriceUsd: token.priceUsd,
    peakPriceUsd: token.priceUsd,
    entryLiquidityUsd: token.liquidityUsd,
    currentLiquidityUsd: token.liquidityUsd,
    initialInvestedEur: sizeEur,
    remainingCostBasisEur: sizeEur,
    initialQuantity: quantity,
    remainingQuantity: quantity,
    entryFeesEur: feeEur,
    entrySlippagePct: slippagePct,
    openedAt: now,
    updatedAt: now,
    tp1Hit: false,
    tp2Hit: false,
    tp3Hit: false,
    trailingActive: false,
    realizedPnlEur: 0,
    unrealizedPnlEur: -feeEur,
    unrealizedPnlPct: sizeEur > 0 ? (-feeEur / sizeEur) * 100 : 0,
    safetyScoreAtEntry: evaluated.safetyScore,
    opportunityScoreAtEntry: evaluated.opportunityScore,
    approvingGroups: evaluated.buyReasons,
    buyReasons: evaluated.buyReasons,
    entryIndicators: {
      volume1h: token.volume1h,
      buys1h: token.buys1h,
      sells1h: token.sells1h,
      priceChange5m: token.priceChange5m,
      priceChange1h: token.priceChange1h,
      liquidityUsd: token.liquidityUsd,
      ageMinutes: token.ageMinutes,
    },
    verifiedOnChain: false,
  };
}

export function refreshPositionMarket(
  position: Position,
  marketPriceUsd: number,
  marketLiquidityUsd: number,
  config: RiskConfig,
  now = Date.now()
): Position {
  const price = marketPriceUsd > 0 ? marketPriceUsd : position.currentPriceUsd;
  const liq = marketLiquidityUsd >= 0 ? marketLiquidityUsd : position.currentLiquidityUsd;
  const peakPriceUsd = Math.max(position.peakPriceUsd, price);
  const priceChangePct = position.entryPriceUsd > 0
    ? ((price - position.entryPriceUsd) / position.entryPriceUsd) * 100
    : 0;
  const trailingActive = position.trailingActive || priceChangePct >= config.trailingStopActivationPct;

  const grossValueUsd = position.remainingQuantity * price;
  const grossValueEur = grossValueUsd * config.usdEurRate;
  const estExitCost = estimateTradeCostEur(grossValueEur, config, liq);
  const netValueEur = Math.max(0, grossValueEur * (1 - estExitCost.slippagePct / 100) - estExitCost.feeEur);
  const unrealizedPnlEur = netValueEur - position.remainingCostBasisEur;
  const unrealizedPnlPct = position.remainingCostBasisEur > 0
    ? (unrealizedPnlEur / position.remainingCostBasisEur) * 100
    : 0;

  return {
    ...position,
    currentPriceUsd: price,
    peakPriceUsd,
    currentLiquidityUsd: liq,
    trailingActive,
    unrealizedPnlEur,
    unrealizedPnlPct,
    updatedAt: now,
  };
}

/**
 * Checks dynamic auto-sell rules in strict safety-first priority order:
 * 1) Rug/unsellable alert  2) Liquidity drop  3) Dynamic Stop Loss
 * 4) Trailing Stop  5) Progressive TP3 / TP2 / TP1
 */
export function evaluateAutoSellSignal(
  position: Position,
  config: RiskConfig,
  latestToken?: TokenCandidate
): SellSignal {
  const rawPriceGainPct = position.entryPriceUsd > 0
    ? ((position.currentPriceUsd - position.entryPriceUsd) / position.entryPriceUsd) * 100
    : 0;

  const peakDrawdownPct = position.peakPriceUsd > 0
    ? ((position.peakPriceUsd - position.currentPriceUsd) / position.peakPriceUsd) * 100
    : 0;

  const liqDropPct = position.entryLiquidityUsd > 0
    ? ((position.entryLiquidityUsd - position.currentLiquidityUsd) / position.entryLiquidityUsd) * 100
    : 0;

  if (latestToken) {
    if (latestToken.onChain?.freezeAuthorityRevoked === false || latestToken.onChain?.mintAuthorityRevoked === false) {
      return {
        shouldSell: true,
        fractionToSell: 1,
        label: 'RUG_ALERT',
        reason: 'Uscita di emergenza: rilevata autorità mint/freeze attiva sul contratto.',
      };
    }
    if (latestToken.jupiter?.sellable === false) {
      return {
        shouldSell: true,
        fractionToSell: 1,
        label: 'RUG_ALERT',
        reason: 'Allarme vendibilità: route di vendita Jupiter scomparsa.',
      };
    }
    if (
      latestToken.sells5m >= 15 &&
      latestToken.sells5m >= Math.max(latestToken.buys5m, 1) * 2.5 &&
      latestToken.priceChange5m <= -8
    ) {
      return {
        shouldSell: true,
        fractionToSell: 1,
        label: 'RUG_ALERT',
        reason: `Uscita anticipata: raffica di vendite rilevata (${latestToken.sells5m} sell vs ${latestToken.buys5m} buy in 5m).`,
      };
    }
  }

  if (liqDropPct >= config.liquidityDropExitPct && position.entryLiquidityUsd > 0) {
    return {
      shouldSell: true,
      fractionToSell: 1,
      label: 'LIQUIDITY_DROP',
      reason: `Deterioramento liquidità rilevato (-${liqDropPct.toFixed(1)}% rispetto all’ingresso).`,
    };
  }

  // Dynamic Stop Loss:
  // - After TP2 (+45%), lock remaining runner stop at +25%
  // - After TP1 (+20%), lock stop at +2% (covers fees/slippage)
  const dynamicStopPct = position.tp2Hit ? 25.0 : position.tp1Hit ? 2.0 : -Math.abs(config.stopLossPct);
  if (rawPriceGainPct <= dynamicStopPct) {
    return {
      shouldSell: true,
      fractionToSell: 1,
      label: position.tp2Hit || position.tp1Hit ? 'TRAILING_STOP' : 'STOP_LOSS',
      reason: position.tp2Hit
        ? `Protezione profitto post-TP2 attivata (${rawPriceGainPct.toFixed(1)}% ≤ +25.0%).`
        : position.tp1Hit
        ? `Protezione profitto post-TP1 attivata (${rawPriceGainPct.toFixed(1)}% ≤ +2.0%).`
        : `Stop Loss automatico attivato (${rawPriceGainPct.toFixed(1)}% ≤ -${config.stopLossPct}%).`,
    };
  }

  // Momentum-exhaustion Take Profit: bank gains >= +12% immediately if sellers overtake buyers
  if (
    latestToken &&
    rawPriceGainPct >= 12 &&
    latestToken.sells5m >= 10 &&
    latestToken.sells5m >= Math.max(latestToken.buys5m, 1) * 1.6 &&
    latestToken.priceChange5m <= -2
  ) {
    return {
      shouldSell: true,
      fractionToSell: 1,
      label: 'TRAILING_STOP',
      reason: `Incasso anticipato profitto (+${rawPriceGainPct.toFixed(1)}%): vendite in aumento (${latestToken.sells5m} sell vs ${latestToken.buys5m} buy / 5m).`,
    };
  }

  // Profit-protection floor: never let a +15% peak collapse back into a loss
  const peakGainPct = position.entryPriceUsd > 0
    ? ((position.peakPriceUsd - position.entryPriceUsd) / position.entryPriceUsd) * 100
    : 0;
  if (peakGainPct >= 15 && rawPriceGainPct <= 5) {
    return {
      shouldSell: true,
      fractionToSell: 1,
      label: 'TRAILING_STOP',
      reason: `Protezione guadagno: picco +${peakGainPct.toFixed(1)}% rientrato sotto +5.0%.`,
    };
  }

  if (position.trailingActive && peakDrawdownPct >= config.trailingStopDistancePct) {
    return {
      shouldSell: true,
      fractionToSell: 1,
      label: 'TRAILING_STOP',
      reason: `Trailing Stop attivato (-${peakDrawdownPct.toFixed(1)}% dal picco).`,
    };
  }

  // Stale loser rotation: free capital if a losing position stays negative >60 min with weak momentum
  const ageMinutes = (position.updatedAt - position.openedAt) / 60000;
  if (ageMinutes >= 60 && rawPriceGainPct <= -3 && (!latestToken || latestToken.priceChange5m < 0)) {
    return {
      shouldSell: true,
      fractionToSell: 1,
      label: 'STOP_LOSS',
      reason: `Rotazione capitale: posizione ferma in perdita da ${Math.round(ageMinutes)} min (${rawPriceGainPct.toFixed(1)}%).`,
    };
  }

  if (!position.tp3Hit && rawPriceGainPct >= config.tp3Pct) {
    return {
      shouldSell: true,
      fractionToSell: Math.min(1, Math.max(0.1, config.tp3SellShare)),
      label: 'TP3',
      reason: `Take Profit 3 raggiunto (+${rawPriceGainPct.toFixed(1)}% ≥ +${config.tp3Pct}%).`,
      markTp1: true,
      markTp2: true,
      markTp3: true,
    };
  }

  if (!position.tp2Hit && rawPriceGainPct >= config.tp2Pct) {
    return {
      shouldSell: true,
      fractionToSell: Math.min(0.9, Math.max(0.1, config.tp2SellShare)),
      label: 'TP2',
      reason: `Take Profit 2 raggiunto (+${rawPriceGainPct.toFixed(1)}% ≥ +${config.tp2Pct}%).`,
      markTp1: true,
      markTp2: true,
    };
  }

  if (!position.tp1Hit && rawPriceGainPct >= config.tp1Pct) {
    return {
      shouldSell: true,
      fractionToSell: Math.min(0.9, Math.max(0.1, config.tp1SellShare)),
      label: 'TP1',
      reason: `Take Profit 1 raggiunto (+${rawPriceGainPct.toFixed(1)}% ≥ +${config.tp1Pct}%).`,
      markTp1: true,
    };
  }

  return { shouldSell: false, fractionToSell: 0, label: 'MANUAL', reason: 'Posizione monitorata nei limiti.' };
}

export function executePaperSell(
  position: Position,
  signal: SellSignal,
  config: RiskConfig,
  now = Date.now()
): { updatedPosition: Position | null; closedTrade: ClosedTrade; proceedsEur: number } {
  const fraction = Math.max(0.05, Math.min(1, signal.fractionToSell));
  const sellFull = fraction >= 0.99;
  const qtyToSell = sellFull ? position.remainingQuantity : position.remainingQuantity * fraction;
  const costSliceEur = sellFull ? position.remainingCostBasisEur : position.remainingCostBasisEur * fraction;
  const entryFeeSliceEur = sellFull
    ? (position.entryFeesEur * (position.remainingCostBasisEur / Math.max(position.initialInvestedEur, 0.01)))
    : (position.entryFeesEur * (costSliceEur / Math.max(position.initialInvestedEur, 0.01)));

  const grossProceedsEur = qtyToSell * position.currentPriceUsd * config.usdEurRate;
  const exitCost = estimateTradeCostEur(grossProceedsEur, config, position.currentLiquidityUsd);
  const exitFillPriceUsd = position.currentPriceUsd * (1 - exitCost.slippagePct / 100);
  const proceedsAfterSlippageEur = qtyToSell * exitFillPriceUsd * config.usdEurRate;
  const netProceedsEur = Math.max(0, proceedsAfterSlippageEur - exitCost.feeEur);

  const grossPnlEur = grossProceedsEur - costSliceEur;
  const totalFeesEur = exitCost.feeEur + entryFeeSliceEur;
  const netPnlEur = netProceedsEur - costSliceEur;
  const netPnlPct = costSliceEur > 0 ? (netPnlEur / costSliceEur) * 100 : 0;

  const closedTrade: ClosedTrade = {
    id: `tr_${now}_${position.tokenAddress.slice(0, 6)}`,
    positionId: position.id,
    mode: position.mode,
    tokenAddress: position.tokenAddress,
    symbol: position.symbol,
    name: position.name,
    entryPriceUsd: position.entryPriceUsd,
    exitPriceUsd: exitFillPriceUsd,
    investedEur: costSliceEur,
    proceedsEur: netProceedsEur,
    grossPnlEur,
    totalFeesEur,
    entrySlippagePct: position.entrySlippagePct,
    exitSlippagePct: exitCost.slippagePct,
    netPnlEur,
    netPnlPct,
    openedAt: position.openedAt,
    closedAt: now,
    durationMinutes: Math.max(0.1, (now - position.openedAt) / 60000),
    exitReason: signal.reason,
    sellPortionLabel: sellFull ? '100%' : `${Math.round(fraction * 100)}%`,
    safetyScoreAtEntry: position.safetyScoreAtEntry,
    opportunityScoreAtEntry: position.opportunityScoreAtEntry,
    approvingGroups: position.approvingGroups,
    buyReasons: position.buyReasons,
    entryIndicators: position.entryIndicators,
    verifiedOnChain: false,
  };

  if (sellFull) {
    return { updatedPosition: null, closedTrade, proceedsEur: netProceedsEur };
  }

  const remainingQuantity = position.remainingQuantity - qtyToSell;
  const remainingCostBasisEur = position.remainingCostBasisEur - costSliceEur;
  const updatedPosition: Position = {
    ...position,
    remainingQuantity,
    remainingCostBasisEur,
    tp1Hit: position.tp1Hit || Boolean(signal.markTp1),
    tp2Hit: position.tp2Hit || Boolean(signal.markTp2),
    tp3Hit: position.tp3Hit || Boolean(signal.markTp3),
    realizedPnlEur: position.realizedPnlEur + netPnlEur,
    updatedAt: now,
  };

  return {
    updatedPosition: refreshPositionMarket(updatedPosition, position.currentPriceUsd, position.currentLiquidityUsd, config, now),
    closedTrade,
    proceedsEur: netProceedsEur,
  };
}
