import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { GoogleGenAI } from '@google/genai';
import {
  AutoSignerStatus,
  EvaluatedToken,
  GeminiInsight,
  OneClickChecklistItem,
  PersistedSystemState,
  Position,
  RiskConfig,
  TokenCandidate,
} from './src/engine/types';
import {
  calculateSafeOrderSizeEur,
  checkGlobalRiskGates,
  computeAdaptiveOrderMaxEur,
  computeDailyLossPct,
  evaluateTokenCandidate,
} from './src/engine/risk';
import { buildAiCouncilReport } from './src/engine/aiCouncil';
import { buildQuantum1000Report } from './src/engine/quantum1000';
import {
  buildLearningAnalytics,
  buildProfitOpportunityEngine,
  buildUnifiedAuditLedger,
  evaluateMorphoLiquidityTiers,
} from './src/engine/profitEngine';
import { probeAllIntegrations } from './src/server/integrationMonitor';
import { getLiveExternalIntel } from './src/server/defiLlamaFeed';
import { runAll100ProfitModules } from './src/engine/v3';
import {
  DEFAULT_OWNER_EVM_CONFIG,
  ROBINHOOD_CHAIN_DEFAULTS,
  encodeExecuteFlashArbCalldata,
  encodeUniswapExactInputSingle,
  isValidEvmAddress,
} from './src/engine/flashArb';
import {
  FLASH_ARB_ABI,
  FLASH_ARB_BYTECODE,
  FLASH_ARB_SOLC_VERSION,
  FLASH_ARB_SOURCE,
} from './src/engine/flashArbArtifact';
import {
  evaluateAutoSellSignal,
  executePaperSell,
  openPaperPosition,
  refreshPositionMarket,
} from './src/engine/positions';
import { runStrategyBacktest } from './src/engine/backtest';
import {
  appendAuditLog,
  appendFlashLoanRecord,
  createInitialState,
  getTodayKey,
  loadState,
  saveState,
  tickWorkingUptime,
} from './src/server/store';
import {
  SOL_MINT,
  buildJupiterSwapTransaction,
  discoverSolanaCandidates,
  enrichTokenOnChain,
  fetchJupiterQuote,
  fetchLiveSolRates,
  fetchPricesForMints,
  solanaRpcCall,
  syncWalletOnChain,
  verifyJupiterRoundTrip,
} from './src/server/solanaServices';
import {
  evmRpcCall,
  readEvmOwnerStatus,
  scanRobinhoodChainArb,
  simulateOwnerFlashExecution,
} from './src/server/evmServices';
import {
  deployOwnerContractWithBotSigner,
  executeAutoFlashArb,
  executeAutoSolanaSwap,
  parseEvmBotAccount,
  parseSolanaBotKeypair,
  shouldAutoExecuteFlashLoan,
} from './src/server/autoSigner';

const app = express();
app.use(express.json({ limit: '2mb' }));

const PORT = Number(process.env.PORT ?? 3000);
const aiClient = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

let solanaBotKeypair: Awaited<ReturnType<typeof parseSolanaBotKeypair>> = null;
let solanaKeypairLoaded = false;
async function ensureSolanaBotKeypair() {
  if (!solanaKeypairLoaded) {
    solanaKeypairLoaded = true;
    solanaBotKeypair = await parseSolanaBotKeypair(process.env.SOLANA_BOT_PRIVATE_KEY);
  }
  return solanaBotKeypair;
}
const evmBotAccount = parseEvmBotAccount(process.env.EVM_BOT_PRIVATE_KEY);

const autoSignerMeta = {
  solanaBalanceSol: null as number | null,
  evmBalanceEth: null as number | null,
  evmMatchesContractOwner: false,
  lastAutoSolTxAt: null as number | null,
  lastAutoSolTxHash: null as string | null,
  lastAutoSolError: null as string | null,
  lastAutoFlashTxAt: null as number | null,
  lastAutoFlashTxHash: null as string | null,
  lastAutoFlashError: null as string | null,
};
const autoSolMintCooldown = new Map<string, number>();

const watchdogMeta = {
  serverBootAt: Date.now(),
  lastPositionTickAt: null as number | null,
  lastHeartbeatAt: Date.now(),
  watchdogRestarts: 0,
};

function getWatchdogStatus() {
  return {
    serverBootAt: watchdogMeta.serverBootAt,
    uptimeSec: Math.round(process.uptime()),
    totalWorkingMs: state.systemUptime?.totalWorkingMs ?? 0,
    scanCycles: state.stats.scanCycles,
    lastScanAt: state.lastScanAt,
    lastPositionTickAt: watchdogMeta.lastPositionTickAt,
    lastHeartbeatAt: watchdogMeta.lastHeartbeatAt,
    scannerActive: Boolean(state.riskConfig.autoScannerEnabled && !state.emergencyStop),
    positionMonitorActive: Boolean(!state.emergencyStop),
    flashMonitorActive: Boolean(state.ownerFlash?.config.autoMonitorEnabled !== false && !state.emergencyStop),
    watchdogRestarts: watchdogMeta.watchdogRestarts,
    memoryRssMb: Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10,
    nodeVersion: process.version,
    emergencyStop: state.emergencyStop,
    environmentMode: (state.emergencyStop
      ? 'EMERGENCY_STOP'
      : state.riskConfig.autoScannerEnabled
      ? '24/7_ACTIVE'
      : 'PAUSED') as '24/7_ACTIVE' | 'PAUSED' | 'EMERGENCY_STOP',
  };
}

function getAutoSignerStatus(): AutoSignerStatus {
  const solPub = solanaBotKeypair ? solanaBotKeypair.publicKey.toBase58() : null;
  const evmPub = evmBotAccount ? evmBotAccount.address : null;
  const solBal =
    solPub && state.operationalWallet.connectedAddress === solPub
      ? (state.operationalWallet.solBalance ?? autoSignerMeta.solanaBalanceSol)
      : autoSignerMeta.solanaBalanceSol;
  const spendableSol = solBal != null ? Math.max(0, solBal - state.riskConfig.solGasReserve) : null;
  return {
    solanaConfigured: Boolean(solanaBotKeypair),
    solanaPublicKey: solPub,
    solanaBalanceSol: solBal,
    solanaSpendableEur:
      spendableSol != null ? round2(spendableSol * state.riskConfig.solEurRate) : null,
    evmConfigured: Boolean(evmBotAccount),
    evmPublicKey: evmPub,
    evmBalanceEth:
      evmPub && state.ownerFlash?.config.ownerAddress?.toLowerCase() === evmPub.toLowerCase()
        ? (state.ownerFlash.config.ethBalance ?? autoSignerMeta.evmBalanceEth)
        : autoSignerMeta.evmBalanceEth,
    evmMatchesContractOwner: Boolean(
      evmPub &&
        state.ownerFlash?.config.contractOwnerOnChain &&
        state.ownerFlash.config.contractOwnerOnChain.toLowerCase() === evmPub.toLowerCase()
    ),
    autoSignEnabled: state.riskConfig.autoSignEnabled !== false,
    ownerAutoSignEnabled: state.ownerFlash?.config.autoSignEnabled !== false,
    lastAutoSolTxAt: autoSignerMeta.lastAutoSolTxAt,
    lastAutoSolTxHash: autoSignerMeta.lastAutoSolTxHash,
    lastAutoSolError: autoSignerMeta.lastAutoSolError,
    lastAutoFlashTxAt: autoSignerMeta.lastAutoFlashTxAt,
    lastAutoFlashTxHash: autoSignerMeta.lastAutoFlashTxHash,
    lastAutoFlashError: autoSignerMeta.lastAutoFlashError,
  };
}

async function refreshAutoSignerBalances(): Promise<void> {
  const solKp = await ensureSolanaBotKeypair();
  if (solKp) {
    const botPub = solKp.publicKey.toBase58();
    try {
      const synced = await syncWalletOnChain(botPub, state.riskConfig.solEurRate);
      autoSignerMeta.solanaBalanceSol = synced.solBalance;
      if (!state.operationalWallet.connectedAddress || state.operationalWallet.connectedAddress === botPub) {
        state.operationalWallet = { ...synced, walletRole: 'operational' };
        state.verificationFlags.realPhantomConnected = true;
        state.verificationFlags.realBalanceRead = true;
      }
    } catch {
      // Keep last known balance on transient RPC timeout
    }
  }
  if (evmBotAccount) {
    const cur = state.ownerFlash?.config ?? { ...DEFAULT_OWNER_EVM_CONFIG };
    try {
      const evmStatus = await readEvmOwnerStatus({
        ownerAddress: evmBotAccount.address,
        contractAddress: cur.contractAddress,
        rpcUrl: cur.rpcUrl,
      });
      autoSignerMeta.evmBalanceEth = evmStatus.ethBalance;
      autoSignerMeta.evmMatchesContractOwner = evmStatus.contractVerified;
      if (!cur.ownerAddress || cur.ownerAddress.toLowerCase() === evmBotAccount.address.toLowerCase()) {
        state.ownerFlash = {
          config: {
            ...cur,
            ownerAddress: evmBotAccount.address,
            ethBalance: evmStatus.ethBalance ?? cur.ethBalance,
            contractVerified: evmStatus.contractVerified,
            contractOwnerOnChain: evmStatus.contractOwnerOnChain,
            lastCheckedAt: Date.now(),
            checkError: evmStatus.checkError,
          },
          scan: state.ownerFlash?.scan ?? null,
        };
      }
    } catch {
      // Non-fatal RPC read failure
    }
  }
}

async function tryAutoSignSolanaSell(
  pos: Position,
  sellSignal: { shouldSell: boolean; fractionToSell: number; label: 'STOP_LOSS' | 'TP1' | 'TP2' | 'TP3' | 'TRAILING_STOP' | 'LIQUIDITY_DROP' | 'RUG_ALERT' | 'MANUAL'; reason: string }
): Promise<{ executed: boolean; updatedPosition: Position | null }> {
  if (
    !solanaBotKeypair ||
    state.riskConfig.autoSignEnabled === false ||
    state.operationalWallet.walletRole !== 'operational' ||
    state.operationalWallet.connectedAddress !== solanaBotKeypair.publicKey.toBase58()
  ) {
    return { executed: false, updatedPosition: pos };
  }
  const now = Date.now();
  const lastTry = autoSolMintCooldown.get(`SELL:${pos.tokenAddress}`) ?? 0;
  if (now - lastTry < 25_000) {
    return { executed: false, updatedPosition: pos };
  }
  autoSolMintCooldown.set(`SELL:${pos.tokenAddress}`, now);

  try {
    const synced = await syncWalletOnChain(solanaBotKeypair.publicKey.toBase58(), state.riskConfig.solEurRate);
    state.operationalWallet = { ...synced, walletRole: 'operational' };
    autoSignerMeta.solanaBalanceSol = synced.solBalance;
    const holding = synced.tokenHoldings.find((h) => h.mint === pos.tokenAddress);
    if (!holding || !holding.rawAmount || BigInt(holding.rawAmount) <= 0n) {
      return { executed: false, updatedPosition: pos };
    }
    const share = Math.max(0.1, Math.min(1, sellSignal.fractionToSell));
    const raw = BigInt(holding.rawAmount);
    const scaled = share >= 0.99 ? raw : (raw * BigInt(Math.round(share * 1000))) / 1000n;
    const amountAtomic = (scaled > 0n ? scaled : raw).toString();

    const exec = await executeAutoSolanaSwap({
      keypair: solanaBotKeypair,
      inputMint: pos.tokenAddress,
      outputMint: SOL_MINT,
      amountAtomic,
      slippageBps: state.riskConfig.maxSlippageBps,
      priorityFeeLamports: Math.round(state.riskConfig.priorityFeeSol * 1e9),
    });

    if (!exec.ok || !exec.signature) {
      autoSignerMeta.lastAutoSolError = exec.error ?? 'Auto-Sell Solana fallito';
      appendAuditLog(state, 'WARN', 'Auto-Sell Live Fallito', `Impossibile auto-firmare vendita ${pos.symbol}: ${autoSignerMeta.lastAutoSolError}`);
      return { executed: false, updatedPosition: pos };
    }

    autoSignerMeta.lastAutoSolTxAt = Date.now();
    autoSignerMeta.lastAutoSolTxHash = exec.signature;
    autoSignerMeta.lastAutoSolError = null;
    state.verificationFlags.onChainSellConfirmed = exec.confirmed;
    state.verificationFlags.netProfitCalculated = true;

    const { updatedPosition, closedTrade } = executePaperSell(pos, sellSignal, state.riskConfig);
    closedTrade.mode = 'live_assisted';
    closedTrade.txSignature = exec.signature;
    closedTrade.verifiedOnChain = exec.confirmed;
    state.closedTrades.unshift(closedTrade);
    state.pendingLiveOrders = state.pendingLiveOrders.map((o) =>
      o.tokenAddress === pos.tokenAddress && o.side === 'SELL' && o.status === 'AWAITING_SIGNATURE'
        ? { ...o, status: 'CONFIRMED', txSignature: exec.signature }
        : o
    );
    appendAuditLog(
      state,
      'EXECUTION',
      `Auto-Sell Live Firmato (${sellSignal.label})`,
      `${closedTrade.symbol} venduto automaticamente on-chain (${exec.signature.slice(0, 10)}…) · Net ${closedTrade.netPnlEur >= 0 ? '+' : ''}€${closedTrade.netPnlEur.toFixed(2)}`,
      sellSignal.reason
    );
    return { executed: true, updatedPosition };
  } catch (err) {
    autoSignerMeta.lastAutoSolError = err instanceof Error ? err.message : 'Errore auto-sell Solana';
    return { executed: false, updatedPosition: pos };
  }
}

let state: PersistedSystemState = loadState();
let latestEvaluated: EvaluatedToken[] = [];
let scanInFlight = false;

