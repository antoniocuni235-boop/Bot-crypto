export type TradingMode = 'paper' | 'live_assisted';

export type AnalyzerGroupId =
  | 'liquidity'
  | 'volume'
  | 'whale'
  | 'price_prediction'
  | 'momentum'
  | 'holder'
  | 'rug_pull'
  | 'contract_security'
  | 'social'
  | 'manipulation'
  | 'risk_management'
  | 'execution';

export type AnalyzerStatus = 'PASS' | 'WARN' | 'FAIL' | 'UNAVAILABLE';

export interface AnalyzerResult {
  id: string;
  index: number;
  name: string;
  group: AnalyzerGroupId;
  groupLabel: string;
  weight: number;
  metric: string;
  formula: string;
  valueLabel: string;
  thresholdLabel: string;
  score: number; // 0-100
  status: AnalyzerStatus;
  explanation: string;
  dataSource: 'dexscreener' | 'jupiter' | 'solana_rpc' | 'risk_engine' | 'derived';
}

export interface AnalyzerGroupSummary {
  group: AnalyzerGroupId;
  label: string;
  count: number;
  passCount: number;
  warnCount: number;
  failCount: number;
  unavailableCount: number;
  averageScore: number;
  criticalFailed: boolean;
}

export interface TokenCandidate {
  address: string;
  pairAddress: string;
  dexId: string;
  symbol: string;
  name: string;
  priceUsd: number;
  liquidityUsd: number;
  fdvUsd: number;
  marketCapUsd: number;
  volume5m: number;
  volume1h: number;
  volume6h: number;
  volume24h: number;
  priceChange5m: number;
  priceChange1h: number;
  priceChange6h: number;
  priceChange24h: number;
  buys5m: number;
  sells5m: number;
  buys1h: number;
  sells1h: number;
  buys24h: number;
  sells24h: number;
  pairCreatedAt: number; // ms epoch
  ageMinutes: number;
  hasTwitter: boolean;
  hasTelegram: boolean;
  hasWebsite: boolean;
  boostAmount: number;
  url: string;
  imageUrl?: string;
  dataOrigin: 'live_dexscreener' | 'fallback_reference';
  // On-chain & Jupiter enrichments (optional, populated when verified)
  onChain?: {
    mintAuthorityRevoked: boolean | null;
    freezeAuthorityRevoked: boolean | null;
    decimals: number | null;
    supply: number | null;
    top1HolderPct: number | null;
    top10HoldersPct: number | null;
    largestAccountsChecked: boolean;
    source: 'solana_rpc' | 'unavailable';
    checkedAt: number;
  };
  jupiter?: {
    sellable: boolean | null;
    buyRouteAvailable: boolean | null;
    sellRouteAvailable: boolean | null;
    buyPriceImpactPct: number | null;
    sellPriceImpactPct: number | null;
    roundTripLossPct: number | null;
    routeHops: number | null;
    checkedAt: number;
    source: 'jupiter_api' | 'estimated';
  };
}

export interface ExecutionStepCheck {
  step: number;
  label: string;
  status: 'PASS' | 'FAIL' | 'PENDING' | 'SKIP';
  detail: string;
}

export interface EvaluatedToken {
  token: TokenCandidate;
  analyzers: AnalyzerResult[];
  groupSummaries: AnalyzerGroupSummary[];
  safetyScore: number; // 0-100
  opportunityScore: number; // 0-100
  compositeScore: number; // 0-100
  verdict: 'APPROVATO' | 'OSSERVAZIONE' | 'SCARTATO';
  criticalRisks: string[];
  buyReasons: string[];
  executionPipeline: ExecutionStepCheck[];
  suggestedSizeEur: number;
  estimatedFeesEur: number;
  estimatedSlippagePct: number;
  evaluatedAt: number;
}

export interface RiskConfig {
  startingCapitalEur: number; // Default 50
  maxSingleBuyEur: number; // Default 5
  maxOpenPositions: number; // Default 3
  solGasReserve: number; // Default 0.05 SOL
  dailyLossLimitPct: number; // Default 5%
  stopLossPct: number; // Default 15 (stored positive, applied as -15%)
  tp1Pct: number; // Default 25
  tp1SellShare: number; // Default 0.35
  tp2Pct: number; // Default 50
  tp2SellShare: number; // Default 0.35
  tp3Pct: number; // Default 100
  tp3SellShare: number; // Default 1.0 (remaining)
  trailingStopActivationPct: number; // Default 20
  trailingStopDistancePct: number; // Default 10
  liquidityDropExitPct: number; // Default 30
  maxSlippageBps: number; // Default 150 (1.5%)
  priorityFeeSol: number; // Default 0.0001 SOL
  dexFeePct: number; // Default 0.25%
  minLiquidityUsd: number; // Default 15000
  minSafetyScore: number; // Default 70
  minOpportunityScore: number; // Default 62
  maxConsecutiveApiErrors: number; // Default 5
  solEurRate: number; // Reference/live SOL->EUR conversion
  usdEurRate: number; // Reference/live USD->EUR conversion
  autoTradingEnabled: boolean;
  autoScannerEnabled: boolean;
  autoSignEnabled?: boolean;
  mode: TradingMode;
}

