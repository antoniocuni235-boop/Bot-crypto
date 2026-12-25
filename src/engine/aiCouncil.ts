import {
  AiAgentBrief,
  AiCouncilReport,
  ClosedTrade,
  EvaluatedToken,
  OperationalWalletState,
  Position,
  RiskConfig,
} from './types';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Pure multi-agent AI research synthesis combining 5 specialized deterministic quant agents
 * + preserving/integrating the 6th server-side Gemini Strategist agent.
 * Studies live Solana setups AND closed-trade history to spot profitable, protected edges.
 */
export function buildAiCouncilReport(params: {
  evaluated: EvaluatedToken[];
  closedTrades: ClosedTrade[];
  positions: Position[];
  config: RiskConfig;
  wallet: OperationalWalletState;
  cycleCount: number;
  existingGeminiPlaybook?: AiCouncilReport['geminiPlaybook'];
  geminiAvailable?: boolean;
  now?: number;
}): AiCouncilReport {
  const {
    evaluated,
    closedTrades,
    positions,
    config,
    wallet,
    cycleCount,
    existingGeminiPlaybook = null,
    geminiAvailable = false,
    now = Date.now(),
  } = params;

  const liveList = evaluated.filter((e) => e.token.dataOrigin === 'live_dexscreener');
  const pool = liveList.length > 0 ? liveList : evaluated;
  const approved = pool.filter((e) => e.verdict === 'APPROVATO');
  const watchlist = pool.filter((e) => e.verdict === 'OSSERVAZIONE');
  const rejected = pool.filter((e) => e.verdict === 'SCARTATO');

  // 1. Sentinel Anti-Rug Agent
  const mintOrFreezeRisk = rejected.filter((r) =>
    r.criticalRisks.some((c) => /mint|freeze|autorità|honeypot|vendit/i.test(c))
  ).length;
  const jupVerifiedCount = pool.filter((e) => e.token.jupiter?.sellable === true).length;
  const sentinel: AiAgentBrief = {
    id: 'sentinel',
    name: 'IA Sentinel Anti-Rug',
    role: 'Audit contratti SPL, autorità & honeypot',
    status: 'ATTIVO',
    confidence: pool.length > 0 ? Math.min(98, 76 + Math.round((jupVerifiedCount / Math.max(pool.length, 1)) * 20)) : 70,
    finding:
      rejected.length > 0
        ? `Scartati ${rejected.length}/${pool.length} token ad alto rischio (${mintOrFreezeRisk} con pericoli contratto/honeypot).`
        : `Monitorati ${pool.length} pool senza anomalie critiche attive.`,
    profitIdea:
      jupVerifiedCount > 0
        ? `${jupVerifiedCount} token superano la verifica vendibilità round-trip su Jupiter prima dell’ingresso.`
        : 'Attesa conferma vendibilità on-chain prima di autorizzare nuovi ingressi.',
    updatedAt: now,
  };

  // 2. Velocity Momentum & Smart-Flow Agent
  const momentumCandidates = (approved.length > 0 ? approved : watchlist).filter(
    (e) => e.token.priceChange5m >= 0 && e.token.buys1h > e.token.sells1h
  );
  const topMomentum = [...momentumCandidates].sort(
    (a, b) =>
      b.opportunityScore + (b.token.buys1h - b.token.sells1h) * 0.05 -
      (a.opportunityScore + (a.token.buys1h - a.token.sells1h) * 0.05)
  )[0] ?? approved[0] ?? watchlist[0] ?? null;

  const velocity: AiAgentBrief = {
    id: 'velocity',
    name: 'IA Velocity Momentum',
    role: 'Flusso acquirenti & breakout organici',
    status: 'ATTIVO',
    confidence: topMomentum ? Math.min(95, topMomentum.opportunityScore) : 55,
    finding: topMomentum
      ? `${topMomentum.token.symbol}: +${topMomentum.token.priceChange5m.toFixed(1)}% in 5m con ${topMomentum.token.buys1h} buy vs ${topMomentum.token.sells1h} sell (1h).`
      : 'Nessun breakout sano rilevato in questo ciclo: mercato laterale o in ritracciamento.',
    profitIdea: topMomentum
      ? `Preferire ingressi solo con pressione buy > sell e bloccare token già oltre +35% in 5m.`
      : 'Restare fermi finché la pressione d’acquisto 1h non supera le vendite.',
    updatedAt: now,
  };

  // 3. Microstructure & Execution Edge Agent
  const verifiedLowDrag = pool
    .filter((e) => e.token.jupiter?.sellable === true && (e.token.jupiter.roundTripLossPct ?? 99) <= 4)
    .sort((a, b) => (a.token.jupiter?.roundTripLossPct ?? 99) - (b.token.jupiter?.roundTripLossPct ?? 99));
  const tightest = verifiedLowDrag[0] ?? topMomentum;
  const microstructure: AiAgentBrief = {
    id: 'microstructure',
    name: 'IA Microstruttura DEX',
    role: 'Liquidità pool, slippage & costi Jupiter',
    status: 'ATTIVO',
    confidence: verifiedLowDrag.length > 0 ? 88 : 68,
    finding: tightest
      ? `Miglior esecuzione su ${tightest.token.symbol} (${tightest.token.dexId}, LP $${Math.round(tightest.token.liquidityUsd).toLocaleString('en-US')}, drag ~${tightest.estimatedSlippagePct.toFixed(2)}%).`
      : 'Analisi spread pool e impatto ordine in corso.',
    profitIdea:
      verifiedLowDrag.length > 0
        ? `Spread round-trip contenuto (<4%): preserva margine netto su TP1 +${config.tp1Pct}%.`
        : `Mantenere liquidità pool ≥ $${Math.round(config.minLiquidityUsd).toLocaleString('en-US')} per ridurre slippage.`,
    updatedAt: now,
  };

  // 4. Edge Miner (Post-Trade Learning AI)
  let learnedPattern = 'In raccolta storico: ogni trade chiuso addestra la selezione dei setup migliori.';
  let edgeProfitIdea = `Obiettivo asimmetrico attivo: taglia perdite a -${config.stopLossPct}% e scala profitti a +${config.tp1Pct}% / +${config.tp2Pct}%.`;
  let edgeConfidence = 64;

  if (closedTrades.length > 0) {
    const wins = closedTrades.filter((t) => t.netPnlEur > 0);
    const losses = closedTrades.filter((t) => t.netPnlEur <= 0);
    const liqDropLosses = losses.filter((t) => /liquidità/i.test(t.exitReason)).length;
    const byDex = new Map<string, { count: number; pnl: number; wins: number }>();
    for (const tr of closedTrades) {
      const key = tr.entryIndicators.liquidityUsd >= 40000 ? 'LP ≥ $40k' : 'LP < $40k';
      const cur = byDex.get(key) ?? { count: 0, pnl: 0, wins: 0 };
      cur.count += 1;
      cur.pnl += tr.netPnlEur;
      if (tr.netPnlEur > 0) cur.wins += 1;
      byDex.set(key, cur);
    }
    const highLp = byDex.get('LP ≥ $40k');
    const lowLp = byDex.get('LP < $40k');
    const winRate = round2((wins.length / closedTrades.length) * 100);
    edgeConfidence = Math.min(92, 60 + closedTrades.length * 4);

    if (liqDropLosses > 0 && liqDropLosses >= Math.ceil(losses.length / 2)) {
      learnedPattern = `Studio su ${closedTrades.length} operazioni (${winRate}% win): ${liqDropLosses} uscite negative dovute a cali di liquidità.`;
      edgeProfitIdea = `Favorire pool ≥ $35k con momentum positivo ed evitare token già in discesa 5m/1h.`;
    } else if (highLp && lowLp && highLp.pnl > lowLp.pnl) {
      learnedPattern = `Pool ≥ $40k rendono meglio (€${highLp.pnl.toFixed(2)}) rispetto a pool sottili (€${lowLp.pnl.toFixed(2)}).`;
      edgeProfitIdea = `Privilegiare candidati con liquidità profonda e punteggio sicurezza ≥ ${config.minSafetyScore}.`;
    } else {
      const totalPnl = round2(closedTrades.reduce((s, t) => s + t.netPnlEur, 0));
      learnedPattern = `Analizzate ${closedTrades.length} chiusure (${winRate}% vincenti, netto ${totalPnl >= 0 ? '+' : ''}€${totalPnl.toFixed(2)}).`;
      edgeProfitIdea =
        wins.length > 0
          ? `Le chiusure in profitto catturano il trend con sicurezza media ${Math.round(wins.reduce((s, w) => s + w.safetyScoreAtEntry, 0) / wins.length)}/100.`
          : `Usare prese profitto anticipate (+${config.tp1Pct}%) e blocco automatico su pressione vendita.`;
    }
  }

  const edgeMiner: AiAgentBrief = {
    id: 'edge_miner',
    name: 'IA Edge Miner',
    role: 'Apprendimento statistico da trade chiusi',
    status: 'ATTIVO',
    confidence: edgeConfidence,
    finding: learnedPattern,
    profitIdea: edgeProfitIdea,
    updatedAt: now,
  };

  // 5. Adaptive Wallet & Capital Allocator AI
  const hasWallet = Boolean(wallet.connectedAddress && wallet.solBalance != null);
  const realEur = wallet.solEurValue ?? 0;
  const spendableSol = wallet.solBalance != null ? Math.max(0, wallet.solBalance - config.solGasReserve) : 0;
  const spendableEur = round2(spendableSol * config.solEurRate);
  const allocator: AiAgentBrief = {
    id: 'allocator',
    name: 'IA Allocazione Capitale',
    role: 'Gestione saldo reale & taglia anti-martingala',
    status: 'ATTIVO',
    confidence: hasWallet ? 92 : 78,
    finding: hasWallet
      ? `Wallet Phantom reale collegato: €${realEur.toFixed(2)} (${wallet.solBalance!.toFixed(4)} SOL) · spendibili €${spendableEur.toFixed(2)} oltre ${config.solGasReserve} SOL gas.`
      : `Nessun wallet live collegato: taglia calibrata su conto Paper (€${config.startingCapitalEur.toFixed(2)}), max €${config.maxSingleBuyEur.toFixed(2)}/ordine.`,
    profitIdea: hasWallet
      ? `Dimensionamento proporzionale attivo: max €${config.maxSingleBuyEur.toFixed(2)} per trade su ${positions.length}/${config.maxOpenPositions} posizioni aperte.`
      : `Collega Phantom per calibrare automaticamente ogni ingresso sul tuo saldo reale.`,
    updatedAt: now,
  };

  // 6. Gemini Lead Strategist Agent
  const geminiStrategist: AiAgentBrief = {
    id: 'gemini_strategist',
    name: 'IA Gemini Stratega',
    role: 'Sintesi qualitativa multi-mercato Gemini',
    status: existingGeminiPlaybook ? 'ATTIVO' : geminiAvailable ? 'IN_STUDIO' : 'STAND_BY',
    confidence: existingGeminiPlaybook ? 86 : 50,
    finding: existingGeminiPlaybook
      ? existingGeminiPlaybook.summary
      : geminiAvailable
      ? 'Analisi qualitativa Gemini pronta: studia i migliori setup insieme agli agenti quantitativi.'
      : 'Agenti quantitativi operativi al 100% (chiave GEMINI_API_KEY non configurata su questo ambiente).',
    profitIdea: existingGeminiPlaybook
      ? existingGeminiPlaybook.bestEdge
      : 'Premi "Fai studiare ora tutte le IA" per generare il piano operativo completo sui dati live.',
    updatedAt: existingGeminiPlaybook?.updatedAt ?? now,
  };

  const marketRegime: AiCouncilReport['marketRegime'] =
    approved.length >= 2 ? 'FAVOREVOLE' : approved.length === 1 || watchlist.length >= 2 ? 'SELETTIVO' : 'DIFENSIVO';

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
      edgeMiner.profitIdea,
    ])
  ).slice(0, 4);

  return {
    generatedAt: now,
    cycleCount,
    activeAgentsCount: existingGeminiPlaybook ? 6 : 5,
    analyzersPerToken: 100,
    marketRegime,
    topSetup,
    learnedPattern,
    profitIdeas,
    geminiPlaybook: existingGeminiPlaybook,
    agents: [sentinel, velocity, microstructure, edgeMiner, allocator, geminiStrategist],
  };
}
