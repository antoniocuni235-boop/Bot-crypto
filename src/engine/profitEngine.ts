import {
  ClosedTrade,
  EvaluatedToken,
  FlashArbScanReport,
  FlashLoanRecord,
  LearningAnalyticsReport,
  LearningStrategyStat,
  MorphoTierCheck,
  MultiplierCategory,
  OpportunityVerificationStatus,
  OwnerFlashState,
  PersistedSystemState,
  ProfitOpportunity,
  RiskConfig,
  UnifiedAuditRecord,
} from './types';
import { simulateFlashLoanTradeAtSize } from './flashArb';

export const MORPHO_TARGET_TIERS_USDG = [
  1_000,
  10_000,
  50_000,
  100_000,
  500_000,
  1_000_000,
  5_000_000,
  10_000_000,
] as const;

export const MULTIPLIER_CATEGORIES: MultiplierCategory[] = [
  'x2',
  'x5',
  'x10',
  'x20',
  'x50',
  'x100',
  'x500',
];

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function classifyMultiplier(multiple: number): MultiplierCategory {
  if (multiple >= 300) return 'x500';
  if (multiple >= 80) return 'x100';
  if (multiple >= 35) return 'x50';
  if (multiple >= 14) return 'x20';
  if (multiple >= 7) return 'x10';
  if (multiple >= 3.5) return 'x5';
  return 'x2';
}

function formatTierLabel(usdg: number): string {
  if (usdg >= 1_000_000) return `${usdg / 1_000_000}M USDG`;
  if (usdg >= 1_000) return `${usdg / 1_000}k USDG`;
  return `${usdg} USDG`;
}

/**
 * Evaluates all 8 requested Morpho Flash Loan liquidity targets honestly
 * against real Morpho contract liquidity and real DEX pool depth.
 * NEVER forces a loan when liquidity/spread cannot repay atomically.
 */