export interface Position {
  id: string;
  mode: TradingMode;
  tokenAddress: string;
  symbol: string;
  name: string;
  pairAddress: string;
  dexId: string;
  entryPriceUsd: number;
  currentPriceUsd: number;
  peakPriceUsd: number;
  entryLiquidityUsd: number;
  currentLiquidityUsd: number;
  initialInvestedEur: number;
  remainingCostBasisEur: number;
  initialQuantity: number;
  remainingQuantity: number;
  entryFeesEur: number;
  entrySlippagePct: number;
  openedAt: number;
  updatedAt: number;
  tp1Hit: boolean;
  tp2Hit: boolean;
  tp3Hit: boolean;
  trailingActive: boolean;
  realizedPnlEur: number;
  unrealizedPnlEur: number;
  unrealizedPnlPct: number;
  safetyScoreAtEntry: number;
  opportunityScoreAtEntry: number;
  approvingGroups: string[];
  buyReasons: string[];
  entryIndicators: {
    volume1h: number;
    buys1h: number;
    sells1h: number;
    priceChange5m: number;
    priceChange1h: number;
    liquidityUsd: number;
    ageMinutes: number;
  };
  txSignature?: string;
  verifiedOnChain: boolean;
}

export interface ClosedTrade {
  id: string;
  positionId: string;
  mode: TradingMode;
  tokenAddress: string;
  symbol: string;
  name: string;
  entryPriceUsd: number;
  exitPriceUsd: number;
  investedEur: number;
  proceedsEur: number;
  grossPnlEur: number;
  totalFeesEur: number;
  entrySlippagePct: number;
  exitSlippagePct: number;
  netPnlEur: number;
  netPnlPct: number;
  openedAt: number;
  closedAt: number;
  durationMinutes: number;
  exitReason: string;
  sellPortionLabel: string;
  safetyScoreAtEntry: number;
  opportunityScoreAtEntry: number;
  approvingGroups: string[];
  buyReasons: string[];
  entryIndicators: Position['entryIndicators'];
  txSignature?: string;
  verifiedOnChain: boolean;
}

export interface PendingLiveOrder {
  id: string;
  tokenAddress: string;
  symbol: string;
  name: string;
  side: 'BUY' | 'SELL';
  amountEur: number;
  amountLamports?: string;
  fractionToSell?: number;
  expectedPriceUsd: number;
  slippageBps: number;
  safetyScore: number;
  opportunityScore: number;
  reason: string;
  createdAt: number;
  status: 'AWAITING_SIGNATURE' | 'CONFIRMED' | 'REJECTED' | 'FAILED';
  txSignature?: string;
  errorMessage?: string;
}

export interface EquityPoint {
  timestamp: number;
  label: string;
  equityEur: number;
  realizedPnlEur: number;
  cashEur: number;
}

export interface AuditLogEntry {
  id: string;
  timestamp: number;
  level: 'INFO' | 'WARN' | 'CRITICAL' | 'EXECUTION' | 'SECURITY';
  category: string;
  message: string;
  details?: string;
}

export interface BacktestParams {
  stopLossPct: number;
  tp1Pct: number;
  tp2Pct: number;
  tp3Pct: number;
  trailingStopDistancePct: number;
  slippageBps: number;
  feePct: number;
}

export interface BacktestResult {
  params: BacktestParams;
  totalTrades: number;
  inSampleTrades: number;
  outOfSampleTrades: number;
  winRatePct: number;
  outOfSampleWinRatePct: number;
  netPnlEur: number;
  outOfSampleNetPnlEur: number;
  totalFeesAndSlippageEur: number;
  profitFactor: number;
  expectancyEur: number;
  maxDrawdownPct: number;
  avgDurationMinutes: number;
  equityCurve: Array<{ index: number; label: string; equityEur: number; segment: 'in_sample' | 'out_of_sample' }>;
  caveat: string;
}

