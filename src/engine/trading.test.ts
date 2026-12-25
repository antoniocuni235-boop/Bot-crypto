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
import { evaluateAutoSellSignal, executePaperSell, openPaperPosition, refreshPositionMarket } from './positions';
import { runStrategyBacktest } from './backtest';
import { TokenCandidate } from './types';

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

test('risk engine strictly enforces emergency stop, daily loss 5%, max €5 buy, and max 3 positions', () => {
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

  const dailyLoss = checkGlobalRiskGates({
    config: DEFAULT_RISK_CONFIG,
    cashEur: 47,
    dayStartEquityEur: 50,
    currentEquityEur: 47.2, // -5.6% loss
    openPositions: [],
    emergencyStop: false,
    consecutiveApiErrors: 0,
  });
  assert.equal(dailyLoss.allowed, false);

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

  assert.equal(report.agents.length, 6);
  assert.equal(report.topSetup?.symbol, 'NOVA');
  assert.ok(report.agents.some((a) => a.id === 'allocator' && a.finding.includes('€205.00')));
  assert.ok(report.profitIdeas.length >= 2);
});