function computePortfolioMetrics() {
  const paperOpen = state.positions.filter((p) => p.mode !== 'live_assisted');
  const liveOpen = state.positions.filter((p) => p.mode === 'live_assisted');
  const openValueEur = paperOpen.reduce((sum, p) => sum + p.remainingCostBasisEur + p.unrealizedPnlEur, 0);
  const investedEur = paperOpen.reduce((sum, p) => sum + p.remainingCostBasisEur, 0);
  const liveOpenValueEur = liveOpen.reduce((sum, p) => sum + p.remainingCostBasisEur + p.unrealizedPnlEur, 0);
  const liveInvestedEur = liveOpen.reduce((sum, p) => sum + p.remainingCostBasisEur, 0);
  const equityEur = Math.max(0, state.cashEur + openValueEur);
  const realizedPnlEur = state.closedTrades.reduce((s, t) => s + t.netPnlEur, 0);
  const unrealizedPnlEur = state.positions.reduce((s, p) => s + p.unrealizedPnlEur, 0);
  const totalNetPnlEur = realizedPnlEur + unrealizedPnlEur;
  const totalFeesEur = state.closedTrades.reduce((s, t) => s + t.totalFeesEur, 0) +
    state.positions.reduce((s, p) => s + p.entryFeesEur, 0);

  const wins = state.closedTrades.filter((t) => t.netPnlEur > 0).length;
  const winRatePct = state.closedTrades.length > 0 ? (wins / state.closedTrades.length) * 100 : 0;

  let peak = state.riskConfig.startingCapitalEur;
  let maxDrawdownPct = 0;
  for (const pt of state.equityHistory) {
    peak = Math.max(peak, pt.equityEur);
    const dd = peak > 0 ? ((peak - pt.equityEur) / peak) * 100 : 0;
    maxDrawdownPct = Math.max(maxDrawdownPct, dd);
  }

  const now = Date.now();
  const dayMs = 86400000;
  const dailyPnlEur = state.closedTrades.filter((t) => now - t.closedAt <= dayMs).reduce((s, t) => s + t.netPnlEur, 0);
  const weeklyPnlEur = state.closedTrades.filter((t) => now - t.closedAt <= dayMs * 7).reduce((s, t) => s + t.netPnlEur, 0);
  const monthlyPnlEur = state.closedTrades.filter((t) => now - t.closedAt <= dayMs * 30).reduce((s, t) => s + t.netPnlEur, 0);

  return {
    cashEur: round2(state.cashEur),
    investedEur: round2(investedEur),
    openValueEur: round2(openValueEur),
    liveInvestedEur: round2(liveInvestedEur),
    liveOpenValueEur: round2(liveOpenValueEur),
    equityEur: round2(equityEur),
    realizedPnlEur: round2(realizedPnlEur),
    unrealizedPnlEur: round2(unrealizedPnlEur),
    totalNetPnlEur: round2(totalNetPnlEur),
    totalFeesEur: round2(totalFeesEur),
    winRatePct: round2(winRatePct),
    maxDrawdownPct: round2(maxDrawdownPct),
    dailyLossPct: round2(computeDailyLossPct(state.dayStartEquityEur, equityEur)),
    dailyPnlEur: round2(dailyPnlEur),
    weeklyPnlEur: round2(weeklyPnlEur),
    monthlyPnlEur: round2(monthlyPnlEur),
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function recordEquitySnapshot() {
  const m = computePortfolioMetrics();
  const now = Date.now();
  state.equityHistory.push({
    timestamp: now,
    label: new Date(now).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    equityEur: m.equityEur,
    realizedPnlEur: m.realizedPnlEur,
    cashEur: m.cashEur,
  });
  if (state.equityHistory.length > 120) {
    state.equityHistory = state.equityHistory.slice(-120);
  }
}

function rollDayIfNeeded() {
  const today = getTodayKey();
  if (state.dayStartDate !== today) {
    const m = computePortfolioMetrics();
    state.dayStartDate = today;
    state.dayStartEquityEur = m.equityEur;
    appendAuditLog(state, 'INFO', 'Rischio', `Nuova giornata contabile (${today}): equity di riferimento €${m.equityEur.toFixed(2)}.`);
  }
}

function getRiskCtx() {
  const m = computePortfolioMetrics();
  return {
    config: state.riskConfig,
    cashEur: state.cashEur,
    dayStartEquityEur: state.dayStartEquityEur,
    currentEquityEur: m.equityEur,
    openPositions: state.positions,
    emergencyStop: state.emergencyStop,
    consecutiveApiErrors: state.consecutiveApiErrors,
    operationalSolBalance: state.operationalWallet.solBalance,
  };
}

let geminiCouncilInFlight = false;
async function refreshAiCouncil(forceGemini = false): Promise<string | null> {
  const existingPlaybook = state.aiCouncil?.geminiPlaybook ?? null;
  state.aiCouncil = buildAiCouncilReport({
    evaluated: latestEvaluated,
    closedTrades: state.closedTrades,
    positions: state.positions,
    config: state.riskConfig,
    wallet: state.operationalWallet,
    ownerFlash: state.ownerFlash,
    flashLoanHistory: state.flashLoanHistory ?? [],
    cycleCount: state.stats.scanCycles,
    existingGeminiPlaybook: existingPlaybook,
    geminiAvailable: Boolean(aiClient),
    emergencyStop: state.emergencyStop,
  });

  const staleMs = Date.now() - (existingPlaybook?.updatedAt ?? 0);
  const shouldCallGemini =
    Boolean(aiClient) &&
    !geminiCouncilInFlight &&
    latestEvaluated.length > 0 &&
    (forceGemini || !existingPlaybook || staleMs > 180_000);

  if (!shouldCallGemini || !aiClient) {
    return null;
  }

  geminiCouncilInFlight = true;
  try {
    const topCandidates = latestEvaluated.slice(0, 5).map((e) => ({
      symbol: e.token.symbol,
      dex: e.token.dexId,
      verdict: e.verdict,
      safety: e.safetyScore,
      opp: e.opportunityScore,
      lpUsd: Math.round(e.token.liquidityUsd),
      chg5m: round2(e.token.priceChange5m),
      chg1h: round2(e.token.priceChange1h),
      buys1h: e.token.buys1h,
      sells1h: e.token.sells1h,
      sellable: e.token.jupiter?.sellable ?? null,
    }));
    const recentClosed = state.closedTrades.slice(0, 12).map((t) => ({
      symbol: t.symbol,
      netEur: round2(t.netPnlEur),
      netPct: round2(t.netPnlPct),
      exit: t.exitReason,
      safety: t.safetyScoreAtEntry,
      opp: t.opportunityScoreAtEntry,
      lpUsd: Math.round(t.entryIndicators.liquidityUsd),
    }));

    const confirmedLoans = (state.flashLoanHistory ?? []).filter((l) => l.status === 'CONFIRMED');
    const confirmedLoanProfitEur = round2(confirmedLoans.reduce((sum, l) => sum + l.netProfitEur, 0));
    const workingMinutes = Math.round((state.systemUptime?.totalWorkingMs ?? 0) / 60_000);
    const evmEthBal = state.ownerFlash?.config.ethBalance;
    const evmEthEur =
      evmEthBal != null
        ? round2(evmEthBal * (state.ownerFlash?.scan?.ethPriceUsd ?? 1600) * state.riskConfig.usdEurRate)
        : null;

    const interaction = await aiClient.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: `Studia questi dati reali multi-chain (Solana memecoin + Robinhood Chain 4663 Morpho Flash Loan) e formula un piano operativo intelligente per massimizzare i guadagni proteggendo il capitale:
Tempo di lavoro effettivo continuo H24: ${workingMinutes} minuti (${state.stats.scanCycles} cicli scanner)
Wallet Solana (SOL): ${state.operationalWallet.connectedAddress ? `€${(state.operationalWallet.solEurValue ?? 0).toFixed(2)} (${state.operationalWallet.solBalance?.toFixed(4)} SOL)` : 'non collegato (Paper Trading)'}
Wallet EVM Phantom (Robinhood 4663 ETH): ${state.ownerFlash?.config.ownerAddress ? `${evmEthBal?.toFixed(6) ?? '0'} ETH (~€${(evmEthEur ?? 0).toFixed(2)}, >= €0.10 basta per gas Morpho)` : 'non collegato'}
Max singolo acquisto Solana: €${state.riskConfig.maxSingleBuyEur.toFixed(2)} · Max posizioni aperte: ${state.riskConfig.maxOpenPositions}
Prestiti Morpho 0-Fee (storico reale): ${confirmedLoans.length} prestiti confermati · Guadagno reale €${confirmedLoanProfitEur.toFixed(2)}
Robinhood Flash Arbitrage (live): ${state.ownerFlash?.scan ? `${state.ownerFlash.scan.status} · migliore €${state.ownerFlash.scan.bestNetEur.toFixed(2)} · liquidità Morpho ${Math.round(state.ownerFlash.scan.morphoUsdgLiquidity ?? 0).toLocaleString('en-US')} USDG` : 'in attesa scansione'}
Top candidati Solana: ${JSON.stringify(topCandidates)}
Storico chiusure: ${JSON.stringify(recentClosed)}`,
      system_instruction: 'Sei il capo stratega di un team di 12 IA quantitative (Solana + Robinhood Chain Morpho Flash Arbitrage). Rispondi SOLO in italiano e in JSON rigoroso. Sii concreto sui setup migliori da cercare, sulla dimensione ottimale dei prestiti Morpho (1k-100k su pool piccole, grandi fino a 10M solo su pool profonde) e sui rischi da evitare. Non inventare mai prestiti o profitti inesistenti e non promettere guadagni garantiti.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            bestEdge: { type: 'string' },
            adjustments: { type: 'array', items: { type: 'string' } },
            caution: { type: 'string' },
          },
          required: ['summary', 'bestEdge', 'adjustments', 'caution'],
        },
      },
    });
    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    const playbook = {
      summary: String(parsed.summary ?? ''),
      bestEdge: String(parsed.bestEdge ?? ''),
      adjustments: Array.isArray(parsed.adjustments) ? parsed.adjustments.map(String).slice(0, 3) : [],
      caution: String(parsed.caution ?? ''),
      model: 'gemini-3.5-flash-lite',
      updatedAt: Date.now(),
    };
    state.aiCouncil = buildAiCouncilReport({
      evaluated: latestEvaluated,
      closedTrades: state.closedTrades,
      positions: state.positions,
      config: state.riskConfig,
      wallet: state.operationalWallet,
      ownerFlash: state.ownerFlash,
      flashLoanHistory: state.flashLoanHistory ?? [],
      cycleCount: state.stats.scanCycles,
      existingGeminiPlaybook: playbook,
      geminiAvailable: true,
      emergencyStop: state.emergencyStop,
    });
    saveState(state);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : 'Errore sintesi Gemini AI';
  } finally {
    geminiCouncilInFlight = false;
  }
}