export interface OperationalWalletState {
  connectedAddress: string | null;
  walletRole: 'operational' | 'main_readonly';
  solBalance: number | null;
  solEurValue: number | null;
  tokenHoldings: Array<{
    mint: string;
    symbol?: string;
    amount: number;
    rawAmount?: string;
    decimals: number;
    valueUsd?: number;
  }>;
  recentSignatures: Array<{
    signature: string;
    slot: number;
    err: unknown;
    blockTime: number | null;
  }>;
  lastSyncedAt: number | null;
  rpcSource: string;
  syncError: string | null;
}

export interface GeminiInsight {
  tokenAddress?: string;
  symbol?: string;
  generatedAt: number;
  summary: string;
  strengths: string[];
  risks: string[];
  recommendation: 'PROCEDERE_CAUTELA' | 'ATTENDERE' | 'EVITARE';
  model: string;
}

export interface AiAgentBrief {
  id:
    | 'sentinel'
    | 'velocity'
    | 'microstructure'
    | 'edge_miner'
    | 'allocator'
    | 'flash_arbitrage'
    | 'gemini_strategist'
    | 'liquidity_depth'
    | 'mev_protection'
    | 'risk_director'
    | 'execution_director'
    | 'global_intel';
  name: string;
  role: string;
  division?: string;
  status: 'ATTIVO' | 'IN_STUDIO' | 'STAND_BY' | 'VETO_ATTIVO';
  confidence: number; // 0-100
  finding: string;
  profitIdea: string;
  canVeto?: boolean;
  vetoActive?: boolean;
  lastCheckNote?: string;
  updatedAt: number;
}

export interface AiCouncilReport {
  generatedAt: number;
  cycleCount: number;
  activeAgentsCount: number;
  analyzersPerToken: number;
  marketRegime: 'FAVOREVOLE' | 'SELETTIVO' | 'DIFENSIVO';
  topSetup: {
    symbol: string;
    address: string;
    safetyScore: number;
    opportunityScore: number;
    suggestedOrderEur: number;
    reason: string;
  } | null;
  learnedPattern: string;
  profitIdeas: string[];
  geminiPlaybook: {
    summary: string;
    bestEdge: string;
    adjustments: string[];
    caution: string;
    model: string;
    updatedAt: number;
  } | null;
  agents: AiAgentBrief[];
  quantum1000Summary?: Quantum1000Report;
}

export type QuantumSignalVote = 'APPROVA' | 'CAUTELA' | 'BLOCCA';

export type QuantumSignalStatus = 'OPERATIVO' | 'DEGRADATO' | 'NON_DISPONIBILE';

export interface QuantumSignal {
  id: string;
  index: number;
  divisionId: string;
  divisionLabel: string;
  name: string;
  functionDesc: string;
  dataUsed: string;
  metricLabel: string;
  score: number; // 0-100
  confidence: number; // 0-100
  vote: QuantumSignalVote;
  status: QuantumSignalStatus;
  lastRunAt: number;
  error?: string | null;
}

export interface QuantumDivisionSummary {
  id: string;
  label: string;
  description: string;
  totalSignals: number;
  approveCount: number;
  cautionCount: number;
  blockCount: number;
  avgScore: number;
  topFinding: string;
}

export interface Quantum1000Report {
  generatedAt: number;
  totalSignals: number;
  approveCount: number;
  cautionCount: number;
  blockCount: number;
  consensusScore: number; // 0-100
  verdict: 'FAVOREVOLE' | 'SELETTIVO' | 'DIFENSIVO';
  topDivision: string;
  weakestDivision: string;
  topOpportunitySymbol: string | null;
  divisions: QuantumDivisionSummary[];
}

export interface OneClickChecklistItem {
  id: string;
  label: string;
  detail: string;
  status: 'OK' | 'ATTESA' | 'INFO';
}

export interface OwnerEvmConfig {
  chainId: number;
  chainName: string;
  rpcUrl: string;
  explorerUrl: string;
  morphoAddress: string;
  uniswapRouterAddress: string;
  usdgAddress: string;
  wethAddress: string;
  ownerAddress: string | null;
  contractAddress: string | null;
  contractVerified: boolean;
  contractOwnerOnChain: string | null;
  ethBalance: number | null;
  minProfitEur: number;
  autoMonitorEnabled?: boolean;
  autoSignEnabled?: boolean;
  lastCheckedAt: number | null;
  checkError: string | null;
}

