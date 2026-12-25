import {
  AiAgentBrief,
  AiCouncilReport,
  ClosedTrade,
  EvaluatedToken,
  OperationalWalletState,
  OwnerFlashState,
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
  ownerFlash?: OwnerFlashState | null;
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
    ownerFlash = null,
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
    role: 'Gestione SOL reale & 20 posizioni massime',
    status: 'ATTIVO',
    confidence: hasWallet ? 92 : 78,
    finding: hasWallet
      ? `Wallet Phantom SOL collegato: €${realEur.toFixed(2)} (${wallet.solBalance!.toFixed(4)} SOL) · spendibili €${spendableEur.toFixed(2)} · max ${config.maxOpenPositions} posizioni.`
      : `Conto SOL Paper (€${config.startingCapitalEur.toFixed(2)}), max €${config.maxSingleBuyEur.toFixed(2)}/ordine · fino a ${config.maxOpenPositions} posizioni aperte.`,
    profitIdea: hasWallet
      ? `Dimensionamento proporzionale attivo: max €${config.maxSingleBuyEur.toFixed(2)}/trade (${positions.length}/${config.maxOpenPositions} aperte), blocco €5 disattivato.`
      : `Collega Phantom SOL per calibrare automaticamente ogni ingresso fino a ${config.maxOpenPositions} posizioni.`,
    updatedAt: now,
  };

  // 6. Morpho 0-Fee Flash Arbitrage & Multi-Chain Gas Strategist AI
  const scan = ownerFlash?.scan ?? null;
  const evmCfg = ownerFlash?.config ?? null;
  const topArb = scan?.opportunities?.[0] ?? null;
  const hasEthGas = (evmCfg?.ethBalance ?? 0) >= 0.0005;
  const morphoLiqM = scan?.morphoUsdgLiquidity != null ? (scan.morphoUsdgLiquidity / 1_000_000).toFixed(1) : null;
  const flashArbitrage: AiAgentBrief = {
    id: 'flash_arbitrage',
    name: 'IA Flash Morpho 0-Fee',
    role: 'Robinhood Chain 4663 · prestiti 1k–10M USDG & guard ≥€10',
    status: scan ? 'ATTIVO' : 'IN_STUDIO',
    confidence: scan ? (scan.status === 'GO' ? 94 : 84) : 72,
    finding: scan
      ? topArb
        ? `${scan.status === 'GO' ? 'GO TROVATO!' : 'NO-GO'} Miglior spread ${topArb.pairLabel}: €${topArb.optimalNetEur.toFixed(2)} a ${topArb.optimalSizeUsdg.toLocaleString('it-IT')} USDG (10M farebbe €${topArb.forced10mNetEur.toFixed(2)}).`
        : `Morpho ${morphoLiqM ?? '—'}M USDG pronti · nessuna coppia profittevole ≥€${evmCfg?.minProfitEur ?? 10} adesso.`
      : 'Pronta a scansionare pool Robinhood Chain (Uniswap, Aero, Ramses) e dimensionare prestiti Morpho.',
    profitIdea: !hasEthGas && hasWallet
      ? `Hai SOL su Solana (${wallet.solBalance?.toFixed(4)} SOL); per il contratto Morpho su Robinhood Chain serve anche ~0,003 ETH di gas.`
      : scan?.status === 'GO'
      ? `Firma 1 transazione in Phantom: Morpho presta al contratto, profitto ≥€${evmCfg?.minProfitEur ?? 10} inviato al tuo Phantom.`
      : `Non firmare nulla sotto +€${evmCfg?.minProfitEur ?? 10}: su pool piccole 10M perde per slippage, il bot attende o scala 1k–100k.`,
    updatedAt: scan?.scannedAt ?? now,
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
    activeAgentsCount: existingGeminiPlaybook ? 7 : 6,
    analyzersPerToken: 100,
    marketRegime,
    topSetup,
    learnedPattern,
    profitIdeas,
    geminiPlaybook: existingGeminiPlaybook,
    agents: [sentinel, velocity, microstructure, edgeMiner, allocator, flashArbitrage, geminiStrategist],
  };
}