export function evaluateMorphoLiquidityTiers(
  scan: FlashArbScanReport | null | undefined,
  minProfitEur = 0.5,
  usdEurRate = 0.92
): MorphoTierCheck[] {
  const morphoLiq = scan?.morphoUsdgLiquidity ?? 0;
  const topOpp = scan?.opportunities?.[0] ?? null;
  const gasEur = scan?.estimatedTxGasEur ?? 0.02;

  return MORPHO_TARGET_TIERS_USDG.map((tierUsdg) => {
    const availableInMorpho = morphoLiq > 0 ? morphoLiq >= tierUsdg : false;
    const withinContractLimit = morphoLiq > 0 ? tierUsdg <= morphoLiq * 0.85 : false;

    if (!topOpp) {
      return {
        tierUsdg,
        label: formatTierLabel(tierUsdg),
        availableInMorpho,
        withinContractLimit,
        dexLiquidityCoveragePct: 0,
        priceImpactPct: 0,
        dexFeesEur: round2(tierUsdg * 0.002 * usdEurRate),
        gasEur: round2(gasEur),
        expectedNetEur: 0,
        atomicRepayable: false,
        mevCompetition: tierUsdg >= 1_000_000 ? 'ALTA' : tierUsdg >= 50_000 ? 'MEDIA' : 'BASSA',
        verdict: availableInMorpho ? 'NO_GO' : 'IMPOSSIBLE',
        note: availableInMorpho
          ? 'Liquidità Morpho presente, ma nessuna coppia cross-DEX con spread reale attiva adesso.'
          : 'Dati liquidità Morpho non ancora sincronizzati o insufficienti.',
      };
    }

    const bottleneckPoolLiq = Math.max(Math.min(topOpp.poolBuyLiqUsd, topOpp.poolSellLiqUsd), 1);
    const dexLiquidityCoveragePct = round2(Math.min(100, (bottleneckPoolLiq / tierUsdg) * 100));
    const sim = simulateFlashLoanTradeAtSize({
      sizeUsdg: tierUsdg,
      buyPriceUsd: topOpp.buyPriceUsd,
      sellPriceUsd: topOpp.sellPriceUsd,
      poolBuyLiqUsd: topOpp.poolBuyLiqUsd,
      poolSellLiqUsd: topOpp.poolSellLiqUsd,
      gasCostEur: gasEur,
      usdEurRate,
      minProfitEur,
    });

    const tooDeepForDex = tierUsdg > bottleneckPoolLiq * 2.5 || sim.priceImpactPct >= 18;
    const atomicRepayable = availableInMorpho && withinContractLimit && !tooDeepForDex && sim.expectedNetEur >= minProfitEur;
    const mevCompetition: MorphoTierCheck['mevCompetition'] =
      tierUsdg >= 1_000_000 ? 'ALTA' : tierUsdg >= 50_000 ? 'MEDIA' : 'BASSA';

    let verdict: MorphoTierCheck['verdict'] = 'NO_GO';
    let note = '';

    if (!availableInMorpho || !withinContractLimit || tooDeepForDex) {
      verdict = 'IMPOSSIBLE';
      note = !availableInMorpho
        ? `Liquidità Morpho (${Math.round(morphoLiq).toLocaleString('it-IT')} USDG) inferiore al target.`
        : `Impatto prezzo ${sim.priceImpactPct.toFixed(1)}% eccessivo rispetto alle pool (${Math.round(bottleneckPoolLiq).toLocaleString('en-US')} USD). Prestito bloccato.`;
    } else if (sim.expectedNetEur >= minProfitEur) {
      verdict = 'GO';
      note = `Simulazione favorevole: +€${sim.expectedNetEur.toFixed(2)} netti dopo fee/slippage/gas (guard atomico attivo).`;
    } else {
      verdict = 'NO_GO';
      note = `Netto stimato €${sim.expectedNetEur.toFixed(2)} sotto soglia minima +€${minProfitEur}: nessun prestito avviato.`;
    }

    return {
      tierUsdg,
      label: formatTierLabel(tierUsdg),
      availableInMorpho,
      withinContractLimit,
      dexLiquidityCoveragePct,
      priceImpactPct: sim.priceImpactPct,
      dexFeesEur: sim.dexFeesEur,
      gasEur: sim.gasEur,
      expectedNetEur: sim.expectedNetEur,
      atomicRepayable,
      mevCompetition,
      verdict,
      note,
    };
  });
}

/**
 * Builds the ULTIMATE PROFIT OPPORTUNITY ENGINE dataset strictly from real live pools,
 * real Flash Arb scans, and confirmed ledger records. Never fabricates profits or guarantees.
 */