async function runScanCycle(reason = 'auto'): Promise<{
  evaluated: EvaluatedToken[];
  origin: 'live_dexscreener' | 'fallback_reference';
  error: string | null;
}> {
  if (scanInFlight) {
    return {
      evaluated: latestEvaluated,
      origin: state.lastScanOrigin ?? 'live_dexscreener',
      error: null,
    };
  }
  scanInFlight = true;
  try {
    rollDayIfNeeded();
    tickWorkingUptime(state);

    const liveRates = await fetchLiveSolRates();
    if (liveRates) {
      state.riskConfig.solEurRate = round2(liveRates.solEur);
      state.riskConfig.usdEurRate = Math.round(liveRates.usdEur * 10000) / 10000;
    }

    const discovery = await discoverSolanaCandidates();
    state.lastScanAt = Date.now();
    state.lastScanOrigin = discovery.origin;
    state.lastScanError = discovery.error;
    state.stats.scanCycles += 1;

    if (discovery.origin === 'live_dexscreener') {
      state.consecutiveApiErrors = 0;
      state.verificationFlags.realScannerVerified = true;
      state.verificationFlags.realTokenAnalyzed = true;
    } else {
      state.consecutiveApiErrors += 1;
      if (state.consecutiveApiErrors >= state.riskConfig.maxConsecutiveApiErrors && !state.emergencyStop) {
        state.emergencyStop = true;
        state.emergencyStopReason = `Auto-stop anomalie API dopo ${state.consecutiveApiErrors} errori consecutivi.`;
        appendAuditLog(state, 'CRITICAL', 'Sicurezza', state.emergencyStopReason);
      }
    }

    // Enrich top 8 live candidates with real Solana RPC + Jupiter round-trip quotes
    const enrichedTokens: TokenCandidate[] = [...discovery.tokens];
    if (discovery.origin === 'live_dexscreener') {
      const topToVerify = enrichedTokens.slice(0, 8);
      await Promise.allSettled(
        topToVerify.map(async (tok, idx) => {
          const [onChain, jup] = await Promise.all([
            enrichTokenOnChain(tok),
            verifyJupiterRoundTrip(tok.address, '35000000', state.riskConfig.maxSlippageBps),
          ]);
          enrichedTokens[idx] = { ...tok, onChain, jupiter: jup };
        })
      );
    }

    // Periodically refresh connected wallet (or configured server bot signer) balance on-chain
    if (state.stats.scanCycles % 2 === 1) {
      await refreshAutoSignerBalances();
      if (
        state.operationalWallet.connectedAddress &&
        state.operationalWallet.connectedAddress !== solanaBotKeypair?.publicKey.toBase58()
      ) {
        try {
          const synced = await syncWalletOnChain(state.operationalWallet.connectedAddress, state.riskConfig.solEurRate);
          state.operationalWallet = { ...state.operationalWallet, ...synced };
        } catch {
          // Keep last known balance on transient RPC rate-limit
        }
      }
    }

    // Evaluate all candidates across all 100 analyzers
    const evaluated = enrichedTokens
      .map((t) => evaluateTokenCandidate(t, getRiskCtx()))
      .sort((a, b) => b.compositeScore - a.compositeScore);

    latestEvaluated = evaluated;

    const approvedCount = evaluated.filter((e) => e.verdict === 'APPROVATO').length;
    const rejectedCount = evaluated.filter((e) => e.verdict === 'SCARTATO').length;
    if (rejectedCount > 0) state.verificationFlags.rugDetectionTested = true;

    state.stats.totalDiscovered += evaluated.length;
    state.stats.totalAnalyzed += evaluated.length;
    state.stats.totalRejected += rejectedCount;
    state.stats.totalSelected += approvedCount;

    // Update open positions with latest market prices & evaluate auto-sell rules
    if (state.positions.length > 0) {
      const priceMap = await fetchPricesForMints(state.positions.map((p) => p.tokenAddress));
      const candidateByMint = new Map(enrichedTokens.map((t) => [t.address, t]));
      const nextPositions = [];

      for (const pos of state.positions) {
        const live = priceMap.get(pos.tokenAddress);
        const latestTok = candidateByMint.get(pos.tokenAddress);
        const updated = refreshPositionMarket(
          pos,
          live?.priceUsd ?? latestTok?.priceUsd ?? pos.currentPriceUsd,
          live?.liquidityUsd ?? latestTok?.liquidityUsd ?? pos.currentLiquidityUsd,
          state.riskConfig
        );

        if (state.emergencyStop) {
          nextPositions.push(updated);
          continue;
        }

        const sellSignal = evaluateAutoSellSignal(updated, state.riskConfig, latestTok);
        // CRITICAL: Protective exits (SL, TP, Trailing, Liquidity Drop, Rug Alert) MUST ALWAYS run
        // whenever Emergency Stop is off — even if Auto-Buy is paused!
        if (sellSignal.shouldSell && pos.mode === 'paper') {
          const { updatedPosition, closedTrade, proceedsEur } = executePaperSell(
            updated,
            sellSignal,
            state.riskConfig
          );
          state.cashEur += proceedsEur;
          state.closedTrades.unshift(closedTrade);
          state.verificationFlags.netProfitCalculated = true;
          state.verificationFlags.paperTradeSimulated = true;
          appendAuditLog(
            state,
            'EXECUTION',
            `Auto-Sell (${sellSignal.label})`,
            `${closedTrade.symbol} venduto (${closedTrade.sellPortionLabel}) · Net ${closedTrade.netPnlEur >= 0 ? '+' : ''}€${closedTrade.netPnlEur.toFixed(2)}`,
            sellSignal.reason
          );
          if (updatedPosition) nextPositions.push(updatedPosition);
        } else if (sellSignal.shouldSell && pos.mode === 'live_assisted') {
          const autoSold = await tryAutoSignSolanaSell(updated, sellSignal);
          if (autoSold.executed) {
            if (autoSold.updatedPosition) nextPositions.push(autoSold.updatedPosition);
          } else {
            const existingPending = state.pendingLiveOrders.some(
              (o) => o.tokenAddress === pos.tokenAddress && o.side === 'SELL' && o.status === 'AWAITING_SIGNATURE'
            );
            if (!existingPending) {
              state.pendingLiveOrders.unshift({
                id: `ord_${Date.now()}_${pos.symbol}`,
                tokenAddress: pos.tokenAddress,
                symbol: pos.symbol,
                name: pos.name,
                side: 'SELL',
                amountEur: updated.remainingCostBasisEur * sellSignal.fractionToSell,
                fractionToSell: sellSignal.fractionToSell,
                expectedPriceUsd: updated.currentPriceUsd,
                slippageBps: state.riskConfig.maxSlippageBps,
                safetyScore: updated.safetyScoreAtEntry,
                opportunityScore: updated.opportunityScoreAtEntry,
                reason: sellSignal.reason,
                createdAt: Date.now(),
                status: 'AWAITING_SIGNATURE',
              });
              appendAuditLog(state, 'WARN', 'Live Sell Alert', `Richiesta firma Phantom per vendere ${pos.symbol}: ${sellSignal.reason}`);
            }
            nextPositions.push(updated);
          }
        } else {
          nextPositions.push(updated);
        }
      }
      state.positions = nextPositions;
    }

    // Check daily loss limit after mark-to-market update (disabled when dailyLossLimitPct <= 0)
    const metricsAfterMtM = computePortfolioMetrics();
    const dailyLoss = computeDailyLossPct(state.dayStartEquityEur, metricsAfterMtM.equityEur);
    if (state.riskConfig.dailyLossLimitPct > 0 && dailyLoss >= state.riskConfig.dailyLossLimitPct && !state.emergencyStop) {
      state.emergencyStop = true;
      state.emergencyStopReason = `Limite perdita giornaliera superato (${dailyLoss.toFixed(2)}% ≥ ${state.riskConfig.dailyLossLimitPct}%). Bot fermato automaticamente.`;
      appendAuditLog(state, 'CRITICAL', 'Risk Stop', state.emergencyStopReason);
    }

    // Auto-Buy Pipeline (instant in Paper mode; queued for Phantom signature in Live mode)
    if (!state.emergencyStop && state.riskConfig.autoTradingEnabled && reason !== 'init_only') {
      const ctx = getRiskCtx();
      const gate = checkGlobalRiskGates(ctx);
      if (gate.allowed) {
        const twoHoursMs = 2 * 60 * 60 * 1000;
        const nowTs = Date.now();
        const candidatesToBuy = evaluated.filter((e) => {
          if (e.verdict !== 'APPROVATO' || e.token.dataOrigin !== 'live_dexscreener') return false;
          if (state.positions.some((p) => p.tokenAddress === e.token.address)) return false;
          // 2-hour cooldown after a losing exit on the same token
          const recentLoss = state.closedTrades.some(
            (t) =>
              t.tokenAddress === e.token.address &&
              t.netPnlEur < 0 &&
              nowTs - t.closedAt < twoHoursMs
          );
          return !recentLoss;
        });
        if (candidatesToBuy.length > 0) {
          let top = candidatesToBuy[0];
          // Guarantee real Solana RPC + Jupiter verification before executing or queuing any auto-buy
          if (!top.token.onChain || !top.token.jupiter) {
            const [onChain, jup] = await Promise.all([
              enrichTokenOnChain(top.token),
              verifyJupiterRoundTrip(top.token.address, '35000000', state.riskConfig.maxSlippageBps),
            ]);
            top = evaluateTokenCandidate({ ...top.token, onChain, jupiter: jup }, ctx);
          }

          const strictOnChainVerified =
            top.verdict === 'APPROVATO' &&
            top.token.onChain?.mintAuthorityRevoked === true &&
            top.token.onChain?.freezeAuthorityRevoked === true &&
            top.token.jupiter?.sellable === true &&
            (top.token.jupiter?.roundTripLossPct ?? 99) <= 6;

          const sizeEur = calculateSafeOrderSizeEur(ctx, top.safetyScore);
          if (sizeEur >= 1 && (state.riskConfig.mode === 'paper' ? top.verdict === 'APPROVATO' : strictOnChainVerified)) {
            if (state.riskConfig.mode === 'paper') {
              const pos = openPaperPosition(top, sizeEur, state.riskConfig);
              state.cashEur = Math.max(0, state.cashEur - sizeEur);
              state.positions.unshift(pos);
              state.verificationFlags.paperTradeSimulated = true;
              appendAuditLog(
                state,
                'EXECUTION',
                'Auto-Buy (Paper)',
                `Acquistato ${pos.symbol} per €${sizeEur.toFixed(2)} @ $${pos.entryPriceUsd.toPrecision(5)} (Sicurezza ${top.safetyScore}, Opp ${top.opportunityScore})`,
                top.buyReasons.join(' · ')
              );
            } else {
              const lamports = Math.max(1_000_000, Math.round((sizeEur / Math.max(state.riskConfig.solEurRate, 1)) * 1e9));
              const canAutoSignSol =
                Boolean(solanaBotKeypair) &&
                state.riskConfig.autoSignEnabled !== false &&
                state.operationalWallet.walletRole === 'operational' &&
                state.operationalWallet.connectedAddress === solanaBotKeypair?.publicKey.toBase58();
              const lastBuyTry = autoSolMintCooldown.get(`BUY:${top.token.address}`) ?? 0;

              if (canAutoSignSol && solanaBotKeypair && Date.now() - lastBuyTry >= 45_000) {
                autoSolMintCooldown.set(`BUY:${top.token.address}`, Date.now());
                const exec = await executeAutoSolanaSwap({
                  keypair: solanaBotKeypair,
                  inputMint: SOL_MINT,
                  outputMint: top.token.address,
                  amountAtomic: String(lamports),
                  slippageBps: state.riskConfig.maxSlippageBps,
                  priorityFeeLamports: Math.round(state.riskConfig.priorityFeeSol * 1e9),
                });
                if (exec.ok && exec.signature) {
                  autoSignerMeta.lastAutoSolTxAt = Date.now();
                  autoSignerMeta.lastAutoSolTxHash = exec.signature;
                  autoSignerMeta.lastAutoSolError = null;
                  const livePos = openPaperPosition(top, sizeEur, state.riskConfig);
                  livePos.mode = 'live_assisted';
                  livePos.txSignature = exec.signature;
                  livePos.verifiedOnChain = exec.confirmed;
                  state.positions.unshift(livePos);
                  state.verificationFlags.liveTestSwapAuthorized = true;
                  state.verificationFlags.onChainBuyConfirmed = exec.confirmed;
                  appendAuditLog(
                    state,
                    'EXECUTION',
                    'Auto-Buy Live Firmato',
                    `Acquistato automaticamente ${livePos.symbol} (€${sizeEur.toFixed(2)}) · tx ${exec.signature.slice(0, 10)}…`,
                    `https://solscan.io/tx/${exec.signature}`
                  );
                } else {
                  autoSignerMeta.lastAutoSolError = exec.error ?? 'Auto-Buy Solana fallito';
                  appendAuditLog(state, 'WARN', 'Auto-Buy Live Fallito', `Errore firma automatica ${top.token.symbol}: ${autoSignerMeta.lastAutoSolError}`);
                }
              } else {
                const exists = state.pendingLiveOrders.some(
                  (o) => o.tokenAddress === top.token.address && o.side === 'BUY' && o.status === 'AWAITING_SIGNATURE'
                );
                if (!exists) {
                  state.pendingLiveOrders.unshift({
                    id: `ord_${Date.now()}_${top.token.symbol}`,
                    tokenAddress: top.token.address,
                    symbol: top.token.symbol,
                    name: top.token.name,
                    side: 'BUY',
                    amountEur: sizeEur,
                    amountLamports: String(lamports),
                    expectedPriceUsd: top.token.priceUsd,
                    slippageBps: state.riskConfig.maxSlippageBps,
                    safetyScore: top.safetyScore,
                    opportunityScore: top.opportunityScore,
                    reason: `Verificato RPC+Jupiter · ${top.buyReasons.slice(0, 2).join(', ')}`,
                    createdAt: Date.now(),
                    status: 'AWAITING_SIGNATURE',
                  });
                  appendAuditLog(
                    state,
                    'WARN',
                    'Live Buy Queued',
                    `Opportunità live verificata ${top.token.symbol} (€${sizeEur.toFixed(2)}) in attesa di firma Phantom autorizzata.`
                  );
                }
              }
            }
          }
        }
      }
    }

    recordEquitySnapshot();
    if (state.ownerFlash?.config.autoMonitorEnabled !== false) {
      try {
        const curCfg = state.ownerFlash?.config ?? { ...DEFAULT_OWNER_EVM_CONFIG };
        const minProfit = curCfg.minProfitEur ?? 0.5;
        const scan = await scanRobinhoodChainArb(
          minProfit,
          state.riskConfig.usdEurRate,
          curCfg.rpcUrl ?? ROBINHOOD_CHAIN_DEFAULTS.rpcUrl
        );
        state.ownerFlash = {
          config: curCfg,
          scan,
        };

        // Unattended auto-sign for Morpho Flash Arbitrage when GO >= minProfitEur & RPC pre-sim passes
        const topOpp = scan.opportunities[0] ?? null;
        const flashGate = shouldAutoExecuteFlashLoan({
          autoSignEnabled: curCfg.autoSignEnabled !== false,
          emergencyStop: state.emergencyStop,
          evmSignerAddress: evmBotAccount?.address ?? null,
          contractAddress: curCfg.contractAddress,
          contractOwnerOnChain: curCfg.contractOwnerOnChain,
          ethBalance: curCfg.ethBalance ?? autoSignerMeta.evmBalanceEth,
          opportunity: topOpp,
          minProfitEur: minProfit,
          lastFlashTxAt: autoSignerMeta.lastAutoFlashTxAt,
        });

        if (flashGate.allowed && evmBotAccount && curCfg.contractAddress && topOpp && reason !== 'init_only') {
          const flashExec = await executeAutoFlashArb({
            account: evmBotAccount,
            contractAddress: curCfg.contractAddress,
            uniswapRouterAddress: curCfg.uniswapRouterAddress,
            opportunity: topOpp,
            minProfitEur: minProfit,
            usdEurRate: state.riskConfig.usdEurRate,
            rpcUrl: curCfg.rpcUrl,
          });
          if (flashExec.ok && flashExec.txHash) {
            autoSignerMeta.lastAutoFlashTxAt = Date.now();
            autoSignerMeta.lastAutoFlashTxHash = flashExec.txHash;
            autoSignerMeta.lastAutoFlashError = null;
            appendFlashLoanRecord(state, {
              chainId: curCfg.chainId,
              pairLabel: topOpp.pairLabel,
              dexBuy: topOpp.dexBuy,
              dexSell: topOpp.dexSell,
              amountUsdg: topOpp.optimalSizeUsdg,
              netProfitEur: round2(topOpp.optimalNetEur),
              gasEur: round2(scan.estimatedTxGasEur),
              status: 'CONFIRMED',
              txHash: flashExec.txHash,
              note: 'Prestito Morpho 0-fee eseguito e confermato automaticamente dal server.',
            });
            appendAuditLog(
              state,
              'EXECUTION',
              'Flash Loan Morpho Auto-Firmato',
              `Prestito ${topOpp.optimalSizeUsdg.toLocaleString('it-IT')} USDG su ${topOpp.pairLabel} firmato automaticamente (+€${topOpp.optimalNetEur.toFixed(2)}): ${flashExec.txHash.slice(0, 12)}…`,
              `${curCfg.explorerUrl}/tx/${flashExec.txHash}`
            );
          } else {
            autoSignerMeta.lastAutoFlashError = flashExec.error ?? 'Pre-simulazione revertita (0 gas perso)';
            appendFlashLoanRecord(state, {
              chainId: curCfg.chainId,
              pairLabel: topOpp.pairLabel,
              dexBuy: topOpp.dexBuy,
              dexSell: topOpp.dexSell,
              amountUsdg: topOpp.optimalSizeUsdg,
              netProfitEur: 0,
              gasEur: 0,
              status: flashExec.error?.includes('Pre-simulazione') ? 'SIMULATION_BLOCKED' : 'FAILED',
              txHash: flashExec.txHash ?? null,
              note: autoSignerMeta.lastAutoFlashError,
            });
            appendAuditLog(state, 'INFO', 'Guard Flash Auto-Firma', `${topOpp.pairLabel}: ${autoSignerMeta.lastAutoFlashError}`);
          }
        }
      } catch {
        // Non-fatal Robinhood scan error
      }
    }
    // Refresh deterministic multi-agent AI council synchronously & trigger Gemini study in background if stale
    void refreshAiCouncil(false);
    saveState(state);
    return { evaluated, origin: discovery.origin, error: discovery.error };
  } finally {
    scanInFlight = false;
  }
}

