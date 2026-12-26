import test from 'node:test';
import assert from 'node:assert/strict';
import { ANALYZER_GROUPS, runAllAnalyzers, TOTAL_ANALYZER_COUNT } from './analyzers';
import {
  DEFAULT_RISK_CONFIG,
  calculateSafeOrderSizeEur,
  checkGlobalRiskGates,
  computeAdaptiveOrderMaxEur,
  evaluateTokenCandidate,
  getLiveSpendableEur,
} from './risk';
import { buildAiCouncilReport } from './aiCouncil';
import { buildQuantum1000Report } from './quantum1000';
import {
  MORPHO_TARGET_TIERS_USDG,
  buildLearningAnalytics,
  buildProfitOpportunityEngine,
  buildUnifiedAuditLedger,
  evaluateMorphoLiquidityTiers,
} from './profitEngine';
import { runAll100ProfitModules } from './v3';
import {
  DEFAULT_OWNER_EVM_CONFIG,
  ROBINHOOD_CHAIN_DEFAULTS,
  encodeExecuteFlashArbCalldata,
  encodeOwnerFlashDeployData,
  encodeUniswapExactInputSingle,
  evaluateCrossDexFlashArb,
  simulateFlashLoanTradeAtSize,
} from './flashArb';
import { FLASH_ARB_BYTECODE } from './flashArbArtifact';
import { evaluateAutoSellSignal, executePaperSell, openPaperPosition, refreshPositionMarket } from './positions';
import { runStrategyBacktest } from './backtest';
import { TokenCandidate } from './types';
import bs58 from 'bs58';
import { Keypair, SystemProgram, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { generatePrivateKey } from 'viem/accounts';
import {
  parseEvmBotAccount,
  parseSolanaBotKeypair,
  shouldAutoExecuteFlashLoan,
  signJupiterBase64Transaction,
} from '../server/autoSigner';

function makeHealthyToken(): TokenCandidate {
  return {
    address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    pairAddress: '8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj',
    dexId: 'raydium',
    symbol: 'NOVA',
    name: 'Nova Meme',
    priceUsd: 0.0024,
    liquidityUsd: 88000,
    fdvUsd: 620000,
    marketCapUsd: 620000,
    volume5m: 9500,
    volume1h: 72000,
    volume6h: 290000,
    volume24h: 640000,
    priceChange5m: 6.4,
    priceChange1h: 28.5,
    priceChange6h: 54.0,
    priceChange24h: 82.0,
    buys5m: 29,
    sells5m: 15,
    buys1h: 195,
    sells1h: 112,
    buys24h: 1420,
    sells24h: 1090,
    pairCreatedAt: Date.now() - 180 * 60000,
    ageMinutes: 180,
    hasTwitter: true,
    hasTelegram: true,
    hasWebsite: true,
    boostAmount: 100,
    url: 'https://dexscreener.com/solana/test',
    dataOrigin: 'live_dexscreener',
    onChain: {
      mintAuthorityRevoked: true,
      freezeAuthorityRevoked: true,
      decimals: 6,
      supply: 1_000_000_000,
      top1HolderPct: 4.5,
      top10HoldersPct: 24.0,
      largestAccountsChecked: true,
      source: 'solana_rpc',
      checkedAt: Date.now(),
    },
    jupiter: {
      sellable: true,
      buyRouteAvailable: true,
      sellRouteAvailable: true,
      buyPriceImpactPct: 0.12,
      sellPriceImpactPct: 0.15,
      roundTripLossPct: 0.85,
      routeHops: 1,
      checkedAt: Date.now(),
      source: 'jupiter_api',
    },
  };
}

function makeRugToken(): TokenCandidate {
  const base = makeHealthyToken();
  return {
    ...base,
    address: 'BadRug1111111111111111111111111111111111111',
    symbol: 'SCAMFREE',
    name: 'Free Airdrop Claim',
    liquidityUsd: 3200,
    sells5m: 0,
    sells1h: 0,
    priceChange5m: -32,
    onChain: {
      mintAuthorityRevoked: false,
      freezeAuthorityRevoked: false,
      decimals: 6,
      supply: 1_000_000_000,
      top1HolderPct: 48,
      top10HoldersPct: 92,
      largestAccountsChecked: true,
      source: 'solana_rpc',
      checkedAt: Date.now(),
    },
    jupiter: {
      sellable: false,
      buyRouteAvailable: true,
      sellRouteAvailable: false,
      buyPriceImpactPct: 4.2,
      sellPriceImpactPct: null,
      roundTripLossPct: null,
      routeHops: 4,
      checkedAt: Date.now(),
      source: 'jupiter_api',
    },
  };
}

test('exactly 100 distinct analyzers exist across all 12 groups', () => {
  assert.equal(TOTAL_ANALYZER_COUNT, 100);
  assert.equal(ANALYZER_GROUPS.length, 12);
  const res = runAllAnalyzers(makeHealthyToken());
  assert.equal(res.analyzers.length, 100);
  const ids = new Set(res.analyzers.map((a) => a.id));
  assert.equal(ids.size, 100);
  for (const a of res.analyzers) {
    assert.ok(a.score >= 0 && a.score <= 100);
  }
});

test('healthy token passes safety and gets APPROVATO while rug token is SCARTATO', () => {
  const ctx = {
    config: DEFAULT_RISK_CONFIG,
    cashEur: 50,
    dayStartEquityEur: 50,
    currentEquityEur: 50,
    openPositions: [],
    emergencyStop: false,
    consecutiveApiErrors: 0,
  };
  const good = evaluateTokenCandidate(makeHealthyToken(), ctx);
  assert.equal(good.verdict, 'APPROVATO');
  assert.ok(good.safetyScore >= 70);
  assert.equal(good.criticalRisks.length, 0);
  assert.ok(good.executionPipeline.length === 11);

  const rug = evaluateTokenCandidate(makeRugToken(), ctx);
  assert.equal(rug.verdict, 'SCARTATO');
  assert.ok(rug.safetyScore <= 25);
  assert.ok(rug.criticalRisks.length >= 3);
});

test('risk engine supports 20 max positions, dailyLossLimitPct 0 (€5 off), and explicit daily loss cap', () => {
  assert.equal(DEFAULT_RISK_CONFIG.maxOpenPositions, 20);
  assert.equal(DEFAULT_RISK_CONFIG.dailyLossLimitPct, 0);

  const stopped = checkGlobalRiskGates({
    config: DEFAULT_RISK_CONFIG,
    cashEur: 50,
    dayStartEquityEur: 50,
    currentEquityEur: 50,
    openPositions: [],
    emergencyStop: true,
    consecutiveApiErrors: 0,
  });
  assert.equal(stopped.allowed, false);

  // When dailyLossLimitPct is 0 (€5 cap removed), a -5.6% loss does NOT freeze the bot
  const noDailyStop = checkGlobalRiskGates({
    config: DEFAULT_RISK_CONFIG,
    cashEur: 44,
    dayStartEquityEur: 50,
    currentEquityEur: 44.5,
    openPositions: [],
    emergencyStop: false,
    consecutiveApiErrors: 0,
  });
  assert.equal(noDailyStop.allowed, true);

  // Explicit dailyLossLimitPct: 5 still enforces daily stop when configured
  const explicitDailyLoss = checkGlobalRiskGates({
    config: { ...DEFAULT_RISK_CONFIG, dailyLossLimitPct: 5 },
    cashEur: 47,
    dayStartEquityEur: 50,
    currentEquityEur: 47.2, // -5.6% loss
    openPositions: [],
    emergencyStop: false,
    consecutiveApiErrors: 0,
  });
  assert.equal(explicitDailyLoss.allowed, false);

  const sized = calculateSafeOrderSizeEur({
    config: DEFAULT_RISK_CONFIG,
    cashEur: 50,
    dayStartEquityEur: 50,
    currentEquityEur: 50,
    openPositions: [],
    emergencyStop: false,
    consecutiveApiErrors: 0,
  }, 95);
  assert.ok(sized > 0 && sized <= 5);
});

test('position engine triggers stop loss, progressive TP1, trailing stop, and liquidity drop exits', () => {
  const ctx = {
    config: DEFAULT_RISK_CONFIG,
    cashEur: 50,
    dayStartEquityEur: 50,
    currentEquityEur: 50,
    openPositions: [],
    emergencyStop: false,
    consecutiveApiErrors: 0,
  };
  const evaluated = evaluateTokenCandidate(makeHealthyToken(), ctx);
  const pos = openPaperPosition(evaluated, 5, DEFAULT_RISK_CONFIG, 1000);

  // Stop loss -15%
  const slPos = refreshPositionMarket(pos, pos.entryPriceUsd * 0.84, pos.entryLiquidityUsd, DEFAULT_RISK_CONFIG, 2000);
  const slSig = evaluateAutoSellSignal(slPos, DEFAULT_RISK_CONFIG);
  assert.equal(slSig.shouldSell, true);
  assert.equal(slSig.label, 'STOP_LOSS');

  // TP1 +25% partial sell
  const tp1Pos = refreshPositionMarket(pos, pos.entryPriceUsd * 1.28, pos.entryLiquidityUsd, DEFAULT_RISK_CONFIG, 3000);
  const tp1Sig = evaluateAutoSellSignal(tp1Pos, DEFAULT_RISK_CONFIG);
  assert.equal(tp1Sig.shouldSell, true);
  assert.equal(tp1Sig.label, 'TP1');
  const { updatedPosition, closedTrade } = executePaperSell(tp1Pos, tp1Sig, DEFAULT_RISK_CONFIG, 3000);
  assert.ok(updatedPosition !== null);
  assert.equal(updatedPosition!.tp1Hit, true);
  assert.ok(closedTrade.netPnlEur > 0);
  assert.ok(closedTrade.totalFeesEur > 0);

  // Liquidity drop exit
  const liqPos = refreshPositionMarket(pos, pos.entryPriceUsd * 1.02, pos.entryLiquidityUsd * 0.6, DEFAULT_RISK_CONFIG, 4000);
  const liqSig = evaluateAutoSellSignal(liqPos, DEFAULT_RISK_CONFIG);
  assert.equal(liqSig.shouldSell, true);
  assert.equal(liqSig.label, 'LIQUIDITY_DROP');

  // Backtest computes cleanly
  const bt = runStrategyBacktest([closedTrade], {
    stopLossPct: 10,
    tp1Pct: 20,
    tp2Pct: 45,
    tp3Pct: 100,
    trailingStopDistancePct: 7,
    slippageBps: 100,
    feePct: 0.25,
  }, 50);
  assert.equal(bt.totalTrades, 1);
  assert.ok(Number.isFinite(bt.expectancyEur));
});

test('safer entry & exit guards block falling knives, throttle drawdown sizing, and lock profit', () => {
  const ctx = {
    config: DEFAULT_RISK_CONFIG,
    cashEur: 50,
    dayStartEquityEur: 50,
    currentEquityEur: 50,
    openPositions: [],
    emergencyStop: false,
    consecutiveApiErrors: 0,
  };

  // Falling knife (like QSOLC real entry: -7.1% / 5m, -17.6% / 1h) must NOT be APPROVATO
  const knife = { ...makeHealthyToken(), priceChange5m: -7.1, priceChange1h: -17.6 };
  const knifeEval = evaluateTokenCandidate(knife, ctx);
  assert.notEqual(knifeEval.verdict, 'APPROVATO');

  // FOMO vertical spike (>35% in 5m) must NOT be APPROVATO
  const fomo = { ...makeHealthyToken(), priceChange5m: 48, priceChange1h: 220 };
  const fomoEval = evaluateTokenCandidate(fomo, ctx);
  assert.notEqual(fomoEval.verdict, 'APPROVATO');

  // Drawdown >= 2% must halve order size (anti-martingale)
  const calmSize = calculateSafeOrderSizeEur(ctx, 90);
  const drawdownSize = calculateSafeOrderSizeEur({ ...ctx, currentEquityEur: 48.8 }, 90);
  assert.equal(drawdownSize, calmSize * 0.5);

  // Profit-protection floor: peak +18% falling back to +4% exits with profit protection
  const evaluated = evaluateTokenCandidate(makeHealthyToken(), ctx);
  const pos = openPaperPosition(evaluated, 5, DEFAULT_RISK_CONFIG, 1000);
  const peaked = refreshPositionMarket(pos, pos.entryPriceUsd * 1.18, pos.entryLiquidityUsd, DEFAULT_RISK_CONFIG, 2000);
  const pulledBack = refreshPositionMarket(peaked, pos.entryPriceUsd * 1.04, pos.entryLiquidityUsd, DEFAULT_RISK_CONFIG, 3000);
  const lockSig = evaluateAutoSellSignal(pulledBack, DEFAULT_RISK_CONFIG);
  assert.equal(lockSig.shouldSell, true);
  assert.equal(lockSig.label, 'TRAILING_STOP');

  // Sell-pressure surge triggers early RUG_ALERT exit
  const dumpTok = { ...makeHealthyToken(), buys5m: 4, sells5m: 20, priceChange5m: -12 };
  const surgeSig = evaluateAutoSellSignal(pos, DEFAULT_RISK_CONFIG, dumpTok);
  assert.equal(surgeSig.shouldSell, true);
  assert.equal(surgeSig.label, 'RUG_ALERT');

  // Post-TP2 profit lock: once TP2 hit, pullback to +24% exits to preserve runner gains
  const tp2Pos = refreshPositionMarket({ ...pos, tp1Hit: true, tp2Hit: true }, pos.entryPriceUsd * 1.24, pos.entryLiquidityUsd, DEFAULT_RISK_CONFIG, 4000);
  const tp2LockSig = evaluateAutoSellSignal(tp2Pos, DEFAULT_RISK_CONFIG);
  assert.equal(tp2LockSig.shouldSell, true);
  assert.equal(tp2LockSig.label, 'TRAILING_STOP');

  // Momentum-exhaustion Take Profit: at +14% when sellers overwhelm buyers, bank gain early
  const gainPos = refreshPositionMarket(pos, pos.entryPriceUsd * 1.14, pos.entryLiquidityUsd, DEFAULT_RISK_CONFIG, 5000);
  const coolingTok = { ...makeHealthyToken(), buys5m: 6, sells5m: 12, priceChange5m: -3.2 };
  const exhaustSig = evaluateAutoSellSignal(gainPos, DEFAULT_RISK_CONFIG, coolingTok);
  assert.equal(exhaustSig.shouldSell, true);
  assert.equal(exhaustSig.label, 'TRAILING_STOP');
});

test('live_assisted mode protects 0.05 SOL gas reserve and sizes ~€50 operational bankroll safely', () => {
  const lowSolCtx = {
    config: { ...DEFAULT_RISK_CONFIG, mode: 'live_assisted' as const, solEurRate: 56.56 },
    cashEur: 50,
    dayStartEquityEur: 50,
    currentEquityEur: 50,
    openPositions: [],
    emergencyStop: false,
    consecutiveApiErrors: 0,
    operationalSolBalance: 0.0107,
  };
  assert.equal(getLiveSpendableEur(lowSolCtx), 0);
  const lowGate = checkGlobalRiskGates(lowSolCtx);
  assert.equal(lowGate.allowed, false);
  assert.ok(lowGate.reasons.some((r) => r.includes('Riserva SOL gas protetta')));

  const fundedCtx = {
    ...lowSolCtx,
    operationalSolBalance: 0.95, // ~€53.7 total -> ~€50.9 spendable above 0.05 SOL reserve
  };
  const spendable = getLiveSpendableEur(fundedCtx);
  assert.ok(spendable !== null && spendable > 45);
  const fundedGate = checkGlobalRiskGates(fundedCtx);
  assert.equal(fundedGate.allowed, true);
  const liveSize = calculateSafeOrderSizeEur(fundedCtx, 88);
  assert.ok(liveSize > 0 && liveSize <= 5);
});

test('adaptive wallet sizing and multi-agent AI council scale to real wallet balance and study setups', () => {
  // €200 real wallet (~2.05 SOL @ €100/SOL, 0.05 gas reserve -> €200 spendable -> €20 max/trade)
  const size200 = computeAdaptiveOrderMaxEur(2.05, 0.05, 100, 5);
  assert.equal(size200, 20);

  // €25 real wallet (~0.30 SOL @ €100/SOL, 0.05 gas -> €25 spendable -> €2.50 max/trade)
  const size25 = computeAdaptiveOrderMaxEur(0.3, 0.05, 100, 5);
  assert.equal(size25, 2.5);

  // Multi-agent AI council evaluates live tokens + wallet + closed trades
  const ctx = {
    config: DEFAULT_RISK_CONFIG,
    cashEur: 50,
    dayStartEquityEur: 50,
    currentEquityEur: 50,
    openPositions: [],
    emergencyStop: false,
    consecutiveApiErrors: 0,
  };
  const good = evaluateTokenCandidate(makeHealthyToken(), ctx);
  const rug = evaluateTokenCandidate(makeRugToken(), ctx);

  const report = buildAiCouncilReport({
    evaluated: [good, rug],
    closedTrades: [],
    positions: [],
    config: { ...DEFAULT_RISK_CONFIG, maxSingleBuyEur: size200 },
    wallet: {
      connectedAddress: '5HDs1111111111111111111111111111111111iMvJ',
      walletRole: 'operational',
      solBalance: 2.05,
      solEurValue: 205,
      tokenHoldings: [],
      recentSignatures: [],
      lastSyncedAt: Date.now(),
      rpcSource: 'https://api.mainnet-beta.solana.com',
      syncError: null,
    },
    cycleCount: 3,
    geminiAvailable: true,
  });

  assert.equal(report.agents.length, 12);
  assert.equal(report.topSetup?.symbol, 'NOVA');
  assert.ok(report.agents.some((a) => a.id === 'allocator' && a.finding.includes('€205.00')));
  assert.ok(report.agents.some((a) => a.id === 'flash_arbitrage'));
  assert.ok(report.agents.some((a) => a.id === 'mev_protection'));
  assert.ok(report.agents.some((a) => a.id === 'risk_director' && a.canVeto === true && a.vetoActive === false));
  assert.ok(report.agents.some((a) => a.id === 'execution_director'));
  assert.ok(report.agents.some((a) => a.id === 'global_intel'));
  assert.ok(report.profitIdeas.length >= 2);

  // Risk Director MUST activate veto when Emergency Stop is enabled
  const vetoedReport = buildAiCouncilReport({
    evaluated: [good],
    closedTrades: [],
    positions: [],
    config: DEFAULT_RISK_CONFIG,
    wallet: {
      connectedAddress: null,
      walletRole: 'operational',
      solBalance: null,
      solEurValue: null,
      tokenHoldings: [],
      recentSignatures: [],
      lastSyncedAt: null,
      rpcSource: 'https://api.mainnet-beta.solana.com',
      syncError: null,
    },
    cycleCount: 1,
    emergencyStop: true,
  });
  const rd = vetoedReport.agents.find((a) => a.id === 'risk_director');
  assert.equal(rd?.vetoActive, true);
  assert.equal(rd?.status, 'VETO_ATTIVO');
  assert.equal(vetoedReport.marketRegime, 'DIFENSIVO');
});

test('Morpho 0-fee flash-loan optimizer rejects 10M on small Robinhood pools, picks optimal size, and gates GO >= €10', () => {
  // Small Robinhood pools (~$45k-$55k liquidity): forcing 10M loses heavily due to slippage;
  // small spread gives NO-GO (< €10) so user must NOT sign anything.
  const shallowReport = evaluateCrossDexFlashArb({
    pools: [
      {
        dexId: 'uniswap',
        pairAddress: '0x1111111111111111111111111111111111111111',
        tokenSymbol: 'WETH',
        tokenAddress: ROBINHOOD_CHAIN_DEFAULTS.wethAddress,
        quoteSymbol: 'USDG',
        quoteAddress: ROBINHOOD_CHAIN_DEFAULTS.usdgAddress,
        priceUsd: 2500,
        liquidityUsd: 48_000,
        volume24hUsd: 120_000,
      },
      {
        dexId: 'aero',
        pairAddress: '0x2222222222222222222222222222222222222222',
        tokenSymbol: 'WETH',
        tokenAddress: ROBINHOOD_CHAIN_DEFAULTS.wethAddress,
        quoteSymbol: 'USDG',
        quoteAddress: ROBINHOOD_CHAIN_DEFAULTS.usdgAddress,
        priceUsd: 2515, // +0.6% raw spread, eaten by fees + impact -> negative/below €10
        liquidityUsd: 52_000,
        volume24hUsd: 95_000,
      },
    ],
    minProfitEur: 10,
    usdEurRate: 0.9337,
    gasPriceGwei: 0.02,
    ethPriceUsd: 2500,
    morphoUsdgLiquidity: 63_800_000,
  });

  assert.equal(shallowReport.status, 'NO_GO');
  assert.equal(shallowReport.opportunities.length, 1);
  const shallowOpp = shallowReport.opportunities[0];
  assert.ok(shallowOpp.forced10mNetEur < -100_000);
  assert.ok(shallowOpp.optimalSizeUsdg <= 100_000);
  assert.ok(shallowOpp.optimalNetEur < 10);

  // Regression guard: inverted USDG/WETH ($0.997) vs WETH/USDG ($1608) pools must NEVER be paired together!
  const invertedReport = evaluateCrossDexFlashArb({
    pools: [
      {
        dexId: 'sushiswap',
        pairAddress: '0x5555555555555555555555555555555555555555',
        tokenSymbol: 'USDG',
        tokenAddress: ROBINHOOD_CHAIN_DEFAULTS.usdgAddress,
        quoteSymbol: 'WETH',
        quoteAddress: ROBINHOOD_CHAIN_DEFAULTS.wethAddress,
        priceUsd: 0.9974,
        liquidityUsd: 800_000,
        volume24hUsd: 400_000,
      },
      {
        dexId: 'metric',
        pairAddress: '0x6666666666666666666666666666666666666666',
        tokenSymbol: 'WETH',
        tokenAddress: ROBINHOOD_CHAIN_DEFAULTS.wethAddress,
        quoteSymbol: 'USDG',
        quoteAddress: ROBINHOOD_CHAIN_DEFAULTS.usdgAddress,
        priceUsd: 1608.21,
        liquidityUsd: 900_000,
        volume24hUsd: 500_000,
      },
    ],
    minProfitEur: 10,
    usdEurRate: 0.9337,
    gasPriceGwei: 0.02,
    ethPriceUsd: 1608,
    morphoUsdgLiquidity: 64_000_000,
  });
  assert.equal(invertedReport.status, 'NO_GO');
  assert.equal(invertedReport.opportunities.length, 0);
  assert.equal(invertedReport.bestNetEur, 0);

  // Deep pools ($60M+ LP) with genuine 0.9% price gap: optimizer scales into multi-million Morpho flash loan -> GO >= €10
  const deepReport = evaluateCrossDexFlashArb({
    pools: [
      {
        dexId: 'uniswap',
        pairAddress: '0x3333333333333333333333333333333333333333',
        tokenSymbol: 'WETH',
        tokenAddress: ROBINHOOD_CHAIN_DEFAULTS.wethAddress,
        quoteSymbol: 'USDG',
        quoteAddress: ROBINHOOD_CHAIN_DEFAULTS.usdgAddress,
        priceUsd: 2500,
        liquidityUsd: 80_000_000,
        volume24hUsd: 15_000_000,
      },
      {
        dexId: 'ramses',
        pairAddress: '0x4444444444444444444444444444444444444444',
        tokenSymbol: 'WETH',
        tokenAddress: ROBINHOOD_CHAIN_DEFAULTS.wethAddress,
        quoteSymbol: 'USDG',
        quoteAddress: ROBINHOOD_CHAIN_DEFAULTS.usdgAddress,
        priceUsd: 2590,
        liquidityUsd: 80_000_000,
        volume24hUsd: 12_000_000,
      },
    ],
    minProfitEur: 10,
    usdEurRate: 0.9337,
    gasPriceGwei: 0.02,
    ethPriceUsd: 2500,
    morphoUsdgLiquidity: 63_800_000,
  });

  assert.equal(deepReport.status, 'GO');
  assert.ok(deepReport.opportunities[0].optimalSizeUsdg >= 100_000);
  assert.ok(deepReport.opportunities[0].optimalNetEur >= 10);

  // Constructor ABI encoding for PhantomOwnerFlashArb deploy transaction
  const deployData = encodeOwnerFlashDeployData(
    FLASH_ARB_BYTECODE,
    '0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B',
    ROBINHOOD_CHAIN_DEFAULTS.morphoAddress,
    10_710_000n
  );
  assert.ok(deployData.startsWith(FLASH_ARB_BYTECODE.toLowerCase()));
  assert.equal(deployData.length, FLASH_ARB_BYTECODE.length + 192);

  // Uniswap SwapRouter02 exactInputSingle + executeFlashArb calldata encoding (solc-verified selectors)
  const swapACall = encodeUniswapExactInputSingle({
    tokenIn: ROBINHOOD_CHAIN_DEFAULTS.usdgAddress,
    tokenOut: ROBINHOOD_CHAIN_DEFAULTS.wethAddress,
    fee: 3000,
    recipient: '0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B',
    amountIn: 50_000_000_000n,
    amountOutMinimum: 1n,
  });
  assert.ok(swapACall.startsWith('0x04e45aaf'));
  assert.equal(swapACall.length, 10 + 7 * 64);

  const flashExecCall = encodeExecuteFlashArbCalldata({
    flashAsset: ROBINHOOD_CHAIN_DEFAULTS.usdgAddress,
    flashAmount: 50_000_000_000n,
    intermediateToken: ROBINHOOD_CHAIN_DEFAULTS.wethAddress,
    routerA: ROBINHOOD_CHAIN_DEFAULTS.uniswapRouterAddress,
    routerB: ROBINHOOD_CHAIN_DEFAULTS.uniswapRouterAddress,
    swapACalldata: swapACall,
    swapBCalldata: swapACall,
    minProfitOverride: 10_710_000n,
  });
  assert.ok(flashExecCall.startsWith('0x9cd3bccb'));
  // Head offset for swapACalldata must be 0x100 (256 bytes = 8 slots)
  assert.equal(flashExecCall.slice(10 + 5 * 64, 10 + 6 * 64), '0'.repeat(61) + '100');
});

test('server auto-signer parses ephemeral bot keys safely, signs Solana VersionedTransaction, and enforces Morpho Flash safety gates', async () => {
  // 1. Ephemeral Solana Keypair parsing (both Base58 and JSON array) + VersionedTransaction signing
  const ephemeralSol = await Keypair.generate();
  const base58Secret = bs58.encode(ephemeralSol.secretKey);
  const jsonSecret = JSON.stringify(Array.from(ephemeralSol.secretKey));

  const parsedB58 = await parseSolanaBotKeypair(base58Secret);
  const parsedJson = await parseSolanaBotKeypair(jsonSecret);
  assert.ok(parsedB58 && parsedJson);
  assert.equal(parsedB58.publicKey.toBase58(), ephemeralSol.publicKey.toBase58());
  assert.equal(parsedJson.publicKey.toBase58(), ephemeralSol.publicKey.toBase58());
  assert.equal(await parseSolanaBotKeypair('not-a-valid-key'), null);

  const msg = new TransactionMessage({
    payerKey: ephemeralSol.publicKey,
    recentBlockhash: '11111111111111111111111111111111' as never,
    instructions: [
      SystemProgram.transfer({
        fromPubkey: ephemeralSol.publicKey,
        toPubkey: (await Keypair.generate()).publicKey,
        lamports: 1000,
      }),
    ],
  }).compileToV0Message();
  const unsignedTx = new VersionedTransaction(msg);
  const unsignedBase64 = Buffer.from(unsignedTx.serialize()).toString('base64');
  const signedBase64 = await signJupiterBase64Transaction(unsignedBase64, parsedB58);
  const signedTx = VersionedTransaction.deserialize(Buffer.from(signedBase64, 'base64'));
  assert.equal(signedTx.signatures.length, 1);
  assert.ok(signedTx.signatures[0].some((b) => b !== 0));

  // 2. Ephemeral EVM key parsing + strict Morpho Flash Auto-Execution safety gates
  const ephemeralEvmPriv = generatePrivateKey();
  const evmAcc = parseEvmBotAccount(ephemeralEvmPriv);
  assert.ok(evmAcc);
  assert.equal(parseEvmBotAccount('0x1234'), null);

  const goOpp = {
    id: 'go_1',
    pairLabel: 'WETH/USDG',
    tokenSymbol: 'WETH',
    tokenAddress: ROBINHOOD_CHAIN_DEFAULTS.wethAddress,
    quoteSymbol: 'USDG',
    quoteAddress: ROBINHOOD_CHAIN_DEFAULTS.usdgAddress,
    dexBuy: 'uniswap',
    dexSell: 'ramses',
    buyPriceUsd: 2500,
    sellPriceUsd: 2590,
    spreadPct: 3.6,
    poolBuyLiqUsd: 10_000_000,
    poolSellLiqUsd: 10_000_000,
    optimalSizeUsdg: 50_000,
    optimalNetEur: 42.5,
    forced10mNetEur: -5000,
    priceImpactOptimalPct: 0.4,
    priceImpact10mPct: 35,
    gasCostEur: 0.02,
    sizeBreakdown: [],
    goReady: true,
    reason: 'GO >= 10 EUR',
  };

  // Must refuse when contract owner mismatches
  const wrongOwner = shouldAutoExecuteFlashLoan({
    autoSignEnabled: true,
    emergencyStop: false,
    evmSignerAddress: evmAcc.address,
    contractAddress: '0x1111111111111111111111111111111111111111',
    contractOwnerOnChain: '0x2222222222222222222222222222222222222222',
    ethBalance: 0.003,
    opportunity: goOpp,
    minProfitEur: 10,
    lastFlashTxAt: null,
  });
  assert.equal(wrongOwner.allowed, false);

  // Must refuse when opportunity is NO_GO (< minProfitEur)
  const noGoGate = shouldAutoExecuteFlashLoan({
    autoSignEnabled: true,
    emergencyStop: false,
    evmSignerAddress: evmAcc.address,
    contractAddress: '0x1111111111111111111111111111111111111111',
    contractOwnerOnChain: evmAcc.address,
    ethBalance: 0.003,
    opportunity: { ...goOpp, goReady: false, optimalNetEur: 2.1 },
    minProfitEur: 10,
    lastFlashTxAt: null,
  });
  assert.equal(noGoGate.allowed, false);

  // Must refuse during cooldown
  const nowTs = 1_000_000;
  const cooldownGate = shouldAutoExecuteFlashLoan({
    autoSignEnabled: true,
    emergencyStop: false,
    evmSignerAddress: evmAcc.address,
    contractAddress: '0x1111111111111111111111111111111111111111',
    contractOwnerOnChain: evmAcc.address,
    ethBalance: 0.003,
    opportunity: goOpp,
    minProfitEur: 10,
    lastFlashTxAt: nowTs - 10_000,
    now: nowTs,
  });
  assert.equal(cooldownGate.allowed, false);

  // Allows when all checks pass (including small €1-€3 ETH gas balance ~0.001 ETH)
  const okGate = shouldAutoExecuteFlashLoan({
    autoSignEnabled: true,
    emergencyStop: false,
    evmSignerAddress: evmAcc.address,
    contractAddress: '0x1111111111111111111111111111111111111111',
    contractOwnerOnChain: evmAcc.address,
    ethBalance: 0.001,
    opportunity: goOpp,
    minProfitEur: 10,
    lastFlashTxAt: nowTs - 60_000,
    now: nowTs,
  });
  assert.equal(okGate.allowed, true);

  // Must refuse when gas is genuinely empty (< 0.00005 ETH)
  const emptyGasGate = shouldAutoExecuteFlashLoan({
    autoSignEnabled: true,
    emergencyStop: false,
    evmSignerAddress: evmAcc.address,
    contractAddress: '0x1111111111111111111111111111111111111111',
    contractOwnerOnChain: evmAcc.address,
    ethBalance: 0.00001,
    opportunity: goOpp,
    minProfitEur: 10,
    lastFlashTxAt: nowTs - 60_000,
    now: nowTs,
  });
  assert.equal(emptyGasGate.allowed, false);
});

test('quantum 1,000-signal real AI ensemble produces 1,000 distinct signals across 10 divisions and favors healthy markets over rug pools', () => {
  const ctx = {
    config: DEFAULT_RISK_CONFIG,
    cashEur: 50,
    dayStartEquityEur: 50,
    currentEquityEur: 50,
    openPositions: [],
    emergencyStop: false,
    consecutiveApiErrors: 0,
  };
  const good = evaluateTokenCandidate(makeHealthyToken(), ctx);
  const rug = evaluateTokenCandidate(makeRugToken(), ctx);

  const healthyRes = buildQuantum1000Report({
    evaluated: [good],
    closedTrades: [],
    positions: [],
    config: DEFAULT_RISK_CONFIG,
    wallet: {
      connectedAddress: '5HDs1111111111111111111111111111111111iMvJ',
      walletRole: 'operational',
      solBalance: 1.5,
      solEurValue: 85,
      tokenHoldings: [],
      recentSignatures: [],
      lastSyncedAt: Date.now(),
      rpcSource: 'https://api.mainnet-beta.solana.com',
      syncError: null,
    },
  });

  const rugRes = buildQuantum1000Report({
    evaluated: [rug],
    closedTrades: [],
    positions: [],
    config: DEFAULT_RISK_CONFIG,
    wallet: {
      connectedAddress: null,
      walletRole: 'operational',
      solBalance: null,
      solEurValue: null,
      tokenHoldings: [],
      recentSignatures: [],
      lastSyncedAt: null,
      rpcSource: 'https://api.mainnet-beta.solana.com',
      syncError: null,
    },
  });

  assert.equal(healthyRes.signals.length, 1000);
  assert.equal(healthyRes.report.totalSignals, 1000);
  assert.equal(healthyRes.report.divisions.length, 10);
  const ids = new Set(healthyRes.signals.map((s) => s.id));
  assert.equal(ids.size, 1000);
  assert.equal(
    healthyRes.report.approveCount + healthyRes.report.cautionCount + healthyRes.report.blockCount,
    1000
  );
  for (const d of healthyRes.report.divisions) {
    assert.equal(d.totalSignals, 100);
    assert.equal(d.approveCount + d.cautionCount + d.blockCount, 100);
  }
  for (const s of healthyRes.signals) {
    assert.ok(s.score >= 0 && s.score <= 100 && Number.isFinite(s.score));
    assert.ok(s.functionDesc.length > 5);
    assert.ok(s.dataUsed.length > 5);
    assert.ok(s.confidence >= 0 && s.confidence <= 100);
    assert.ok(s.lastRunAt > 0);
  }
  assert.ok(
    healthyRes.report.consensusScore > rugRes.report.consensusScore,
    `Expected healthy (${healthyRes.report.consensusScore}) > rug (${rugRes.report.consensusScore})`
  );
});

test('V2.0 Profit Opportunity Engine, 8-tier Morpho check, unified audit ledger, and learning analytics work honestly', () => {
  const ctx = {
    config: DEFAULT_RISK_CONFIG,
    cashEur: 50,
    dayStartEquityEur: 50,
    currentEquityEur: 50,
    openPositions: [],
    emergencyStop: false,
    consecutiveApiErrors: 0,
  };
  const good = evaluateTokenCandidate(makeHealthyToken(), ctx);
  const rug = evaluateTokenCandidate(makeRugToken(), ctx);

  // 8-tier Morpho check matches exact requested USDG tiers
  const scanReport = evaluateCrossDexFlashArb({
    pools: [
      {
        dexId: 'uniswap',
        pairAddress: '0x1111111111111111111111111111111111111111',
        tokenSymbol: 'WETH',
        tokenAddress: ROBINHOOD_CHAIN_DEFAULTS.wethAddress,
        quoteSymbol: 'USDG',
        quoteAddress: ROBINHOOD_CHAIN_DEFAULTS.usdgAddress,
        priceUsd: 2500,
        liquidityUsd: 80_000,
        volume24hUsd: 200_000,
      },
      {
        dexId: 'sushiswap',
        pairAddress: '0x2222222222222222222222222222222222222222',
        tokenSymbol: 'WETH',
        tokenAddress: ROBINHOOD_CHAIN_DEFAULTS.wethAddress,
        quoteSymbol: 'USDG',
        quoteAddress: ROBINHOOD_CHAIN_DEFAULTS.usdgAddress,
        priceUsd: 2508,
        liquidityUsd: 90_000,
        volume24hUsd: 180_000,
      },
    ],
    minProfitEur: 10,
    usdEurRate: 0.92,
    gasPriceGwei: 0.02,
    ethPriceUsd: 2500,
    morphoUsdgLiquidity: 64_000_000,
  });

  const tiers = evaluateMorphoLiquidityTiers(scanReport, 10, 0.92);
  assert.equal(tiers.length, 8);
  assert.deepEqual(
    tiers.map((t) => t.tierUsdg),
    [...MORPHO_TARGET_TIERS_USDG]
  );
  // 10M USDG on $80k pool MUST be marked IMPOSSIBLE (too much slippage)
  assert.equal(tiers[tiers.length - 1].verdict, 'IMPOSSIBLE');
  assert.equal(tiers[tiers.length - 1].atomicRepayable, false);

  // Ultimate Profit Opportunity Engine classifies healthy as VERIFIED and rug as IMPOSSIBLE
  const opps = buildProfitOpportunityEngine({
    evaluated: [good, rug],
    ownerFlash: {
      config: {
        ...ROBINHOOD_CHAIN_DEFAULTS,
        ownerAddress: null,
        contractAddress: null,
        contractVerified: false,
        contractOwnerOnChain: null,
        ethBalance: null,
        minProfitEur: 10,
        lastCheckedAt: null,
        checkError: null,
      },
      scan: scanReport,
    },
    flashLoanHistory: [],
    config: DEFAULT_RISK_CONFIG,
  });
  assert.ok(opps.some((o) => o.symbol === 'NOVA' && o.status === 'VERIFIED'));
  assert.ok(opps.some((o) => o.symbol === 'SCAMFREE' && o.status === 'IMPOSSIBLE'));

  // Unified audit ledger uses exact requested statuses
  const ledger = buildUnifiedAuditLedger({
    riskConfig: DEFAULT_RISK_CONFIG,
    cashEur: 50,
    dayStartDate: '2026-12-25',
    dayStartEquityEur: 50,
    emergencyStop: false,
    emergencyStopReason: null,
    consecutiveApiErrors: 0,
    positions: [],
    closedTrades: [],
    pendingLiveOrders: [],
    equityHistory: [],
    auditLogs: [],
    flashLoanHistory: [
      {
        id: 'fl_1',
        timestamp: Date.now(),
        chainId: 4663,
        pairLabel: 'WETH/USDG',
        dexBuy: 'uniswap',
        dexSell: 'sushiswap',
        amountUsdg: 10000,
        netProfitEur: 0,
        gasEur: 0,
        status: 'SIMULATION_BLOCKED',
        txHash: null,
        note: 'Guard blocked unprofitable sim',
      },
    ],
    operationalWallet: {
      connectedAddress: null,
      walletRole: 'operational',
      solBalance: null,
      solEurValue: null,
      tokenHoldings: [],
      recentSignatures: [],
      lastSyncedAt: null,
      rpcSource: 'https://api.mainnet-beta.solana.com',
      syncError: null,
    },
    lastScanAt: null,
    lastScanOrigin: null,
    lastScanError: null,
    stats: { totalDiscovered: 0, totalAnalyzed: 0, totalRejected: 0, totalSelected: 0, scanCycles: 0 },
    aiInsights: {},
    learningReport: null,
    verificationFlags: {
      realPhantomConnected: false,
      realBalanceRead: false,
      realScannerVerified: false,
      realTokenAnalyzed: false,
      rugDetectionTested: false,
      paperTradeSimulated: false,
      liveTestSwapAuthorized: false,
      onChainBuyConfirmed: false,
      onChainSellConfirmed: false,
      netProfitCalculated: false,
      emergencyStopTested: false,
    },
  });
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].status, 'SIMULATED');

  // Learning analytics handles empty history gracefully
  const emptyLearn = buildLearningAnalytics([]);
  assert.equal(emptyLearn.totalClosed, 0);
  assert.equal(emptyLearn.outOfSampleReady, false);
});

