import fs from 'node:fs';
import path from 'node:path';
import { AuditLogEntry, PersistedSystemState } from '../engine/types';
import { DEFAULT_RISK_CONFIG } from '../engine/risk';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'phantom-hunter-state.json');

export function getTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function createInitialState(): PersistedSystemState {
  const now = Date.now();
  return {
    riskConfig: { ...DEFAULT_RISK_CONFIG },
    cashEur: DEFAULT_RISK_CONFIG.startingCapitalEur,
    dayStartDate: getTodayKey(),
    dayStartEquityEur: DEFAULT_RISK_CONFIG.startingCapitalEur,
    emergencyStop: false,
    emergencyStopReason: null,
    consecutiveApiErrors: 0,
    positions: [],
    closedTrades: [],
    pendingLiveOrders: [],
    equityHistory: [
      {
        timestamp: now,
        label: new Date(now).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }),
        equityEur: DEFAULT_RISK_CONFIG.startingCapitalEur,
        realizedPnlEur: 0,
        cashEur: DEFAULT_RISK_CONFIG.startingCapitalEur,
      },
    ],
    auditLogs: [
      {
        id: `log_init_${now}`,
        timestamp: now,
        level: 'SECURITY',
        category: 'Sistema',
        message: 'Phantom Hunter AI inizializzato in modalità Paper Trading sicura (€50 sperimentali, max €5/ordine).',
        details: 'Nessuna chiave privata o seed phrase richiesta o memorizzata.',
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
      rpcSource: process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com',
      syncError: null,
    },
    lastScanAt: null,
    lastScanOrigin: null,
    lastScanError: null,
    stats: {
      totalDiscovered: 0,
      totalAnalyzed: 0,
      totalRejected: 0,
      totalSelected: 0,
      scanCycles: 0,
    },
    aiInsights: {},
    aiCouncil: null,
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
  };
}

export function loadState(): PersistedSystemState {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedSystemState>;
      const initial = createInitialState();
      return {
        ...initial,
        ...parsed,
        riskConfig: { ...initial.riskConfig, ...(parsed.riskConfig ?? {}) },
        stats: { ...initial.stats, ...(parsed.stats ?? {}) },
        operationalWallet: { ...initial.operationalWallet, ...(parsed.operationalWallet ?? {}) },
        verificationFlags: { ...initial.verificationFlags, ...(parsed.verificationFlags ?? {}) },
      };
    }
  } catch (err) {
    console.error('[Store] Failed to load state, using fresh state:', err);
  }
  return createInitialState();
}

export function saveState(state: PersistedSystemState): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    console.error('[Store] Failed to persist state:', err);
  }
}

export function appendAuditLog(
  state: PersistedSystemState,
  level: AuditLogEntry['level'],
  category: string,
  message: string,
  details?: string
): void {
  state.auditLogs.unshift({
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    level,
    category,
    message,
    details,
  });
  if (state.auditLogs.length > 250) {
    state.auditLogs = state.auditLogs.slice(0, 250);
  }
}
