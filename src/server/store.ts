import fs from 'node:fs';
import path from 'node:path';
import { AuditLogEntry, FlashLoanRecord, PersistedSystemState } from '../engine/types';
import { DEFAULT_RISK_CONFIG } from '../engine/risk';
import { DEFAULT_OWNER_EVM_CONFIG } from '../engine/flashArb';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.join(DATA_DIR, 'phantom-hunter-state.json');
const CURRENT_STATE_VERSION = 4;

export function getTodayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function createInitialState(): PersistedSystemState {
  const now = Date.now();
  return {
    stateVersion: CURRENT_STATE_VERSION,
    systemUptime: {
      firstStartedAt: now,
      sessionStartedAt: now,
      lastTickAt: now,
      totalWorkingMs: 0,
      serverBootAt: now,
    },
    flashLoanHistory: [],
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
        message: 'Phantom Hunter AI avviato 24/7 con 12 IA attive, registro prestiti reali Morpho e protezione anti-rug.',
        details: 'Nessuna chiave privata o seed phrase richiesta o memorizzata nel browser.',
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
    ownerFlash: {
      config: { ...DEFAULT_OWNER_EVM_CONFIG },
      scan: null,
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
  const now = Date.now();
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedSystemState>;
      const initial = createInitialState();
      const merged: PersistedSystemState = {
        ...initial,
        ...parsed,
        systemUptime: {
          firstStartedAt: parsed.systemUptime?.firstStartedAt ?? parsed.lastMasterStartAt ?? now,
          sessionStartedAt: now,
          lastTickAt: now,
          totalWorkingMs: Number.isFinite(parsed.systemUptime?.totalWorkingMs)
            ? Math.max(0, parsed.systemUptime!.totalWorkingMs)
            : 0,
          serverBootAt: now,
        },
        flashLoanHistory: Array.isArray(parsed.flashLoanHistory) ? parsed.flashLoanHistory.slice(0, 200) : [],
        riskConfig: { ...initial.riskConfig, ...(parsed.riskConfig ?? {}) },
        stats: { ...initial.stats, ...(parsed.stats ?? {}) },
        operationalWallet: { ...initial.operationalWallet, ...(parsed.operationalWallet ?? {}) },
        ownerFlash: {
          config: { ...DEFAULT_OWNER_EVM_CONFIG, ...(parsed.ownerFlash?.config ?? {}) },
          scan: parsed.ownerFlash?.scan ?? null,
        },
        verificationFlags: { ...initial.verificationFlags, ...(parsed.verificationFlags ?? {}) },
      };

      if ((parsed.stateVersion ?? 0) < CURRENT_STATE_VERSION) {
        merged.stateVersion = CURRENT_STATE_VERSION;
        merged.riskConfig.maxOpenPositions = 20;
        merged.riskConfig.dailyLossLimitPct = 0;
        merged.riskConfig.autoScannerEnabled = true;
        merged.riskConfig.autoTradingEnabled = true;
        merged.emergencyStop = false;
        merged.emergencyStopReason = null;
        // Clear any stale inverted-pair scan (>€1M impossible on Robinhood pools) and stale AI summary
        if (merged.ownerFlash?.scan && merged.ownerFlash.scan.bestNetEur > 100_000) {
          merged.ownerFlash.scan = null;
        }
        merged.aiCouncil = null;
        saveState(merged);
      }
      return merged;
    }
  } catch (err) {
    console.error('[Store] Failed to load state, using fresh state:', err);
  }
  return createInitialState();
}

export function tickWorkingUptime(state: PersistedSystemState, now = Date.now()): void {
  if (!state.systemUptime) {
    state.systemUptime = {
      firstStartedAt: now,
      sessionStartedAt: now,
      lastTickAt: now,
      totalWorkingMs: 0,
      serverBootAt: now,
    };
    return;
  }
  const delta = now - state.systemUptime.lastTickAt;
  // Accumulate only healthy bounded intervals (max 10 min gap) so clock jumps never inflate hours
  if (!state.emergencyStop && delta > 0 && delta <= 600_000) {
    state.systemUptime.totalWorkingMs += delta;
  }
  state.systemUptime.lastTickAt = now;
}

export function appendFlashLoanRecord(
  state: PersistedSystemState,
  record: Omit<FlashLoanRecord, 'id' | 'timestamp'> & { timestamp?: number }
): FlashLoanRecord {
  const full: FlashLoanRecord = {
    id: `fl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: record.timestamp ?? Date.now(),
    chainId: record.chainId,
    pairLabel: record.pairLabel,
    dexBuy: record.dexBuy,
    dexSell: record.dexSell,
    amountUsdg: record.amountUsdg,
    netProfitEur: record.netProfitEur,
    gasEur: record.gasEur,
    status: record.status,
    txHash: record.txHash,
    note: record.note,
  };
  if (!Array.isArray(state.flashLoanHistory)) state.flashLoanHistory = [];
  state.flashLoanHistory.unshift(full);
  if (state.flashLoanHistory.length > 200) {
    state.flashLoanHistory = state.flashLoanHistory.slice(0, 200);
  }
  return full;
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