export function buildProfitOpportunityEngine(params: {
  evaluated: EvaluatedToken[];
  ownerFlash?: OwnerFlashState | null;
  flashLoanHistory?: FlashLoanRecord[];
  config: RiskConfig;
  now?: number;
}): ProfitOpportunity[] {
  const { evaluated, ownerFlash = null, flashLoanHistory = [], config, now = Date.now() } = params;
  const items: ProfitOpportunity[] = [];

  // 1. Confirmed real Morpho Flash Loans (EXECUTED)
  for (const rec of flashLoanHistory.filter((r) => r.status === 'CONFIRMED').slice(0, 6)) {
    const netEur = round2(rec.netProfitEur);
    const capitalEur = Math.max(0.05, round2(rec.gasEur));
    const multiple = netEur > 0 ? Math.max(2, round2(netEur / capitalEur)) : 1;
    items.push({
      id: `exec_${rec.id}`,
      symbol: rec.pairLabel.split('/')[0] || 'USDG',
      pairLabel: rec.pairLabel,
      network: 'Robinhood Chain 4663',
      engineType: 'FLASH_LOAN',
      multiplierCategory: classifyMultiplier(multiple),
      potentialMultiplier: multiple,
      capitalRequiredEur: capitalEur,
      flashLoanFundedUsdg: rec.amountUsdg,
      entryPriceUsd: 0,
      targetExitPriceUsd: 0,
      grossReturnPct: rec.amountUsdg > 0 ? round2((netEur / (rec.amountUsdg * config.usdEurRate)) * 100) : 0,
      totalCostsEur: round2(rec.gasEur),
      gasEur: round2(rec.gasEur),
      slippagePct: 0,
      feesEur: 0,
      expectedNetProfitEur: netEur,
      estimatedProbabilityPct: 100,
      worstCaseDescription: 'Transazione già confermata on-chain.',
      estimatedExecutionSec: 3,
      dataSource: 'Robinhood Chain 4663 On-Chain',
      simulationResult: 'PASS',
      status: 'EXECUTED',
      reason: rec.note,
      riskFlags: [],
      explorerUrl: rec.txHash ? `${ownerFlash?.config.explorerUrl ?? 'https://robinhoodchain.blockscout.com'}/tx/${rec.txHash}` : null,
      updatedAt: rec.timestamp,
    });
  }

  // 2. Live Robinhood Chain Morpho Flash Loan & Cross-DEX Arbitrage Opportunities
  const scan = ownerFlash?.scan ?? null;
  const minProfitEur = ownerFlash?.config.minProfitEur ?? 0.5;
  if (scan && scan.opportunities.length > 0) {
    for (const opp of scan.opportunities.slice(0, 6)) {
      const gasEur = round2(opp.gasCostEur);
      const dexFeeEur = round2((opp.optimalSizeUsdg * 0.003) * config.usdEurRate);
      const totalCostsEur = round2(gasEur + dexFeeEur);
      const netEur = round2(opp.optimalNetEur);
      const capitalForGas = Math.max(0.1, round2(gasEur * 5)); // realistic gas buffer
      const multiple = netEur > 0 ? Math.max(2, round2(netEur / capitalForGas)) : 1;
      const status: OpportunityVerificationStatus = opp.goReady
        ? 'VERIFIED'
        : opp.poolBuyLiqUsd < 10_000 || opp.poolSellLiqUsd < 10_000
        ? 'IMPOSSIBLE'
        : 'UNPROFITABLE';

      items.push({
        id: `flash_${opp.id}`,
        symbol: opp.tokenSymbol,
        pairLabel: `${opp.pairLabel} (${opp.dexBuy} → ${opp.dexSell})`,
        network: 'Robinhood Chain 4663',
        engineType: opp.dexBuy !== opp.dexSell ? 'DEX_ARB' : 'FLASH_LOAN',
        multiplierCategory: classifyMultiplier(multiple),
        potentialMultiplier: multiple,
        capitalRequiredEur: capitalForGas,
        flashLoanFundedUsdg: opp.optimalSizeUsdg,
        entryPriceUsd: opp.buyPriceUsd,
        targetExitPriceUsd: opp.sellPriceUsd,
        grossReturnPct: round2(opp.spreadPct),
        totalCostsEur,
        gasEur,
        slippagePct: opp.priceImpactOptimalPct,
        feesEur: dexFeeEur,
        expectedNetProfitEur: netEur,
        estimatedProbabilityPct: opp.goReady ? 68 : 12,
        worstCaseDescription: opp.goReady
          ? `Revert atomico se lo spread sparisce: perdita max ~€${gasEur.toFixed(2)} di gas (prestito rimborsato).`
          : 'Spread insufficiente: il guard impedisce la firma (€0 persi).',
        estimatedExecutionSec: 4,
        dataSource: 'DexScreener + Robinhood RPC 4663 + Morpho',
        simulationResult: opp.goReady ? 'PASS' : status === 'IMPOSSIBLE' ? 'BLOCKED' : 'REVERT',
        status,
        reason: opp.reason,
        riskFlags: opp.goReady
          ? ['Concorrenza MEV su spread cross-DEX']
          : [`Netto inferiore a soglia +€${minProfitEur}`, `Price impact ${opp.priceImpactOptimalPct.toFixed(2)}%`],
        explorerUrl: ownerFlash?.config.explorerUrl
          ? `${ownerFlash.config.explorerUrl}/address/${opp.tokenAddress}`
          : null,
        updatedAt: scan.scannedAt,
      });
    }
  } else {
    // Explicit honest NO_GO row when zero cross-DEX spreads exist right now
    items.push({
      id: 'morpho_scan_empty',
      symbol: 'USDG/WETH',
      pairLabel: 'Robinhood Chain · Cross-DEX Monitor',
      network: 'Robinhood Chain 4663',
      engineType: 'FLASH_LOAN',
      multiplierCategory: 'x10',
      potentialMultiplier: 1,
      capitalRequiredEur: 0.1,
      flashLoanFundedUsdg: 0,
      entryPriceUsd: 0,
      targetExitPriceUsd: 0,
      grossReturnPct: 0,
      totalCostsEur: round2(scan?.estimatedTxGasEur ?? 0.02),
      gasEur: round2(scan?.estimatedTxGasEur ?? 0.02),
      slippagePct: 0,
      feesEur: 0,
      expectedNetProfitEur: 0,
      estimatedProbabilityPct: 0,
      worstCaseDescription: 'Nessun prestito aperto finché lo spread reale non supera +€10.',
      estimatedExecutionSec: 4,
      dataSource: 'Robinhood RPC 4663 + DexScreener',
      simulationResult: 'NOT_RUN',
      status: 'UNPROFITABLE',
      reason: `In attesa di inefficienze reali ≥ +€${minProfitEur} (${Math.round(scan?.morphoUsdgLiquidity ?? 0).toLocaleString('it-IT')} USDG Morpho rilevati).`,
      riskFlags: ['Nessuna coppia cross-DEX profittevole rilevata adesso'],
      explorerUrl: 'https://robinhoodchain.blockscout.com',
      updatedAt: scan?.scannedAt ?? now,
    });
  }

  // 3. Solana Spot / Momentum / Liquidity / Multi-Hop opportunities derived from real scanner
  for (const ev of evaluated.slice(0, 14)) {
    const t = ev.token;
    const capEur = ev.suggestedSizeEur > 0 ? round2(ev.suggestedSizeEur) : round2(Math.min(config.maxSingleBuyEur, 5));
    const sellable = t.jupiter?.sellable;
    const mintOk = t.onChain?.mintAuthorityRevoked === true && t.onChain?.freezeAuthorityRevoked === true;
    const feesEur = round2(ev.estimatedFeesEur);
    const gasEur = round2(config.priorityFeeSol * config.solEurRate);
    const slipPct = round2(ev.estimatedSlippagePct);
    const totalCostsEur = round2(feesEur + gasEur + capEur * (slipPct / 100));

    // Conservative scenario multiple derived strictly from real market cap, age, liquidity & momentum (never promised!)
    const rawMultiple =
      t.marketCapUsd > 0 && t.marketCapUsd < 250_000 && t.liquidityUsd >= 35_000
        ? Math.min(500, Math.max(2, round2(1_500_000 / Math.max(t.marketCapUsd, 3_000))))
        : t.marketCapUsd > 0 && t.marketCapUsd < 2_000_000
        ? Math.min(50, Math.max(2, round2(4_000_000 / Math.max(t.marketCapUsd, 50_000))))
        : t.liquidityUsd >= 500_000
        ? 2.2
        : 3.5;

    // Realistic tactical target price (strictly bounded by TP1/TP2/TP3 for probability estimate)
    const targetMultiple =
      ev.verdict === 'APPROVATO' && sellable === true
        ? Math.min(rawMultiple, 10)
        : Math.min(rawMultiple, 500);
    const targetPrice = t.priceUsd * targetMultiple;
    const grossReturnPct = round2((targetMultiple - 1) * 100);
    // Honest expected net value weighted by conservative outcome chance (never promises full multiple!)
    const rawUpsideEur = capEur * (targetMultiple - 1) * 0.25;
    const stopLossDragEur = capEur * (config.stopLossPct / 100);
    const estWinProb =
      ev.verdict === 'APPROVATO' && sellable === true
        ? 0.42
        : ev.verdict === 'OSSERVAZIONE'
        ? 0.24
        : 0.08;
    const expectedNetProfitEur = round2(rawUpsideEur * estWinProb - stopLossDragEur * (1 - estWinProb) - totalCostsEur);

    // Strict honest classification
    let status: OpportunityVerificationStatus = 'RISKY';
    let simulationResult: ProfitOpportunity['simulationResult'] = 'WARN';
    const riskFlags: string[] = [...ev.criticalRisks];

    if (sellable === false || t.liquidityUsd < 10_000) {
      status = 'IMPOSSIBLE';
      simulationResult = 'BLOCKED';
      if (sellable === false) riskFlags.push('Vendita Jupiter bloccata / honeypot');
      if (t.liquidityUsd < 10_000) riskFlags.push('Liquidità insufficiente (<$10k)');
    } else if (ev.verdict === 'APPROVATO' && sellable === true && mintOk && expectedNetProfitEur > 0) {
      status = 'VERIFIED';
      simulationResult = 'PASS';
    } else if (expectedNetProfitEur <= 0 || ev.verdict === 'SCARTATO') {
      status = 'UNPROFITABLE';
      simulationResult = 'REVERT';
    } else {
      status = 'RISKY';
      simulationResult = sellable === null ? 'NOT_RUN' : 'WARN';
      if (sellable === null) riskFlags.push('Vendibilità Jupiter ancora da confermare');
    }

    const baseProb = Math.min(
      72,
      Math.max(
        4,
        Math.round(
          (ev.safetyScore * 0.4 + ev.opportunityScore * 0.4) /
            Math.max(1, Math.log2(targetMultiple + 1) * 0.85)
        )
      )
    );

    const engineType: ProfitOpportunity['engineType'] =
      (t.jupiter?.routeHops ?? 1) >= 2
        ? 'MULTI_HOP'
        : t.liquidityUsd >= 250_000 && Math.abs(t.priceChange1h) < 12
        ? 'DEFI_INEFFICIENCY'
        : 'SOLANA_SPOT';

    items.push({
      id: `sol_${t.address.slice(0, 12)}`,
      symbol: t.symbol,
      pairLabel: `${t.symbol}/SOL (${t.dexId})`,
      network: 'Solana',
      engineType,
      multiplierCategory: classifyMultiplier(rawMultiple),
      potentialMultiplier: round2(targetMultiple),
      capitalRequiredEur: capEur,
      flashLoanFundedUsdg: 0,
      entryPriceUsd: t.priceUsd,
      targetExitPriceUsd: targetPrice,
      grossReturnPct,
      totalCostsEur,
      gasEur,
      slippagePct: slipPct,
      feesEur,
      expectedNetProfitEur,
      estimatedProbabilityPct: status === 'IMPOSSIBLE' ? 0 : baseProb,
      worstCaseDescription:
        status === 'IMPOSSIBLE'
          ? 'Rischio perdita fino al 100%: ingresso vietato.'
          : `Stop loss automatico -${config.stopLossPct}% (-€${round2(capEur * (config.stopLossPct / 100) + totalCostsEur).toFixed(2)}); rischio gap/rug improvviso sempre presente sulle memecoin.`,
      estimatedExecutionSec: 6,
      dataSource:
        t.jupiter?.source === 'jupiter_api'
          ? 'DexScreener + Solana RPC + Jupiter'
          : 'DexScreener Live (Jupiter pending)',
      simulationResult,
      status,
      reason:
        status === 'VERIFIED'
          ? `Token verificato on-chain (LP $${Math.round(t.liquidityUsd).toLocaleString('en-US')}, Sicurezza ${ev.safetyScore}/100, vendita Jupiter OK). Upside ipotetico non garantito.`
          : ev.criticalRisks[0] ?? `Profilo ${ev.verdict} (Sicurezza ${ev.safetyScore}/100, Opp. ${ev.opportunityScore}/100).`,
      riskFlags: riskFlags.slice(0, 3),
      explorerUrl: `https://solscan.io/token/${t.address}`,
      updatedAt: ev.evaluatedAt,
    });
  }

  // Sort: EXECUTED first, then VERIFIED by expected net, then RISKY, UNPROFITABLE, IMPOSSIBLE
  const rank: Record<OpportunityVerificationStatus, number> = {
    EXECUTED: 0,
    VERIFIED: 1,
    RISKY: 2,
    UNPROFITABLE: 3,
    IMPOSSIBLE: 4,
  };
  return items.sort((a, b) => {
    if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
    return b.expectedNetProfitEur - a.expectedNetProfitEur;
  });
}

