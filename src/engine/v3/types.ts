import {
  AutoSignerStatus,
  EvaluatedToken,
  IntegrationHealthItem,
  PersistedSystemState,
} from '../types';

export type ModuleStatus =
  | 'NOT_IMPLEMENTED'
  | 'DEVELOPMENT'
  | 'TESTING'
  | 'PAPER_VALIDATED'
  | 'LIVE_APPROVED'
  | 'DISABLED'
  | 'BLOCKED';

export interface ProfitModuleRecord {
  id: string; // e.g. 'M001' .. 'M100'
  number: number; // 1 .. 100
  phase: 1 | 2 | 3 | 4 | 5;
  divisionNumber: number; // 1 .. 10
  divisionName: string;
  name: string;
  description: string;
  sourceFile: string;
  dataSource: string;
  mathLogic: string;
  configurableParams: Record<string, string | number | boolean>;
  testResult: string;
  errorHandling: string;
  historySummary: string;
  measuredValue: string;
  score: number; // 0..100
  signal: 'OPPORTUNITY' | 'NEUTRAL' | 'WARNING' | 'BLOCK';
  status: ModuleStatus;
  error: string | null;
  updatedAt: number;
}

export interface DivisionSummary {
  divisionNumber: number;
  phase: 1 | 2 | 3 | 4 | 5;
  name: string;
  total: number;
  avgScore: number;
  opportunities: number;
  warnings: number;
  blocked: number;
  statusCounts: Record<ModuleStatus, number>;
}

export interface PhaseSummary {
  phase: 1 | 2 | 3 | 4 | 5;
  title: string;
  range: string;
  divisions: string[];
  avgScore: number;
  paperValidated: number;
  testing: number;
  development: number;
  notImplemented: number;
  disabled: number;
  blocked: number;
  liveApproved: number;
}

export interface OpenSourceEvaluation {
  id: string;
  name: string;
  repoUrl: string;
  docsUrl: string;
  license: string;
  maintenance: 'ATTIVA' | 'MODERATA' | 'STABILE';
  securityNote: string;
  compatibility: 'INTEGRATO' | 'COMPATIBILE_PARZIALE' | 'RICERCA_ESTERNA';
  usageInApp: string;
}

export interface LiveDefiLlamaChain {
  name: string;
  tvlUsd: number;
  tokenSymbol: string | null;
}

export interface LiveStablecoinQuote {
  symbol: string;
  name: string;
  priceUsd: number;
  deviationPct: number;
  circulatingUsd: number;
  depegRisk: 'BASSO' | 'MEDIO' | 'ALTO';
}

export interface LiveExternalIntelSnapshot {
  fetchedAt: number;
  defiLlamaOk: boolean;
  totalTvlUsd: number;
  solanaTvlUsd: number;
  ethereumTvlUsd: number;
  topChains: LiveDefiLlamaChain[];
  stablecoinsOk: boolean;
  stablecoins: LiveStablecoinQuote[];
  error: string | null;
}

export interface RealCapitalBasis {
  activeMode: 'REAL_CONNECTED' | 'PAPER_DEMO';
  solanaConnected: boolean;
  solanaAddress: string | null;
  solanaBalanceSol: number;
  solanaSpendableEur: number;
  evmConnected: boolean;
  evmAddress: string | null;
  evmBalanceEth: number;
  evmGasSufficient: boolean;
  paperCashEur: number;
  effectiveBankrollEur: number;
  reserveProtectedSol: number;
  maxSingleOrderEur: number;
  note: string;
}

export interface MasterOpportunityCandidate {
  id: string;
  sourceModule: string;
  symbol: string;
  network: string;
  strategyType: string;
  expectedNetEur: number;
  riskAdjustedScore: number;
  recommendedSizeEur: number;
  liquidityUsd: number;
  verdict: 'APPROVATA_TEST' | 'ATTESA_DATI' | 'BLOCCATA_RISCHIO';
  reason: string;
}

export interface MasterProfitCommandReport {
  decision: 'IDLE_NO_EDGE' | 'CANDIDATES_READY' | 'BLOCKED_SAFETY';
  decisionLabel: string;
  decisionReason: string;
  totalModulesEvaluated: number;
  rawSignalsSeen: number;
  duplicatesRemoved: number;
  approvedCandidates: number;
  blockedByRiskOrLiquidity: number;
  topCandidates: MasterOpportunityCandidate[];
  realCapital: RealCapitalBasis;
  bestExpectedNetEur: number;
  activeStrategyRegime: string;
  updatedAt: number;
}

export interface DailyIntelligenceReport {
  generatedAt: number;
  dateLabel: string;
  capitalBasisLabel: string;
  opportunitiesFound: number;
  opportunitiesMissedNoEdge: number;
  tradesExecuted: number;
  netProfitEur: number;
  realizedLossEur: number;
  totalFeesEur: number;
  morphoConfirmedLoans: number;
  morphoProfitEur: number;
  errorsCount: number;
  topModule: string;
  weakestModule: string;
  summary: string;
  recommendations: string[];
}

export interface V3ModulesPayload {
  version: '3.0';
  updatedAt: number;
  modules: ProfitModuleRecord[];
  divisions: DivisionSummary[];
  phases: PhaseSummary[];
  statusCounts: Record<ModuleStatus, number>;
  realCapital: RealCapitalBasis;
  master: MasterProfitCommandReport;
  dailyReport: DailyIntelligenceReport;
  openSource: OpenSourceEvaluation[];
  externalIntel: LiveExternalIntelSnapshot | null;
}

export interface V3EvaluationInput {
  state: PersistedSystemState;
  evaluated: EvaluatedToken[];
  integrations?: IntegrationHealthItem[];
  autoSigner?: AutoSignerStatus | null;
  externalIntel?: LiveExternalIntelSnapshot | null;
  disabledIds?: Set<string>;
  now?: number;
}