let monitorInFlight = false;
async function monitorOpenPositionsOnly(): Promise<void> {
  if (monitorInFlight || scanInFlight || state.emergencyStop || state.positions.length === 0) return;
  monitorInFlight = true;
  try {
    watchdogMeta.lastPositionTickAt = Date.now();
    tickWorkingUptime(state);
    const priceMap = await fetchPricesForMints(state.positions.map((p) => p.tokenAddress));
    if (priceMap.size === 0) return;
    const candidateByMint = new Map(latestEvaluated.map((e) => [e.token.address, e.token]));
    let changed = false;
    const nextPositions = [];

    for (const pos of state.positions) {
      const live = priceMap.get(pos.tokenAddress);
      const latestTok = candidateByMint.get(pos.tokenAddress);
      const updated = refreshPositionMarket(
        pos,
        live?.priceUsd ?? latestTok?.priceUsd ?? pos.currentPriceUsd,
        live?.liquidityUsd ?? latestTok?.liquidityUsd ?? pos.currentLiquidityUsd,
        state.riskConfig
      );
      if (live) changed = true;

      const sellSignal = evaluateAutoSellSignal(updated, state.riskConfig, latestTok);
      if (sellSignal.shouldSell && pos.mode === 'paper') {
        const { updatedPosition, closedTrade, proceedsEur } = executePaperSell(
          updated,
          sellSignal,
          state.riskConfig
        );
        state.cashEur += proceedsEur;
        state.closedTrades.unshift(closedTrade);
        state.verificationFlags.netProfitCalculated = true;
        state.verificationFlags.paperTradeSimulated = true;
        appendAuditLog(
          state,
          'EXECUTION',
          `Auto-Sell Fast (${sellSignal.label})`,
          `${closedTrade.symbol} venduto (${closedTrade.sellPortionLabel}) · Net ${closedTrade.netPnlEur >= 0 ? '+' : ''}€${closedTrade.netPnlEur.toFixed(2)}`,
          sellSignal.reason
        );
        changed = true;
        if (updatedPosition) nextPositions.push(updatedPosition);
      } else if (sellSignal.shouldSell && pos.mode === 'live_assisted') {
        const autoSold = await tryAutoSignSolanaSell(updated, sellSignal);
        if (autoSold.executed) {
          changed = true;
          if (autoSold.updatedPosition) nextPositions.push(autoSold.updatedPosition);
        } else {
          const exists = state.pendingLiveOrders.some(
            (o) => o.tokenAddress === pos.tokenAddress && o.side === 'SELL' && o.status === 'AWAITING_SIGNATURE'
          );
          if (!exists) {
            state.pendingLiveOrders.unshift({
              id: `ord_${Date.now()}_${pos.symbol}`,
              tokenAddress: pos.tokenAddress,
              symbol: pos.symbol,
              name: pos.name,
              side: 'SELL',
              amountEur: updated.remainingCostBasisEur * sellSignal.fractionToSell,
              fractionToSell: sellSignal.fractionToSell,
              expectedPriceUsd: updated.currentPriceUsd,
              slippageBps: state.riskConfig.maxSlippageBps,
              safetyScore: updated.safetyScoreAtEntry,
              opportunityScore: updated.opportunityScoreAtEntry,
              reason: sellSignal.reason,
              createdAt: Date.now(),
              status: 'AWAITING_SIGNATURE',
            });
            appendAuditLog(state, 'WARN', 'Live Sell Alert', `Richiesta firma Phantom per vendere ${pos.symbol}: ${sellSignal.reason}`);
            changed = true;
          }
          nextPositions.push(updated);
        }
      } else {
        nextPositions.push(updated);
      }
    }

    if (changed) {
      state.positions = nextPositions;
      const metricsAfterMtM = computePortfolioMetrics();
      const dailyLoss = computeDailyLossPct(state.dayStartEquityEur, metricsAfterMtM.equityEur);
      if (state.riskConfig.dailyLossLimitPct > 0 && dailyLoss >= state.riskConfig.dailyLossLimitPct && !state.emergencyStop) {
        state.emergencyStop = true;
        state.emergencyStopReason = `Limite perdita giornaliera superato (${dailyLoss.toFixed(2)}% ≥ ${state.riskConfig.dailyLossLimitPct}%). Bot fermato automaticamente.`;
        appendAuditLog(state, 'CRITICAL', 'Risk Stop', state.emergencyStopReason);
      }
      recordEquitySnapshot();
      saveState(state);
    }
  } finally {
    monitorInFlight = false;
  }
}

function summarizeEvaluated(item: EvaluatedToken): EvaluatedToken {
  return {
    ...item,
    analyzers: [],
  };
}

// ================================= API ROUTES =================================

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    status: 'ready',
    uptimeSec: Math.round(process.uptime()),
    scanCycles: state.stats.scanCycles,
    tokensLoaded: latestEvaluated.length,
  });
});

app.get('/api/state', (_req, res) => {
  res.json({
    state,
    metrics: computePortfolioMetrics(),
    evaluatedCount: latestEvaluated.length,
    evaluatedTokens: latestEvaluated.map(summarizeEvaluated),
    geminiAvailable: Boolean(aiClient),
    autoSigner: getAutoSignerStatus(),
  });
});

app.get('/api/scanner/token/:mint', (req, res) => {
  const mint = String(req.params.mint || '').trim();
  const found = latestEvaluated.find((e) => e.token.address === mint);
  if (!found) {
    res.status(404).json({ ok: false, error: 'Token non trovato nello scanner attivo.' });
    return;
  }
  res.json({ ok: true, evaluated: found });
});