test('V3.0 100 Profit Modules: exact M001-M100 distinct modules, real balance basis, zero fake LIVE_APPROVED, and Master idle safety', () => {
  const baseState = {
    riskConfig: { ...DEFAULT_RISK_CONFIG, solEurRate: 60, solGasReserve: 0.05 },
    cashEur: 50,
    dayStartDate: '2026-12-25',
    dayStartEquityEur: 50,
    emergencyStop: false,
    emergencyStopReason: null,
    consecutiveApiErrors: 0,
    positions: [],
    closedTrades: [],
    pendingLiveOrders: [],
    equityHistory: [],
    auditLogs: [],
    operationalWallet: {
      connectedAddress: 'FakeSolWalletForUnitTest111111111111111111111',
      walletRole: 'operational' as const,
      solBalance: 0.55,
      solEurValue: 33,
      tokenHoldings: [],
      recentSignatures: [],
      lastSyncedAt: Date.now(),
      rpcSource: 'https://api.mainnet-beta.solana.com',
      syncError: null,
    },
    ownerFlash: {
      config: {
        ...ROBINHOOD_CHAIN_DEFAULTS,
        ownerAddress: '0x1111111111111111111111111111111111111111',
        contractAddress: null,
        contractOwnerOnChain: null,
        contractVerified: false,
        ethBalance: 0.002,
        minProfitEur: 10,
        autoMonitorEnabled: true,
        autoSignEnabled: true,
        lastCheckedAt: Date.now(),
        checkError: null,
      },
      scan: null,
    },
    lastScanAt: Date.now(),
    lastScanOrigin: 'live_dexscreener' as const,
    lastScanError: null,
    stats: { totalDiscovered: 0, totalAnalyzed: 0, totalRejected: 0, totalSelected: 0, scanCycles: 3 },
    aiInsights: {},
    learningReport: null,
    verificationFlags: {
      realPhantomConnected: true,
      realBalanceRead: true,
      realScannerVerified: true,
      realTokenAnalyzed: true,
      rugDetectionTested: true,
      paperTradeSimulated: false,
      liveTestSwapAuthorized: false,
      onChainBuyConfirmed: false,
      onChainSellConfirmed: false,
      netProfitCalculated: false,
      emergencyStopTested: false,
    },
  };

  const payload = runAll100ProfitModules({
    state: baseState,
    evaluated: [],
    disabledIds: new Set(['M004']),
  });

  assert.equal(payload.modules.length, 100);
  assert.equal(new Set(payload.modules.map((m) => m.id)).size, 100);
  assert.equal(payload.divisions.length, 10);
  assert.equal(payload.phases.length, 5);
  assert.equal(payload.openSource.length, 10);
  assert.equal(payload.statusCounts.LIVE_APPROVED, 0);
  assert.equal(payload.modules.find((m) => m.id === 'M004')?.status, 'DISABLED');
  assert.equal(payload.realCapital.activeMode, 'REAL_CONNECTED');
  assert.equal(payload.realCapital.solanaSpendableEur, 30);
  assert.equal(payload.realCapital.evmGasSufficient, true);
  assert.equal(payload.master.decision, 'IDLE_NO_EDGE');
  assert.equal(payload.dailyReport.morphoConfirmedLoans, 0);
});

