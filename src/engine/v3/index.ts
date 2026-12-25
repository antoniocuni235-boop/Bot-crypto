import { OPEN_SOURCE_EVALUATIONS } from './openSourceRegistry';
import { evaluatePhase1Modules } from './phase1ArbitrageExecution';
import { evaluatePhase2Modules } from './phase2DiscoveryStrategies';
import { evaluatePhase3Modules } from './phase3MultipliersDefi';
import { evaluatePhase4Modules } from './phase4MlCapital';
import { evaluatePhase5AndMaster } from './phase5IntelligenceMaster';
import {
  DivisionSummary,
  ModuleStatus,
  PhaseSummary,
  RealCapitalBasis,
  V3EvaluationInput,
  V3ModulesPayload,
} from './types';

export * from './types';
export { OPEN_SOURCE_EVALUATIONS } from './openSourceRegistry';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function emptyStatusCounts(): Record<ModuleStatus, number> {
  return {
    NOT_IMPLEMENTED: 0,
    DEVELOPMENT: 0,
    TESTING: 0,
    PAPER_VALIDATED: 0,
    LIVE_APPROVED: 0,
    DISABLED: 0,
    BLOCKED: 0,
  };
}

/**
 * Resolves the exact capital basis used by all V3.0 sizing, Kelly, Risk & Master modules.
 * Prioritizes real connected wallet balances (Solana & Robinhood Chain 4663) when available.
 */
export function buildRealCapitalBasis(input: V3EvaluationInput): RealCapitalBasis {
  const { state, autoSigner = null } = input;
  const solAddr = state.operationalWallet.connectedAddress ?? autoSigner?.solanaPublicKey ?? null;
  const solBal = state.operationalWallet.solBalance ?? autoSigner?.solanaBalanceSol ?? null;
  const evmAddr = state.ownerFlash?.config.ownerAddress ?? autoSigner?.evmPublicKey ?? null;
  const evmBal = state.ownerFlash?.config.ethBalance ?? autoSigner?.evmBalanceEth ?? null;

  const solanaConnected = Boolean(solAddr && solBal != null);
  const evmConnected = Boolean(evmAddr && evmBal != null);
  const reserveSol = state.riskConfig.solGasReserve;
  const solSpendableEur =
    solanaConnected && solBal != null
      ? round2(Math.max(0, solBal - reserveSol) * state.riskConfig.solEurRate)
      : 0;
  const evmGasSufficient = evmBal != null && evmBal >= 0.00005;
  const paperCashEur = round2(state.cashEur);

  const activeMode: RealCapitalBasis['activeMode'] =
    solanaConnected || evmConnected ? 'REAL_CONNECTED' : 'PAPER_DEMO';

  const effectiveBankrollEur =
    activeMode === 'REAL_CONNECTED'
      ? Math.max(0, round2(solSpendableEur > 0 ? solSpendableEur : 0))
      : paperCashEur;

  const maxSingleOrderEur =
    activeMode === 'REAL_CONNECTED'
      ? round2(Math.min(state.riskConfig.maxSingleBuyEur, Math.max(0, solSpendableEur * 0.25)))
      : round2(Math.min(state.riskConfig.maxSingleBuyEur, paperCashEur));

  const note =
    activeMode === 'REAL_CONNECTED'
      ? `Modalità Saldo Reale: ${solSpendableEur.toFixed(2)}€ spendibili su Solana (riserva ${reserveSol} SOL protetta)${evmConnected ? ` · ETH gas 4663: ${evmBal?.toFixed(6)} (${evmGasSufficient ? 'OK' : 'basso'})` : ''}.`
      : 'Nessun wallet reale collegato: i calcoli usano il saldo Paper demo (€50). Collega Phantom per usare il tuo saldo reale.';

  return {
    activeMode,
    solanaConnected,
    solanaAddress: solAddr,
    solanaBalanceSol: solBal ?? 0,
    solanaSpendableEur: solSpendableEur,
    evmConnected,
    evmAddress: evmAddr,
    evmBalanceEth: evmBal ?? 0,
    evmGasSufficient,
    paperCashEur,
    effectiveBankrollEur,
    reserveProtectedSol: reserveSol,
    maxSingleOrderEur,
    note,
  };
}