app.post('/api/scanner/scan', async (_req, res) => {
  try {
    const result = await runScanCycle('manual');
    res.json({
      ok: true,
      origin: result.origin,
      error: result.error,
      evaluatedTokens: result.evaluated.map(summarizeEvaluated),
      state,
      metrics: computePortfolioMetrics(),
      autoSigner: getAutoSignerStatus(),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore scansione' });
  }
});

app.post('/api/scanner/enrich/:mint', async (req, res) => {
  try {
    const mint = String(req.params.mint || '').trim();
    const target = latestEvaluated.find((e) => e.token.address === mint);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Token non trovato nello scanner attivo.' });
      return;
    }
    const [onChain, jupiter] = await Promise.all([
      enrichTokenOnChain(target.token),
      verifyJupiterRoundTrip(mint, '35000000', state.riskConfig.maxSlippageBps),
    ]);
    const updatedToken: TokenCandidate = { ...target.token, onChain, jupiter };
    const reevaluated = evaluateTokenCandidate(updatedToken, getRiskCtx());
    latestEvaluated = latestEvaluated.map((e) => (e.token.address === mint ? reevaluated : e));
    appendAuditLog(
      state,
      'INFO',
      'Verifica On-Chain',
      `Controllo approfondito ${target.token.symbol}: mint ${onChain?.mintAuthorityRevoked === true ? 'revocata' : onChain?.mintAuthorityRevoked === false ? 'ATTIVA' : 'N/D'} · Jupiter sell ${jupiter?.sellable === true ? 'OK' : jupiter?.sellable === false ? 'BLOCCATA' : 'N/D'}`
    );
    saveState(state);
    res.json({ ok: true, evaluated: reevaluated, state });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore verifica on-chain' });
  }
});

app.post('/api/trade/paper-buy', (req, res) => {
  const { tokenAddress, amountEur } = req.body ?? {};
  if (state.emergencyStop) {
    res.status(400).json({ ok: false, error: 'EMERGENCY STOP attivo. Disattivare il blocco prima di operare.' });
    return;
  }
  const evaluated = latestEvaluated.find((e) => e.token.address === tokenAddress);
  if (!evaluated) {
    res.status(404).json({ ok: false, error: 'Token non trovato nello scanner.' });
    return;
  }
  const gate = checkGlobalRiskGates(getRiskCtx());
  if (!gate.allowed) {
    res.status(400).json({ ok: false, error: gate.reasons[0] });
    return;
  }
  const requested = Number(amountEur ?? evaluated.suggestedSizeEur);
  const safeSize = Math.min(requested, state.riskConfig.maxSingleBuyEur, state.cashEur);
  if (!Number.isFinite(safeSize) || safeSize < 1) {
    res.status(400).json({ ok: false, error: 'Importo non valido o capitale insufficiente (min €1).' });
    return;
  }
  if (evaluated.token.onChain?.freezeAuthorityRevoked === false || evaluated.token.jupiter?.sellable === false) {
    res.status(400).json({ ok: false, error: 'Acquisto bloccato dai controlli di sicurezza anti-rug.' });
    return;
  }
  if (state.positions.some((p) => p.tokenAddress === tokenAddress)) {
    res.status(400).json({ ok: false, error: 'Posizione già aperta su questo token.' });
    return;
  }

  const pos = openPaperPosition(evaluated, safeSize, state.riskConfig);
  state.cashEur = Math.max(0, state.cashEur - safeSize);
  state.positions.unshift(pos);
  state.verificationFlags.paperTradeSimulated = true;
  appendAuditLog(
    state,
    'EXECUTION',
    'Paper Buy Manuale',
    `Acquistato ${pos.symbol} per €${safeSize.toFixed(2)} @ $${pos.entryPriceUsd.toPrecision(5)} (Fee €${pos.entryFeesEur.toFixed(3)}, Slippage ${pos.entrySlippagePct.toFixed(2)}%)`
  );
  recordEquitySnapshot();
  saveState(state);
  res.json({ ok: true, position: pos, state, metrics: computePortfolioMetrics() });
});

app.post('/api/trade/paper-sell', (req, res) => {
  const { positionId, fraction } = req.body ?? {};
  const idx = state.positions.findIndex((p) => p.id === positionId);
  if (idx === -1) {
    res.status(404).json({ ok: false, error: 'Posizione non trovata.' });
    return;
  }
  const pos = state.positions[idx];
  const f = Math.max(0.1, Math.min(1, Number(fraction ?? 1)));
  const { updatedPosition, closedTrade, proceedsEur } = executePaperSell(
    pos,
    { shouldSell: true, fractionToSell: f, label: 'MANUAL', reason: `Vendita manuale (${Math.round(f * 100)}%)` },
    state.riskConfig
  );
  state.cashEur += proceedsEur;
  if (updatedPosition) {
    state.positions[idx] = updatedPosition;
  } else {
    state.positions.splice(idx, 1);
  }
  state.closedTrades.unshift(closedTrade);
  state.verificationFlags.netProfitCalculated = true;
  state.verificationFlags.paperTradeSimulated = true;
  appendAuditLog(
    state,
    'EXECUTION',
    'Paper Sell Manuale',
    `${closedTrade.symbol} venduto (${closedTrade.sellPortionLabel}) · Net ${closedTrade.netPnlEur >= 0 ? '+' : ''}€${closedTrade.netPnlEur.toFixed(2)}`
  );
  recordEquitySnapshot();
  saveState(state);
  res.json({ ok: true, closedTrade, state, metrics: computePortfolioMetrics() });
});

app.post('/api/config', (req, res) => {
  const patch = req.body as Partial<RiskConfig>;
  const safePatch: Partial<RiskConfig> = {};
  const numericBounds: Array<[keyof RiskConfig, number, number]> = [
    ['startingCapitalEur', 10, 10000],
    ['maxSingleBuyEur', 1, 500],
    ['maxOpenPositions', 1, 50],
    ['solGasReserve', 0.01, 5],
    ['dailyLossLimitPct', 0, 100],
    ['stopLossPct', 3, 50],
    ['tp1Pct', 5, 200],
    ['tp1SellShare', 0.1, 0.9],
    ['tp2Pct', 10, 400],
    ['tp2SellShare', 0.1, 0.9],
    ['tp3Pct', 20, 1000],
    ['trailingStopActivationPct', 5, 100],
    ['trailingStopDistancePct', 2, 40],
    ['liquidityDropExitPct', 10, 70],
    ['maxSlippageBps', 25, 500],
    ['priorityFeeSol', 0.00001, 0.01],
    ['minLiquidityUsd', 3000, 1000000],
    ['minSafetyScore', 40, 95],
    ['minOpportunityScore', 30, 95],
  ];
  for (const [k, min, max] of numericBounds) {
    if (patch[k] !== undefined) {
      const n = Number(patch[k]);
      if (Number.isFinite(n)) {
        (safePatch as Record<string, number>)[k] = Math.max(min, Math.min(max, n));
      }
    }
  }
  if (typeof patch.autoTradingEnabled === 'boolean') safePatch.autoTradingEnabled = patch.autoTradingEnabled;
  if (typeof patch.autoScannerEnabled === 'boolean') safePatch.autoScannerEnabled = patch.autoScannerEnabled;
  if (typeof patch.autoSignEnabled === 'boolean') safePatch.autoSignEnabled = patch.autoSignEnabled;
  if (patch.mode === 'paper' || patch.mode === 'live_assisted') safePatch.mode = patch.mode;

  const previousMode = state.riskConfig.mode;
  state.riskConfig = { ...state.riskConfig, ...safePatch };
  if (
    safePatch.mode === 'live_assisted' &&
    previousMode !== 'live_assisted' &&
    safePatch.maxSingleBuyEur === undefined &&
    state.operationalWallet.solBalance != null
  ) {
    state.riskConfig.maxSingleBuyEur = computeAdaptiveOrderMaxEur(
      state.operationalWallet.solBalance,
      state.riskConfig.solGasReserve,
      state.riskConfig.solEurRate,
      state.riskConfig.maxSingleBuyEur
    );
  }
  state.aiCouncil = buildAiCouncilReport({
    evaluated: latestEvaluated,
    closedTrades: state.closedTrades,
    positions: state.positions,
    config: state.riskConfig,
    wallet: state.operationalWallet,
    ownerFlash: state.ownerFlash,
    flashLoanHistory: state.flashLoanHistory ?? [],
    cycleCount: state.stats.scanCycles,
    existingGeminiPlaybook: state.aiCouncil?.geminiPlaybook ?? null,
    geminiAvailable: Boolean(aiClient),
  });
  appendAuditLog(state, 'SECURITY', 'Configurazione Rischio', 'Parametri di rischio aggiornati dal proprietario.', JSON.stringify(safePatch));
  saveState(state);
  res.json({ ok: true, state, metrics: computePortfolioMetrics(), autoSigner: getAutoSignerStatus() });
});

app.post('/api/control/emergency-stop', (req, res) => {
  const active = Boolean(req.body?.active);
  const reason = String(req.body?.reason ?? (active ? 'Blocco manuale di emergenza attivato dal proprietario.' : 'Sistema riarmato manualmente dopo verifica.'));
  state.emergencyStop = active;
  state.emergencyStopReason = active ? reason : null;
  if (active) {
    state.riskConfig.autoTradingEnabled = false;
    state.pendingLiveOrders = state.pendingLiveOrders.map((o) =>
      o.status === 'AWAITING_SIGNATURE' ? { ...o, status: 'REJECTED', errorMessage: 'Annullato da EMERGENCY STOP' } : o
    );
    state.verificationFlags.emergencyStopTested = true;
    appendAuditLog(state, 'CRITICAL', 'EMERGENCY STOP', reason);
  } else {
    state.consecutiveApiErrors = 0;
    appendAuditLog(state, 'SECURITY', 'Riarmo Sistema', reason);
  }
  saveState(state);
  res.json({ ok: true, state, metrics: computePortfolioMetrics() });
});

async function executeStartAllSystems(): Promise<void> {
  state.emergencyStop = false;
  state.emergencyStopReason = null;
  await refreshAutoSignerBalances();

  const hasRealSol = Boolean(
    state.operationalWallet.connectedAddress &&
      state.operationalWallet.solBalance != null &&
      state.operationalWallet.walletRole === 'operational'
  );
  const solBalance = state.operationalWallet.solBalance ?? 0;
  const spendableSol = Math.max(0, solBalance - 0.05);
  const fallbackMax = state.riskConfig.maxSingleBuyEur === 1 ? 1 : 5;
  const adaptiveMax = state.riskConfig.maxSingleBuyEur === 1
    ? 1
    : hasRealSol
    ? computeAdaptiveOrderMaxEur(solBalance, 0.05, state.riskConfig.solEurRate, fallbackMax)
    : fallbackMax;

  state.riskConfig = {
    ...state.riskConfig,
    startingCapitalEur:
      hasRealSol && (state.operationalWallet.solEurValue ?? 0) >= 1.0
        ? round2(state.operationalWallet.solEurValue ?? 50)
        : state.riskConfig.startingCapitalEur,
    maxSingleBuyEur: adaptiveMax,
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
    minLiquidityUsd: Math.min(state.riskConfig.minLiquidityUsd || 15000, 30000),
    minSafetyScore: Math.max(40, Math.min(state.riskConfig.minSafetyScore || 60, 95)),
    minOpportunityScore: Math.max(30, Math.min(state.riskConfig.minOpportunityScore || 52, 95)),
    autoScannerEnabled: true,
    autoTradingEnabled: true,
    autoSignEnabled: true,
    mode: hasRealSol && spendableSol > 0.01 ? 'live_assisted' : state.riskConfig.mode,
  };

  let curOwner = state.ownerFlash?.config ?? { ...DEFAULT_OWNER_EVM_CONFIG };
  curOwner = {
    ...curOwner,
    autoMonitorEnabled: true,
    autoSignEnabled: true,
  };

  // If EVM bot signer is configured with ETH gas and contract isn't deployed yet, deploy automatically in 1 click!
  if (
    evmBotAccount &&
    !curOwner.contractAddress &&
    (autoSignerMeta.evmBalanceEth ?? curOwner.ethBalance ?? 0) >= 0.00005
  ) {
    const dep = await deployOwnerContractWithBotSigner({
      account: evmBotAccount,
      minProfitEur: curOwner.minProfitEur ?? 0.5,
      usdEurRate: state.riskConfig.usdEurRate,
      rpcUrl: curOwner.rpcUrl,
    });
    if (dep.ok && dep.contractAddress) {
      curOwner = {
        ...curOwner,
        ownerAddress: evmBotAccount.address,
        contractAddress: dep.contractAddress,
        contractOwnerOnChain: evmBotAccount.address,
        contractVerified: true,
        lastCheckedAt: Date.now(),
      };
      appendAuditLog(
        state,
        'EXECUTION',
        'Contratto Padrone Auto-Deployato',
        `Contratto Flash Loan deployato automaticamente dal bot EVM (${dep.contractAddress})`,
        dep.txHash
      );
    }
  }

  state.ownerFlash = {
    config: curOwner,
    scan: state.ownerFlash?.scan ?? null,
  };
  state.lastMasterStartAt = Date.now();

  // Immediately run full multi-chain cycle (Solana DEX scan + auto-buy + Robinhood Morpho flash scan + 12 IA)
  await runScanCycle('start_all');
  void refreshAiCouncil(true);

  const solSignerMode = solanaBotKeypair ? 'Auto-Firma Attiva' : 'Live Assistito SOL';
  appendAuditLog(
    state,
    'SECURITY',
    'Avvio Unificato 24/7',
    `Sistema completo avviato in 1 click: Bot Solana (${state.riskConfig.mode === 'live_assisted' ? solSignerMode : 'Paper'}, max 20 posizioni), 12 IA attive e prestiti Morpho 0-Fee (${evmBotAccount ? 'Auto-Firma Attiva' : 'Pre-Simulazione H24'}).`
  );
  saveState(state);
}

function buildOneClickChecklist(): OneClickChecklistItem[] {
  const auto = getAutoSignerStatus();
  const q1000 = state.aiCouncil?.quantum1000Summary;
  const flash = state.ownerFlash?.scan;
  const evmEth = auto.evmBalanceEth ?? state.ownerFlash?.config.ethBalance ?? null;
  const hasSol = Boolean(state.operationalWallet.connectedAddress && state.operationalWallet.solBalance != null);
  const minProfit = state.ownerFlash?.config.minProfitEur ?? 0.5;
  const opps = buildProfitOpportunityEngine({
    evaluated: latestEvaluated,
    ownerFlash: state.ownerFlash,
    flashLoanHistory: state.flashLoanHistory ?? [],
    config: state.riskConfig,
  });
  const verifiedOpps = opps.filter((o) => o.status === 'VERIFIED' || o.status === 'EXECUTED').length;
  const strategistCount = state.aiCouncil?.agents.length ?? 12;

  return [
    {
      id: 's1_server',
      label: '1. Server operativo 24/7',
      detail: `Attivo (uptime ${Math.round(process.uptime())}s · ${state.stats.scanCycles} cicli scanner · watchdog ok)`,
      status: 'OK',
    },
    {
      id: 's2_scanners',
      label: '2. Scanner multi-chain',
      detail: `${latestEvaluated.length} token Solana caricati · ciclo automatico ogni 25s`,
      status: latestEvaluated.length > 0 ? 'OK' : 'ATTESA',
    },
    {
      id: 's3_data_sources',
      label: '3. Fonti dati blockchain',
      detail: `Origine: ${state.lastScanOrigin === 'live_dexscreener' ? 'DexScreener + Solana RPC + Jupiter live' : 'In verifica fonti live'}`,
      status: state.lastScanOrigin === 'live_dexscreener' ? 'OK' : 'ATTESA',
    },
    {
      id: 's4_wallets',
      label: '4. Wallet autorizzati',
      detail: `SOL: ${hasSol ? `${state.operationalWallet.connectedAddress!.slice(0, 6)}…` : 'da collegare'} · EVM 4663: ${state.ownerFlash?.config.ownerAddress ? `${state.ownerFlash.config.ownerAddress.slice(0, 6)}…` : 'da collegare'}`,
      status: hasSol || Boolean(state.ownerFlash?.config.ownerAddress) ? 'OK' : 'ATTESA',
    },
    {
      id: 's5_balances',
      label: '5. Saldi e liquidità',
      detail: `SOL: ${hasSol ? `${state.operationalWallet.solBalance!.toFixed(4)} (€${(state.operationalWallet.solEurValue ?? 0).toFixed(2)})` : '—'} · ETH Gas: ${evmEth != null ? `${evmEth.toFixed(6)} ETH` : '—'}`,
      status: hasSol || (evmEth != null && evmEth >= 0.00005) ? 'OK' : 'ATTESA',
    },
    {
      id: 's6_ai1000',
      label: '6. 1.000 IA quantitative',
      detail: q1000
        ? `${q1000.approveCount} approvano · ${q1000.cautionCount} cautela · ${q1000.blockCount} bloccano (${q1000.consensusScore}/100)`
        : 'Motore 1.000 controlli operativi avviato',
      status: 'OK',
    },
    {
      id: 's7_strategists',
      label: '7. 12 Strategist autonomi',
      detail: `${strategistCount} strategist attivi · Risk Director con diritto di veto pronto`,
      status: 'OK',
    },
    {
      id: 's8_solana',
      label: '8. Motore Solana Spot',
      detail: `${state.riskConfig.autoTradingEnabled && !state.emergencyStop ? 'ATTIVO' : 'In pausa'} · ${state.positions.length}/${state.riskConfig.maxOpenPositions} posizioni · SL -${state.riskConfig.stopLossPct}%`,
      status: state.riskConfig.autoTradingEnabled && !state.emergencyStop ? 'OK' : 'ATTESA',
    },
    {
      id: 's9_morpho',
      label: '9. Motore Flash Loan Morpho',
      detail: flash?.morphoUsdgLiquidity != null
        ? `${Math.round(flash.morphoUsdgLiquidity).toLocaleString('it-IT')} USDG verificati su Robinhood Chain 4663`
        : 'Scansione liquidità Morpho 4663 attiva',
      status: flash?.morphoUsdgLiquidity != null ? 'OK' : 'ATTESA',
    },
    {
      id: 's10_arbitrage',
      label: '10. Ricerca arbitraggio DEX',
      detail: flash?.status === 'GO'
        ? `GO trovato (+€${flash.bestNetEur.toFixed(2)})`
        : `NO-GO difensivo (migliore €${(flash?.bestNetEur ?? 0).toFixed(2)} < soglia +€${minProfit})`,
      status: 'OK',
    },
    {
      id: 's11_opportunities',
      label: '11. Profit Opportunity Engine',
      detail: `${opps.length} opportunità classificate (${verifiedOpps} verificate/eseguite)`,
      status: 'OK',
    },
    {
      id: 's12_auto_exec',
      label: '12. Esecuzione automatica',
      detail: auto.solanaConfigured || auto.evmConfigured
        ? `Auto-firma server pronta (${auto.solanaConfigured ? 'SOL' : ''}${auto.solanaConfigured && auto.evmConfigured ? ' + ' : ''}${auto.evmConfigured ? 'Morpho' : ''})`
        : 'Firma assistita Phantom attiva (chiavi H24 solo in Secrets server)',
      status: auto.solanaConfigured || auto.evmConfigured ? 'OK' : 'INFO',
    },
    {
      id: 's13_audit',
      label: '13. Registro audit & ledger',
      detail: `${state.closedTrades.length} chiusure · ${(state.flashLoanHistory ?? []).length} record Morpho · ${state.auditLogs.length} log`,
      status: 'OK',
    },
    {
      id: 's14_risk',
      label: '14. Controllo profitti & rischi',
      detail: `Emergency Stop: ${state.emergencyStop ? 'ATTIVO' : 'Off'} · Riserva gas ${state.riskConfig.solGasReserve} SOL protetta`,
      status: state.emergencyStop ? 'ATTESA' : 'OK',
    },
  ];
}

app.get('/api/ai/quantum-1000', (req, res) => {
  const allowedDivs = new Set([
    'liquidity',
    'momentum',
    'orderflow',
    'holders',
    'antirug',
    'execution',
    'volatility',
    'edge',
    'flash_morpho',
    'risk_alloc',
  ]);
  const allowedVotes = new Set(['APPROVA', 'CAUTELA', 'BLOCCA']);
  const division = typeof req.query.division === 'string' && allowedDivs.has(req.query.division) ? req.query.division : null;
  const vote = typeof req.query.vote === 'string' && allowedVotes.has(req.query.vote) ? req.query.vote : null;
  const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase().slice(0, 64) : '';

  const full = buildQuantum1000Report({
    evaluated: latestEvaluated,
    closedTrades: state.closedTrades,
    positions: state.positions,
    config: state.riskConfig,
    wallet: state.operationalWallet,
    ownerFlash: state.ownerFlash,
    flashLoanHistory: state.flashLoanHistory ?? [],
  });

  const filteredSignals = full.signals.filter((sig) => {
    if (division && sig.divisionId !== division) return false;
    if (vote && sig.vote !== vote) return false;
    if (search && !sig.name.toLowerCase().includes(search) && !sig.divisionLabel.toLowerCase().includes(search) && !sig.metricLabel.toLowerCase().includes(search)) {
      return false;
    }
    return true;
  });

  res.json({
    ok: true,
    report: full.report,
    totalMatched: filteredSignals.length,
    signals: filteredSignals.slice(0, 1000),
  });
});

app.post('/api/control/start-all', async (_req, res) => {
  try {
    await executeStartAllSystems();
    res.json({
      ok: true,
      state,
      metrics: computePortfolioMetrics(),
      evaluatedTokens: latestEvaluated.map(summarizeEvaluated),
      autoSigner: getAutoSignerStatus(),
      checklist: buildOneClickChecklist(),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore avvio sistema' });
  }
});

app.post('/api/control/one-click-all', async (_req, res) => {
  try {
    await executeStartAllSystems();
    res.json({
      ok: true,
      state,
      metrics: computePortfolioMetrics(),
      evaluatedTokens: latestEvaluated.map(summarizeEvaluated),
      autoSigner: getAutoSignerStatus(),
      checklist: buildOneClickChecklist(),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore avvio unificato 1-click' });
  }
});

app.post('/api/control/autonomous-start', async (_req, res) => {
  try {
    await executeStartAllSystems();
    res.json({
      ok: true,
      state,
      metrics: computePortfolioMetrics(),
      evaluatedTokens: latestEvaluated.map(summarizeEvaluated),
      autoSigner: getAutoSignerStatus(),
      checklist: buildOneClickChecklist(),
      watchdog: getWatchdogStatus(),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore avvio autonomo' });
  }
});

app.get('/api/opportunities', (_req, res) => {
  const opportunities = buildProfitOpportunityEngine({
    evaluated: latestEvaluated,
    ownerFlash: state.ownerFlash,
    flashLoanHistory: state.flashLoanHistory ?? [],
    config: state.riskConfig,
  });
  const morphoTiers = evaluateMorphoLiquidityTiers(
    state.ownerFlash?.scan ?? null,
    state.ownerFlash?.config.minProfitEur ?? 0.5,
    state.riskConfig.usdEurRate
  );
  res.json({ ok: true, opportunities, morphoTiers, updatedAt: Date.now() });
});

app.get('/api/server/monitor', async (_req, res) => {
  const integrations = await probeAllIntegrations({
    geminiConfigured: Boolean(aiClient),
    solanaRpcUrl: state.operationalWallet.rpcSource,
    evmRpcUrl: state.ownerFlash?.config.rpcUrl,
    force: false,
  });
  res.json({ ok: true, watchdog: getWatchdogStatus(), integrations });
});

app.post('/api/server/probe', async (_req, res) => {
  const integrations = await probeAllIntegrations({
    geminiConfigured: Boolean(aiClient),
    solanaRpcUrl: state.operationalWallet.rpcSource,
    evmRpcUrl: state.ownerFlash?.config.rpcUrl,
    force: true,
  });
  res.json({ ok: true, watchdog: getWatchdogStatus(), integrations });
});

app.get('/api/audit/ledger', (_req, res) => {
  const records = buildUnifiedAuditLedger(state);
  res.json({ ok: true, records, total: records.length });
});

app.get('/api/learning/analytics', (_req, res) => {
  const analytics = buildLearningAnalytics(state.closedTrades);
  res.json({ ok: true, analytics });
});

app.post('/api/control/activate-safe-mode', async (_req, res) => {
  try {
    await executeStartAllSystems();
    res.json({
      ok: true,
      state,
      metrics: computePortfolioMetrics(),
      evaluatedTokens: latestEvaluated.map(summarizeEvaluated),
      autoSigner: getAutoSignerStatus(),
      checklist: buildOneClickChecklist(),
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore attivazione sistema' });
  }
});

app.post('/api/control/reset-paper', (_req, res) => {
  const keepWallet = state.operationalWallet;
  const keepConfig = { ...state.riskConfig, autoTradingEnabled: true };
  state = createInitialState();
  state.riskConfig = keepConfig;
  state.cashEur = keepConfig.startingCapitalEur;
  state.dayStartEquityEur = keepConfig.startingCapitalEur;
  state.operationalWallet = keepWallet;
  state.equityHistory = [{
    timestamp: Date.now(),
    label: new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }),
    equityEur: keepConfig.startingCapitalEur,
    realizedPnlEur: 0,
    cashEur: keepConfig.startingCapitalEur,
  }];
  appendAuditLog(state, 'INFO', 'Reset Paper', `Portafoglio Paper resettato a €${keepConfig.startingCapitalEur.toFixed(2)}.`);
  saveState(state);
  res.json({ ok: true, state, metrics: computePortfolioMetrics() });
});

// ==================== WALLET / SOLANA RPC / JUPITER ROUTES ====================

app.post('/api/wallet/sync', async (req, res) => {
  const address = String(req.body?.address ?? '').trim();
  const walletRole = req.body?.walletRole === 'main_readonly' ? 'main_readonly' : 'operational';
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
    res.status(400).json({ ok: false, error: 'Indirizzo pubblico Solana non valido.' });
    return;
  }
  try {
    const synced = await syncWalletOnChain(address, state.riskConfig.solEurRate);
    state.operationalWallet = { ...synced, walletRole };
    state.verificationFlags.realPhantomConnected = true;
    state.verificationFlags.realBalanceRead = true;
    if (walletRole === 'operational' && synced.solBalance > state.riskConfig.solGasReserve) {
      state.riskConfig.maxSingleBuyEur = computeAdaptiveOrderMaxEur(
        synced.solBalance,
        state.riskConfig.solGasReserve,
        state.riskConfig.solEurRate,
        state.riskConfig.maxSingleBuyEur
      );
    }
    state.aiCouncil = buildAiCouncilReport({
      evaluated: latestEvaluated,
      closedTrades: state.closedTrades,
      positions: state.positions,
      config: state.riskConfig,
      wallet: state.operationalWallet,
      ownerFlash: state.ownerFlash,
      flashLoanHistory: state.flashLoanHistory ?? [],
      cycleCount: state.stats.scanCycles,
      existingGeminiPlaybook: state.aiCouncil?.geminiPlaybook ?? null,
      geminiAvailable: Boolean(aiClient),
    });
    void refreshAiCouncil(true);
    appendAuditLog(
      state,
      'SECURITY',
      'Phantom Collegato',
      `Wallet (${walletRole === 'operational' ? 'Operativo' : 'Principale sola lettura'}) ${address.slice(0, 4)}…${address.slice(-4)} · Saldo ${synced.solBalance.toFixed(4)} SOL (€${synced.solEurValue.toFixed(2)})`
    );
    saveState(state);
    res.json({ ok: true, wallet: state.operationalWallet, state, metrics: computePortfolioMetrics() });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Impossibile leggere il saldo da Solana RPC';
    state.operationalWallet = {
      ...state.operationalWallet,
      connectedAddress: address,
      walletRole,
      syncError: msg,
    };
    saveState(state);
    res.status(502).json({ ok: false, error: msg, wallet: state.operationalWallet });
  }
});

app.post('/api/wallet/disconnect', (_req, res) => {
  state.operationalWallet = {
    ...state.operationalWallet,
    connectedAddress: null,
    solBalance: null,
    solEurValue: null,
    tokenHoldings: [],
    recentSignatures: [],
    lastSyncedAt: null,
    syncError: null,
  };
  state.aiCouncil = buildAiCouncilReport({
    evaluated: latestEvaluated,
    closedTrades: state.closedTrades,
    positions: state.positions,
    config: state.riskConfig,
    wallet: state.operationalWallet,
    ownerFlash: state.ownerFlash,
    flashLoanHistory: state.flashLoanHistory ?? [],
    cycleCount: state.stats.scanCycles,
    existingGeminiPlaybook: state.aiCouncil?.geminiPlaybook ?? null,
    geminiAvailable: Boolean(aiClient),
  });
  void refreshAiCouncil(true);
  appendAuditLog(state, 'INFO', 'Wallet', 'Disconnesso Phantom Wallet.');
  saveState(state);
  res.json({ ok: true, state, metrics: computePortfolioMetrics() });
});

app.post('/api/jupiter/prepare-swap', async (req, res) => {
  const { inputMint, outputMint, amountAtomic, userPublicKey, slippageBps, orderId } = req.body ?? {};
  if (!inputMint || !outputMint || !amountAtomic || !userPublicKey) {
    res.status(400).json({ ok: false, error: 'Parametri swap incompleti.' });
    return;
  }
  if (state.emergencyStop) {
    res.status(400).json({ ok: false, error: 'EMERGENCY STOP attivo: impossibile preparare transazioni.' });
    return;
  }
  if (state.operationalWallet.walletRole === 'main_readonly') {
    res.status(400).json({ ok: false, error: 'Sicurezza: collega un wallet OPERATIVO separato per firmare swap live.' });
    return;
  }
  try {
    let resolvedAmountAtomic = String(amountAtomic);
    if (String(inputMint) !== SOL_MINT && resolvedAmountAtomic === 'AUTO') {
      const matchedOrder = orderId ? state.pendingLiveOrders.find((o) => o.id === orderId) : undefined;
      const synced = await syncWalletOnChain(String(userPublicKey), state.riskConfig.solEurRate);
      state.operationalWallet = { ...state.operationalWallet, ...synced };
      const holding = synced.tokenHoldings.find((h) => h.mint === String(inputMint));
      if (!holding || !holding.rawAmount || BigInt(holding.rawAmount) <= 0n) {
        res.status(400).json({ ok: false, error: 'Saldo token SPL sul wallet non trovato o pari a zero per la vendita.' });
        return;
      }
      const share = Math.max(0.1, Math.min(1, matchedOrder?.fractionToSell ?? 1));
      const raw = BigInt(holding.rawAmount);
      const scaled = share >= 0.99 ? raw : (raw * BigInt(Math.round(share * 1000))) / 1000n;
      resolvedAmountAtomic = (scaled > 0n ? scaled : raw).toString();
    }

    const quote = await fetchJupiterQuote(
      String(inputMint),
      String(outputMint),
      resolvedAmountAtomic,
      Number(slippageBps ?? state.riskConfig.maxSlippageBps)
    );
    const tx = await buildJupiterSwapTransaction({
      quoteResponse: quote,
      userPublicKey: String(userPublicKey),
      priorityFeeLamports: Math.round(state.riskConfig.priorityFeeSol * 1e9),
    });
    state.verificationFlags.liveTestSwapAuthorized = true;
    appendAuditLog(state, 'SECURITY', 'Jupiter Swap Preparato', `Transazione generata per firma Phantom (${orderId ?? 'manuale'}) · outAmount ${quote.outAmount}`);
    saveState(state);
    res.json({ ok: true, quote, swapTransaction: tx.swapTransaction, lastValidBlockHeight: tx.lastValidBlockHeight });
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Errore preparazione swap Jupiter' });
  }
});

app.post('/api/solana/confirm-tx', async (req, res) => {
  const { signature, orderId, side, tokenAddress, amountEur } = req.body ?? {};
  if (!signature || typeof signature !== 'string') {
    res.status(400).json({ ok: false, error: 'Signature mancante.' });
    return;
  }
  try {
    const statusRes = await solanaRpcCall<{
      value: Array<{ confirmationStatus?: string; err?: unknown } | null>;
    }>('getSignatureStatuses', [[signature], { searchTransactionHistory: true }], 8000);
    const info = statusRes?.value?.[0];
    const confirmed = Boolean(info && (info.confirmationStatus === 'confirmed' || info.confirmationStatus === 'finalized') && !info.err);

    const matchedOrder = orderId ? state.pendingLiveOrders.find((o) => o.id === orderId) : undefined;
    if (orderId) {
      state.pendingLiveOrders = state.pendingLiveOrders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              txSignature: signature,
              status: info?.err ? 'FAILED' : confirmed ? 'CONFIRMED' : 'AWAITING_SIGNATURE',
              errorMessage: info?.err ? JSON.stringify(info.err) : undefined,
            }
          : o
      );
    }
    if (confirmed) {
      const targetMint = String(tokenAddress || matchedOrder?.tokenAddress || '');
      if (side === 'BUY') {
        state.verificationFlags.onChainBuyConfirmed = true;
        if (targetMint && !state.positions.some((p) => p.tokenAddress === targetMint && p.mode === 'live_assisted')) {
          let evalTok = latestEvaluated.find((e) => e.token.address === targetMint);
          if (!evalTok) {
            const livePriceMap = await fetchPricesForMints([targetMint]);
            const liveP = livePriceMap.get(targetMint);
            const fallbackCandidate: TokenCandidate = {
              address: targetMint,
              pairAddress: targetMint,
              dexId: 'jupiter',
              symbol: matchedOrder?.symbol ?? targetMint.slice(0, 5),
              name: matchedOrder?.name ?? (matchedOrder?.symbol ?? 'Solana Token'),
              priceUsd: liveP?.priceUsd ?? matchedOrder?.expectedPriceUsd ?? 0.0001,
              liquidityUsd: liveP?.liquidityUsd ?? state.riskConfig.minLiquidityUsd,
              fdvUsd: 0,
              marketCapUsd: 0,
              volume5m: 0,
              volume1h: 0,
              volume6h: 0,
              volume24h: 0,
              priceChange5m: 0,
              priceChange1h: 0,
              priceChange6h: 0,
              priceChange24h: 0,
              buys5m: 10,
              sells5m: 5,
              buys1h: 50,
              sells1h: 25,
              buys24h: 200,
              sells24h: 120,
              pairCreatedAt: Date.now() - 3600000,
              ageMinutes: 60,
              hasTwitter: false,
              hasTelegram: false,
              hasWebsite: false,
              boostAmount: 0,
              url: `https://solscan.io/token/${targetMint}`,
              dataOrigin: 'live_dexscreener',
            };
            evalTok = evaluateTokenCandidate(fallbackCandidate, getRiskCtx());
          }
          const buySizeEur = Math.min(state.riskConfig.maxSingleBuyEur, Number(amountEur ?? matchedOrder?.amountEur ?? evalTok.suggestedSizeEur) || 5);
          const livePos = openPaperPosition(evalTok, buySizeEur, state.riskConfig);
          livePos.mode = 'live_assisted';
          livePos.txSignature = signature;
          livePos.verifiedOnChain = true;
          state.positions.unshift(livePos);
        }
      }
      if (side === 'SELL') {
        state.verificationFlags.onChainSellConfirmed = true;
        const posIdx = state.positions.findIndex((p) => p.tokenAddress === targetMint && p.mode === 'live_assisted');
        if (posIdx !== -1) {
          const livePos = state.positions[posIdx];
          const fractionToSell = Math.max(0.1, Math.min(1, matchedOrder?.fractionToSell ?? 1));
          const { updatedPosition, closedTrade } = executePaperSell(
            livePos,
            { shouldSell: true, fractionToSell, label: 'MANUAL', reason: matchedOrder?.reason ?? 'Vendita live confermata on-chain' },
            state.riskConfig
          );
          closedTrade.mode = 'live_assisted';
          closedTrade.txSignature = signature;
          closedTrade.verifiedOnChain = true;
          state.closedTrades.unshift(closedTrade);
          state.verificationFlags.netProfitCalculated = true;
          if (updatedPosition) state.positions[posIdx] = updatedPosition;
          else state.positions.splice(posIdx, 1);
        }
      }
      if (state.operationalWallet.connectedAddress) {
        try {
          const synced = await syncWalletOnChain(state.operationalWallet.connectedAddress, state.riskConfig.solEurRate);
          state.operationalWallet = { ...state.operationalWallet, ...synced };
        } catch {
          // Non-fatal
        }
      }
      appendAuditLog(state, 'EXECUTION', 'On-Chain Confermato', `Transazione ${side ?? 'SWAP'} confermata: ${signature.slice(0, 12)}…`, `https://solscan.io/tx/${signature}`);
      saveState(state);
    }
    res.json({ ok: true, confirmed, status: info ?? null, state, metrics: computePortfolioMetrics() });
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Errore verifica conferma Solana RPC' });
  }
});

app.post('/api/backtest', (req, res) => {
  const params = req.body ?? {};
  const result = runStrategyBacktest(
    state.closedTrades,
    {
      stopLossPct: Number(params.stopLossPct ?? state.riskConfig.stopLossPct),
      tp1Pct: Number(params.tp1Pct ?? state.riskConfig.tp1Pct),
      tp2Pct: Number(params.tp2Pct ?? state.riskConfig.tp2Pct),
      tp3Pct: Number(params.tp3Pct ?? state.riskConfig.tp3Pct),
      trailingStopDistancePct: Number(params.trailingStopDistancePct ?? state.riskConfig.trailingStopDistancePct),
      slippageBps: Number(params.slippageBps ?? state.riskConfig.maxSlippageBps),
      feePct: Number(params.feePct ?? state.riskConfig.dexFeePct),
    },
    state.riskConfig.startingCapitalEur
  );
  res.json({ ok: true, result });
});

// ==================== SERVER-SIDE GEMINI AI ROUTES ====================

app.post('/api/ai/analyze-token', async (req, res) => {
  if (!aiClient) {
    res.status(503).json({
      ok: false,
      error: 'Chiave GEMINI_API_KEY non configurata sul server. I 100 analizzatori deterministici restano pienamente operativi.',
    });
    return;
  }
  const tokenAddress = String(req.body?.tokenAddress ?? '');
  const evaluated = latestEvaluated.find((e) => e.token.address === tokenAddress);
  if (!evaluated) {
    res.status(404).json({ ok: false, error: 'Token non presente nello scanner.' });
    return;
  }
  try {
    const prompt = `Analizza questo token Solana per una strategia memecoin prudente (capitale test €50, max ordine €5, stop loss -15%, TP1 +25%).
Dati reali:
- Nome/Simbolo: ${evaluated.token.name} (${evaluated.token.symbol})
- DEX: ${evaluated.token.dexId}
- Liquidità: $${Math.round(evaluated.token.liquidityUsd)}
- FDV: $${Math.round(evaluated.token.fdvUsd)}
- Vol 5m / 1h / 24h: $${Math.round(evaluated.token.volume5m)} / $${Math.round(evaluated.token.volume1h)} / $${Math.round(evaluated.token.volume24h)}
- Δ5m / Δ1h / Δ24h: ${evaluated.token.priceChange5m}% / ${evaluated.token.priceChange1h}% / ${evaluated.token.priceChange24h}%
- Buys/Sells 1h: ${evaluated.token.buys1h} / ${evaluated.token.sells1h}
- Punteggio Sicurezza (100 analizzatori): ${evaluated.safetyScore}/100
- Punteggio Opportunità: ${evaluated.opportunityScore}/100
- Rischi critici rilevati: ${evaluated.criticalRisks.join('; ') || 'nessuno'}
- On-chain mint revocata: ${String(evaluated.token.onChain?.mintAuthorityRevoked)}
- On-chain freeze revocata: ${String(evaluated.token.onChain?.freezeAuthorityRevoked)}
- Jupiter vendibile: ${String(evaluated.token.jupiter?.sellable)}
Rispondi SOLO in italiano e in formato JSON rigoroso. Sii critico, concreto e prudente: non promettere mai guadagni.`;

    const interaction = await aiClient.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: prompt,
      system_instruction: 'Sei un quantitativo senior e revisore sicurezza DeFi Solana. Fornisci valutazioni sobrie, basate esclusivamente sui numeri ricevuti, evidenziando prima i rischi di rug pull, slippage e liquidità.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            strengths: { type: 'array', items: { type: 'string' } },
            risks: { type: 'array', items: { type: 'string' } },
            recommendation: { type: 'string', enum: ['PROCEDERE_CAUTELA', 'ATTENDERE', 'EVITARE'] },
          },
          required: ['summary', 'strengths', 'risks', 'recommendation'],
        },
      },
    });
    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    const insight: GeminiInsight = {
      tokenAddress: evaluated.token.address,
      symbol: evaluated.token.symbol,
      generatedAt: Date.now(),
      summary: String(parsed.summary ?? ''),
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.map(String) : [],
      risks: Array.isArray(parsed.risks) ? parsed.risks.map(String) : [],
      recommendation: ['PROCEDERE_CAUTELA', 'ATTENDERE', 'EVITARE'].includes(parsed.recommendation)
        ? parsed.recommendation
        : 'ATTENDERE',
      model: 'gemini-3.5-flash-lite',
    };
    state.aiInsights[evaluated.token.address] = insight;
    saveState(state);
    res.json({ ok: true, insight });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore chiamata Gemini AI' });
  }
});