/**
 * Merges Paper/Live trades, pending orders, and Morpho Flash Loans into a unified audit ledger
 * with strict status labels: PAPER | SIMULATED | PENDING | CONFIRMED | REVERTED | FAILED.
 */
export function buildUnifiedAuditLedger(state: PersistedSystemState): UnifiedAuditRecord[] {
  const rows: UnifiedAuditRecord[] = [];
  const rhExplorer = state.ownerFlash?.config.explorerUrl || 'https://robinhoodchain.blockscout.com';

  for (const fl of state.flashLoanHistory ?? []) {
    const status: UnifiedAuditRecord['status'] =
      fl.status === 'CONFIRMED'
        ? 'CONFIRMED'
        : fl.status === 'SIMULATION_BLOCKED'
        ? 'SIMULATED'
        : fl.status === 'REVERTED_GUARD'
        ? 'REVERTED'
        : 'FAILED';
    rows.push({
      id: fl.id,
      timestamp: fl.timestamp,
      strategy: `Morpho Flash (${fl.dexBuy}→${fl.dexSell})`,
      network: 'Robinhood Chain 4663',
      tokenOrPair: fl.pairLabel,
      amountLabel: `${Math.round(fl.amountUsdg).toLocaleString('it-IT')} USDG`,
      gasEur: round2(fl.gasEur),
      feesEur: 0,
      slippagePct: 0,
      txHash: fl.txHash,
      explorerUrl: fl.txHash ? `${rhExplorer}/tx/${fl.txHash}` : null,
      status,
      netProfitEur: round2(fl.netProfitEur),
      note: fl.note,
    });
  }

  for (const o of state.pendingLiveOrders ?? []) {
    if (o.status !== 'AWAITING_SIGNATURE' && o.status !== 'REJECTED' && o.status !== 'FAILED') continue;
    rows.push({
      id: o.id,
      timestamp: o.createdAt,
      strategy: `Solana ${o.side}`,
      network: 'Solana',
      tokenOrPair: o.symbol,
      amountLabel: `€${o.amountEur.toFixed(2)}`,
      gasEur: round2(state.riskConfig.priorityFeeSol * state.riskConfig.solEurRate),
      feesEur: 0,
      slippagePct: round2(o.slippageBps / 100),
      txHash: o.txSignature ?? null,
      explorerUrl: o.txSignature ? `https://solscan.io/tx/${o.txSignature}` : null,
      status: o.status === 'AWAITING_SIGNATURE' ? 'PENDING' : 'FAILED',
      netProfitEur: 0,
      note: o.errorMessage ?? o.reason,
    });
  }

  for (const tr of state.closedTrades ?? []) {
    rows.push({
      id: tr.id,
      timestamp: tr.closedAt,
      strategy: tr.mode === 'paper' ? 'Solana Spot (Paper)' : 'Solana Spot (Live)',
      network: 'Solana',
      tokenOrPair: tr.symbol,
      amountLabel: `€${tr.investedEur.toFixed(2)} (${tr.sellPortionLabel})`,
      gasEur: round2(state.riskConfig.priorityFeeSol * state.riskConfig.solEurRate * 2),
      feesEur: round2(tr.totalFeesEur),
      slippagePct: round2(tr.entrySlippagePct + tr.exitSlippagePct),
      txHash: tr.txSignature ?? null,
      explorerUrl: tr.txSignature ? `https://solscan.io/tx/${tr.txSignature}` : null,
      status: tr.mode === 'paper' ? 'PAPER' : tr.verifiedOnChain ? 'CONFIRMED' : 'PENDING',
      netProfitEur: round2(tr.netPnlEur),
      note: tr.exitReason,
    });
  }

  return rows.sort((a, b) => b.timestamp - a.timestamp).slice(0, 200);
}