export interface AutoSignerStatus {
  solanaConfigured: boolean;
  solanaPublicKey: string | null;
  solanaBalanceSol: number | null;
  solanaSpendableEur: number | null;
  evmConfigured: boolean;
  evmPublicKey: string | null;
  evmBalanceEth: number | null;
  evmMatchesContractOwner: boolean;
  autoSignEnabled: boolean;
  ownerAutoSignEnabled: boolean;
  lastAutoSolTxAt: number | null;
  lastAutoSolTxHash: string | null;
  lastAutoSolError: string | null;
  lastAutoFlashTxAt: number | null;
  lastAutoFlashTxHash: string | null;
  lastAutoFlashError: string | null;
}

export interface FlashArbSizePoint {
  sizeUsdg: number;
  priceImpactPct: number;
  dexFeesEur: number;
  gasEur: number;
  expectedNetEur: number;
  verdict: 'GO' | 'NO_GO';
}

export interface FlashArbOpportunity {
  id: string;
  pairLabel: string;
  tokenSymbol: string;
  tokenAddress: string;
  quoteSymbol?: string;
  quoteAddress?: string;
  dexBuy: string;
  dexSell: string;
  buyPriceUsd: number;
  sellPriceUsd: number;
  spreadPct: number;
  poolBuyLiqUsd: number;
  poolSellLiqUsd: number;
  optimalSizeUsdg: number;
  optimalNetEur: number;
  forced10mNetEur: number;
  priceImpactOptimalPct: number;
  priceImpact10mPct: number;
  gasCostEur: number;
  sizeBreakdown: FlashArbSizePoint[];
  goReady: boolean;
  reason: string;
}

export interface FlashArbScanReport {
  scannedAt: number;
  chainId: number;
  chainName: string;
  morphoUsdgLiquidity: number | null;
  gasPriceGwei: number | null;
  ethPriceUsd: number;
  estimatedTxGasEur: number;
  bestNetEur: number;
  status: 'GO' | 'NO_GO';
  statusMessage: string;
  opportunities: FlashArbOpportunity[];
}

export interface FlashLoanRecord {
  id: string;
  timestamp: number;
  chainId: number;
  pairLabel: string;
  dexBuy: string;
  dexSell: string;
  amountUsdg: number;
  netProfitEur: number;
  gasEur: number;
  status: 'CONFIRMED' | 'REVERTED_GUARD' | 'SIMULATION_BLOCKED' | 'FAILED';
  txHash: string | null;
  note: string;
}

export interface SystemUptimeState {
  firstStartedAt: number;
  sessionStartedAt: number;
  lastTickAt: number;
  totalWorkingMs: number;
  serverBootAt?: number;
}

export interface OwnerFlashState {
  config: OwnerEvmConfig;
  scan: FlashArbScanReport | null;
}

export interface PersistedSystemState {
  stateVersion?: number;
  lastMasterStartAt?: number | null;
  systemUptime?: SystemUptimeState;
  flashLoanHistory?: FlashLoanRecord[];
  v3DisabledModuleIds?: string[];
  riskConfig: RiskConfig;
  cashEur: number;
  dayStartDate: string; // YYYY-MM-DD
  dayStartEquityEur: number;
  emergencyStop: boolean;
  emergencyStopReason: string | null;
  consecutiveApiErrors: number;
  positions: Position[];
  closedTrades: ClosedTrade[];
  pendingLiveOrders: PendingLiveOrder[];
  equityHistory: EquityPoint[];
  auditLogs: AuditLogEntry[];
  operationalWallet: OperationalWalletState;
  ownerFlash?: OwnerFlashState;
  lastScanAt: number | null;
  lastScanOrigin: 'live_dexscreener' | 'fallback_reference' | null;
  lastScanError: string | null;
  stats: {
    totalDiscovered: number;
    totalAnalyzed: number;
    totalRejected: number;
    totalSelected: number;
    scanCycles: number;
  };
  aiInsights: Record<string, GeminiInsight>;
  aiCouncil?: AiCouncilReport | null;
  learningReport: {
    generatedAt: number;
    summary: string;
    actions: string[];
    model: string;
  } | null;
  verificationFlags: {
    realPhantomConnected: boolean;
    realBalanceRead: boolean;
    realScannerVerified: boolean;
    realTokenAnalyzed: boolean;
    rugDetectionTested: boolean;
    paperTradeSimulated: boolean;
    liveTestSwapAuthorized: boolean;
    onChainBuyConfirmed: boolean;
    onChainSellConfirmed: boolean;
    netProfitCalculated: boolean;
    emergencyStopTested: boolean;
  };
}

// ======================= V2.0 AUTONOMOUS PROFIT ENGINE TYPES =======================

export type MultiplierCategory = 'x2' | 'x5' | 'x10' | 'x20' | 'x50' | 'x100' | 'x500';