app.post('/api/ai/council-study', async (_req, res) => {
  const geminiErr = await refreshAiCouncil(true);
  saveState(state);
  res.json({
    ok: true,
    aiCouncil: state.aiCouncil,
    geminiWarning: geminiErr,
    state,
    metrics: computePortfolioMetrics(),
  });
});

app.post('/api/ai/learning-report', async (_req, res) => {
  if (!aiClient) {
    res.status(503).json({
      ok: false,
      error: 'Chiave GEMINI_API_KEY non configurata sul server.',
    });
    return;
  }
  if (state.closedTrades.length === 0) {
    res.status(400).json({ ok: false, error: 'Nessuna operazione chiusa da analizzare.' });
    return;
  }
  try {
    const sample = state.closedTrades.slice(0, 20).map((t) => ({
      symbol: t.symbol,
      netPnlEur: round2(t.netPnlEur),
      netPnlPct: round2(t.netPnlPct),
      feesEur: round2(t.totalFeesEur),
      exitReason: t.exitReason,
      safetyAtEntry: t.safetyScoreAtEntry,
      oppAtEntry: t.opportunityScoreAtEntry,
      durationMin: round2(t.durationMinutes),
    }));
    const interaction = await aiClient.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: `Revisiona queste operazioni chiuse di trading memecoin su Solana e proponi 3 miglioramenti concreti (senza mai suggerire di rimuovere limiti di rischio o usare martingale):\n${JSON.stringify(sample)}`,
      system_instruction: 'Sei un responsabile risk management quantitativo. Rispondi in italiano in JSON con summary e actions.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            actions: { type: 'array', items: { type: 'string' } },
          },
          required: ['summary', 'actions'],
        },
      },
    });
    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    state.learningReport = {
      generatedAt: Date.now(),
      summary: String(parsed.summary ?? ''),
      actions: Array.isArray(parsed.actions) ? parsed.actions.map(String) : [],
      model: 'gemini-3.5-flash-lite',
    };
    saveState(state);
    res.json({ ok: true, report: state.learningReport });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore analisi apprendimento Gemini' });
  }
});

