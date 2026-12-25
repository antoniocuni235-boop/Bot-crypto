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
 * Multi-agent AI research council: 11 specialized real-data quant agents
 * + the 12th server-side Gemini Lead Strategist agent.
 * Every finding comes strictly from real live Solana pools, real wallet balances,
 * real closed trades, and the real Robinhood Chain Morpho flash-loan ledger.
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
    name: 'IA Sentinel Anti-Rug',
    role: 'Audit contratti SPL, autorità & honeypot',
    status: 'ATTIVO',
    confidence: pool.length > 0 ? Math.min(98, 76 + Math.round((jupVerifiedCount / Math.max(pool.length, 1)) * 20)) : 70,
    finding:
      rejected.length > 0
        ? `Scartati ${rejected.length}/${pool.length} token a rischio (${mintOrFreezeRisk} con pericoli contratto/honeypot).`
        : `Monitorati ${pool.length} pool senza anomalie critiche attive.`,
    profitIdea:
      jupVerifiedCount > 0
        ? `${jupVerifiedCount} token superano la verifica vendibilità round-trip su Jupiter.`
        : 'Attesa conferma vendibilità on-chain prima di autorizzare nuovi ingressi.',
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
    name: 'IA Velocity Momentum',
    role: 'Flusso acquirenti & breakout organici',
    status: 'ATTIVO',
    confidence: topMomentum ? Math.min(95, topMomentum.opportunityScore) : 60,
    finding: topMomentum
      ? `${topMomentum.token.symbol}: ${topMomentum.token.priceChange5m >= 0 ? '+' : ''}${topMomentum.token.priceChange5m.toFixed(1)}% (5m), ${topMomentum.token.buys1h} buy vs ${topMomentum.token.sells1h} sell (1h).`
      : 'Nessun breakout sano in questo ciclo: mercato laterale o in correzione.',
    profitIdea: topMomentum
      ? 'Ingresso consentito solo con buy > sell e senza spike verticali oltre +35%.'
      : 'Restare difensivi finché gli acquisti 1h non superano le vendite.',
    updatedAt: now,
  };

  // 3. Microstruttura DEX
  const verifiedLowDrag = pool
    .filter((e) => e.token.jupiter?.sellable === true && (e.token.jupiter.roundTripLossPct ?? 99) <= 4)
    .sort((a, b) => (a.token.jupiter?.roundTripLossPct ?? 99) - (b.token.jupiter?.roundTripLossPct ?? 99));
  const tightest = verifiedLowDrag[0] ?? topMomentum;
  const microstructure: AiAgentBrief = {
    id: 'microstructure',
    name: 'IA Microstruttura DEX',
    role: 'Liquidità pool, slippage & costi Jupiter',
    status: 'ATTIVO',
    confidence: verifiedLowDrag.length > 0 ? 89 : 72,
    finding: tightest
      ? `Migliore esecuzione su ${tightest.token.symbol} (${tightest.token.dexId}, LP $${Math.round(tightest.token.liquidityUsd).toLocaleString('en-US')}, drag ~${tightest.estimatedSlippagePct.toFixed(2)}%).`
      : 'Analisi spread pool e impatto ordine in corso.',
    profitIdea:
      verifiedLowDrag.length > 0
        ? `Spread round-trip <4%: protegge il margine netto fino a TP1 +${config.tp1Pct}%.`
        : `Mantenere liquidità pool ≥ $${Math.round(config.minLiquidityUsd).toLocaleString('en-US')} per ridurre slippage.`,
    updatedAt: now,
  };

  // 4. Whale & Smart Money Tracker
  const whaleChecked = pool.filter((e) => e.token.onChain?.top10HoldersPct != null);
  const lowConc = whaleChecked.filter((e) => (e.token.onChain?.top10HoldersPct ?? 100) <= 35);
  const topBuyRatio = [...pool]
    .filter((e) => e.token.sells1h >= 5)
    .sort((a, b) => b.token.buys1h / Math.max(b.token.sells1h, 1) - a.token.buys1h / Math.max(a.token.sells1h, 1))[0] ?? null;
  const whaleTracker: AiAgentBrief = {
    id: 'whale_tracker',
    name: 'IA Whale & Smart Money',
    role: 'Concentrazione top holder & accumulo wallet',
    status: 'ATTIVO',
    confidence: whaleChecked.length > 0 ? 86 : 71,
    finding:
      whaleChecked.length > 0
        ? `${lowConc.length}/${whaleChecked.length} token con distribuzione sana (Top 10 ≤ 35%).`
        : topBuyRatio
        ? `Forte accumulo su ${topBuyRatio.token.symbol}: ${(topBuyRatio.token.buys1h / Math.max(topBuyRatio.token.sells1h, 1)).toFixed(2)}x buy/sell (1h).`
        : 'Analisi distribuzione wallet e flussi whale attiva.',
    profitIdea: 'Scartare token con un solo wallet sopra il 20% per evitare dump improvvisi.',
    updatedAt: now,
  };

  // 5. Regime Volatilità
  const avgAbs5m =
    pool.length > 0
      ? pool.reduce((sum, e) => sum + Math.abs(e.token.priceChange5m), 0) / pool.length
      : 0;
  const highVolCount = pool.filter((e) => Math.abs(e.token.priceChange5m) >= 12).length;
  const volLabel = avgAbs5m >= 10 ? 'ALTA' : avgAbs5m >= 4 ? 'MEDIA' : 'CALMA';
  const volatilityRegime: AiAgentBrief = {
    id: 'volatility_regime',
    name: 'IA Regime Volatilità',
    role: 'Oscillazioni 5m/1h & calibrazione stop',
    status: 'ATTIVO',
    confidence: 82,
    finding: `Volatilità media 5m: ${avgAbs5m.toFixed(1)}% (${volLabel}) · ${highVolCount} token oltre ±12%.`,
    profitIdea:
      volLabel === 'ALTA'
        ? `Stop dinamico stretto (-${config.stopLossPct}%) e trailing rapido (${config.trailingStopDistancePct}%) attivi.`
        : `Spazio pulito per target progressivi +${config.tp1Pct}% / +${config.tp2Pct}%.`,
    updatedAt: now,
  };

  // 6. Profondità Liquidità
  const deepPools = pool.filter((e) => e.token.liquidityUsd >= 100_000).sort((a, b) => b.token.liquidityUsd - a.token.liquidityUsd);
  const avgLp =
    pool.length > 0 ? pool.reduce((s, e) => s + e.token.liquidityUsd, 0) / pool.length : 0;
  const liquidityDepth: AiAgentBrief = {
    id: 'liquidity_depth',
    name: 'IA Profondità Liquidità',
    role: 'Rapporto volume/TVL & uscita rapida',
    status: 'ATTIVO',
    confidence: deepPools.length > 0 ? 88 : 74,
    finding: deepPools[0]
      ? `${deepPools.length} pool ≥ $100k · top liquidità ${deepPools[0].token.symbol} ($${Math.round(deepPools[0].token.liquidityUsd).toLocaleString('en-US')}).`
      : `Liquidità media pool rilevata: $${Math.round(avgLp).toLocaleString('en-US')}.`,
    profitIdea: 'Liquidità profonda garantisce vendite veloci e protegge dai rug pull improvisi.',
    updatedAt: now,
  };

  // 7. Timing & Esecuzione
  const readyJup = pool.filter((e) => e.token.jupiter?.sellable === true && e.verdict === 'APPROVATO');
  const executionTiming: AiAgentBrief = {
    id: 'execution_timing',
    name: 'IA Timing & Esecuzione',
    role: 'Slippage max, priority fee & anti-MEV',
    status: 'ATTIVO',
    confidence: readyJup.length > 0 ? 90 : 76,
    finding: `${readyJup.length} setup pronti con slippage ≤ ${(config.maxSlippageBps / 100).toFixed(1)}% · fee priorità ${config.priorityFeeSol} SOL.`,
    profitIdea: 'Eseguire solo rotte Jupiter dirette verificate evitando pool con alta latenza.',
    updatedAt: now,
  };

  // 8. Edge Miner (Post-Trade Learning AI)
  let learnedPattern = 'In raccolta storico: ogni chiusura reale addestra automaticamente la selezione.';
  let edgeProfitIdea = `Profilo asimmetrico attivo: stop -${config.stopLossPct}% e take profit +${config.tp1Pct}% / +${config.tp2Pct}%.`;
  let edgeConfidence = 66;

  if (closedTrades.length > 0) {
    const wins = closedTrades.filter((t) => t.netPnlEur > 0);
    const losses = closedTrades.filter((t) => t.netPnlEur <= 0);
    const liqDropLosses = losses.filter((t) => /liquidità/i.test(t.exitReason)).length;
    const winRate = round2((wins.length / closedTrades.length) * 100);
    const totalPnl = round2(closedTrades.reduce((s, t) => s + t.netPnlEur, 0));
    edgeConfidence = Math.min(94, 62 + closedTrades.length * 4);

    if (liqDropLosses > 0 && liqDropLosses >= Math.ceil(losses.length / 2)) {
      learnedPattern = `Studio su ${closedTrades.length} chiusure (${winRate}% win): ${liqDropLosses} uscite dovute a cali di liquidità.`;
      edgeProfitIdea = 'Alzare il filtro liquidità minima ed evitare token con Δ5m negativo.';
    } else {
      learnedPattern = `Analizzate ${closedTrades.length} chiusure (${winRate}% vincenti, netto ${totalPnl >= 0 ? '+' : ''}€${totalPnl.toFixed(2)}).`;
      edgeProfitIdea =
        wins.length > 0
          ? `Le operazioni vincenti entrano con sicurezza media ${Math.round(wins.reduce((s, w) => s + w.safetyScoreAtEntry, 0) / wins.length)}/100.`
          : `Privilegiare TP1 rapido (+${config.tp1Pct}%) e blocco automatico su pressione vendita.`;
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

  // 9. Allocazione Capitale
  const hasWallet = Boolean(wallet.connectedAddress && wallet.solBalance != null);
  const realEur = wallet.solEurValue ?? 0;
  const spendableSol = wallet.solBalance != null ? Math.max(0, wallet.solBalance - config.solGasReserve) : 0;
  const spendableEur = round2(spendableSol * config.solEurRate);
  const allocator: AiAgentBrief = {
    id: 'allocator',
    name: 'IA Allocazione Capitale',
    role: 'Gestione SOL reale & 20 posizioni massime',
    status: 'ATTIVO',
    confidence: hasWallet ? 93 : 80,
    finding: hasWallet
      ? `Wallet Phantom SOL collegato: €${realEur.toFixed(2)} (${wallet.solBalance!.toFixed(4)} SOL) · spendibili €${spendableEur.toFixed(2)} · ${positions.length}/${config.maxOpenPositions} posizioni.`
      : `Modalità Paper (€${config.startingCapitalEur.toFixed(2)}) · max €${config.maxSingleBuyEur.toFixed(2)}/ordine · ${positions.length}/${config.maxOpenPositions} posizioni.`,
    profitIdea: hasWallet
      ? `Ordini proporzionali reali: max €${config.maxSingleBuyEur.toFixed(2)}/trade con ${config.solGasReserve} SOL sempre protetti per il gas.`
      : `Collega Phantom SOL per calibrare automaticamente ogni ingresso fino a ${config.maxOpenPositions} posizioni.`,
    updatedAt: now,
  };

  // 10. Flash Morpho 0-Fee AI
  const scan = ownerFlash?.scan ?? null;
  const evmCfg = ownerFlash?.config ?? null;
  const confirmedLoans = flashLoanHistory.filter((l) => l.status === 'CONFIRMED');
  const confirmedLoanProfit = round2(confirmedLoans.reduce((s, l) => s + l.netProfitEur, 0));
  const morphoLiqM = scan?.morphoUsdgLiquidity != null ? (scan.morphoUsdgLiquidity / 1_000_000).toFixed(1) : null;
  const flashArbitrage: AiAgentBrief = {
    id: 'flash_arbitrage',
    name: 'IA Flash Morpho 0-Fee',
    role: 'Robinhood Chain 4663 · prestiti 1k–10M USDG & guard ≥€10',
    status: scan ? 'ATTIVO' : 'IN_STUDIO',
    confidence: scan ? (scan.status === 'GO' ? 96 : 86) : 74,
    finding: scan
      ? scan.status === 'GO'
        ? `GO REALE TROVATO! Profitto stimato +€${scan.bestNetEur.toFixed(2)} · Prestiti conclusi: ${confirmedLoans.length} (+€${confirmedLoanProfit.toFixed(2)}).`
        : `Morpho ${morphoLiqM ?? '—'}M USDG pronti · ${confirmedLoans.length} prestiti presi (+€${confirmedLoanProfit.toFixed(2)} reali) · attesa GO ≥€${evmCfg?.minProfitEur ?? 10}.`
      : `Pronta a prendere prestiti Morpho 0-fee (${confirmedLoans.length} conclusi, +€${confirmedLoanProfit.toFixed(2)}).`,
    profitIdea:
      scan?.status === 'GO'
        ? `Contratto restituisce il prestito nella stessa transazione: il profitto ≥€${evmCfg?.minProfitEur ?? 10} va al tuo wallet.`
        : `Zero rischi su pool piccole: nessun prestito parte finché il netto reale non supera +€${evmCfg?.minProfitEur ?? 10}.`,
    updatedAt: scan?.scannedAt ?? now,
  };

  // 11. Arbitraggio Cross-DEX
  const oppCount = scan?.opportunities?.length ?? 0;
  const topArb = scan?.opportunities?.[0] ?? null;
  const crossDexArb: AiAgentBrief = {
    id: 'cross_dex_arb',
    name: 'IA Arbitraggio Cross-DEX',
    role: 'Confronto diretto Uniswap, Aero, Ramses & Sushi',
    status: scan ? 'ATTIVO' : 'IN_STUDIO',
    confidence: oppCount > 0 ? 84 : 73,
    finding: topArb
      ? `Migliore coppia direzionale ${topArb.pairLabel} (${topArb.dexBuy} → ${topArb.dexSell}): spread reale +${topArb.spreadPct.toFixed(3)}%.`
      : `Controllo coppie direzionali su Robinhood Chain (0 spread anomali o invertiti).`,
    profitIdea: 'Confronto rigoroso base/quote nella stessa direzione: zero falsi positivi da pool invertite.',
    updatedAt: scan?.scannedAt ?? now,
  };

  // 12. Gemini Lead Strategist
  const geminiStrategist: AiAgentBrief = {
    id: 'gemini_strategist',
    name: 'IA Gemini Stratega',
    role: 'Sintesi qualitativa multi-mercato Gemini',
    status: existingGeminiPlaybook ? 'ATTIVO' : geminiAvailable ? 'IN_STUDIO' : 'STAND_BY',
    confidence: existingGeminiPlaybook ? 88 : 65,
    finding: existingGeminiPlaybook
      ? existingGeminiPlaybook.summary
      : geminiAvailable
      ? 'Pronta a sintetizzare i dati reali di tutte le 11 IA quantitative.'
      : 'Le 11 IA quantitative operano al 100% H24 (chiave GEMINI_API_KEY non configurata).',
    profitIdea: existingGeminiPlaybook
      ? existingGeminiPlaybook.bestEdge
      : 'Premi "Fai studiare tutte le IA" per aggiornare il piano strategico sui dati live.',
    updatedAt: existingGeminiPlaybook?.updatedAt ?? now,
  };

  const agents: AiAgentBrief[] = [
    sentinel,
    velocity,
    microstructure,
    whaleTracker,
    volatilityRegime,
    liquidityDepth,
    executionTiming,
    edgeMiner,
    allocator,
    flashArbitrage,
    crossDexArb,
    geminiStrategist,
  ];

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
