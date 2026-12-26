import {
  AiAgentBrief,
  AiCouncilReport,
  ClosedTrade,
  EvaluatedToken,
  FlashLoanRecord,
  OperationalWalletState,
  OwnerFlashState,
  Position,
  RiskConfig,
} from './types';
import { buildQuantum1000Report } from './quantum1000';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 12 Autonomous Specialized Strategists (V2.0):
 * 1. Sentinel Anti-Rug
 * 2. Velocity Momentum
 * 3. DEX Microstructure
 * 4. Edge Miner
 * 5. Capital Allocator
 * 6. Morpho Flash Strategist
 * 7. Gemini Chief Strategist
 * 8. Liquidity Intelligence
 * 9. MEV Protection
 * 10. Risk Director (permanent veto power!)
 * 11. Execution Director
 * 12. Global Market Intelligence
 */
export function buildAiCouncilReport(params: {
  evaluated: EvaluatedToken[];
  closedTrades: ClosedTrade[];
  positions: Position[];
  config: RiskConfig;
  wallet: OperationalWalletState;
  ownerFlash?: OwnerFlashState | null;
  flashLoanHistory?: FlashLoanRecord[];
  cycleCount: number;
  existingGeminiPlaybook?: AiCouncilReport['geminiPlaybook'];
  geminiAvailable?: boolean;
  emergencyStop?: boolean;
  now?: number;
}): AiCouncilReport {
  const {
    evaluated,
    closedTrades,
    positions,
    config,
    wallet,
    ownerFlash = null,
    flashLoanHistory = [],
    cycleCount,
    existingGeminiPlaybook = null,
    geminiAvailable = false,
    emergencyStop = false,
    now = Date.now(),
  } = params;

  const liveList = evaluated.filter((e) => e.token.dataOrigin === 'live_dexscreener');
  const pool = liveList.length > 0 ? liveList : evaluated;
  const approved = pool.filter((e) => e.verdict === 'APPROVATO');
  const watchlist = pool.filter((e) => e.verdict === 'OSSERVAZIONE');
  const rejected = pool.filter((e) => e.verdict === 'SCARTATO');

  // 1. Sentinel Anti-Rug
  const mintOrFreezeRisk = rejected.filter((r) =>
    r.criticalRisks.some((c) => /mint|freeze|autorità|honeypot|vendit/i.test(c))
  ).length;
  const jupVerifiedCount = pool.filter((e) => e.token.jupiter?.sellable === true).length;
  const sentinel: AiAgentBrief = {
    id: 'sentinel',
    name: 'Sentinel Anti-Rug',
    role: 'Audit contratti SPL, autorità & honeypot',
    division: 'Sicurezza',
    status: 'ATTIVO',
    confidence: pool.length > 0 ? Math.min(98, 76 + Math.round((jupVerifiedCount / Math.max(pool.length, 1)) * 20)) : 60,
    finding:
      rejected.length > 0
        ? `Scartati ${rejected.length}/${pool.length} token a rischio (${mintOrFreezeRisk} con pericoli contratto/honeypot).`
        : `Monitorati ${pool.length} pool senza anomalie critiche attive.`,
    profitIdea:
      jupVerifiedCount > 0
        ? `${jupVerifiedCount} token superano la verifica vendibilità round-trip su Jupiter.`
        : 'Bloccare ingressi finché la simulazione di vendita non conferma esito positivo.',
    lastCheckNote: `${rejected.length} bloccati · ${jupVerifiedCount} vendibili verificati`,
    updatedAt: now,
  };

  // 2. Velocity Momentum
  const momentumCandidates = (approved.length > 0 ? approved : watchlist).filter(
    (e) => e.token.priceChange5m >= 0 && e.token.buys1h > e.token.sells1h
  );
  const topMomentum =
    [...momentumCandidates].sort(
      (a, b) =>
        b.opportunityScore + (b.token.buys1h - b.token.sells1h) * 0.05 -
        (a.opportunityScore + (a.token.buys1h - a.token.sells1h) * 0.05)
    )[0] ?? approved[0] ?? watchlist[0] ?? null;

  const velocity: AiAgentBrief = {
    id: 'velocity',
    name: 'Velocity Momentum',
    role: 'Flusso acquirenti & breakout organici',
    division: 'Alpha Discovery',
    status: 'ATTIVO',
    confidence: topMomentum ? Math.min(95, topMomentum.opportunityScore) : 55,
    finding: topMomentum
      ? `${topMomentum.token.symbol}: ${topMomentum.token.priceChange5m >= 0 ? '+' : ''}${topMomentum.token.priceChange5m.toFixed(1)}% (5m), ${topMomentum.token.buys1h} buy vs ${topMomentum.token.sells1h} sell (1h).`
      : 'Nessun breakout sano in questo ciclo: mercato laterale o in correzione.',
    profitIdea: topMomentum
      ? 'Ingresso consentito solo con buy > sell e senza spike verticali oltre +35%.'
      : 'Restare difensivi finché gli acquisti 1h non superano le vendite.',
    lastCheckNote: topMomentum ? `Top momentum: ${topMomentum.token.symbol}` : 'In attesa breakout',
    updatedAt: now,
  };

  // 3. DEX Microstructure
  const verifiedLowDrag = pool
    .filter((e) => e.token.jupiter?.sellable === true && (e.token.jupiter.roundTripLossPct ?? 99) <= 4)
    .sort((a, b) => (a.token.jupiter?.roundTripLossPct ?? 99) - (b.token.jupiter?.roundTripLossPct ?? 99));
  const tightest = verifiedLowDrag[0] ?? topMomentum;
  const microstructure: AiAgentBrief = {
    id: 'microstructure',
    name: 'DEX Microstructure',
    role: 'Spread cross-DEX, slippage & routing Jupiter',
    division: 'Esecuzione',
    status: 'ATTIVO',
    confidence: verifiedLowDrag.length > 0 ? 89 : 70,
    finding: tightest
      ? `Migliore esecuzione su ${tightest.token.symbol} (${tightest.token.dexId}, LP $${Math.round(tightest.token.liquidityUsd).toLocaleString('en-US')}, drag ~${tightest.estimatedSlippagePct.toFixed(2)}%).`
      : 'Analisi spread pool e impatto ordine in corso.',
    profitIdea:
      verifiedLowDrag.length > 0
        ? `Spread round-trip <4%: protegge il margine netto fino a TP1 +${config.tp1Pct}%.`
        : `Mantenere liquidità pool ≥ $${Math.round(config.minLiquidityUsd).toLocaleString('en-US')} per ridurre slippage.`,
    lastCheckNote: `${verifiedLowDrag.length} rotte basso slippage`,
    updatedAt: now,
  };

  // 4. Edge Miner
  let learnedPattern = 'In raccolta storico: ogni chiusura reale addestra la selezione.';
  let edgeProfitIdea = `Profilo asimmetrico: stop -${config.stopLossPct}% e take profit +${config.tp1Pct}% / +${config.tp2Pct}%.`;
  let edgeConfidence = 62;
  let closedNetEur = 0;

  if (closedTrades.length > 0) {
    const wins = closedTrades.filter((t) => t.netPnlEur > 0);
    const losses = closedTrades.filter((t) => t.netPnlEur <= 0);
    const liqDropLosses = losses.filter((t) => /liquidità/i.test(t.exitReason)).length;
    const winRate = round2((wins.length / closedTrades.length) * 100);
    closedNetEur = round2(closedTrades.reduce((s, t) => s + t.netPnlEur, 0));
    edgeConfidence = Math.min(94, 58 + closedTrades.length * 4);

    if (liqDropLosses > 0 && liqDropLosses >= Math.ceil(losses.length / 2)) {
      learnedPattern = `Analizzate ${closedTrades.length} chiusure (${winRate}% win): ${liqDropLosses} uscite per calo liquidità.`;
      edgeProfitIdea = 'Alzare filtro liquidità minima ed evitare pool con Δ5m negativo.';
    } else {
      learnedPattern = `Analizzate ${closedTrades.length} chiusure (${winRate}% vincenti, netto ${closedNetEur >= 0 ? '+' : ''}€${closedNetEur.toFixed(2)}).`;
      edgeProfitIdea =
        wins.length > 0
          ? `Le operazioni vincenti entrano con sicurezza media ${Math.round(wins.reduce((s, w) => s + w.safetyScoreAtEntry, 0) / wins.length)}/100.`
          : `Privilegiare solo setup verificati prima di passare da Paper a Live.`;
    }
  }

  const edgeMiner: AiAgentBrief = {
    id: 'edge_miner',
    name: 'Edge Miner',
    role: 'Apprendimento statistico & out-of-sample',
    division: 'Ricerca Quant',
    status: 'ATTIVO',
    confidence: edgeConfidence,
    finding: learnedPattern,
    profitIdea: edgeProfitIdea,
    lastCheckNote: `${closedTrades.length} trade nello storico`,
    updatedAt: now,
  };

  // 5. Capital Allocator
  const hasWallet = Boolean(wallet.connectedAddress && wallet.solBalance != null);
  const realEur = wallet.solEurValue ?? 0;
  const spendableSol = wallet.solBalance != null ? Math.max(0, wallet.solBalance - config.solGasReserve) : 0;
  const spendableEur = round2(spendableSol * config.solEurRate);
  const allocator: AiAgentBrief = {
    id: 'allocator',
    name: 'Capital Allocator',
    role: 'Dimensionamento adattivo & riserva gas SOL/ETH',
    division: 'Capitale',
    status: 'ATTIVO',
    confidence: hasWallet ? 93 : 80,
    finding: hasWallet
      ? `Wallet Phantom SOL collegato: €${realEur.toFixed(2)} (${wallet.solBalance!.toFixed(4)} SOL) · spendibili €${spendableEur.toFixed(2)} · ${positions.length}/${config.maxOpenPositions} posizioni.`
      : `Modalità Paper (€${config.startingCapitalEur.toFixed(2)}) · max €${config.maxSingleBuyEur.toFixed(2)}/ordine · ${positions.length}/${config.maxOpenPositions} posizioni.`,
    profitIdea: `Ordini proporzionali alla liquidità: riserva gas ${config.solGasReserve} SOL sempre protetta.`,
    lastCheckNote: `Max ordine €${config.maxSingleBuyEur.toFixed(2)}`,
    updatedAt: now,
  };

  // 6. Morpho Flash Strategist
  const scan = ownerFlash?.scan ?? null;
  const evmCfg = ownerFlash?.config ?? null;
  const confirmedLoans = flashLoanHistory.filter((l) => l.status === 'CONFIRMED');
  const confirmedLoanProfit = round2(confirmedLoans.reduce((s, l) => s + l.netProfitEur, 0));
  const morphoLiqM = scan?.morphoUsdgLiquidity != null ? (scan.morphoUsdgLiquidity / 1_000_000).toFixed(1) : null;
  const flashArbitrage: AiAgentBrief = {
    id: 'flash_arbitrage',
    name: 'Morpho Flash Strategist',
    role: 'Robinhood 4663 · tier 1k–10M USDG & rimborso atomico',
    division: 'Flash Loans',
    status: scan ? 'ATTIVO' : 'IN_STUDIO',
    confidence: scan ? (scan.status === 'GO' ? 96 : 86) : 70,
    finding: scan
      ? scan.status === 'GO'
        ? `GO REALE TROVATO! Profitto stimato +€${scan.bestNetEur.toFixed(2)} · Prestiti confermati: ${confirmedLoans.length} (+€${confirmedLoanProfit.toFixed(2)}).`
        : `Morpho ${morphoLiqM ?? '—'}M USDG verificati · ${confirmedLoans.length} prestiti confermati (+€${confirmedLoanProfit.toFixed(2)} reali) · attesa GO ≥€${evmCfg?.minProfitEur ?? 0.5}.`
      : `Pronta a valutare i tier 1k–10M USDG (${confirmedLoans.length} conclusi).`,
    profitIdea:
      scan?.status === 'GO'
        ? `Prestito atomico 0-fee: rimborso garantito nella stessa transazione.`
        : `Non tentare 10M USDG su pool sottili: bloccare finché il netto reale è ≥€${evmCfg?.minProfitEur ?? 0.5}.`,
    lastCheckNote: scan ? `Status ${scan.status} · €${scan.bestNetEur.toFixed(2)}` : 'In attesa scan 4663',
    updatedAt: scan?.scannedAt ?? now,
  };

  // 7. Gemini Chief Strategist
  const geminiStrategist: AiAgentBrief = {
    id: 'gemini_strategist',
    name: 'Gemini Chief Strategist',
    role: 'Selezione strategia migliore multi-mercato',
    division: 'Direzione IA',
    status: existingGeminiPlaybook ? 'ATTIVO' : geminiAvailable ? 'IN_STUDIO' : 'STAND_BY',
    confidence: existingGeminiPlaybook ? 88 : 65,
    finding: existingGeminiPlaybook
      ? existingGeminiPlaybook.summary
      : geminiAvailable
      ? 'Pronta a sintetizzare i dati reali degli 11 strategist quantitativi.'
      : 'Gli 11 strategist quantitativi lavorano H24 (GEMINI_API_KEY non configurata).',
    profitIdea: existingGeminiPlaybook
      ? existingGeminiPlaybook.bestEdge
      : 'Premi "Fai studiare tutte le IA" per rigenerare la strategia live.',
    lastCheckNote: existingGeminiPlaybook ? `Modello ${existingGeminiPlaybook.model}` : 'Sintesi in attesa',
    updatedAt: existingGeminiPlaybook?.updatedAt ?? now,
  };

  // 8. Liquidity Intelligence
  const deepPools = pool
    .filter((e) => e.token.liquidityUsd >= 100_000)
    .sort((a, b) => b.token.liquidityUsd - a.token.liquidityUsd);
  const avgLp = pool.length > 0 ? pool.reduce((s, e) => s + e.token.liquidityUsd, 0) / pool.length : 0;
  const liquidityDepth: AiAgentBrief = {
    id: 'liquidity_depth',
    name: 'Liquidity Intelligence',
    role: 'Profondità LP Solana & Robinhood Chain',
    division: 'Liquidità',
    status: 'ATTIVO',
    confidence: deepPools.length > 0 ? 89 : 74,
    finding: deepPools[0]
      ? `${deepPools.length} pool ≥ $100k · top LP ${deepPools[0].token.symbol} ($${Math.round(deepPools[0].token.liquidityUsd).toLocaleString('en-US')}).`
      : `Liquidità media pool rilevata: $${Math.round(avgLp).toLocaleString('en-US')}.`,
    profitIdea: 'Liquidità profonda riduce lo slippage e garantisce uscite rapide in emergenza.',
    lastCheckNote: `${deepPools.length} pool profonde`,
    updatedAt: now,
  };

  // 9. MEV Protection
  const highImpactCount = pool.filter((e) => (e.token.jupiter?.roundTripLossPct ?? e.estimatedSlippagePct) > 3).length;
  const mevProtection: AiAgentBrief = {
    id: 'mev_protection',
    name: 'MEV Protection',
    role: 'Difesa sandwich, slippage cap & guard revert',
    division: 'Sicurezza',
    status: 'ATTIVO',
    confidence: 88,
    finding: `Slippage max ${(config.maxSlippageBps / 100).toFixed(2)}% · priority fee ${config.priorityFeeSol} SOL · ${highImpactCount}/${pool.length} pool esposte a drag >3%.`,
    profitIdea: 'Pre-simulazione eth_estimateGas e quote Jupiter round-trip bloccano esecuzioni vulnerabili.',
    lastCheckNote: `Guard slippage ≤ ${config.maxSlippageBps} bps`,
    updatedAt: now,
  };

  // 10. Risk Director (permanent veto right!)
  const vetoReasons: string[] = [];
  if (emergencyStop) vetoReasons.push('Emergency Stop attivo');
  if (liveList.length === 0) vetoReasons.push('Nessun dato live DexScreener');
  if (config.mode === 'live_assisted' && hasWallet && spendableSol <= 0) vetoReasons.push('Riserva gas SOL esaurita');
  if (closedTrades.length >= 8 && closedNetEur < -10) vetoReasons.push(`Drawdown storico elevato (€${closedNetEur.toFixed(2)})`);
  const vetoActive = vetoReasons.length > 0;

  const riskDirector: AiAgentBrief = {
    id: 'risk_director',
    name: 'Risk Director',
    role: 'Diritto di veto permanente su ogni ingresso',
    division: 'Controllo Rischio',
    status: vetoActive ? 'VETO_ATTIVO' : 'ATTIVO',
    confidence: 97,
    canVeto: true,
    vetoActive,
    finding: vetoActive
      ? `VETO ATTIVO: ${vetoReasons.join(' · ')}. Nuovi ingressi bloccati.`
      : `Veto pronto · tutti i limiti integri (SL -${config.stopLossPct}%, max ${config.maxOpenPositions} pos., gas protetto).`,
    profitIdea: 'Nessun agente può superare i limiti di perdita o rimuovere la pre-simulazione.',
    lastCheckNote: vetoActive ? 'Blocco attivo' : 'Nessun veto attivo',
    updatedAt: now,
  };

  // 11. Execution Director
  const readyJup = pool.filter((e) => e.token.jupiter?.sellable === true && e.verdict === 'APPROVATO');
  const executionDirector: AiAgentBrief = {
    id: 'execution_director',
    name: 'Execution Director',
    role: 'Routing ordini, retry & conferme on-chain',
    division: 'Esecuzione',
    status: vetoActive ? 'STAND_BY' : 'ATTIVO',
    confidence: readyJup.length > 0 ? 91 : 75,
    finding: `${readyJup.length} setup Solana pronti con vendita verificata · ${scan?.status === 'GO' ? '1 GO Flash pronto' : '0 GO Flash attivi'}.`,
    profitIdea: 'Separare sempre esecuzione Paper, simulata e confermata on-chain.',
    lastCheckNote: `${readyJup.length} setup pronti`,
    updatedAt: now,
  };

  // 12. Global Market Intelligence
  const abs5mSorted = pool
    .map((e) => Math.min(200, Math.abs(Number.isFinite(e.token.priceChange5m) ? e.token.priceChange5m : 0)))
    .sort((a, b) => a - b);
  const avgAbs5m =
    abs5mSorted.length > 0 ? abs5mSorted[Math.floor(abs5mSorted.length / 2)] : 0;
  const volLabel = avgAbs5m >= 10 ? 'ALTA' : avgAbs5m >= 4 ? 'MEDIA' : 'CALMA';
  const positiveRatio = pool.length > 0 ? Math.round((pool.filter((e) => e.token.priceChange5m > 0).length / pool.length) * 100) : 0;
  const globalIntel: AiAgentBrief = {
    id: 'global_intel',
    name: 'Global Market Intelligence',
    role: 'Regime multi-chain, volatilità & cambio EUR',
    division: 'Macro & Mercati',
    status: 'ATTIVO',
    confidence: 85,
    finding: `Volatilità mediana 5m ${avgAbs5m.toFixed(1)}% (${volLabel}) · breadth positiva ${positiveRatio}% · 1 SOL ≈ €${config.solEurRate.toFixed(2)}.`,
    profitIdea:
      volLabel === 'ALTA'
        ? 'Ridurre aggressività e lasciare lavorare gli stop automatici.'
        : 'Condizioni ordinate favorevoli a ricerca selettiva cross-DEX e breakout liquidi.',
    lastCheckNote: `Regime volatilità: ${volLabel}`,
    updatedAt: now,
  };

  const agents: AiAgentBrief[] = [
    sentinel,
    velocity,
    microstructure,
    edgeMiner,
    allocator,
    flashArbitrage,
    geminiStrategist,
    liquidityDepth,
    mevProtection,
    riskDirector,
    executionDirector,
    globalIntel,
  ];

  const marketRegime: AiCouncilReport['marketRegime'] = vetoActive
    ? 'DIFENSIVO'
    : approved.length >= 2
    ? 'FAVOREVOLE'
    : approved.length === 1 || watchlist.length >= 2
    ? 'SELETTIVO'
    : 'DIFENSIVO';

  const topCandidate = approved[0] ?? watchlist[0] ?? null;
  const topSetup = topCandidate
    ? {
        symbol: topCandidate.token.symbol,
        address: topCandidate.token.address,
        safetyScore: topCandidate.safetyScore,
        opportunityScore: topCandidate.opportunityScore,
        suggestedOrderEur: topCandidate.suggestedSizeEur > 0 ? topCandidate.suggestedSizeEur : config.maxSingleBuyEur,
        reason:
          topCandidate.buyReasons.slice(0, 2).join(' · ') ||
          `Sicurezza ${topCandidate.safetyScore}/100 · LP $${Math.round(topCandidate.token.liquidityUsd).toLocaleString('en-US')}`,
      }
    : null;

  const profitIdeas = Array.from(
    new Set([
      ...(existingGeminiPlaybook?.adjustments ?? []),
      velocity.profitIdea,
      microstructure.profitIdea,
      flashArbitrage.profitIdea,
    ])
  ).slice(0, 4);

  const quantum = buildQuantum1000Report({
    evaluated,
    closedTrades,
    positions,
    config,
    wallet,
    ownerFlash,
    flashLoanHistory,
    now,
  });

  return {
    generatedAt: now,
    cycleCount,
    activeAgentsCount: existingGeminiPlaybook ? agents.length : agents.length - 1,
    analyzersPerToken: 100,
    marketRegime,
    topSetup,
    learnedPattern,
    profitIdeas,
    geminiPlaybook: existingGeminiPlaybook,
    agents,
    quantum1000Summary: quantum.report,
  };
}