const PHASE_META: Array<{ phase: 1 | 2 | 3 | 4 | 5; title: string; range: string; divisions: string[] }> = [
  {
    phase: 1,
    title: 'Fase 1 — Arbitraggio, Velocità ed Esecuzione',
    range: 'M001–M020',
    divisions: ['Advanced Arbitrage Intelligence', 'High-Speed Execution Engine'],
  },
  {
    phase: 2,
    title: 'Fase 2 — Scoperta Token e Strategie',
    range: 'M021–M040',
    divisions: ['Memecoin Early Discovery', 'Advanced Trading Strategies'],
  },
  {
    phase: 3,
    title: 'Fase 3 — Moltiplicatori e DeFi',
    range: 'M041–M060',
    divisions: ['Multiplier Hunter 2X–500X', 'DeFi & Flash Loan Intelligence'],
  },
  {
    phase: 4,
    title: 'Fase 4 — Machine Learning e Capitale',
    range: 'M061–M080',
    divisions: ['AI Machine Learning Research Lab', 'Capital & Profit Optimization'],
  },
  {
    phase: 5,
    title: 'Fase 5 — Intelligence, Autonomia e Controllo',
    range: 'M081–M100',
    divisions: ['Global Intelligence & Market Data', 'Autonomous Operations & Professional Control'],
  },
];

/**
 * Runs all 100 professional profit modules (M001–M100) across 5 phases & 10 divisions,
 * returning aggregated summaries, real balance sizing, M100 Master Profit Command Center,
 * M099 Daily Report, and open-source audit catalog.
 *
 * IMPORTANT: Never promotes any module to LIVE_APPROVED automatically.
 */
export function runAll100ProfitModules(input: V3EvaluationInput): V3ModulesPayload {
  const now = input.now ?? Date.now();
  const disabledIds = input.disabledIds ?? new Set(input.state.v3DisabledModuleIds ?? []);
  const enrichedInput: V3EvaluationInput = { ...input, disabledIds, now };

  const realCapital = buildRealCapitalBasis(enrichedInput);
  const p1 = evaluatePhase1Modules(enrichedInput, realCapital);
  const p2 = evaluatePhase2Modules(enrichedInput);
  const p3 = evaluatePhase3Modules(enrichedInput, realCapital);
  const p4 = evaluatePhase4Modules(enrichedInput, realCapital);
  const prior = [...p1, ...p2, ...p3, ...p4];
  const { phase5Modules, master, dailyReport } = evaluatePhase5AndMaster(
    enrichedInput,
    realCapital,
    prior
  );
  const modules = [...prior, ...phase5Modules];

  const statusCounts = emptyStatusCounts();
  for (const m of modules) {
    statusCounts[m.status] += 1;
  }

  const divisions: DivisionSummary[] = [];
  for (let d = 1; d <= 10; d++) {
    const slice = modules.filter((m) => m.divisionNumber === d);
    const dCounts = emptyStatusCounts();
    for (const m of slice) dCounts[m.status] += 1;
    divisions.push({
      divisionNumber: d,
      phase: slice[0]?.phase ?? 1,
      name: slice[0]?.divisionName ?? `Divisione ${d}`,
      total: slice.length,
      avgScore:
        slice.length > 0
          ? Math.round(slice.reduce((s, m) => s + m.score, 0) / slice.length)
          : 0,
      opportunities: slice.filter((m) => m.signal === 'OPPORTUNITY').length,
      warnings: slice.filter((m) => m.signal === 'WARNING').length,
      blocked: slice.filter((m) => m.signal === 'BLOCK' || m.status === 'BLOCKED').length,
      statusCounts: dCounts,
    });
  }

  const phases: PhaseSummary[] = PHASE_META.map((pm) => {
    const slice = modules.filter((m) => m.phase === pm.phase);
    const pCounts = emptyStatusCounts();
    for (const m of slice) pCounts[m.status] += 1;
    return {
      phase: pm.phase,
      title: pm.title,
      range: pm.range,
      divisions: pm.divisions,
      avgScore:
        slice.length > 0
          ? Math.round(slice.reduce((s, m) => s + m.score, 0) / slice.length)
          : 0,
      paperValidated: pCounts.PAPER_VALIDATED,
      testing: pCounts.TESTING,
      development: pCounts.DEVELOPMENT,
      notImplemented: pCounts.NOT_IMPLEMENTED,
      disabled: pCounts.DISABLED,
      blocked: pCounts.BLOCKED,
      liveApproved: pCounts.LIVE_APPROVED,
    };
  });

  return {
    version: '3.0',
    updatedAt: now,
    modules,
    divisions,
    phases,
    statusCounts,
    realCapital,
    master,
    dailyReport,
    openSource: OPEN_SOURCE_EVALUATIONS,
    externalIntel: input.externalIntel ?? null,
  };
}
