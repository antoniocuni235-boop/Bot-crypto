import {
  EvaluatedToken,
  ExecutionStepCheck,
  Position,
  RiskConfig,
  TokenCandidate,
} from './types';
import { runAllAnalyzers } from './analyzers';

export const DEFAULT_RISK_CONFIG: RiskConfig = {
  startingCapitalEur: 50,
  maxSingleBuyEur: 5,
  maxOpenPositions: 20,
  solGasReserve: 0.05,
  dailyLossLimitPct: 0,
  stopLossPct: 10,
  tp1Pct: 20,
  tp1SellShare: 0.4,
  tp2Pct: 45,
  tp2SellShare: 0.35,
  tp3Pct: 100,
  tp3SellShare: 1.0,
  trailingStopActivationPct: 15,
  trailingStopDistancePct: 7,
  liquidityDropExitPct: 18,
  maxSlippageBps: 100,
  priorityFeeSol: 0.0001,
  dexFeePct: 0.25,
  minLiquidityUsd: 15000,
  minSafetyScore: 60,
  minOpportunityScore: 52,
  maxConsecutiveApiErrors: 5,
  solEurRate: 145, // Fallback reference; refreshed from live API on server when reachable
  usdEurRate: 0.92,
  autoTradingEnabled: true,
  autoScannerEnabled: true,
  autoSignEnabled: true,
  mode: 'paper',
};

export interface RiskCheckContext {
  config: RiskConfig;
  cashEur: number;
  dayStartEquityEur: number;
  currentEquityEur: number;
  openPositions: Position[];
  emergencyStop: boolean;
  consecutiveApiErrors: number;
  operationalSolBalance?: number | null;
}

export function computeDailyLossPct(dayStartEquityEur: number, currentEquityEur: number): number {
  if (dayStartEquityEur <= 0) return 0;
  return ((dayStartEquityEur - currentEquityEur) / dayStartEquityEur) * 100;
}

export function estimateTradeCostEur(
  sizeEur: number,
  config: RiskConfig,
  liquidityUsd: number,
  jupiterPriceImpactPct?: number | null
): { feeEur: number; slippagePct: number; totalDragPct: number } {
  const networkFeeSol = 0.000005 + config.priorityFeeSol;
  const networkFeeEur = networkFeeSol * config.solEurRate;
  const dexFeeEur = sizeEur * (config.dexFeePct / 100);
  const feeEur = networkFeeEur + dexFeeEur;

  const sizeUsd = sizeEur / Math.max(config.usdEurRate, 0.01);
  const fallbackImpact = Math.min((sizeUsd / Math.max(liquidityUsd, 1)) * 100 * 2.5, 4.5);
  const rawSlippagePct = jupiterPriceImpactPct != null
    ? Math.max(jupiterPriceImpactPct + 0.25, 0.35)
    : Math.max(fallbackImpact + 0.35, 0.45);
  const slippagePct = Math.min(rawSlippagePct, config.maxSlippageBps / 100 + 0.5);

  const totalDragPct = sizeEur > 0 ? ((feeEur / sizeEur) * 100) + slippagePct : 0;
  return { feeEur, slippagePct, totalDragPct };
}

/**
 * Anti-martingale position sizing: NEVER doubles down after losses.
 * Automatically halves exposure when daily drawdown reaches >= 2%,
 * and strictly caps size at maxSingleBuyEur, available paper cash, and spendable live SOL.
 */
export function getLiveSpendableEur(ctx: RiskCheckContext): number | null {
  if (ctx.config.mode !== 'live_assisted' || ctx.operationalSolBalance == null) return null;
  const spendableSol = Math.max(0, ctx.operationalSolBalance - ctx.config.solGasReserve);
  return Math.round(spendableSol * Math.max(ctx.config.solEurRate, 1) * 100) / 100;
}

/**
 * Scales max single trade size to ~10% of actual spendable wallet equity (clamped €2..€50),
 * so connecting a €25, €120, or €500 wallet uses your real capital rather than assuming €50.
 */