// ==================== DETTAGLIO PADRONE / EVM MORPHO FLASH ARBITRAGE ====================

app.get('/api/owner/artifact', (_req, res) => {
  res.json({
    ok: true,
    solcVersion: FLASH_ARB_SOLC_VERSION,
    source: FLASH_ARB_SOURCE,
    abi: FLASH_ARB_ABI,
    bytecode: FLASH_ARB_BYTECODE,
    defaults: ROBINHOOD_CHAIN_DEFAULTS,
  });
});

app.post('/api/owner/verify', async (req, res) => {
  const cur = state.ownerFlash?.config ?? { ...DEFAULT_OWNER_EVM_CONFIG };
  const ownerRaw = req.body?.ownerAddress !== undefined ? String(req.body.ownerAddress ?? '').trim() : cur.ownerAddress;
  const contractRaw = req.body?.contractAddress !== undefined ? String(req.body.contractAddress ?? '').trim() : cur.contractAddress;
  const minProfitRaw = req.body?.minProfitEur !== undefined ? Number(req.body.minProfitEur) : cur.minProfitEur;
  const autoSignRaw = typeof req.body?.autoSignEnabled === 'boolean' ? req.body.autoSignEnabled : cur.autoSignEnabled;

  if (ownerRaw && !isValidEvmAddress(ownerRaw)) {
    res.status(400).json({ ok: false, error: 'Indirizzo Phantom EVM (0x...) non valido.' });
    return;
  }
  if (contractRaw && !isValidEvmAddress(contractRaw)) {
    res.status(400).json({ ok: false, error: 'Indirizzo contratto EVM (0x...) non valido.' });
    return;
  }
  const minProfitEur = Number.isFinite(minProfitRaw) ? Math.max(0.5, Math.min(5000, minProfitRaw)) : cur.minProfitEur;

  const status = await readEvmOwnerStatus({
    ownerAddress: ownerRaw || null,
    contractAddress: contractRaw || null,
    rpcUrl: cur.rpcUrl,
  });

  const nextConfig = {
    ...cur,
    ownerAddress: ownerRaw || null,
    contractAddress: contractRaw || null,
    minProfitEur,
    autoSignEnabled: autoSignRaw,
    ethBalance: status.ethBalance,
    contractVerified: status.contractVerified,
    contractOwnerOnChain: status.contractOwnerOnChain,
    lastCheckedAt: Date.now(),
    checkError: status.checkError,
  };

  state.ownerFlash = {
    config: nextConfig,
    scan: state.ownerFlash?.scan ?? null,
  };
  await refreshAiCouncil(false);
  appendAuditLog(
    state,
    'SECURITY',
    'Dettaglio Padrone EVM',
    `Verifica Robinhood Chain (4663): ${ownerRaw ? `${ownerRaw.slice(0, 6)}…${ownerRaw.slice(-4)} (${status.ethBalance?.toFixed(6) ?? '0'} ETH)` : 'wallet 0x non impostato'} · Contratto ${status.contractVerified ? 'VERIFICATO (solo tuo owner)' : contractRaw ? 'non verificato/owner diverso' : 'non collegato'}.`
  );
  saveState(state);
  res.json({ ok: true, state, status, autoSigner: getAutoSignerStatus() });
});

app.post('/api/owner/auto-deploy', async (_req, res) => {
  if (!evmBotAccount) {
    res.status(400).json({
      ok: false,
      error: 'Aggiungi prima EVM_BOT_PRIVATE_KEY nelle variabili ambiente del server (Render / Secrets) per deployare e firmare automaticamente.',
    });
    return;
  }
  const cur = state.ownerFlash?.config ?? { ...DEFAULT_OWNER_EVM_CONFIG };
  await refreshAutoSignerBalances();
  const ethBal = autoSignerMeta.evmBalanceEth ?? 0;
  if (ethBal < 0.00005) {
    res.status(400).json({
      ok: false,
      error: `Gas ETH insufficiente sul wallet bot (${evmBotAccount.address}): saldo ${ethBal.toFixed(6)} ETH. Anche €1–€3 di ETH su Robinhood Chain bastano ampiamente.`,
    });
    return;
  }
  const dep = await deployOwnerContractWithBotSigner({
    account: evmBotAccount,
    minProfitEur: cur.minProfitEur ?? 0.5,
    usdEurRate: state.riskConfig.usdEurRate,
    rpcUrl: cur.rpcUrl,
  });
  if (!dep.ok || !dep.contractAddress) {
    res.status(502).json({ ok: false, error: dep.error || 'Deploy automatico fallito.' });
    return;
  }
  state.ownerFlash = {
    config: {
      ...cur,
      ownerAddress: evmBotAccount.address,
      contractAddress: dep.contractAddress,
      contractVerified: true,
      contractOwnerOnChain: evmBotAccount.address,
      ethBalance: ethBal,
      lastCheckedAt: Date.now(),
      checkError: null,
    },
    scan: state.ownerFlash?.scan ?? null,
  };
  autoSignerMeta.evmMatchesContractOwner = true;
  appendAuditLog(
    state,
    'EXECUTION',
    'Contratto Padrone Auto-Deployato',
    `Contratto deployato automaticamente dal bot EVM: ${dep.contractAddress}`,
    dep.txHash
  );
  saveState(state);
  res.json({
    ok: true,
    contractAddress: dep.contractAddress,
    txHash: dep.txHash,
    state,
    autoSigner: getAutoSignerStatus(),
  });
});

app.post('/api/owner/confirm-deploy', async (req, res) => {
  const txHash = String(req.body?.txHash ?? '').trim();
  const ownerAddress = String(req.body?.ownerAddress ?? '').trim();
  if (!/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
    res.status(400).json({ ok: false, error: 'Hash transazione EVM non valido.' });
    return;
  }
  const cur = state.ownerFlash?.config ?? { ...DEFAULT_OWNER_EVM_CONFIG };
  try {
    let contractAddress: string | null = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      const receipt = await evmRpcCall<{ contractAddress?: string; status?: string } | null>(
        cur.rpcUrl,
        'eth_getTransactionReceipt',
        [txHash]
      );
      if (receipt?.contractAddress && isValidEvmAddress(receipt.contractAddress)) {
        contractAddress = receipt.contractAddress;
        break;
      }
      await new Promise((r) => setTimeout(r, 1200));
    }
    if (!contractAddress) {
      res.json({ ok: true, pending: true, message: 'Transazione inviata: attendi qualche secondo e premi "Verifica on-chain".', state });
      return;
    }
    const status = await readEvmOwnerStatus({
      ownerAddress: ownerAddress || cur.ownerAddress,
      contractAddress,
      rpcUrl: cur.rpcUrl,
    });
    state.ownerFlash = {
      config: {
        ...cur,
        ownerAddress: ownerAddress || cur.ownerAddress,
        contractAddress,
        ethBalance: status.ethBalance,
        contractVerified: status.contractVerified,
        contractOwnerOnChain: status.contractOwnerOnChain,
        lastCheckedAt: Date.now(),
        checkError: status.checkError,
      },
      scan: state.ownerFlash?.scan ?? null,
    };
    appendAuditLog(state, 'EXECUTION', 'Contratto Padrone Deployato', `Contratto owner-only deployato su Robinhood Chain: ${contractAddress}`);
    saveState(state);
    res.json({ ok: true, pending: false, contractAddress, state });
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Errore verifica receipt deploy' });
  }
});