export type OpportunityVerificationStatus =
  | 'VERIFIED'
  | 'RISKY'
  | 'UNPROFITABLE'
  | 'IMPOSSIBLE'
  | 'EXECUTED';

export type OpportunityEngineType =
  | 'DEX_ARB'
  | 'FLASH_LOAN'
  | 'DEFI_INEFFICIENCY'
  | 'SOLANA_SPOT'
  | 'MULTI_HOP';

export interface ProfitOpportunity {
  id: string;
  symbol: string;
  pairLabel: string;
  network: 'Solana' | 'Robinhood Chain 4663';
  engineType: OpportunityEngineType;
  multiplierCategory: MultiplierCategory;
  potentialMultiplier: number; // Estimated upside multiple (never guaranteed)
  capitalRequiredEur: number;
  flashLoanFundedUsdg: number;
  entryPriceUsd: number;
  targetExitPriceUsd: number;
  grossReturnPct: number;
  totalCostsEur: number;
  gasEur: number;
  slippagePct: number;
  feesEur: number;
  expectedNetProfitEur: number;
  estimatedProbabilityPct: number; // Statistical heuristic estimate (0-95)
  worstCaseDescription: string;
  estimatedExecutionSec: number;
  dataSource: string;
  simulationResult: 'PASS' | 'WARN' | 'REVERT' | 'BLOCKED' | 'NOT_RUN';
  status: OpportunityVerificationStatus;
  reason: string;
  riskFlags: string[];
  explorerUrl?: string | null;
  updatedAt: number;
}

export interface MorphoTierCheck {
  tierUsdg: number;
  label: string;
  availableInMorpho: boolean;
  withinContractLimit: boolean;
  dexLiquidityCoveragePct: number;
  priceImpactPct: number;
  dexFeesEur: number;
  gasEur: number;
  expectedNetEur: number;
  atomicRepayable: boolean;
  mevCompetition: 'BASSA' | 'MEDIA' | 'ALTA';
  verdict: 'GO' | 'NO_GO' | 'IMPOSSIBLE';
  note: string;
}

export interface IntegrationHealthItem {
  id: string;
  name: string;
  category: 'RPC' | 'DEX' | 'FLASH' | 'MARKET' | 'EXPLORER' | 'AI';
  endpoint: string;
  status: 'CONNECTED' | 'DEGRADED' | 'UNAVAILABLE' | 'UNCONFIGURED';
  latencyMs: number | null;
  verifiedDetail: string;
  checkedAt: number;
  error?: string | null;
}

export interface ServerWatchdogStatus {
  serverBootAt: number;
  uptimeSec: number;
  totalWorkingMs: number;
  scanCycles: number;
  lastScanAt: number | null;
  lastPositionTickAt: number | null;
  lastHeartbeatAt: number;
  scannerActive: boolean;
  positionMonitorActive: boolean;
  flashMonitorActive: boolean;
  watchdogRestarts: number;
  memoryRssMb: number;
  nodeVersion: string;
  emergencyStop: boolean;
  environmentMode: '24/7_ACTIVE' | 'PAUSED' | 'EMERGENCY_STOP';
}

export type UnifiedAuditStatus =
  | 'PAPER'
  | 'SIMULATED'
  | 'PENDING'
  | 'CONFIRMED'
  | 'REVERTED'
  | 'FAILED';

export interface UnifiedAuditRecord {
  id: string;
  timestamp: number;
  strategy: string;
  network: 'Solana' | 'Robinhood Chain 4663';
  tokenOrPair: string;
  amountLabel: string;
  gasEur: number;
  feesEur: number;
  slippagePct: number;
  txHash: string | null;
  explorerUrl: string | null;
  status: UnifiedAuditStatus;
  netProfitEur: number;
  note: string;
}

export interface LearningStrategyStat {
  label: string;
  trades: number;
  wins: number;
  winRatePct: number;
  netPnlEur: number;
  avgSlippagePct: number;
  avgFeesEur: number;
  avgHoldMin: number;
}

export interface LearningAnalyticsReport {
  totalClosed: number;
  winRatePct: number;
  netPnlEur: number;
  totalFeesAndSlippageDragEur: number;
  avgSlippagePct: number;
  bestStrategy: string;
  worstStrategy: string;
  weakestDex: string;
  optimalSizeBucket: string;
  regimeShiftDetected: boolean;
  regimeLabel: string;
  byExitReason: LearningStrategyStat[];
  bySizeBucket: LearningStrategyStat[];
  byHourBucket: Array<{ bucket: string; trades: number; netPnlEur: number }>;
  recommendations: string[];
  outOfSampleReady: boolean;
  safetyNote: string;
}