export function computeAdaptiveOrderMaxEur(
  solBalance: number | null | undefined,
  solGasReserve: number,
  solEurRate: number,
  fallbackMax = 5
): number {
  if (solBalance == null) return fallbackMax;
  const spendableSol = Math.max(0, solBalance - solGasReserve);
  const spendableEur = spendableSol * Math.max(solEurRate, 1);
  if (spendableEur < 1.0) return fallbackMax;
  const tenPct = Math.round(spendableEur * 0.1 * 100) / 100;
  return Math.max(1, Math.min(50, tenPct));
}

export function calculateSafeOrderSizeEur(ctx: RiskCheckContext, safetyScore: number): number {
  const { config, cashEur } = ctx;
  const liveCap = getLiveSpendableEur(ctx);
  const availableCap = liveCap != null ? liveCap : cashEur;
  const hardCap = Math.min(config.maxSingleBuyEur, availableCap);
  if (hardCap < 1) return 0;

  const dailyLossPct = computeDailyLossPct(ctx.dayStartEquityEur, ctx.currentEquityEur);
  const drawdownThrottle = dailyLossPct >= 2 ? 0.5 : dailyLossPct >= 1 ? 0.75 : 1.0;

  const qualityFactor = safetyScore >= 85 ? 1.0 : safetyScore >= 78 ? 0.8 : 0.6;
  const rawSized = Math.round(config.maxSingleBuyEur * qualityFactor * drawdownThrottle * 100) / 100;
  // In explicit €1 micro-order mode, do not shrink below the €1 minimum gate when €1 is available.
  const sized = config.maxSingleBuyEur <= 1.5 && hardCap >= 1 ? Math.max(1, rawSized) : rawSized;
  return Math.max(0, Math.min(sized, hardCap));
}

export function checkGlobalRiskGates(ctx: RiskCheckContext): { allowed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (ctx.emergencyStop) {
    reasons.push('EMERGENCY STOP attivo: ogni nuova operazione è bloccata.');
  }
  if (ctx.consecutiveApiErrors >= ctx.config.maxConsecutiveApiErrors) {
    reasons.push(`Blocco anomalie API: ${ctx.consecutiveApiErrors} errori consecutivi.`);
  }
  const dailyLossPct = computeDailyLossPct(ctx.dayStartEquityEur, ctx.currentEquityEur);
  if (ctx.config.dailyLossLimitPct > 0 && dailyLossPct >= ctx.config.dailyLossLimitPct) {
    reasons.push(`Limite perdita giornaliera raggiunto (${dailyLossPct.toFixed(2)}% ≥ ${ctx.config.dailyLossLimitPct}%).`);
  }
  if (ctx.openPositions.length >= ctx.config.maxOpenPositions) {
    reasons.push(`Limite posizioni aperte raggiunto (${ctx.openPositions.length}/${ctx.config.maxOpenPositions}).`);
  }
  if (ctx.config.mode === 'paper' && ctx.cashEur < 1.0) {
    reasons.push(`Capitale Paper disponibile insufficiente (€${ctx.cashEur.toFixed(2)}).`);
  }
  if (ctx.config.mode === 'live_assisted') {
    if (ctx.operationalSolBalance == null) {
      reasons.push('Collega un wallet Phantom operativo per eseguire in Live Assistito.');
    } else if (ctx.operationalSolBalance <= ctx.config.solGasReserve) {
      reasons.push(`Riserva SOL gas protetta (${ctx.operationalSolBalance.toFixed(4)} ≤ ${ctx.config.solGasReserve} SOL).`);
    } else {
      const spendableEur = getLiveSpendableEur(ctx) ?? 0;
      if (spendableEur < 1.0) {
        reasons.push(`Capitale live spendibile insufficiente oltre la riserva gas (€${spendableEur.toFixed(2)}).`);
      }
    }
  }
  return { allowed: reasons.length === 0, reasons };
}

/**
 * Evaluates a token across all 100 analyzers AND builds the exact 11-step Instant Execution Pipeline.
 * Enforces anti-knife, anti-FOMO, and buyer-dominance filters so the bot stops buying crashing tokens.
 */