app.post('/api/owner/scan', async (_req, res) => {
  const cur = state.ownerFlash?.config ?? { ...DEFAULT_OWNER_EVM_CONFIG };
  try {
    const [scan, ownerStatus] = await Promise.all([
      scanRobinhoodChainArb(cur.minProfitEur, state.riskConfig.usdEurRate, cur.rpcUrl),
      cur.ownerAddress || cur.contractAddress
        ? readEvmOwnerStatus({ ownerAddress: cur.ownerAddress, contractAddress: cur.contractAddress, rpcUrl: cur.rpcUrl })
        : Promise.resolve(null),
    ]);
    state.ownerFlash = {
      config: ownerStatus
        ? {
            ...cur,
            ethBalance: ownerStatus.ethBalance ?? cur.ethBalance,
            contractVerified: ownerStatus.contractVerified,
            contractOwnerOnChain: ownerStatus.contractOwnerOnChain,
            lastCheckedAt: Date.now(),
            checkError: ownerStatus.checkError,
          }
        : cur,
      scan,
    };
    await refreshAiCouncil(false);
    saveState(state);
    res.json({ ok: true, scan, state, autoSigner: getAutoSignerStatus() });
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Errore scansione pool Robinhood Chain' });
  }
});

app.post('/api/owner/prepare-flash-tx', async (req, res) => {
  const cur = state.ownerFlash?.config ?? { ...DEFAULT_OWNER_EVM_CONFIG };
  const ownerAddress = String(req.body?.ownerAddress ?? cur.ownerAddress ?? '').trim();
  const contractAddress = String(req.body?.contractAddress ?? cur.contractAddress ?? '').trim();
  const oppId = String(req.body?.opportunityId ?? '').trim();

  if (!isValidEvmAddress(ownerAddress)) {
    res.status(400).json({ ok: false, error: 'Collega prima il tuo indirizzo Phantom EVM (0x...).' });
    return;
  }
  if (!isValidEvmAddress(contractAddress)) {
    res.status(400).json({ ok: false, error: 'Deploya o inserisci prima il tuo contratto proprietario (0x...).' });
    return;
  }

  const scan = state.ownerFlash?.scan ?? null;
  const opp =
    (oppId ? scan?.opportunities.find((o) => o.id === oppId) : undefined) ??
    scan?.opportunities.find((o) => o.goReady) ??
    scan?.opportunities[0] ??
    null;

  if (!opp || !opp.goReady || opp.optimalNetEur < cur.minProfitEur) {
    res.status(400).json({
      ok: false,
      error: `Nessuna opportunità GO ≥ €${cur.minProfitEur} attiva adesso (migliore: €${opp ? opp.optimalNetEur.toFixed(2) : '0.00'}). Guard di sicurezza attivo.`,
    });
    return;
  }

  try {
    const flashAsset = ROBINHOOD_CHAIN_DEFAULTS.usdgAddress;
    const intermediateToken =
      opp.tokenAddress.toLowerCase() === flashAsset.toLowerCase()
        ? opp.quoteAddress || ROBINHOOD_CHAIN_DEFAULTS.wethAddress
        : opp.tokenAddress;

    const flashAmount = BigInt(Math.round(opp.optimalSizeUsdg)) * 1_000_000n;
    const minProfitUsdg = BigInt(
      Math.max(500_000, Math.round((cur.minProfitEur / Math.max(state.riskConfig.usdEurRate, 0.5)) * 1e6))
    );
    const router = cur.uniswapRouterAddress || ROBINHOOD_CHAIN_DEFAULTS.uniswapRouterAddress;

    const swapACalldata = encodeUniswapExactInputSingle({
      tokenIn: flashAsset,
      tokenOut: intermediateToken,
      fee: 3000,
      recipient: contractAddress,
      amountIn: flashAmount,
      amountOutMinimum: 1n,
    });
    const swapBCalldata = encodeUniswapExactInputSingle({
      tokenIn: intermediateToken,
      tokenOut: flashAsset,
      fee: 3000,
      recipient: contractAddress,
      amountIn: 0n,
      amountOutMinimum: flashAmount + minProfitUsdg,
    });

    const calldata = encodeExecuteFlashArbCalldata({
      flashAsset,
      flashAmount,
      intermediateToken,
      routerA: router,
      routerB: router,
      swapACalldata,
      swapBCalldata,
      minProfitOverride: minProfitUsdg,
    });

    const sim = await simulateOwnerFlashExecution({
      ownerAddress,
      contractAddress,
      calldata,
      rpcUrl: cur.rpcUrl,
    });
    if (!sim.ok) {
      res.status(400).json({
        ok: false,
        error: `Pre-simulazione on-chain revertita (${sim.error ?? 'profitto insufficiente'}): transazione bloccata prima di firmare, 0 gas perso.`,
      });
      return;
    }

    res.json({
      ok: true,
      to: contractAddress,
      from: ownerAddress,
      data: calldata,
      gasEstimateHex: sim.gasEstimateHex,
      opportunity: opp,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore preparazione calldata Flash Loan' });
  }
});

app.post('/api/owner/confirm-flash-tx', async (req, res) => {
  const txHash = String(req.body?.txHash ?? '').trim();
  const pairLabel = String(req.body?.pairLabel ?? 'USDG/WETH').trim();
  const dexBuy = String(req.body?.dexBuy ?? 'uniswap').trim();
  const dexSell = String(req.body?.dexSell ?? 'uniswap').trim();
  const amountUsdg = Math.max(0, Number(req.body?.amountUsdg ?? 0) || 0);
  const expectedProfitEur = Number(req.body?.expectedProfitEur ?? 0) || 0;
  const gasEur = Math.max(0, Number(req.body?.gasEur ?? 0) || 0);

  if (!/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
    res.status(400).json({ ok: false, error: 'Hash transazione EVM non valido.' });
    return;
  }

  const cur = state.ownerFlash?.config ?? { ...DEFAULT_OWNER_EVM_CONFIG };
  try {
    let statusHex: string | null = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const receipt = await evmRpcCall<{ status?: string } | null>(
        cur.rpcUrl,
        'eth_getTransactionReceipt',
        [txHash]
      );
      if (receipt?.status) {
        statusHex = receipt.status;
        break;
      }
      await new Promise((r) => setTimeout(r, 1200));
    }

    const confirmed = statusHex === '0x1';
    const record = appendFlashLoanRecord(state, {
      chainId: cur.chainId,
      pairLabel,
      dexBuy,
      dexSell,
      amountUsdg,
      netProfitEur: confirmed ? round2(expectedProfitEur) : 0,
      gasEur: round2(gasEur),
      status: confirmed ? 'CONFIRMED' : statusHex === '0x0' ? 'REVERTED_GUARD' : 'FAILED',
      txHash,
      note: confirmed
        ? 'Prestito Morpho 0-fee firmato dal tuo Phantom e confermato on-chain.'
        : statusHex === '0x0'
        ? 'Transazione revertita dal guard di sicurezza profitto: prestito annullato.'
        : 'Receipt non ancora finalizzato su Robinhood Chain: controlla Blockscout.',
    });

    appendAuditLog(
      state,
      confirmed ? 'EXECUTION' : 'WARN',
      confirmed ? 'Flash Loan Confermato' : 'Flash Loan Revertito',
      confirmed
        ? `${pairLabel} (${amountUsdg.toLocaleString('it-IT')} USDG) confermato on-chain (+€${record.netProfitEur.toFixed(2)})`
        : `${pairLabel}: ${record.note}`,
      `${cur.explorerUrl}/tx/${txHash}`
    );
    await refreshAiCouncil(false);
    saveState(state);
    res.json({ ok: true, confirmed, record, state, autoSigner: getAutoSignerStatus() });
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Errore verifica receipt Flash Loan' });
  }
});

// ==================== V3.0 — 100 PROFESSIONAL PROFIT MODULES ====================

async function computeV3Payload(forceExternal = false) {
  const [integrations, externalIntel] = await Promise.all([
    probeAllIntegrations({
      geminiConfigured: Boolean(aiClient),
      solanaRpcUrl: state.operationalWallet.rpcSource,
      evmRpcUrl: state.ownerFlash?.config.rpcUrl,
      force: forceExternal,
    }),
    getLiveExternalIntel(forceExternal),
  ]);

  return runAll100ProfitModules({
    state,
    evaluated: latestEvaluated,
    integrations,
    autoSigner: getAutoSignerStatus(),
    externalIntel,
    disabledIds: new Set(state.v3DisabledModuleIds ?? []),
  });
}

app.get('/api/v3/modules', async (_req, res) => {
  try {
    const payload = await computeV3Payload(false);
    res.json({ ok: true, ...payload });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore valutazione moduli V3.0' });
  }
});

app.post('/api/v3/refresh', async (_req, res) => {
  try {
    const payload = await computeV3Payload(true);
    res.json({ ok: true, ...payload });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore refresh moduli V3.0' });
  }
});

app.post('/api/v3/modules/:id/toggle', async (req, res) => {
  try {
    const id = String(req.params.id ?? '').toUpperCase().trim();
    if (!/^M(0[0-9]{2}|100)$/.test(id) || id === 'M000') {
      res.status(400).json({ ok: false, error: 'ID modulo non valido (atteso M001–M100).' });
      return;
    }
    if (id === 'M096' || id === 'M100') {
      res.status(400).json({ ok: false, error: 'I moduli di sicurezza critici (M096, M100) non possono essere disattivati.' });
      return;
    }
    const disabled = new Set(state.v3DisabledModuleIds ?? []);
    const enable = typeof req.body?.enabled === 'boolean' ? req.body.enabled : disabled.has(id);
    if (enable) {
      disabled.delete(id);
    } else {
      disabled.add(id);
    }
    state.v3DisabledModuleIds = Array.from(disabled).sort();
    appendAuditLog(
      state,
      'SECURITY',
      'Modulo V3.0 Aggiornato',
      `Modulo ${id} ${enable ? 'riattivato' : 'disattivato'} manualmente.`
    );
    saveState(state);
    const payload = await computeV3Payload(false);
    res.json({ ok: true, ...payload });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore toggle modulo V3.0' });
  }
});

app.get('/api/v3/report', async (_req, res) => {
  try {
    const payload = await computeV3Payload(false);
    res.json({
      ok: true,
      dailyReport: payload.dailyReport,
      master: payload.master,
      realCapital: payload.realCapital,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore generazione report V3.0' });
  }
});

// ==================== VITE MIDDLEWARE / STATIC SERVING ====================

async function startServer() {
  const distDir = path.resolve(process.cwd(), 'dist');
  const hasBuiltDist = fs.existsSync(path.join(distDir, 'index.html'));
  const isBundledServer = process.argv[1]?.endsWith('server.js') ?? false;
  const isProd = process.env.NODE_ENV === 'production' || (isBundledServer && hasBuiltDist);
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const srcAssets = path.resolve(process.cwd(), 'src/assets');
    if (fs.existsSync(srcAssets)) {
      app.use('/src/assets', express.static(srcAssets));
    }
    app.use('/api', (_req, res) => {
      res.status(404).json({ ok: false, error: 'Endpoint API non trovato.' });
    });
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(503).send('Build non disponibile. Eseguire npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Phantom Hunter AI] Server active on http://localhost:${PORT}`);
    // Run initial wallet balance refresh + discovery scan right after boot
    setTimeout(async () => {
      await refreshAutoSignerBalances();
      if (state.operationalWallet.connectedAddress) {
        try {
          const synced = await syncWalletOnChain(
            state.operationalWallet.connectedAddress,
            state.riskConfig.solEurRate
          );
          state.operationalWallet = {
            ...synced,
            walletRole: state.operationalWallet.walletRole,
          };
        } catch {
          // Keep last known address without wiping it
        }
      }
      if (state.ownerFlash?.config.ownerAddress || state.ownerFlash?.config.contractAddress) {
        try {
          const evmSt = await readEvmOwnerStatus({
            ownerAddress: state.ownerFlash.config.ownerAddress,
            contractAddress: state.ownerFlash.config.contractAddress,
            rpcUrl: state.ownerFlash.config.rpcUrl,
          });
          state.ownerFlash = {
            ...state.ownerFlash,
            config: {
              ...state.ownerFlash.config,
              ethBalance: evmSt.ethBalance ?? state.ownerFlash.config.ethBalance,
              contractVerified: evmSt.contractVerified,
              contractOwnerOnChain: evmSt.contractOwnerOnChain,
              lastCheckedAt: Date.now(),
              checkError: evmSt.checkError,
            },
          };
        } catch {
          // Keep persisted EVM owner info
        }
      }
      tickWorkingUptime(state);
      await runScanCycle('init_only');
      saveState(state);
    }, 800);
    // Autonomous 24/7 scanning & auto-trading loop every 25 seconds
    setInterval(() => {
      if (state.riskConfig.autoScannerEnabled && !state.emergencyStop) {
        void runScanCycle('auto');
      }
    }, 25000);
    // Fast 10-second protective exit monitor for open positions (SL / TP / Trailing / LP Drop)
    setInterval(() => {
      if (!state.emergencyStop && state.positions.length > 0) {
        void monitorOpenPositionsOnly();
      }
    }, 10000);
    // Persistent working-hours ticker every 60 seconds (works even when Phantom/browser is closed)
    setInterval(() => {
      tickWorkingUptime(state);
      saveState(state);
    }, 60_000);

    // 24/7 Keep-Alive Heartbeat interval (pings self every 4 minutes to prevent cloud platform idle sleep)
    setInterval(() => {
      watchdogMeta.lastHeartbeatAt = Date.now();
      const url = `http://127.0.0.1:${PORT}/api/health`;
      fetch(url).catch(() => {
        watchdogMeta.watchdogRestarts += 1;
      });
    }, 240_000);
  });
}

void startServer();

