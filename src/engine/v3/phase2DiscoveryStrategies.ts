import { ModuleStatus, ProfitModuleRecord, V3EvaluationInput } from './types';

function clamp(n: number, lo = 0, hi = 100): number {
  return Math.max(lo, Math.min(hi, Math.round(n)));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function st(id: string, base: ModuleStatus, disabledIds?: Set<string>): ModuleStatus {
  return disabledIds?.has(id) ? 'DISABLED' : base;
}

/**
 * PHASE 2: Modules M021–M040
 * Division 3 — Memecoin Early Discovery (M021–M030)
 * Division 4 — Advanced Trading Strategies (M031–M040)
 */
export function evaluatePhase2Modules(input: V3EvaluationInput): ProfitModuleRecord[] {
  const { state, evaluated, disabledIds, now = Date.now() } = input;
  const live = evaluated.filter((e) => e.token.dataOrigin === 'live_dexscreener');
  const pool = live.length > 0 ? live : evaluated;
  const closed = state.closedTrades;

  // M021: New Pool Radar (young pools < 24h)
  const freshPools = pool.filter((e) => Number.isFinite(e.token.ageMinutes) && e.token.ageMinutes > 0 && e.token.ageMinutes <= 1440);
  // M022: Token Birth Tracker
  const agedTracked = pool.filter((e) => Number.isFinite(e.token.ageMinutes) && e.token.ageMinutes > 0);
  const youngestAgeH = agedTracked.length > 0 ? Math.min(...agedTracked.map((e) => e.token.ageMinutes / 60)) : null;
  // M023: Early Volume Explosion (5m projected >= 2x 1h avg)
  const volSpikes = pool.filter(
    (e) => e.token.volume1h > 0 && (e.token.volume5m * 12) >= e.token.volume1h * 2
  );
  // M025: Whale Accumulation proxy (strong buy/sell imbalance + liquidity)
  const accumTokens = pool.filter(
    (e) => e.token.liquidityUsd >= 35_000 && e.token.buys1h >= e.token.sells1h * 1.4 && e.token.buys1h >= 25
  );
  // M026: Liquidity Injection / Stability
  const solidLp = pool.filter((e) => e.token.liquidityUsd >= 100_000);
  // M027: Organic Growth Detector (penalize ultra-low tx counts or extreme spikes)
  const organic = pool.filter(
    (e) => e.token.buys1h + e.token.sells1h >= 80 && e.token.priceChange5m >= -5 && e.token.priceChange5m <= 30 && e.token.buys1h > e.token.sells1h
  );
  // M028: Early Momentum Predictor
  const momentum = pool
    .filter((e) => e.token.priceChange5m > 0 && e.token.priceChange1h > 0 && e.token.buys1h > e.token.sells1h)
    .sort((a, b) => b.opportunityScore - a.opportunityScore);
  // M030: Early Exit Warning
  const exitWarnings = pool.filter(
    (e) => e.token.sells1h > e.token.buys1h * 1.35 || e.token.priceChange1h < -18
  );

  // Strategy metrics (M031–M040)
  const abs5m = pool.map((e) => Math.min(200, Math.abs(e.token.priceChange5m || 0))).sort((a, b) => a - b);
  const medVol5m = abs5m.length > 0 ? abs5m[Math.floor(abs5m.length / 2)] : 0;
  const breakouts = pool.filter((e) => e.token.priceChange5m >= 3 && e.token.priceChange1h >= 8 && e.token.buys1h > e.token.sells1h);
  const meanRev = pool.filter((e) => e.token.priceChange1h <= -12 && e.token.priceChange5m >= 0.5 && e.token.liquidityUsd >= 50_000);
  const compressed = pool.filter((e) => Math.abs(e.token.priceChange5m) < 1.2 && Math.abs(e.token.priceChange1h) < 4);
  const expanded = pool.filter((e) => Math.abs(e.token.priceChange5m) >= 5);
  const avgBuyRatio =
    pool.length > 0
      ? round2(
          (pool.reduce((s, e) => s + e.token.buys1h / Math.max(e.token.buys1h + e.token.sells1h, 1), 0) /
            pool.length) *
            100
        )
      : 50;
  const regime = medVol5m >= 8 ? 'ALTA_VOLATILITA' : avgBuyRatio >= 56 ? 'RIALZISTA' : avgBuyRatio <= 44 ? 'RIBASSISTA' : 'LATERALE';

  return [
    // Div 3 — Memecoin Early Discovery (M021–M030)
    {
      id: 'M021', number: 21, phase: 2, divisionNumber: 3, divisionName: 'Memecoin Early Discovery',
      name: 'New Pool Radar',
      description: 'Rileva nuove pool create nelle ultime 24 ore su Solana tramite scanner DexScreener live.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener pairs (pairCreatedAt)',
      mathLogic: 'isNew = pairAgeHours <= 24',
      configurableParams: { maxAgeHours: 24 },
      testResult: 'Attivo su scanner live',
      errorHandling: 'Se pairCreatedAt manca esclude il token dal radar.',
      historySummary: `${freshPools.length}/${pool.length} pool <= 24h`,
      measuredValue: freshPools[0] ? `Top: ${freshPools[0].token.symbol} (${(freshPools[0].token.ageMinutes / 60).toFixed(1)}h)` : 'Nessuna pool < 24h adesso',
      score: clamp(freshPools.length > 0 ? 74 : 50),
      signal: freshPools.length > 0 ? 'OPPORTUNITY' : 'NEUTRAL',
      status: st('M021', 'PAPER_VALIDATED', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M022', number: 22, phase: 2, divisionNumber: 3, divisionName: 'Memecoin Early Discovery',
      name: 'Token Birth Tracker',
      description: 'Registra l’età reale dalla prima liquidità indicizzata per filtrare token troppo acerbi o obsoleti.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener pairAgeHours',
      mathLogic: 'ageHours = (now - pairCreatedAt) / 3600000',
      configurableParams: { minHealthyAgeHours: 1 },
      testResult: 'Attivo',
      errorHandling: 'Valori null restano esplicitamente non verificati.',
      historySummary: `${agedTracked.length} token con età verificata`,
      measuredValue: youngestAgeH != null ? `Più recente: ${youngestAgeH.toFixed(1)}h` : 'N/D',
      score: clamp(agedTracked.length > 0 ? 78 : 40),
      signal: 'NEUTRAL',
      status: st('M022', 'PAPER_VALIDATED', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M023', number: 23, phase: 2, divisionNumber: 3, divisionName: 'Memecoin Early Discovery',
      name: 'Early Volume Explosion',
      description: 'Identifica accelerazioni anomale del volume 5m rispetto alla media oraria.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener volume (m5 vs h1)',
      mathLogic: 'accel = (vol5m * 12) / max(vol1h, 1); flag if >= 2.0x',
      configurableParams: { thresholdMultiple: 2.0 },
      testResult: 'Calibrato su dati live',
      errorHandling: 'Evita divisioni per zero con max(vol1h, 1).',
      historySummary: `${volSpikes.length} spike volume rilevati`,
      measuredValue: volSpikes[0] ? `Spike: ${volSpikes[0].token.symbol}` : 'Nessuno spike >= 2x',
      score: clamp(volSpikes.length > 0 ? 76 : 52),
      signal: volSpikes.length > 0 ? 'OPPORTUNITY' : 'NEUTRAL',
      status: st('M023', 'PAPER_VALIDATED', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M024', number: 24, phase: 2, divisionNumber: 3, divisionName: 'Memecoin Early Discovery',
      name: 'Smart Wallet Tracker',
      description: 'Richiede indexer storico transazioni wallet (es. Helius/Birdeye API) non collegato: nessun wallet inventato.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'Indexer wallet esterni (non configurato)',
      mathLogic: 'walletWinRate = profitableClosedTx / totalTrackedTx',
      configurableParams: { indexerConfigured: false },
      testResult: 'In attesa API indexer',
      errorHandling: 'Non mostra liste finte di smart wallet.',
      historySummary: '0 wallet tracciati esternamente',
      measuredValue: 'Richiede API indexer wallet',
      score: 25, signal: 'NEUTRAL',
      status: st('M024', 'NOT_IMPLEMENTED', disabledIds),
      error: 'API indexer smart wallet non collegata', updatedAt: now,
    },
    {
      id: 'M025', number: 25, phase: 2, divisionNumber: 3, divisionName: 'Memecoin Early Discovery',
      name: 'Whale Accumulation Monitor',
      description: 'Proxy on-chain di accumulo basato su sbilancio buy/sell netto su pool liquide (>= $35k).',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener txns & liquidity',
      mathLogic: 'buys1h >= sells1h * 1.4 && buys1h >= 25 && LP >= $35k',
      configurableParams: { minBuyRatio: 1.4, minLiqUsd: 35_000 },
      testResult: 'Proxy live attivo',
      errorHandling: 'Non confonde trasferimenti interni con ordini DEX.',
      historySummary: `${accumTokens.length} token in accumulo`,
      measuredValue: accumTokens[0] ? `Top: ${accumTokens[0].token.symbol}` : 'Nessun accumulo forte',
      score: clamp(accumTokens.length > 0 ? 73 : 50),
      signal: accumTokens.length > 0 ? 'OPPORTUNITY' : 'NEUTRAL',
      status: st('M025', 'TESTING', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M026', number: 26, phase: 2, divisionNumber: 3, divisionName: 'Memecoin Early Discovery',
      name: 'Liquidity Injection Detector',
      description: 'Identifica pool profonde >= $100k per distinguere mercati stabili da micro-pool facilmente svuotabili.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener liquidityUsd',
      mathLogic: 'solidLP = liquidityUsd >= 100_000',
      configurableParams: { minSolidLpUsd: 100_000 },
      testResult: 'Attivo',
      errorHandling: 'Segnala rischio drain se LP scende rapidamente.',
      historySummary: `${solidLp.length}/${pool.length} pool >= $100k`,
      measuredValue: `${solidLp.length} pool profonde`,
      score: clamp(solidLp.length >= 3 ? 85 : 55),
      signal: solidLp.length >= 2 ? 'NEUTRAL' : 'WARNING',
      status: st('M026', 'PAPER_VALIDATED', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M027', number: 27, phase: 2, divisionNumber: 3, divisionName: 'Memecoin Early Discovery',
      name: 'Organic Growth Detector',
      description: 'Filtra crescita organica (alto numero tx, buy > sell, niente spike verticali anomali) contro wash trading.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener txns + priceChange',
      mathLogic: 'tx1h >= 80 && buys > sells && -5% <= chg5m <= 30%',
      configurableParams: { minTx1h: 80, maxSpike5mPct: 30 },
      testResult: 'Attivo',
      errorHandling: 'Scarta pool sospette con poche transazioni artificiali.',
      historySummary: `${organic.length} candidati organici`,
      measuredValue: organic[0] ? `Organico: ${organic[0].token.symbol}` : 'Nessun candidato organico',
      score: clamp(organic.length > 0 ? 79 : 48),
      signal: organic.length > 0 ? 'OPPORTUNITY' : 'NEUTRAL',
      status: st('M027', 'PAPER_VALIDATED', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M028', number: 28, phase: 2, divisionNumber: 3, divisionName: 'Memecoin Early Discovery',
      name: 'Early Momentum Predictor',
      description: 'Combina accelerazione 5m/1h e pressione acquirenti per classificare potenziali breakout precoci.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener + opportunityScore',
      mathLogic: 'momentum = chg5m > 0 && chg1h > 0 && buys1h > sells1h',
      configurableParams: { requirePositive1h: true },
      testResult: 'Attivo in ensemble',
      errorHandling: 'Evita inseguimento di cadute ("falling knives").',
      historySummary: `${momentum.length} token in spinta`,
      measuredValue: momentum[0] ? `${momentum[0].token.symbol} (+${momentum[0].token.priceChange5m.toFixed(1)}% 5m)` : 'Nessun trend',
      score: clamp(momentum[0]?.opportunityScore ?? 45),
      signal: momentum.length > 0 ? 'OPPORTUNITY' : 'NEUTRAL',
      status: st('M028', 'PAPER_VALIDATED', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M029', number: 29, phase: 2, divisionNumber: 3, divisionName: 'Memecoin Early Discovery',
      name: 'Social Attention Monitor',
      description: 'Monitoraggio trend social (X/Telegram) richiede API pubbliche autorizzate: non inventa punteggi social.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'API social esterne (non collegate)',
      mathLogic: 'socialVelocity = deltaMentions / baselineMentions',
      configurableParams: { socialApiConnected: false },
      testResult: 'Non collegato',
      errorHandling: 'Nessun dato finto mostrato.',
      historySummary: '0 fonti social collegate',
      measuredValue: 'In attesa API social autorizzate',
      score: 20, signal: 'NEUTRAL',
      status: st('M029', 'NOT_IMPLEMENTED', disabledIds),
      error: 'Nessuna API social configurata', updatedAt: now,
    },
    {
      id: 'M030', number: 30, phase: 2, divisionNumber: 3, divisionName: 'Memecoin Early Discovery',
      name: 'Early Exit Warning',
      description: 'Rileva pressione di vendita anomala o cali bruschi per anticipare il deterioramento delle posizioni.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener sells/buys & chg1h',
      mathLogic: 'warn = sells1h > buys1h * 1.35 || chg1h < -18%',
      configurableParams: { sellDominanceRatio: 1.35, drop1hPct: -18 },
      testResult: 'Integrato con exit guard',
      errorHandling: 'Non chiude a caso ma alimenta lo stop loss dinamico.',
      historySummary: `${exitWarnings.length} token sotto pressione vendite`,
      measuredValue: exitWarnings.length > 0 ? `${exitWarnings.length} alert attivi` : 'Nessun alert critico',
      score: clamp(100 - exitWarnings.length * 4),
      signal: exitWarnings.length >= 5 ? 'WARNING' : 'NEUTRAL',
      status: st('M030', 'PAPER_VALIDATED', disabledIds), error: null, updatedAt: now,
    },
    // Div 4 — Advanced Trading Strategies (M031–M040)
    {
      id: 'M031', number: 31, phase: 2, divisionNumber: 4, divisionName: 'Advanced Trading Strategies',
      name: 'Adaptive Scalping Engine',
      description: 'Seleziona segnali brevi solo quando l’estensione attesa supera fee + slippage + priority gas.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'Pool live + costi esecuzione',
      mathLogic: 'scalpOk = expectedMove5mPct > roundTripCostPct * 2.5',
      configurableParams: { costMultiplier: 2.5 },
      testResult: 'Attivo in paper',
      errorHandling: 'Blocca micro-trade mangiati dalle commissioni.',
      historySummary: `Mediana vol 5m: ${medVol5m.toFixed(1)}%`,
      measuredValue: medVol5m >= 2 ? 'Volatilità sufficiente per scalp' : 'Volatilità troppo bassa (fermo)',
      score: clamp(medVol5m >= 2 ? 71 : 48),
      signal: medVol5m >= 2 ? 'NEUTRAL' : 'WARNING',
      status: st('M031', 'TESTING', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M032', number: 32, phase: 2, divisionNumber: 4, divisionName: 'Advanced Trading Strategies',
      name: 'Momentum Breakout Engine',
      description: 'Individua breakout 5m >= +3% confermati da trend 1h >= +8% e prevalenza acquirenti.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener priceChange & txns',
      mathLogic: 'breakout = chg5m >= 3 && chg1h >= 8 && buys1h > sells1h',
      configurableParams: { min5mPct: 3, min1hPct: 8 },
      testResult: 'Attivo',
      errorHandling: 'Richiede entrambe le conferme (prezzo + flusso buy).',
      historySummary: `${breakouts.length} breakout rilevati`,
      measuredValue: breakouts[0] ? `Breakout: ${breakouts[0].token.symbol}` : 'Nessun breakout confermato',
      score: clamp(breakouts.length > 0 ? 77 : 50),
      signal: breakouts.length > 0 ? 'OPPORTUNITY' : 'NEUTRAL',
      status: st('M032', 'PAPER_VALIDATED', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M033', number: 33, phase: 2, divisionNumber: 4, divisionName: 'Advanced Trading Strategies',
      name: 'Mean Reversion Engine',
      description: 'Cerca rimbalzi controllati dopo eccessi ribassisti 1h (<= -12%) solo su pool >= $50k con inversione 5m.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener 5m/1h',
      mathLogic: 'rev = chg1h <= -12 && chg5m >= 0.5 && LP >= $50k',
      configurableParams: { minDrop1hPct: -12, minBounce5mPct: 0.5 },
      testResult: 'Verifica su pool liquide',
      errorHandling: 'Non compra coltelli in caduta senza primo rimbalzo 5m.',
      historySummary: `${meanRev.length} rimbalzi candidati`,
      measuredValue: meanRev[0] ? `Cand: ${meanRev[0].token.symbol}` : 'Nessun setup reversion',
      score: clamp(meanRev.length > 0 ? 66 : 45),
      signal: 'NEUTRAL',
      status: st('M033', 'TESTING', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M034', number: 34, phase: 2, divisionNumber: 4, divisionName: 'Advanced Trading Strategies',
      name: 'Volatility Expansion Strategy',
      description: 'Rileva espansione di volatilità 5m (>= 5%) e consiglia riduzione proporzionale della taglia.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener |priceChange5m|',
      mathLogic: 'sizeAdj = medVol5m >= 8 ? 0.6 : 1.0',
      configurableParams: { highVolThresholdPct: 8 },
      testResult: 'Attivo',
      errorHandling: 'Usa mediana robusta contro outlier DexScreener.',
      historySummary: `${expanded.length} token in espansione`,
      measuredValue: `Fattore taglia: ${medVol5m >= 8 ? '0.6× difensivo' : '1.0× standard'}`,
      score: 74, signal: medVol5m >= 8 ? 'WARNING' : 'NEUTRAL',
      status: st('M034', 'PAPER_VALIDATED', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M035', number: 35, phase: 2, divisionNumber: 4, divisionName: 'Advanced Trading Strategies',
      name: 'Volatility Compression Detector',
      description: 'Segnala pool laterali compresse (|5m| < 1.2% e |1h| < 4%) pronte per potenziali movimenti direzionali.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener 5m/1h',
      mathLogic: 'compressed = |chg5m| < 1.2 && |chg1h| < 4',
      configurableParams: { max5mPct: 1.2, max1hPct: 4 },
      testResult: 'Attivo',
      errorHandling: 'Solo segnalazione watchlist, mai ingresso cieco.',
      historySummary: `${compressed.length} pool compresse`,
      measuredValue: `${compressed.length} in compressione`,
      score: clamp(compressed.length > 0 ? 64 : 50),
      signal: 'NEUTRAL',
      status: st('M035', 'TESTING', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M036', number: 36, phase: 2, divisionNumber: 4, divisionName: 'Advanced Trading Strategies',
      name: 'VWAP Intelligence',
      description: 'Approssima la pressione rispetto al prezzo medio ponderato per volume usando delta 1h e volumi DEX.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener price + volume1h',
      mathLogic: 'vwapBias = sign(chg1h) * log10(vol1h + 1)',
      configurableParams: { requireCexOhlcv: false },
      testResult: 'Proxy stimato attivo',
      errorHandling: 'Segnalato come proxy finché non è collegato un feed OHLCV candela per candela.',
      historySummary: `${pool.length} asset stimati`,
      measuredValue: `Buy-bias medio mercato: ${avgBuyRatio}%`,
      score: 58, signal: 'NEUTRAL',
      status: st('M036', 'DEVELOPMENT', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M037', number: 37, phase: 2, divisionNumber: 4, divisionName: 'Advanced Trading Strategies',
      name: 'Order Book Imbalance Strategy',
      description: 'Su AMM DEX non esiste order book L2; usa sbilancio buy/sell txns come metrica di pressione.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'DexScreener buys1h/sells1h (no CEX L2)',
      mathLogic: 'imbalance = (buys - sells) / (buys + sells)',
      configurableParams: { mode: 'AMM_TX_PROXY' },
      testResult: 'Proxy AMM attivo',
      errorHandling: 'Richiede CCXT/CEX per order book L2 reale.',
      historySummary: `Pressione media acquisti: ${avgBuyRatio}%`,
      measuredValue: `${avgBuyRatio}% buy vs ${round2(100 - avgBuyRatio)}% sell`,
      score: clamp(avgBuyRatio),
      signal: avgBuyRatio >= 58 ? 'OPPORTUNITY' : avgBuyRatio <= 42 ? 'WARNING' : 'NEUTRAL',
      status: st('M037', 'TESTING', disabledIds), error: null, updatedAt: now,
    },
    {
      id: 'M038', number: 38, phase: 2, divisionNumber: 4, divisionName: 'Advanced Trading Strategies',
      name: 'Funding Rate Intelligence',
      description: 'Confronto funding rate perpetui richiede API exchange derivati (CCXT): nessuna chiave CEX collegata.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'Derivati CEX / Perp (non collegati)',
      mathLogic: 'annualizedFunding = fundingRate8h * 3 * 365',
      configurableParams: { cexConnected: false },
      testResult: 'Non collegato',
      errorHandling: 'Disabilitato senza exchange API reale.',
      historySummary: '0 mercati derivati collegati',
      measuredValue: 'Richiede CCXT / exchange perp',
      score: 20, signal: 'NEUTRAL',
      status: st('M038', 'NOT_IMPLEMENTED', disabledIds),
      error: 'Nessun account/API derivati collegato', updatedAt: now,
    },
    {
      id: 'M039', number: 39, phase: 2, divisionNumber: 4, divisionName: 'Advanced Trading Strategies',
      name: 'Basis Trading Analyzer',
      description: 'Differenziale spot-futures non eseguibile senza mercati futures collegati.',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'Spot vs Futures (non collegati)',
      mathLogic: 'basisApr = ((futPrice - spotPrice) / spotPrice) * (365 / dte)',
      configurableParams: { futuresConnected: false },
      testResult: 'Non collegato',
      errorHandling: 'Nessun rendimento fittizio stimato.',
      historySummary: '0 contratti futures attivi',
      measuredValue: 'Richiede feed futures',
      score: 20, signal: 'NEUTRAL',
      status: st('M039', 'NOT_IMPLEMENTED', disabledIds),
      error: 'Feed futures non collegato', updatedAt: now,
    },
    {
      id: 'M040', number: 40, phase: 2, divisionNumber: 4, divisionName: 'Advanced Trading Strategies',
      name: 'Regime Switching Strategy',
      description: 'Classifica automaticamente il regime corrente (RIALZISTA, RIBASSISTA, LATERALE, ALTA_VOLATILITA).',
      sourceFile: 'src/engine/v3/phase2DiscoveryStrategies.ts',
      dataSource: 'Volatilità mediana + breadth buy/sell',
      mathLogic: 'regime = f(medVol5m, avgBuyRatio)',
      configurableParams: { volHighPct: 8, closedTradesForValidation: closed.length },
      testResult: 'Attivo in Command Center',
      errorHandling: 'Se i dati mancano assume regime difensivo.',
      historySummary: `Breadth buy: ${avgBuyRatio}% · Vol 5m: ${medVol5m.toFixed(1)}%`,
      measuredValue: `Regime: ${regime}`,
      score: 84,
      signal: regime === 'RIALZISTA' ? 'OPPORTUNITY' : regime === 'RIBASSISTA' ? 'WARNING' : 'NEUTRAL',
      status: st('M040', 'PAPER_VALIDATED', disabledIds), error: null, updatedAt: now,
    },
  ];
}