export function evaluateTokenCandidate(
  token: TokenCandidate,
  ctx: RiskCheckContext
): EvaluatedToken {
  const analysis = runAllAnalyzers(token);
  const { feeEur, slippagePct } = estimateTradeCostEur(
    ctx.config.maxSingleBuyEur,
    ctx.config,
    token.liquidityUsd,
    token.jupiter?.buyPriceImpactPct
  );

  const alreadyHolding = ctx.openPositions.some((p) => p.tokenAddress === token.address);
  const globalGate = checkGlobalRiskGates(ctx);
  const orderSizeEur = calculateSafeOrderSizeEur(ctx, analysis.safetyScore);

  const sellablePass = token.jupiter?.sellable === true || (token.jupiter?.sellable == null && token.sells1h >= 5);
  const aggressiveProfile = ctx.config.minSafetyScore <= 65;
  const fallingKnifeBlocked = aggressiveProfile
    ? token.priceChange5m < -5 || token.priceChange1h < -12
    : token.priceChange5m < -2.5 || token.priceChange1h < -5;
  const fomoTopBlocked = token.priceChange5m > 35 || token.priceChange1h > 180;
  const buyPressureOk = aggressiveProfile
    ? token.buys1h >= token.sells1h * 0.7 && token.buys5m >= token.sells5m * 0.65 && token.sells1h >= 3
    : token.buys1h > token.sells1h && token.buys5m >= token.sells5m * 0.9 && token.sells1h >= 5;
  const momentumQualityPass = !fallingKnifeBlocked && !fomoTopBlocked && buyPressureOk;

  const rugHardPass =
    analysis.criticalRisks.length === 0 &&
    token.onChain?.mintAuthorityRevoked !== false &&
    token.onChain?.freezeAuthorityRevoked !== false &&
    token.sells1h > 0 &&
    !fallingKnifeBlocked;

  const liqPass = token.liquidityUsd >= ctx.config.minLiquidityUsd;
  const scorePass =
    analysis.safetyScore >= ctx.config.minSafetyScore &&
    analysis.opportunityScore >= ctx.config.minOpportunityScore;
  const costPass = slippagePct <= ctx.config.maxSlippageBps / 100 + 0.1;
  const capitalPass = orderSizeEur >= 1 && !alreadyHolding && globalGate.allowed;

  const executionPipeline: ExecutionStepCheck[] = [
    {
      step: 1,
      label: 'Acquisizione dati mercato',
      status: token.priceUsd > 0 ? 'PASS' : 'FAIL',
      detail: `${token.dataOrigin === 'live_dexscreener' ? 'DexScreener live' : 'Cache di riferimento'} · $${token.priceUsd.toPrecision(4)}`,
    },
    {
      step: 2,
      label: 'Verifica vendibilità token',
      status: sellablePass ? 'PASS' : 'FAIL',
      detail: token.jupiter?.sellable === true
        ? `Route Jupiter sell confermata`
        : token.jupiter?.sellable === false
        ? `Bloccato: nessuna route vendita Jupiter`
        : `${token.sells1h} vendite reali rilevate nell’ultima ora`,
    },
    {
      step: 3,
      label: 'Controllo profondità liquidità',
      status: liqPass ? 'PASS' : 'FAIL',
      detail: `$${Math.round(token.liquidityUsd).toLocaleString('en-US')} (soglia $${ctx.config.minLiquidityUsd.toLocaleString('en-US')})`,
    },
    {
      step: 4,
      label: 'Analisi anti-rug & autorità',
      status: rugHardPass && momentumQualityPass ? 'PASS' : 'FAIL',
      detail: !rugHardPass
        ? `${analysis.criticalRisks[0] ?? (fallingKnifeBlocked ? 'Bloccato filtro anti-crollo (5m/1h negativo)' : 'Controllo di sicurezza fallito')}`
        : fomoTopBlocked
        ? `Bloccato anti-FOMO (rialzo eccessivo ${token.priceChange5m.toFixed(1)}% / 5m)`
        : !buyPressureOk
        ? `Pressione acquisto debole (${token.buys1h} buy vs ${token.sells1h} sell / 1h)`
        : `Nessun rischio critico · sicurezza ${analysis.safetyScore}/100`,
    },
    {
      step: 5,
      label: 'Calcolo prezzo ingresso',
      status: token.priceUsd > 0 ? 'PASS' : 'FAIL',
      detail: `$${token.priceUsd.toPrecision(5)} (${token.dexId})`,
    },
    {
      step: 6,
      label: 'Calcolo fee e slippage',
      status: costPass ? 'PASS' : 'FAIL',
      detail: `Slippage ~${slippagePct.toFixed(2)}% · Fee ~€${feeEur.toFixed(3)}`,
    },
    {
      step: 7,
      label: 'Controllo capitale e limiti',
      status: capitalPass ? 'PASS' : 'FAIL',
      detail: alreadyHolding
        ? 'Posizione già aperta su questo token'
        : globalGate.allowed
        ? ctx.config.mode === 'live_assisted'
          ? `Live spendibile €${(getLiveSpendableEur(ctx) ?? 0).toFixed(2)} (oltre gas ${ctx.config.solGasReserve} SOL) · posizioni ${ctx.openPositions.length}/${ctx.config.maxOpenPositions}`
          : `Disponibili €${ctx.cashEur.toFixed(2)} · posizioni ${ctx.openPositions.length}/${ctx.config.maxOpenPositions}`
        : globalGate.reasons[0],
    },
    {
      step: 8,
      label: 'Dimensionamento sicuro ordine',
      status: orderSizeEur >= 1 ? 'PASS' : 'FAIL',
      detail: `€${orderSizeEur.toFixed(2)} (max €${ctx.config.maxSingleBuyEur.toFixed(2)}, anti-martingala)`,
    },
    {
      step: 9,
      label: 'Invio ordine BUY autorizzato',
      status: !scorePass || !momentumQualityPass
        ? 'SKIP'
        : !ctx.config.autoTradingEnabled || ctx.emergencyStop
        ? 'PENDING'
        : sellablePass && liqPass && rugHardPass && costPass && capitalPass
        ? 'PENDING'
        : 'SKIP',
      detail: ctx.config.mode === 'paper'
        ? 'Pronto per esecuzione Paper Trading istantanea'
        : 'Prepara transazione Jupiter per firma Phantom',
    },
    {
      step: 10,
      label: 'Registrazione ledger e audit',
      status: 'PENDING',
      detail: 'Salvataggio indicatori ingresso per modulo apprendimento',
    },
    {
      step: 11,
      label: 'Verifica conferma on-chain',
      status: ctx.config.mode === 'paper' ? 'SKIP' : 'PENDING',
      detail: ctx.config.mode === 'paper'
        ? 'Modalità Paper: simulazione con prezzi e costi reali'
        : 'Attesa getSignatureStatuses Solana RPC',
    },
  ];

  let verdict: EvaluatedToken['verdict'] = 'SCARTATO';
  if (rugHardPass && momentumQualityPass && sellablePass && liqPass && costPass && scorePass) {
    verdict = 'APPROVATO';
  } else if (rugHardPass && token.liquidityUsd >= 15000 && analysis.safetyScore >= 64 && analysis.opportunityScore >= 56) {
    verdict = 'OSSERVAZIONE';
  }

  return {
    token,
    analyzers: analysis.analyzers,
    groupSummaries: analysis.groupSummaries,
    safetyScore: analysis.safetyScore,
    opportunityScore: analysis.opportunityScore,
    compositeScore: analysis.compositeScore,
    verdict,
    criticalRisks: analysis.criticalRisks,
    buyReasons: analysis.buyReasons,
    executionPipeline,
    suggestedSizeEur: orderSizeEur,
    estimatedFeesEur: feeEur,
    estimatedSlippagePct: slippagePct,
    evaluatedAt: Date.now(),
  };
}