/**
 * Computes real statistical post-trade learning metrics from closed trades.
 * Never mutates hard risk parameters automatically.
 */
export function buildLearningAnalytics(closedTrades: ClosedTrade[]): LearningAnalyticsReport {
  if (closedTrades.length === 0) {
    return {
      totalClosed: 0,
      winRatePct: 0,
      netPnlEur: 0,
      totalFeesAndSlippageDragEur: 0,
      avgSlippagePct: 0,
      bestStrategy: 'In raccolta dati',
      worstStrategy: 'In raccolta dati',
      weakestDex: 'In raccolta dati',
      optimalSizeBucket: '€1–€2 (difensiva)',
      regimeShiftDetected: false,
      regimeLabel: 'RACCOLTA_INIZIALE',
      byExitReason: [],
      bySizeBucket: [],
      byHourBucket: [],
      recommendations: [
        'Accumula almeno 15–30 chiusure reali in Paper Trading prima di validare strategie out-of-sample.',
        'Mantieni attivi tutti i guard: stop loss -10%, riserva gas e simulazione Jupiter obbligatoria.',
      ],
      outOfSampleReady: false,
      safetyNote: 'I modelli di apprendimento non possono mai modificare autonomamente i limiti di sicurezza.',
    };
  }

  const wins = closedTrades.filter((t) => t.netPnlEur > 0).length;
  const netPnlEur = round2(closedTrades.reduce((s, t) => s + t.netPnlEur, 0));
  const totalFeesAndSlippageDragEur = round2(
    closedTrades.reduce((s, t) => s + t.totalFeesEur + (t.investedEur * (t.entrySlippagePct + t.exitSlippagePct)) / 100, 0)
  );
  const avgSlippagePct = round2(
    closedTrades.reduce((s, t) => s + t.entrySlippagePct + t.exitSlippagePct, 0) / closedTrades.length
  );

  const exitMap = new Map<string, ClosedTrade[]>();
  const sizeMap = new Map<string, ClosedTrade[]>();
  const hourMap = new Map<string, ClosedTrade[]>();

  for (const t of closedTrades) {
    const exitKey = /stop loss/i.test(t.exitReason)
      ? 'Stop Loss'
      : /tp1/i.test(t.exitReason)
      ? 'Take Profit 1'
      : /tp2|tp3/i.test(t.exitReason)
      ? 'Take Profit 2/3'
      : /trailing/i.test(t.exitReason)
      ? 'Trailing Stop'
      : /liquidità/i.test(t.exitReason)
      ? 'Calo Liquidità'
      : /rotazione/i.test(t.exitReason)
      ? 'Rotazione Capitale'
      : 'Manuale / Altro';

    exitMap.set(exitKey, [...(exitMap.get(exitKey) ?? []), t]);

    const sizeKey =
      t.investedEur <= 2 ? '≤ €2' : t.investedEur <= 4 ? '€2–€4' : '> €4';
    sizeMap.set(sizeKey, [...(sizeMap.get(sizeKey) ?? []), t]);

    const h = new Date(t.closedAt).getHours();
    const hKey = h < 6 ? '00–06' : h < 12 ? '06–12' : h < 18 ? '12–18' : '18–24';
    hourMap.set(hKey, [...(hourMap.get(hKey) ?? []), t]);
  }

  const toStats = (map: Map<string, ClosedTrade[]>): LearningStrategyStat[] =>
    Array.from(map.entries())
      .map(([label, list]) => ({
        label,
        trades: list.length,
        wins: list.filter((x) => x.netPnlEur > 0).length,
        winRatePct: round2((list.filter((x) => x.netPnlEur > 0).length / list.length) * 100),
        netPnlEur: round2(list.reduce((s, x) => s + x.netPnlEur, 0)),
        avgSlippagePct: round2(list.reduce((s, x) => s + x.entrySlippagePct + x.exitSlippagePct, 0) / list.length),
        avgFeesEur: round2(list.reduce((s, x) => s + x.totalFeesEur, 0) / list.length),
        avgHoldMin: round2(list.reduce((s, x) => s + x.durationMinutes, 0) / list.length),
      }))
      .sort((a, b) => b.netPnlEur - a.netPnlEur);

  const byExitReason = toStats(exitMap);
  const bySizeBucket = toStats(sizeMap);
  const byHourBucket = Array.from(hourMap.entries()).map(([bucket, list]) => ({
    bucket,
    trades: list.length,
    netPnlEur: round2(list.reduce((s, x) => s + x.netPnlEur, 0)),
  }));

  // Regime shift detection: compare most recent 5 trades vs older trades
  const ordered = [...closedTrades].sort((a, b) => b.closedAt - a.closedAt);
  const recent = ordered.slice(0, 5);
  const older = ordered.slice(5);
  const recentWr = recent.filter((t) => t.netPnlEur > 0).length / recent.length;
  const olderWr = older.length > 0 ? older.filter((t) => t.netPnlEur > 0).length / older.length : recentWr;
  const regimeShiftDetected = older.length >= 3 && Math.abs(recentWr - olderWr) >= 0.3;

  const recommendations: string[] = [];
  if (avgSlippagePct > 2.5) {
    recommendations.push(`Slippage medio elevato (${avgSlippagePct.toFixed(1)}%): privilegiare pool più profonde e ridurre ordini su pool sottili.`);
  }
  if (bySizeBucket[0]) {
    recommendations.push(`Fascia taglia più efficiente finora: ${bySizeBucket[0].label} (netto €${bySizeBucket[0].netPnlEur.toFixed(2)}).`);
  }
  if (netPnlEur < 0) {
    recommendations.push('Expectancy netta negativa sullo storico attuale: restare in Paper Trading finché il profit factor out-of-sample non supera 1.2.');
  } else {
    recommendations.push('Risultato storico positivo: continuare la validazione walk-forward prima di alzare la taglia.');
  }
  if (closedTrades.length < 15) {
    recommendations.push(`Campione ridotto (${closedTrades.length}/15): raccogliere altre chiusure prima del live automatico.`);
  }

  return {
    totalClosed: closedTrades.length,
    winRatePct: round2((wins / closedTrades.length) * 100),
    netPnlEur,
    totalFeesAndSlippageDragEur,
    avgSlippagePct,
    bestStrategy: byExitReason[0]?.label ?? '—',
    worstStrategy: byExitReason[byExitReason.length - 1]?.label ?? '—',
    weakestDex: avgSlippagePct > 2.5 ? 'Pool sottili Solana' : 'Nessun drag critico',
    optimalSizeBucket: bySizeBucket[0]?.label ?? '≤ €2',
    regimeShiftDetected,
    regimeLabel: regimeShiftDetected ? 'CAMBIO_REGIME' : netPnlEur >= 0 ? 'STABILE_POSITIVO' : 'DIFENSIVO',
    byExitReason,
    bySizeBucket,
    byHourBucket,
    recommendations,
    outOfSampleReady: closedTrades.length >= 15 && netPnlEur > 0,
    safetyNote: 'Nessun modello ML/RL può modificare autonomamente i limiti di sicurezza o lo stop loss.',
  };
}