test('€1 micro-trade mode and €0.50 Morpho flash loan threshold keep safety guards intact', () => {
  // €1.00 paper cash is now allowed; €0.99 is blocked
  const oneEurCtx = {
    config: { ...DEFAULT_RISK_CONFIG, maxSingleBuyEur: 1 },
    cashEur: 1.0,
    dayStartEquityEur: 1.0,
    currentEquityEur: 1.0,
    openPositions: [],
    emergencyStop: false,
    consecutiveApiErrors: 0,
  };
  assert.equal(checkGlobalRiskGates(oneEurCtx).allowed, true);
  assert.equal(checkGlobalRiskGates({ ...oneEurCtx, cashEur: 0.99 }).allowed, false);

  // Adaptive sizing allows €1.00 when spendable >= €1.00 (0.06 SOL @ €100, reserve 0.05 -> €1 spendable)
  assert.equal(computeAdaptiveOrderMaxEur(0.06, 0.05, 100, 1), 1);

  // Explicit €1.00 micro-order mode does not shrink to €0.80 (must stay >= €1.00 to pass step 8)
  const sizedScore80 = calculateSafeOrderSizeEur({ ...oneEurCtx, cashEur: 10 }, 80);
  assert.equal(sizedScore80, 1);

  // Even under drawdown, €1.00 micro-order stays €1.00 when cash >= €1.00
  const sizedDrawdown = calculateSafeOrderSizeEur({ ...oneEurCtx, cashEur: 10, dayStartEquityEur: 10, currentEquityEur: 9 }, 80);
  assert.equal(sizedDrawdown, 1);

  // Unsellable honeypot token must STILL be rejected even with €1 micro-trades
  const baseHealthy = makeHealthyToken();
  const honeypot = {
    ...baseHealthy,
    jupiter: {
      ...baseHealthy.jupiter!,
      sellable: false,
      sellRouteAvailable: false,
    },
  };
  assert.notEqual(evaluateTokenCandidate(honeypot, oneEurCtx).verdict, 'APPROVATO');

  // Default Morpho minProfitEur is €0.50
  assert.equal(DEFAULT_OWNER_EVM_CONFIG.minProfitEur, 0.5);

  // Net profit €0.50+ qualifies GO; €0.20 or negative stays NO_GO
  // At $1,000 on $1M pools: fees = 0.20%, impact = ~0.399% -> drag ≈ $5.99
  const goSim = simulateFlashLoanTradeAtSize({
    sizeUsdg: 1000,
    buyPriceUsd: 1000,
    sellPriceUsd: 1006.9, // net ≈ €0.82 -> GO (>= €0.50)
    poolBuyLiqUsd: 1_000_000,
    poolSellLiqUsd: 1_000_000,
    gasCostEur: 0.02,
    usdEurRate: 0.92,
    minProfitEur: 0.5,
  });
  assert.ok(goSim.expectedNetEur >= 0.5, `expected >= 0.5, got ${goSim.expectedNetEur}`);
  assert.equal(goSim.verdict, 'GO');

  const smallSim = simulateFlashLoanTradeAtSize({
    sizeUsdg: 1000,
    buyPriceUsd: 1000,
    sellPriceUsd: 1006.2, // positive net (≈ €0.17), below €0.50 threshold -> NO_GO
    poolBuyLiqUsd: 1_000_000,
    poolSellLiqUsd: 1_000_000,
    gasCostEur: 0.02,
    usdEurRate: 0.92,
    minProfitEur: 0.5,
  });
  assert.ok(smallSim.expectedNetEur > 0 && smallSim.expectedNetEur < 0.5, `expected 0 < net < 0.5, got ${smallSim.expectedNetEur}`);
  assert.equal(smallSim.verdict, 'NO_GO');

  const lossSim = simulateFlashLoanTradeAtSize({
    sizeUsdg: 1000,
    buyPriceUsd: 1000,
    sellPriceUsd: 1000.5,
    poolBuyLiqUsd: 100_000,
    poolSellLiqUsd: 100_000,
    gasCostEur: 0.02,
    usdEurRate: 0.92,
    minProfitEur: 0.5,
  });
  assert.ok(lossSim.expectedNetEur < 0);
  assert.equal(lossSim.verdict, 'NO_GO');
});



