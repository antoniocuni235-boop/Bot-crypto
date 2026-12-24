import {
  AnalyzerGroupId,
  AnalyzerGroupSummary,
  AnalyzerResult,
  AnalyzerStatus,
  TokenCandidate,
} from './types';

export const ANALYZER_GROUPS: Array<{ id: AnalyzerGroupId; label: string; description: string }> = [
  { id: 'liquidity', label: 'Liquidity Intelligence', description: 'Profondità, rapporto MC/LP, stabilità pool e rischio svuotamento.' },
  { id: 'volume', label: 'Volume Intelligence', description: 'Accelerazione volume, turnover, consistenza multi-timeframe.' },
  { id: 'whale', label: 'Whale Tracking', description: 'Concentrazione top wallet, pressione vendita/acquisto e dimensioni medie.' },
  { id: 'price_prediction', label: 'Price Prediction', description: 'Estensione statistica, mean reversion e rapporto rischio/rendimento.' },
  { id: 'momentum', label: 'Momentum Detection', description: 'Forza relativa 5m/1h/6h/24h, breakout e velocità trend.' },
  { id: 'holder', label: 'Holder Analysis', description: 'Distribuzione possessori, densità transazioni e adozione organica.' },
  { id: 'rug_pull', label: 'Rug Pull Detection', description: 'Segnali honeypot, autorità attive, asimmetria buy/sell e anomalie pool.' },
  { id: 'contract_security', label: 'Contract Security', description: 'Mint authority, freeze authority, metadata on-chain e standard SPL.' },
  { id: 'social', label: 'Social Intelligence', description: 'Presenza verificabile canali social, sito web e segnali comunità.' },
  { id: 'manipulation', label: 'Market Manipulation', description: 'Wash trading, volume artificiale, spike isolati e pattern pump-and-dump.' },
  { id: 'risk_management', label: 'Risk Management', description: 'Età coppia, volatilità estrema, dimensionamento e drawdown tollerabile.' },
  { id: 'execution', label: 'Execution Intelligence', description: 'Route Jupiter, vendibilità round-trip, slippage stimato e price impact.' },
];

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function linearScore(val: number, bad: number, good: number): number {
  if (good === bad) return val >= good ? 100 : 0;
  return clampScore(((val - bad) / (good - bad)) * 100);
}

function thresholdScore(val: number, floor: number, threshold: number, ceiling: number): number {
  if (val <= floor) return 0;
  if (val < threshold) return clampScore(((val - floor) / Math.max(threshold - floor, 1e-9)) * 64);
  if (val >= ceiling) return 100;
  return clampScore(66 + ((val - threshold) / Math.max(ceiling - threshold, 1e-9)) * 34);
}

function statusFromScore(score: number, passAt = 65, warnAt = 40): AnalyzerStatus {
  if (score >= passAt) return 'PASS';
  if (score >= warnAt) return 'WARN';
  return 'FAIL';
}

interface SpecInput {
  id: string;
  name: string;
  group: AnalyzerGroupId;
  weight: number;
  metric: string;
  formula: string;
  thresholdLabel: string;
  dataSource: AnalyzerResult['dataSource'];
  evalFn: (t: TokenCandidate) => { score: number; valueLabel: string; explanation: string; status?: AnalyzerStatus };
}

const GROUP_LABEL_MAP: Record<AnalyzerGroupId, string> = Object.fromEntries(
  ANALYZER_GROUPS.map((g) => [g.id, g.label])
) as Record<AnalyzerGroupId, string>;

const safeDiv = (num: number, den: number, fallback = 0): number => (den > 0 ? num / den : fallback);

/**
 * 100 real, distinct, deterministic quantitative micro-analyzers organized across 12 groups.
 * Honest architecture: these are transparent mathematical checks on live DexScreener, Jupiter,
 * and Solana RPC telemetry — NOT 100 independent neural networks.
 */
const ANALYZER_SPECS: SpecInput[] = [
  // ===================== 1. LIQUIDITY INTELLIGENCE (9) =====================
  {
    id: 'LIQ-01', name: 'Soglia Liquidità Assoluta', group: 'liquidity', weight: 2.2,
    metric: 'liquidityUsd', formula: 'threshold(LP, 3k, 15k, 120k)', thresholdLabel: '≥ $15.000', dataSource: 'dexscreener',
    evalFn: (t) => {
      const score = thresholdScore(t.liquidityUsd, 3000, 15000, 120000);
      return { score, valueLabel: `$${Math.round(t.liquidityUsd).toLocaleString('en-US')}`, explanation: t.liquidityUsd >= 15000 ? 'Profondità pool sufficiente per ordini contenuti.' : 'Liquidità troppo bassa: alto rischio slippage o svuotamento.' };
    },
  },
  {
    id: 'LIQ-02', name: 'Rapporto Liquidità / Market Cap', group: 'liquidity', weight: 1.8,
    metric: 'LP/MC', formula: 'LP / max(MC, FDV)', thresholdLabel: '≥ 8%', dataSource: 'derived',
    evalFn: (t) => {
      const cap = Math.max(t.marketCapUsd, t.fdvUsd, 1);
      const ratio = (t.liquidityUsd / cap) * 100;
      const score = thresholdScore(ratio, 1.5, 8, 22);
      return { score, valueLabel: `${ratio.toFixed(1)}%`, explanation: ratio >= 8 ? 'Copertura liquidità equilibrata rispetto alla valutazione.' : 'Pool sottile rispetto alla capitalizzazione dichiarata.' };
    },
  },
  {
    id: 'LIQ-03', name: 'Copertura Ordine Test (€5)', group: 'liquidity', weight: 1.6,
    metric: 'order/LP', formula: '5.5 USD / LP', thresholdLabel: '< 0.15%', dataSource: 'derived',
    evalFn: (t) => {
      const pct = safeDiv(5.5, t.liquidityUsd, 100) * 100;
      const score = linearScore(0.5 - pct, 0, 0.48);
      return { score, valueLabel: `${pct.toFixed(4)}%`, explanation: pct < 0.15 ? 'Impatto nominale minimo per acquisto di €5.' : 'L’ordine incide sensibilmente sulla pool.' };
    },
  },
  {
    id: 'LIQ-04', name: 'Stabilità Liquidità vs Volume 1h', group: 'liquidity', weight: 1.4,
    metric: 'vol1h/LP', formula: 'ottimo 0.3x–3.5x', thresholdLabel: '0.2x – 5x', dataSource: 'derived',
    evalFn: (t) => {
      const r = safeDiv(t.volume1h, t.liquidityUsd, 0);
      const score = r < 0.15 ? linearScore(r, 0, 0.35) : r <= 4.5 ? 92 : linearScore(12 - r, 0, 7.5);
      return { score, valueLabel: `${r.toFixed(2)}x`, explanation: r >= 0.2 && r <= 5 ? 'Ricambio sano della liquidità oraria.' : r < 0.2 ? 'Attività stagnante nella pool.' : 'Turnover estremo, possibile volatilità anomala.' };
    },
  },
  {
    id: 'LIQ-05', name: 'Qualità DEX Primario', group: 'liquidity', weight: 1.4,
    metric: 'dexId', formula: 'Raydium / Orca / Meteora / PumpSwap', thresholdLabel: 'DEX noto', dataSource: 'dexscreener',
    evalFn: (t) => {
      const d = t.dexId.toLowerCase();
      const score = d.includes('raydium') || d.includes('orca') ? 95 : d.includes('meteora') || d.includes('pumpswap') ? 82 : d.includes('pumpfun') ? 52 : 45;
      return { score, valueLabel: t.dexId, explanation: score >= 80 ? 'Pool ospitata su AMM consolidato su Solana.' : 'Pool su venue emergente: maggiore rischio migrazione.' };
    },
  },
  {
    id: 'LIQ-06', name: 'Profondità per Transazione 1h', group: 'liquidity', weight: 1.1,
    metric: 'LP/tx1h', formula: 'LP / max(buys1h+sells1h, 1)', thresholdLabel: '≥ $40/tx', dataSource: 'derived',
    evalFn: (t) => {
      const tx = t.buys1h + t.sells1h;
      const ratio = safeDiv(t.liquidityUsd, Math.max(tx, 1), 0);
      const score = thresholdScore(ratio, 10, 40, 220);
      return { score, valueLabel: `$${ratio.toFixed(0)}/tx`, explanation: 'Valuta la tenuta della pool per singolo scambio.' };
    },
  },
  {
    id: 'LIQ-07', name: 'Cuscinetto Volatilità 5m', group: 'liquidity', weight: 1.2,
    metric: 'LP/|Δ5m|', formula: 'LP / max(|priceChange5m|, 1)', thresholdLabel: '≥ 2000', dataSource: 'derived',
    evalFn: (t) => {
      const cushion = safeDiv(t.liquidityUsd, Math.max(Math.abs(t.priceChange5m), 1));
      const score = thresholdScore(cushion, 500, 2000, 12000);
      return { score, valueLabel: `$${Math.round(cushion).toLocaleString('en-US')}`, explanation: 'Rapporto tra riserva LP e ampiezza dell’ultima oscillazione.' };
    },
  },
  {
    id: 'LIQ-08', name: 'Presenza FDV Coerente', group: 'liquidity', weight: 1.0,
    metric: 'FDV', formula: '10k ≤ FDV ≤ 50M', thresholdLabel: '$20k – $25M', dataSource: 'dexscreener',
    evalFn: (t) => {
      const score = t.fdvUsd >= 20000 && t.fdvUsd <= 15000000 ? 90 : t.fdvUsd < 20000 ? linearScore(t.fdvUsd, 2000, 20000) : linearScore(100000000 - t.fdvUsd, 0, 85000000);
      return { score, valueLabel: `$${Math.round(t.fdvUsd).toLocaleString('en-US')}`, explanation: 'Gamma di capitalizzazione adatta a opportunità memecoin early-stage.' };
    },
  },
  {
    id: 'LIQ-09', name: 'Riserva Uscita d’Emergenza', group: 'liquidity', weight: 1.5,
    metric: 'LP_exit_buffer', formula: 'LP * 0.5 ≥ ordine * 200', thresholdLabel: 'Buffer ≥ 200x', dataSource: 'derived',
    evalFn: (t) => {
      const mult = safeDiv(t.liquidityUsd * 0.5, 5.5);
      const score = linearScore(mult, 200, 5000);
      return { score, valueLabel: `${Math.round(mult)}x`, explanation: 'Capacità della pool di assorbire vendite multiple in uscita.' };
    },
  },

  // ===================== 2. VOLUME INTELLIGENCE (9) =====================
  {
    id: 'VOL-01', name: 'Volume 5m Assoluto', group: 'volume', weight: 1.6,
    metric: 'volume5m', formula: 'threshold(vol5m, 200, 2k, 25k)', thresholdLabel: '≥ $2.000', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: thresholdScore(t.volume5m, 200, 2000, 25000), valueLabel: `$${Math.round(t.volume5m).toLocaleString('en-US')}`, explanation: 'Misura la domanda immediata negli ultimi 5 minuti.' }),
  },
  {
    id: 'VOL-02', name: 'Volume 1h Assoluto', group: 'volume', weight: 1.8,
    metric: 'volume1h', formula: 'threshold(vol1h, 2k, 15k, 180k)', thresholdLabel: '≥ $15.000', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: thresholdScore(t.volume1h, 2000, 15000, 180000), valueLabel: `$${Math.round(t.volume1h).toLocaleString('en-US')}`, explanation: 'Verifica interesse sostenuto nell’ultima ora.' }),
  },
  {
    id: 'VOL-03', name: 'Accelerazione 5m vs Media 1h', group: 'volume', weight: 2.0,
    metric: '(vol5m*12)/vol1h', formula: 'ratio accelerazione', thresholdLabel: '≥ 1.0x', dataSource: 'derived',
    evalFn: (t) => {
      const ratio = safeDiv(t.volume5m * 12, t.volume1h, 0);
      const score = ratio <= 4 ? thresholdScore(ratio, 0.2, 1.0, 2.4) : linearScore(9 - ratio, 0, 5);
      return { score, valueLabel: `${ratio.toFixed(2)}x`, explanation: ratio >= 1 ? 'Accelerazione attiva dei flussi recenti.' : 'Ritmo degli scambi in rallentamento rispetto all’ora.' };
    },
  },
  {
    id: 'VOL-04', name: 'Accelerazione 1h vs Media 6h', group: 'volume', weight: 1.4,
    metric: '(vol1h*6)/vol6h', formula: 'ratio trend medio', thresholdLabel: '≥ 0.9x', dataSource: 'derived',
    evalFn: (t) => {
      const ratio = safeDiv(t.volume1h * 6, Math.max(t.volume6h, t.volume1h), 1);
      return { score: linearScore(ratio, 0.4, 2.2), valueLabel: `${ratio.toFixed(2)}x`, explanation: 'Confronta la trazione oraria con le ultime 6 ore.' };
    },
  },
  {
    id: 'VOL-05', name: 'Volume 24h Totale', group: 'volume', weight: 1.2,
    metric: 'volume24h', formula: 'linear(vol24h, 15k, 1M)', thresholdLabel: '≥ $40.000', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: linearScore(t.volume24h, 10000, 800000), valueLabel: `$${Math.round(t.volume24h).toLocaleString('en-US')}`, explanation: 'Volume giornaliero complessivo della coppia.' }),
  },
  {
    id: 'VOL-06', name: 'Dimensione Media Scambio 1h', group: 'volume', weight: 1.2,
    metric: 'vol1h/tx1h', formula: 'ottimo $60–$1.500', thresholdLabel: '$50 – $2.000', dataSource: 'derived',
    evalFn: (t) => {
      const avg = safeDiv(t.volume1h, Math.max(t.buys1h + t.sells1h, 1));
      const score = avg >= 50 && avg <= 1800 ? 88 : avg < 50 ? linearScore(avg, 5, 50) : linearScore(6000 - avg, 0, 4200);
      return { score, valueLabel: `$${avg.toFixed(0)}`, explanation: 'Scambi troppo minuscoli suggeriscono bot spam; troppo grandi rischio balene.' };
    },
  },
  {
    id: 'VOL-07', name: 'Continuità Volumi Multi-Window', group: 'volume', weight: 1.3,
    metric: 'vol_presence', formula: 'attivo su 5m, 1h, 6h, 24h', thresholdLabel: '≥ 3 finestre', dataSource: 'derived',
    evalFn: (t) => {
      const active = [t.volume5m > 0, t.volume1h > 0, t.volume6h > 0, t.volume24h > 0].filter(Boolean).length;
      return { score: active * 25, valueLabel: `${active}/4 finestre`, explanation: 'Verifica assenza di pause improvvise negli scambi.' };
    },
  },
  {
    id: 'VOL-08', name: 'Rapporto Volume 1h / FDV', group: 'volume', weight: 1.1,
    metric: 'vol1h/FDV', formula: 'ottimo 2%–45%', thresholdLabel: '≥ 2%', dataSource: 'derived',
    evalFn: (t) => {
      const pct = safeDiv(t.volume1h, Math.max(t.fdvUsd, 1)) * 100;
      const score = pct <= 50 ? linearScore(pct, 0.5, 22) : linearScore(130 - pct, 0, 80);
      return { score, valueLabel: `${pct.toFixed(1)}%`, explanation: 'Misura il turnover speculativo rispetto alla valutazione.' };
    },
  },
  {
    id: 'VOL-09', name: 'Efficienza Volume/Prezzo 1h', group: 'volume', weight: 1.3,
    metric: 'vol1h vs Δ1h', formula: 'crescita sostenuta da volume', thresholdLabel: 'Sostenuto', dataSource: 'derived',
    evalFn: (t) => {
      const eff = t.priceChange1h > 0 ? safeDiv(t.volume1h, t.priceChange1h * 500 + 1) : 0.6;
      const score = t.priceChange1h >= 0 ? linearScore(eff, 0.4, 3.0) : linearScore(30 + t.priceChange1h, 0, 30);
      return { score, valueLabel: `${eff.toFixed(2)} idx`, explanation: 'Rialzi senza volume sono deboli e facilmente invertiti.' };
    },
  },

  // ===================== 3. WHALE TRACKING (8) =====================
  {
    id: 'WHL-01', name: 'Concentrazione Top 1 Holder', group: 'whale', weight: 2.2,
    metric: 'top1HolderPct', formula: 'linear(25 - top1, 0, 20)', thresholdLabel: '≤ 8%', dataSource: 'solana_rpc',
    evalFn: (t) => {
      if (t.onChain?.top1HolderPct == null) {
        return { score: 50, valueLabel: 'N/D', status: 'UNAVAILABLE', explanation: 'Dato on-chain top holder non disponibile da RPC in questo ciclo.' };
      }
      const p = t.onChain.top1HolderPct;
      return { score: linearScore(25 - p, 0, 21), valueLabel: `${p.toFixed(1)}%`, explanation: p <= 8 ? 'Singolo wallet principale sotto soglia di pericolo.' : 'Elevata concentrazione in un singolo indirizzo.' };
    },
  },
  {
    id: 'WHL-02', name: 'Concentrazione Top 10 Holder', group: 'whale', weight: 2.0,
    metric: 'top10HoldersPct', formula: 'linear(65 - top10, 0, 45)', thresholdLabel: '≤ 35%', dataSource: 'solana_rpc',
    evalFn: (t) => {
      if (t.onChain?.top10HoldersPct == null) {
        return { score: 50, valueLabel: 'N/D', status: 'UNAVAILABLE', explanation: 'Richiede verifica RPC getTokenLargestAccounts.' };
      }
      const p = t.onChain.top10HoldersPct;
      return { score: linearScore(65 - p, 0, 40), valueLabel: `${p.toFixed(1)}%`, explanation: p <= 35 ? 'Distribuzione accettabile tra i primi 10 indirizzi.' : 'Rischio dump coordinato dei top holder.' };
    },
  },
  {
    id: 'WHL-03', name: 'Pressione Acquisto Netta 5m', group: 'whale', weight: 1.5,
    metric: '(buys5m-sells5m)/tot', formula: 'net buy ratio', thresholdLabel: '≥ +5%', dataSource: 'derived',
    evalFn: (t) => {
      const tot = t.buys5m + t.sells5m;
      const net = safeDiv(t.buys5m - t.sells5m, Math.max(tot, 1)) * 100;
      return { score: linearScore(net, -40, 45), valueLabel: `${net >= 0 ? '+' : ''}${net.toFixed(0)}%`, explanation: 'Bilancio immediato tra compratori e venditori.' };
    },
  },
  {
    id: 'WHL-04', name: 'Pressione Acquisto Netta 1h', group: 'whale', weight: 1.4,
    metric: '(buys1h-sells1h)/tot', formula: 'net buy ratio 1h', thresholdLabel: '≥ 0%', dataSource: 'derived',
    evalFn: (t) => {
      const tot = t.buys1h + t.sells1h;
      const net = safeDiv(t.buys1h - t.sells1h, Math.max(tot, 1)) * 100;
      return { score: linearScore(net, -35, 35), valueLabel: `${net >= 0 ? '+' : ''}${net.toFixed(0)}%`, explanation: 'Accumulazione o distribuzione nell’ultima ora.' };
    },
  },
  {
    id: 'WHL-05', name: 'Rilevamento Spike Distribuzione', group: 'whale', weight: 1.5,
    metric: 'sells5m/buys5m', formula: 'assenza sell wall', thresholdLabel: '≤ 1.3x', dataSource: 'derived',
    evalFn: (t) => {
      const r = safeDiv(t.sells5m, Math.max(t.buys5m, 1), 0);
      return { score: linearScore(2.6 - r, 0, 1.9), valueLabel: `${r.toFixed(2)}x`, explanation: r <= 1.3 ? 'Nessuna scarica anomala rispetto agli acquisti.' : 'Vendite rapide superiori alla domanda.' };
    },
  },
  {
    id: 'WHL-06', name: 'Sospetto Ordine Balena Singolo', group: 'whale', weight: 1.2,
    metric: 'vol5m/tx5m', formula: 'media ticket 5m', thresholdLabel: '≤ $2.500/tx', dataSource: 'derived',
    evalFn: (t) => {
      const avg = safeDiv(t.volume5m, Math.max(t.buys5m + t.sells5m, 1));
      return { score: linearScore(4000 - avg, 0, 3500), valueLabel: `$${avg.toFixed(0)}`, explanation: 'Se il ticket medio è molto alto, pochi wallet guidano il prezzo.' };
    },
  },
  {
    id: 'WHL-07', name: 'Coerenza Flussi 1h vs 24h', group: 'whale', weight: 1.0,
    metric: 'buyRatioDelta', formula: 'buyRatio1h - buyRatio24h', thresholdLabel: '≥ -10%', dataSource: 'derived',
    evalFn: (t) => {
      const b1 = safeDiv(t.buys1h, Math.max(t.buys1h + t.sells1h, 1));
      const b24 = safeDiv(t.buys24h, Math.max(t.buys24h + t.sells24h, 1));
      const delta = (b1 - b24) * 100;
      return { score: linearScore(delta, -25, 20), valueLabel: `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}pp`, explanation: 'Verifica se i compratori restano attivi rispetto al giorno.' };
    },
  },
  {
    id: 'WHL-08', name: 'Rapporto Impatto Ordine Grande', group: 'whale', weight: 1.1,
    metric: '(vol1h/tx1h)/LP', formula: 'ticket medio / LP', thresholdLabel: '< 1.5%', dataSource: 'derived',
    evalFn: (t) => {
      const avg = safeDiv(t.volume1h, Math.max(t.buys1h + t.sells1h, 1));
      const pct = safeDiv(avg, t.liquidityUsd, 100) * 100;
      return { score: linearScore(3 - pct, 0, 2.8), valueLabel: `${pct.toFixed(2)}%`, explanation: 'Valuta quanto una singola balena può spostare il prezzo.' };
    },
  },

  // ===================== 4. PRICE PREDICTION (8) =====================
  {
    id: 'PRC-01', name: 'Filtro Anti-Estensione 1h', group: 'price_prediction', weight: 1.6,
    metric: 'priceChange1h', formula: 'evita pump verticali > +180%', thresholdLabel: '-5% – +120%', dataSource: 'dexscreener',
    evalFn: (t) => {
      const c = t.priceChange1h;
      const score = c >= 0 && c <= 95 ? 88 : c > 95 ? linearScore(260 - c, 0, 165) : linearScore(40 + c, 0, 40);
      return { score, valueLabel: `${c >= 0 ? '+' : ''}${c.toFixed(1)}%`, explanation: c > 150 ? 'Prezzo fortemente esteso: rischio ritracciamento immediato.' : 'Movimento orario gestibile per ingresso controllato.' };
    },
  },
  {
    id: 'PRC-02', name: 'Filtro Anti-Crollo 24h', group: 'price_prediction', weight: 1.3,
    metric: 'priceChange24h', formula: 'evita knife-catching', thresholdLabel: '> -35%', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: linearScore(t.priceChange24h, -55, 65), valueLabel: `${t.priceChange24h >= 0 ? '+' : ''}${t.priceChange24h.toFixed(1)}%`, explanation: 'Scarta token in distribuzione prolungata.' }),
  },
  {
    id: 'PRC-03', name: 'Convergenza Trend 5m/1h', group: 'price_prediction', weight: 1.5,
    metric: 'sign(Δ5m, Δ1h)', formula: 'allineamento rialzista moderato', thresholdLabel: 'Positivi', dataSource: 'derived',
    evalFn: (t) => {
      const both = t.priceChange5m >= 0 && t.priceChange1h >= 0;
      const score = both && t.priceChange5m < 45 ? 90 : both ? 65 : t.priceChange5m > 0 ? 58 : 28;
      return { score, valueLabel: `${t.priceChange5m.toFixed(1)}% / ${t.priceChange1h.toFixed(1)}%`, explanation: both ? 'Struttura di breve e medio periodo allineata.' : 'Divergenza tra timeframe 5m e 1h.' };
    },
  },
  {
    id: 'PRC-04', name: 'Score Pullback Controllato', group: 'price_prediction', weight: 1.1,
    metric: 'pullback_quality', formula: 'Δ1h > 0 & Δ5m in range -8%..+18%', thresholdLabel: 'Range ideale', dataSource: 'derived',
    evalFn: (t) => {
      const ideal = t.priceChange1h > 5 && t.priceChange5m >= -8 && t.priceChange5m <= 18;
      const score = ideal ? 92 : t.priceChange5m < -15 ? 25 : 58;
      return { score, valueLabel: `5m ${t.priceChange5m.toFixed(1)}%`, explanation: 'Favorisce ingressi su consolidamento anziché picchi verticali.' };
    },
  },
  {
    id: 'PRC-05', name: 'Stima Potenziale Upside vs FDV', group: 'price_prediction', weight: 1.2,
    metric: 'fdv_room', formula: 'sweet spot $50k–$2.5M', thresholdLabel: '$50k – $5M', dataSource: 'derived',
    evalFn: (t) => {
      const score = t.fdvUsd >= 50000 && t.fdvUsd <= 2500000 ? 92 : t.fdvUsd < 50000 ? 60 : linearScore(20000000 - t.fdvUsd, 0, 17500000);
      return { score, valueLabel: `$${(t.fdvUsd / 1000).toFixed(0)}k`, explanation: 'Capitalizzazioni contenute offrono maggiore asimmetria se liquide.' };
    },
  },
  {
    id: 'PRC-06', name: 'Asimmetria Rischio / Rendimento', group: 'price_prediction', weight: 1.4,
    metric: 'R:R_proxy', formula: 'momentum sostenuto / volatilità', thresholdLabel: '≥ 1.6x', dataSource: 'derived',
    evalFn: (t) => {
      const vol = Math.max(Math.abs(t.priceChange5m) * 2, 10);
      const reward = Math.max(t.priceChange1h * 0.6 + 25, 10);
      const rr = reward / vol;
      return { score: linearScore(rr, 0.7, 2.6), valueLabel: `${rr.toFixed(2)}x`, explanation: 'Confronta lo slancio atteso con la volatilità recente.' };
    },
  },
  {
    id: 'PRC-07', name: 'Stabilità Curva 6h', group: 'price_prediction', weight: 1.0,
    metric: 'priceChange6h', formula: 'evita crolli > -30% su 6h', thresholdLabel: '-25% – +250%', dataSource: 'dexscreener',
    evalFn: (t) => {
      const c = t.priceChange6h;
      const score = c >= -10 && c <= 200 ? 85 : c > 200 ? 55 : linearScore(60 + c, 0, 50);
      return { score, valueLabel: `${c >= 0 ? '+' : ''}${c.toFixed(1)}%`, explanation: 'Misura la tenuta del trend su orizzonte 6 ore.' };
    },
  },
  {
    id: 'PRC-08', name: 'Volatilità Implicita 5m', group: 'price_prediction', weight: 1.1,
    metric: '|Δ5m|', formula: 'ideale < 25% per evitare stop cacciati', thresholdLabel: '≤ 25%', dataSource: 'derived',
    evalFn: (t) => {
      const v = Math.abs(t.priceChange5m);
      return { score: linearScore(45 - v, 0, 38), valueLabel: `±${v.toFixed(1)}%`, explanation: 'Volatilità estrema aumenta il rischio di falsi stop loss.' };
    },
  },

  // ===================== 5. MOMENTUM DETECTION (8) =====================
  {
    id: 'MOM-01', name: 'Velocità Acquisti 5m', group: 'momentum', weight: 1.5,
    metric: 'buys5m', formula: 'linear(buys5m, 3, 60)', thresholdLabel: '≥ 8 buy/5m', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: linearScore(t.buys5m, 2, 55), valueLabel: `${t.buys5m} buy`, explanation: 'Frequenza di nuovi ordini in acquisto.' }),
  },
  {
    id: 'MOM-02', name: 'Velocità Acquisti 1h', group: 'momentum', weight: 1.3,
    metric: 'buys1h', formula: 'linear(buys1h, 20, 400)', thresholdLabel: '≥ 40 buy/1h', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: linearScore(t.buys1h, 15, 350), valueLabel: `${t.buys1h} buy`, explanation: 'Continuità della domanda oraria.' }),
  },
  {
    id: 'MOM-03', name: 'Accelerazione Transazioni 5m/1h', group: 'momentum', weight: 1.5,
    metric: '(tx5m*12)/tx1h', formula: 'accelerazione conteggio tx', thresholdLabel: '≥ 1.0x', dataSource: 'derived',
    evalFn: (t) => {
      const r = safeDiv((t.buys5m + t.sells5m) * 12, t.buys1h + t.sells1h, 0);
      return { score: linearScore(r, 0.4, 2.3), valueLabel: `${r.toFixed(2)}x`, explanation: 'Segnala se l’interesse sta aumentando in questo momento.' };
    },
  },
  {
    id: 'MOM-04', name: 'Forza Momentum 5m', group: 'momentum', weight: 1.2,
    metric: 'priceChange5m', formula: 'ottimo +1%..+22%', thresholdLabel: '+1% – +25%', dataSource: 'dexscreener',
    evalFn: (t) => {
      const c = t.priceChange5m;
      const score = c >= 1 && c <= 22 ? 90 : c > 22 ? linearScore(60 - c, 0, 38) : linearScore(18 + c, 0, 19);
      return { score, valueLabel: `${c >= 0 ? '+' : ''}${c.toFixed(1)}%`, explanation: 'Rileva spinta direzionale iniziale.' };
    },
  },
  {
    id: 'MOM-05', name: 'Forza Momentum 1h', group: 'momentum', weight: 1.2,
    metric: 'priceChange1h', formula: 'ottimo +5%..+80%', thresholdLabel: '≥ +3%', dataSource: 'dexscreener',
    evalFn: (t) => {
      const c = t.priceChange1h;
      const score = c >= 5 && c <= 80 ? 92 : c > 80 ? linearScore(220 - c, 0, 140) : linearScore(25 + c, 0, 30);
      return { score, valueLabel: `${c >= 0 ? '+' : ''}${c.toFixed(1)}%`, explanation: 'Conferma del trend su base oraria.' };
    },
  },
  {
    id: 'MOM-06', name: 'Dominanza Acquisti 5m', group: 'momentum', weight: 1.4,
    metric: 'buys5m/(buys5m+sells5m)', formula: 'linear(ratio, 0.35, 0.72)', thresholdLabel: '≥ 52%', dataSource: 'derived',
    evalFn: (t) => {
      const r = safeDiv(t.buys5m, Math.max(t.buys5m + t.sells5m, 1)) * 100;
      return { score: linearScore(r, 32, 72), valueLabel: `${r.toFixed(0)}% buy`, explanation: 'Quota di transazioni in acquisto negli ultimi 5 minuti.' };
    },
  },
  {
    id: 'MOM-07', name: 'Dominanza Acquisti 1h', group: 'momentum', weight: 1.3,
    metric: 'buys1h/(buys1h+sells1h)', formula: 'linear(ratio, 0.40, 0.68)', thresholdLabel: '≥ 50%', dataSource: 'derived',
    evalFn: (t) => {
      const r = safeDiv(t.buys1h, Math.max(t.buys1h + t.sells1h, 1)) * 100;
      return { score: linearScore(r, 36, 68), valueLabel: `${r.toFixed(0)}% buy`, explanation: 'Quota di transazioni in acquisto nell’ultima ora.' };
    },
  },
  {
    id: 'MOM-08', name: 'Indice Breakout Relativo', group: 'momentum', weight: 1.4,
    metric: 'breakout_idx', formula: '0.5*volAccel + 0.5*buyDom', thresholdLabel: '≥ 60', dataSource: 'derived',
    evalFn: (t) => {
      const va = linearScore(safeDiv(t.volume5m * 12, t.volume1h, 0), 0.5, 2.5);
      const bd = linearScore(safeDiv(t.buys5m, Math.max(t.buys5m + t.sells5m, 1)) * 100, 35, 70);
      const score = Math.round(va * 0.5 + bd * 0.5);
      return { score, valueLabel: `${score}/100`, explanation: 'Combina spinta di volume e dominanza buy per breakout iniziali.' };
    },
  },

  // ===================== 6. HOLDER ANALYSIS (8) =====================
  {
    id: 'HLD-01', name: 'Densità Partecipazione 24h', group: 'holder', weight: 1.2,
    metric: 'tx24h', formula: 'linear(tx24h, 100, 3000)', thresholdLabel: '≥ 250 tx', dataSource: 'dexscreener',
    evalFn: (t) => {
      const tx = t.buys24h + t.sells24h;
      return { score: linearScore(tx, 60, 2500), valueLabel: `${tx} tx`, explanation: 'Ampiezza base utenti che hanno scambiato il token.' };
    },
  },
  {
    id: 'HLD-02', name: 'Tasso Adozione Recente', group: 'holder', weight: 1.3,
    metric: 'buys1h/age', formula: 'nuovi acquisti/min', thresholdLabel: '≥ 0.5/min', dataSource: 'derived',
    evalFn: (t) => {
      const rate = safeDiv(t.buys1h, Math.min(Math.max(t.ageMinutes, 5), 60));
      return { score: linearScore(rate, 0.2, 4.5), valueLabel: `${rate.toFixed(2)}/min`, explanation: 'Stima del ritmo di ingresso di nuovi acquirenti.' };
    },
  },
  {
    id: 'HLD-03', name: 'Distribuzione Organica Supply', group: 'holder', weight: 1.6,
    metric: '100 - top10%', formula: 'quota non concentrata', thresholdLabel: '≥ 60%', dataSource: 'solana_rpc',
    evalFn: (t) => {
      if (t.onChain?.top10HoldersPct == null) {
        return { score: 50, valueLabel: 'N/D', status: 'UNAVAILABLE', explanation: 'In attesa di scansione RPC conti maggiori.' };
      }
      const free = Math.max(0, 100 - t.onChain.top10HoldersPct);
      return { score: linearScore(free, 25, 80), valueLabel: `${free.toFixed(1)}% libero`, explanation: 'Percentuale di token fuori dai primi 10 indirizzi.' };
    },
  },
  {
    id: 'HLD-04', name: 'Equilibrio Compratori / Venditori', group: 'holder', weight: 1.2,
    metric: 'buys24h/sells24h', formula: 'range sano 0.9–2.2', thresholdLabel: '0.9x – 2.5x', dataSource: 'derived',
    evalFn: (t) => {
      const r = safeDiv(t.buys24h, Math.max(t.sells24h, 1), 1);
      const score = r >= 0.9 && r <= 2.4 ? 88 : r > 2.4 ? linearScore(7 - r, 0, 4.6) : linearScore(r, 0.3, 0.9);
      return { score, valueLabel: `${r.toFixed(2)}x`, explanation: 'Rapporto troppo alto può indicare blocco vendite (honeypot).' };
    },
  },
  {
    id: 'HLD-05', name: 'Persistenza Attività vs Età', group: 'holder', weight: 1.0,
    metric: 'tx1h/max(age,1)', formula: 'vitalità pool', thresholdLabel: 'Costante', dataSource: 'derived',
    evalFn: (t) => {
      const tx = t.buys1h + t.sells1h;
      const score = linearScore(tx, 15, 280);
      return { score, valueLabel: `${tx} tx/1h`, explanation: 'Verifica che la community non sia svanita dopo il lancio.' };
    },
  },
  {
    id: 'HLD-06', name: 'Dispersione Ticket 24h', group: 'holder', weight: 1.0,
    metric: 'vol24h/tx24h', formula: 'ticket medio retail', thresholdLabel: '$40 – $1.200', dataSource: 'derived',
    evalFn: (t) => {
      const avg = safeDiv(t.volume24h, Math.max(t.buys24h + t.sells24h, 1));
      const score = avg >= 40 && avg <= 1200 ? 86 : avg < 40 ? linearScore(avg, 5, 40) : linearScore(5000 - avg, 0, 3800);
      return { score, valueLabel: `$${avg.toFixed(0)}`, explanation: 'Indica presenza di pubblico retail reale.' };
    },
  },
  {
    id: 'HLD-07', name: 'Assenza Dominanza Sviluppatore', group: 'holder', weight: 1.7,
    metric: 'top1 < 15%', formula: 'controllo anti-dev-dump', thresholdLabel: '< 15%', dataSource: 'solana_rpc',
    evalFn: (t) => {
      if (t.onChain?.top1HolderPct == null) {
        return { score: 50, valueLabel: 'N/D', status: 'UNAVAILABLE', explanation: 'Controllo wallet dev richiede lettura RPC supply.' };
      }
      const p = t.onChain.top1HolderPct;
      return { score: p < 10 ? 95 : p < 15 ? 65 : 10, valueLabel: `${p.toFixed(1)}%`, explanation: p < 15 ? 'Nessun indirizzo singolo con potere di dump critico.' : 'Possibile wallet sviluppatore o tesoreria sbilanciata.' };
    },
  },
  {
    id: 'HLD-08', name: 'Turnover Retail Orario', group: 'holder', weight: 1.1,
    metric: 'buys1h/(MC/1000)', formula: 'trazione relativa', thresholdLabel: '≥ 0.3', dataSource: 'derived',
    evalFn: (t) => {
      const val = safeDiv(t.buys1h, Math.max(t.marketCapUsd / 1000, 1));
      return { score: linearScore(val, 0.05, 1.8), valueLabel: `${val.toFixed(2)}`, explanation: 'Normalizza gli acquirenti rispetto alla capitalizzazione.' };
    },
  },

  // ===================== 7. RUG PULL DETECTION (9) =====================
  {
    id: 'RUG-01', name: 'Verifica Honeypot (Sell Count)', group: 'rug_pull', weight: 2.5,
    metric: 'sells1h > 0', formula: 'conferma vendite reali avvenute', thresholdLabel: '≥ 5 vendite', dataSource: 'dexscreener',
    evalFn: (t) => {
      const s = t.sells1h;
      const score = s === 0 ? 0 : s < 5 ? 30 : linearScore(s, 3, 40);
      return { score, valueLabel: `${s} sell/1h`, status: s === 0 ? 'FAIL' : statusFromScore(score), explanation: s > 0 ? 'Vendite reali registrate nella pool nell’ultima ora.' : 'Nessuna vendita registrata: forte sospetto honeypot!' };
    },
  },
  {
    id: 'RUG-02', name: 'Asimmetria Estrema Buy/Sell', group: 'rug_pull', weight: 2.2,
    metric: 'buys1h/sells1h', formula: 'blocca se > 6x con > 20 buy', thresholdLabel: '≤ 4.0x', dataSource: 'derived',
    evalFn: (t) => {
      const ratio = safeDiv(t.buys1h, Math.max(t.sells1h, 1));
      const suspicious = t.buys1h >= 20 && ratio > 6;
      const score = suspicious ? 5 : ratio <= 4 ? 90 : linearScore(8 - ratio, 0, 4);
      return { score, valueLabel: `${ratio.toFixed(2)}x`, explanation: suspicious ? 'Troppi acquisti senza vendite corrispondenti: potenziale blocco sell.' : 'Flusso bidirezionale coerente.' };
    },
  },
  {
    id: 'RUG-03', name: 'Rischio Pool Vuota Imminente', group: 'rug_pull', weight: 2.3,
    metric: 'LP >= 8000', formula: 'hard floor liquidità', thresholdLabel: '≥ $10.000', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: t.liquidityUsd < 5000 ? 0 : t.liquidityUsd < 10000 ? 30 : linearScore(t.liquidityUsd, 8000, 45000), valueLabel: `$${Math.round(t.liquidityUsd).toLocaleString('en-US')}`, explanation: t.liquidityUsd < 10000 ? 'Pool troppo fragile, rischio rimozione totale liquidità.' : 'Liquidità oltre la soglia minima di sicurezza.' }),
  },
  {
    id: 'RUG-04', name: 'Allarme Drop Prezzo Improvviso', group: 'rug_pull', weight: 2.0,
    metric: 'priceChange5m', formula: 'penalizza crash > -20% in 5m', thresholdLabel: '> -18%', dataSource: 'dexscreener',
    evalFn: (t) => {
      const score = t.priceChange5m <= -25 ? 0 : t.priceChange5m <= -15 ? 30 : linearScore(t.priceChange5m, -20, 12);
      return { score, valueLabel: `${t.priceChange5m >= 0 ? '+' : ''}${t.priceChange5m.toFixed(1)}%`, explanation: t.priceChange5m <= -20 ? 'Crollo verticale in 5 minuti: possibile rug in corso.' : 'Nessun segnale di dump istantaneo.' };
    },
  },
  {
    id: 'RUG-05', name: 'Allarme Rapporto FDV/LP', group: 'rug_pull', weight: 1.8,
    metric: 'FDV/LP', formula: 'penalizza se > 25x', thresholdLabel: '≤ 15x', dataSource: 'derived',
    evalFn: (t) => {
      const r = safeDiv(t.fdvUsd, Math.max(t.liquidityUsd, 1));
      const score = r <= 12 ? 95 : linearScore(32 - r, 0, 20);
      return { score, valueLabel: `${r.toFixed(1)}x`, explanation: r <= 15 ? 'Valutazione coperta da liquidità adeguata.' : 'Capitalizzazione gonfiata rispetto alla liquidità reale.' };
    },
  },
  {
    id: 'RUG-06', name: 'Rischio Soft-Rug 1h', group: 'rug_pull', weight: 1.6,
    metric: 'Δ1h vs sells1h', formula: 'evita scariche continue', thresholdLabel: 'Controllato', dataSource: 'derived',
    evalFn: (t) => {
      const softRug = t.priceChange1h < -30 && t.sells1h > t.buys1h * 1.4;
      const score = softRug ? 10 : t.priceChange1h < -15 ? 45 : 88;
      return { score, valueLabel: softRug ? 'ALERT' : 'OK', explanation: softRug ? 'Pressione ribassista persistente tipica di soft-rug.' : 'Nessun pattern di svuotamento graduale.' };
    },
  },
  {
    id: 'RUG-07', name: 'Verifica Vendibilità Jupiter', group: 'rug_pull', weight: 2.5,
    metric: 'jupiter.sellable', formula: 'quote token -> SOL', thresholdLabel: 'Vendibile', dataSource: 'jupiter',
    evalFn: (t) => {
      if (t.jupiter?.sellable == null) {
        return { score: 50, valueLabel: 'In attesa', status: 'UNAVAILABLE', explanation: 'Test route di vendita Jupiter non ancora eseguito.' };
      }
      return { score: t.jupiter.sellable ? 96 : 0, valueLabel: t.jupiter.sellable ? 'SI' : 'NO', status: t.jupiter.sellable ? 'PASS' : 'FAIL', explanation: t.jupiter.sellable ? 'Confermata route di vendita verso SOL.' : 'Nessuna route di vendita valida: BLOCCO ACQUISTO.' };
    },
  },
  {
    id: 'RUG-08', name: 'Anomalia Round-Trip Loss', group: 'rug_pull', weight: 2.0,
    metric: 'roundTripLossPct', formula: 'perdita simulata buy→sell', thresholdLabel: '≤ 6%', dataSource: 'jupiter',
    evalFn: (t) => {
      if (t.jupiter?.roundTripLossPct == null) {
        return { score: 50, valueLabel: 'N/D', status: 'UNAVAILABLE', explanation: 'Richiede doppia quote Jupiter buy/sell.' };
      }
      const l = t.jupiter.roundTripLossPct;
      return { score: linearScore(14 - l, 0, 12), valueLabel: `-${l.toFixed(2)}%`, explanation: l <= 6 ? 'Spread/tasse implicite compatibili col trading rapido.' : 'Tassa occulta o spread proibitivo in uscita.' };
    },
  },
  {
    id: 'RUG-09', name: 'Nome/Simbolo Anomalo', group: 'rug_pull', weight: 0.9,
    metric: 'symbol_sanity', formula: 'lunghezza e caratteri validi', thresholdLabel: 'Pulito', dataSource: 'dexscreener',
    evalFn: (t) => {
      const ok = t.symbol.length >= 2 && t.symbol.length <= 12 && !/airdrop|claim|free|bonus/i.test(t.name);
      return { score: ok ? 92 : 18, valueLabel: ok ? 'Standard' : 'Sospetto', explanation: ok ? 'Nessuna parola chiave tipica di scam.' : 'Possibile token esca o phishing.' };
    },
  },

  // ===================== 8. CONTRACT SECURITY (8) =====================
  {
    id: 'SEC-01', name: 'Mint Authority Revocata', group: 'contract_security', weight: 2.6,
    metric: 'mintAuthority', formula: 'mintAuthority === null', thresholdLabel: 'Revocata', dataSource: 'solana_rpc',
    evalFn: (t) => {
      if (t.onChain?.mintAuthorityRevoked == null) {
        return { score: 50, valueLabel: 'N/D', status: 'UNAVAILABLE', explanation: 'Verifica on-chain RPC in corso o non raggiungibile.' };
      }
      return { score: t.onChain.mintAuthorityRevoked ? 100 : 0, valueLabel: t.onChain.mintAuthorityRevoked ? 'Revocata' : 'ATTIVA', status: t.onChain.mintAuthorityRevoked ? 'PASS' : 'FAIL', explanation: t.onChain.mintAuthorityRevoked ? 'Nessuno può stampare nuovi token arbitrariamente.' : 'Rischio inflazione infinita/rug mint!' };
    },
  },
  {
    id: 'SEC-02', name: 'Freeze Authority Revocata', group: 'contract_security', weight: 2.4,
    metric: 'freezeAuthority', formula: 'freezeAuthority === null', thresholdLabel: 'Revocata', dataSource: 'solana_rpc',
    evalFn: (t) => {
      if (t.onChain?.freezeAuthorityRevoked == null) {
        return { score: 50, valueLabel: 'N/D', status: 'UNAVAILABLE', explanation: 'Verifica freeze authority richiede Solana RPC.' };
      }
      return { score: t.onChain.freezeAuthorityRevoked ? 100 : 0, valueLabel: t.onChain.freezeAuthorityRevoked ? 'Revocata' : 'ATTIVA', status: t.onChain.freezeAuthorityRevoked ? 'PASS' : 'FAIL', explanation: t.onChain.freezeAuthorityRevoked ? 'I fondi non possono essere congelati dall’emittente.' : 'L’emittente può bloccare i trasferimenti del wallet!' };
    },
  },
  {
    id: 'SEC-03', name: 'Validità Indirizzo Mint Base58', group: 'contract_security', weight: 1.4,
    metric: 'base58_len', formula: '32–44 char Solana pubkey', thresholdLabel: 'Valido', dataSource: 'dexscreener',
    evalFn: (t) => {
      const ok = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t.address);
      return { score: ok ? 100 : 0, valueLabel: ok ? 'Base58 OK' : 'INVALIDO', status: ok ? 'PASS' : 'FAIL', explanation: 'Previene errori di routing o indirizzi malformati.' };
    },
  },
  {
    id: 'SEC-04', name: 'Standard Decimali SPL', group: 'contract_security', weight: 0.9,
    metric: 'decimals', formula: '0 ≤ decimals ≤ 9', thresholdLabel: '6 – 9 dec', dataSource: 'solana_rpc',
    evalFn: (t) => {
      if (t.onChain?.decimals == null) return { score: 50, valueLabel: 'N/D', status: 'UNAVAILABLE', explanation: 'Letto tramite Solana RPC getAccountInfo.' };
      const d = t.onChain.decimals;
      const ok = d >= 5 && d <= 9;
      return { score: ok ? 95 : 55, valueLabel: `${d}`, explanation: 'Decimali standard per calcolo precisione swap.' };
    },
  },
  {
    id: 'SEC-05', name: 'Esclusione Indirizzi Stabili/Core', group: 'contract_security', weight: 1.0,
    metric: 'not_stablecoin', formula: 'esclude USDC/USDT/WSOL', thresholdLabel: 'Memecoin/Alt', dataSource: 'dexscreener',
    evalFn: (t) => {
      const core = ['USDC', 'USDT', 'SOL', 'WSOL', 'PYUSD', 'EURC'].includes(t.symbol.toUpperCase());
      return { score: core ? 0 : 95, valueLabel: core ? 'Core Asset' : 'Target Valido', explanation: core ? 'Escluso dallo scanner memecoin.' : 'Asset idoneo per strategia memecoin.' };
    },
  },
  {
    id: 'SEC-06', name: 'Coerenza Indirizzo Pair', group: 'contract_security', weight: 1.1,
    metric: 'pairAddress_valid', formula: 'base58 valid pair', thresholdLabel: 'Valido', dataSource: 'dexscreener',
    evalFn: (t) => {
      const ok = t.pairAddress.length >= 30;
      return { score: ok ? 95 : 0, valueLabel: ok ? 'Pair OK' : 'INVALIDO', explanation: 'Pool verificata su DexScreener.' };
    },
  },
  {
    id: 'SEC-07', name: 'Verifica Supply Non Zero', group: 'contract_security', weight: 1.0,
    metric: 'supply > 0', formula: 'supply on-chain positiva', thresholdLabel: '> 0', dataSource: 'solana_rpc',
    evalFn: (t) => {
      if (t.onChain?.supply == null) return { score: 50, valueLabel: 'N/D', status: 'UNAVAILABLE', explanation: 'Atteso dato RPC mint supply.' };
      return { score: t.onChain.supply > 0 ? 95 : 0, valueLabel: t.onChain.supply > 1e9 ? `${(t.onChain.supply / 1e9).toFixed(2)}B` : `${Math.round(t.onChain.supply).toLocaleString('en-US')}`, explanation: 'Conferma esistenza della fornitura circolante.' };
    },
  },
  {
    id: 'SEC-08', name: 'Integrità Fonte Dati', group: 'contract_security', weight: 1.2,
    metric: 'dataOrigin', formula: 'live vs fallback', thresholdLabel: 'API Live', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: t.dataOrigin === 'live_dexscreener' ? 98 : 40, valueLabel: t.dataOrigin === 'live_dexscreener' ? 'Live' : 'Cache', status: t.dataOrigin === 'live_dexscreener' ? 'PASS' : 'WARN', explanation: t.dataOrigin === 'live_dexscreener' ? 'Dati ricevuti in tempo reale da DexScreener.' : 'Modalità fallback: acquisto live disabilitato.' }),
  },

  // ===================== 9. SOCIAL INTELLIGENCE (8) =====================
  {
    id: 'SOC-01', name: 'Presenza Sito Web Ufficiale', group: 'social', weight: 1.0,
    metric: 'hasWebsite', formula: 'URL nei metadata DEX', thresholdLabel: 'Presente', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: t.hasWebsite ? 90 : 35, valueLabel: t.hasWebsite ? 'Presente' : 'Assente', explanation: 'Sito web dichiarato nel profilo DexScreener.' }),
  },
  {
    id: 'SOC-02', name: 'Presenza Canale X / Twitter', group: 'social', weight: 1.2,
    metric: 'hasTwitter', formula: 'Link X nei metadata', thresholdLabel: 'Presente', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: t.hasTwitter ? 92 : 30, valueLabel: t.hasTwitter ? 'Presente' : 'Assente', explanation: 'Visibilità pubblica e narrativa verificabile.' }),
  },
  {
    id: 'SOC-03', name: 'Presenza Gruppo Telegram', group: 'social', weight: 1.0,
    metric: 'hasTelegram', formula: 'Link TG nei metadata', thresholdLabel: 'Presente', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: t.hasTelegram ? 88 : 35, valueLabel: t.hasTelegram ? 'Presente' : 'Assente', explanation: 'Canale comunitario attivo per aggiornamenti.' }),
  },
  {
    id: 'SOC-04', name: 'Completezza Profilo Social', group: 'social', weight: 1.1,
    metric: 'socialCount', formula: '(web+x+tg)/3', thresholdLabel: '≥ 2/3', dataSource: 'derived',
    evalFn: (t) => {
      const c = [t.hasWebsite, t.hasTwitter, t.hasTelegram].filter(Boolean).length;
      return { score: c === 3 ? 100 : c === 2 ? 78 : c === 1 ? 48 : 20, valueLabel: `${c}/3 canali`, explanation: 'Più canali aumentano la trasparenza, senza garantire sicurezza.' };
    },
  },
  {
    id: 'SOC-05', name: 'Immagine Brand Presente', group: 'social', weight: 0.6,
    metric: 'imageUrl', formula: 'bool(imageUrl)', thresholdLabel: 'Presente', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: t.imageUrl ? 85 : 40, valueLabel: t.imageUrl ? 'Si' : 'No', explanation: 'Asset grafico configurato sul profilo token.' }),
  },
  {
    id: 'SOC-06', name: 'Segnale Boost DexScreener', group: 'social', weight: 0.8,
    metric: 'boostAmount', formula: 'moderato ottimo, zero neutro', thresholdLabel: 'Informativo', dataSource: 'dexscreener',
    evalFn: (t) => {
      const score = t.boostAmount > 0 && t.boostAmount <= 500 ? 82 : t.boostAmount > 500 ? 60 : 55;
      return { score, valueLabel: `${t.boostAmount}`, explanation: 'I boost indicano visibilità pagata, non qualità intrinseca.' };
    },
  },
  {
    id: 'SOC-07', name: 'Coerenza Social vs Volume', group: 'social', weight: 0.9,
    metric: 'soc_vol_align', formula: 'volume sostenuto + canali', thresholdLabel: 'Coerente', dataSource: 'derived',
    evalFn: (t) => {
      const c = [t.hasWebsite, t.hasTwitter, t.hasTelegram].filter(Boolean).length;
      const score = c >= 1 && t.volume1h >= 10000 ? 86 : t.volume1h >= 30000 ? 65 : 42;
      return { score, valueLabel: c >= 1 ? 'Allineato' : 'Solo market', explanation: 'Controlla se l’interesse di mercato ha un minimo riscontro social.' };
    },
  },
  {
    id: 'SOC-08', name: 'Maturità Identità Digitale', group: 'social', weight: 0.7,
    metric: 'url_present', formula: 'link explorer/dex valido', thresholdLabel: 'Verificato', dataSource: 'dexscreener',
    evalFn: (t) => ({ score: t.url ? 90 : 40, valueLabel: t.url ? 'Link OK' : 'Mancante', explanation: 'Scheda DexScreener consultabile direttamente.' }),
  },

  // ===================== 10. MARKET MANIPULATION (8) =====================
  {
    id: 'MAN-01', name: 'Indice Wash Trading (Vol/LP)', group: 'manipulation', weight: 1.8,
    metric: 'vol24h/LP', formula: 'allarme se > 25x', thresholdLabel: '≤ 15x', dataSource: 'derived',
    evalFn: (t) => {
      const r = safeDiv(t.volume24h, Math.max(t.liquidityUsd, 1));
      const score = r <= 10 ? 92 : linearScore(32 - r, 0, 22);
      return { score, valueLabel: `${r.toFixed(1)}x`, explanation: r > 18 ? 'Volume sproporzionato alla pool: possibile volume artificiale.' : 'Volume giornaliero credibile rispetto alla liquidità.' };
    },
  },
  {
    id: 'MAN-02', name: 'Simmetria Artificiale Buy/Sell', group: 'manipulation', weight: 1.4,
    metric: '|buys1h-sells1h|', formula: 'troppa perfezione con vol alto', thresholdLabel: 'Organico', dataSource: 'derived',
    evalFn: (t) => {
      const tot = t.buys1h + t.sells1h;
      const diffPct = safeDiv(Math.abs(t.buys1h - t.sells1h), Math.max(tot, 1)) * 100;
      const suspicious = tot > 150 && diffPct < 2 && t.volume1h > 60000;
      return { score: suspicious ? 32 : 84, valueLabel: `Δ${diffPct.toFixed(1)}%`, explanation: suspicious ? 'Scambi sospettosamente bilanciati tipici di volume bot.' : 'Distribuzione buy/sell compatibile con flusso naturale.' };
    },
  },
  {
    id: 'MAN-03', name: 'Filtro Micro-Spam Bot', group: 'manipulation', weight: 1.3,
    metric: 'vol1h/tx1h >= 20', formula: 'rileva spam da $1-$10', thresholdLabel: '≥ $25/tx', dataSource: 'derived',
    evalFn: (t) => {
      const avg = safeDiv(t.volume1h, Math.max(t.buys1h + t.sells1h, 1));
      return { score: linearScore(avg, 12, 95), valueLabel: `$${avg.toFixed(0)}/tx`, explanation: avg < 25 ? 'Alta incidenza di micro-transazioni bot.' : 'Dimensione media ordini realistica.' };
    },
  },
  {
    id: 'MAN-04', name: 'Spike Isolato 5m vs 6h', group: 'manipulation', weight: 1.4,
    metric: 'vol5m/max(vol6h/72,1)', formula: 'allarme > 20x improvviso', thresholdLabel: '≤ 12x', dataSource: 'derived',
    evalFn: (t) => {
      const base = Math.max(t.volume6h / 72, 100);
      const ratio = t.volume5m / base;
      const score = ratio <= 6 ? 90 : ratio <= 12 ? 72 : linearScore(28 - ratio, 0, 16);
      return { score, valueLabel: `${ratio.toFixed(1)}x`, explanation: 'Evita di entrare su candele manipolate isolate.' };
    },
  },
  {
    id: 'MAN-05', name: 'Sospetto Pump & Dump 5m/1h', group: 'manipulation', weight: 1.5,
    metric: 'reversal_pattern', formula: 'Δ1h > +60% & Δ5m < -12%', thresholdLabel: 'Assente', dataSource: 'derived',
    evalFn: (t) => {
      const pnd = t.priceChange1h > 60 && t.priceChange5m < -12;
      return { score: pnd ? 12 : 88, valueLabel: pnd ? 'RILEVATO' : 'Assente', explanation: pnd ? 'Possibile distribuzione dopo spike improvviso.' : 'Nessun pattern classico pump-and-dump in atto.' };
    },
  },
  {
    id: 'MAN-06', name: 'Rapporto Prezzo/Volume Divergence', group: 'manipulation', weight: 1.1,
    metric: 'price_vol_div', formula: 'crescita prezzo coerente', thresholdLabel: 'Normale', dataSource: 'derived',
    evalFn: (t) => {
      const div = t.priceChange1h > 80 && t.volume1h < 15000;
      return { score: div ? 18 : 85, valueLabel: div ? 'Divergente' : 'Coerente', explanation: div ? 'Prezzo spinto su con pochissimo volume: fragile.' : 'Prezzo supportato da scambi effettivi.' };
    },
  },
  {
    id: 'MAN-07', name: 'Indice Coerenza Liquidità', group: 'manipulation', weight: 1.0,
    metric: 'LP_ratio_health', formula: 'LP/FDV tra 5% e 80%', thresholdLabel: '5% – 80%', dataSource: 'derived',
    evalFn: (t) => {
      const pct = safeDiv(t.liquidityUsd, Math.max(t.fdvUsd, 1)) * 100;
      const score = pct >= 5 && pct <= 80 ? 90 : 35;
      return { score, valueLabel: `${pct.toFixed(1)}%`, explanation: 'Rileva anomalie di valutazione artificiosa.' };
    },
  },
  {
    id: 'MAN-08', name: 'Verifica Attività Notturna Anomala', group: 'manipulation', weight: 0.9,
    metric: 'vol5m_floor', formula: 'evita zero-activity alternata', thresholdLabel: 'Continua', dataSource: 'derived',
    evalFn: (t) => {
      const ok = t.volume5m > 250 && t.buys5m + t.sells5m >= 4;
      return { score: ok ? 88 : 38, valueLabel: `${t.buys5m + t.sells5m} tx/5m`, explanation: 'Rileva pool dormienti o riattivate artificialmente.' };
    },
  },

  // ===================== 11. RISK MANAGEMENT (8) =====================
  {
    id: 'RSK-01', name: 'Età Minima Coppia', group: 'risk_management', weight: 1.6,
    metric: 'ageMinutes', formula: 'evita sniper trap < 15 min', thresholdLabel: '≥ 20 min', dataSource: 'dexscreener',
    evalFn: (t) => {
      const m = t.ageMinutes;
      const score = m < 10 ? 15 : m < 25 ? 55 : m <= 10080 ? 90 : 72;
      return { score, valueLabel: m < 60 ? `${Math.round(m)}m` : m < 1440 ? `${(m / 60).toFixed(1)}h` : `${(m / 1440).toFixed(1)}g`, explanation: m < 15 ? 'Token appena lanciato: altissimo rischio sniper/rug.' : 'Anzianità sufficiente per filtro base.' };
    },
  },
  {
    id: 'RSK-02', name: 'Compatibilità Stop Loss -15%', group: 'risk_management', weight: 1.4,
    metric: 'stop_clearance', formula: '|Δ5m| < 12%', thresholdLabel: '≤ 12%', dataSource: 'derived',
    evalFn: (t) => {
      const v = Math.abs(t.priceChange5m);
      return { score: linearScore(25 - v, 0, 20), valueLabel: `${v.toFixed(1)}% / 5m`, explanation: 'Evita token che oscillano oltre lo stop loss in una sola candela.' };
    },
  },
  {
    id: 'RSK-03', name: 'Rischio Drawdown Pool', group: 'risk_management', weight: 1.5,
    metric: 'LP_tier', formula: 'classificazione resilienza LP', thresholdLabel: '≥ $20k', dataSource: 'derived',
    evalFn: (t) => ({ score: linearScore(t.liquidityUsd, 10000, 100000), valueLabel: `$${(t.liquidityUsd / 1000).toFixed(1)}k`, explanation: 'Dimensiona la probabilità di uscita pulita in caso di stress.' }),
  },
  {
    id: 'RSK-04', name: 'Limitatore FOMO Estremo', group: 'risk_management', weight: 1.5,
    metric: 'priceChange24h', formula: 'penalizza rally > +400%', thresholdLabel: '≤ +350%', dataSource: 'dexscreener',
    evalFn: (t) => {
      const c = t.priceChange24h;
      const score = c <= 250 ? 90 : linearScore(800 - c, 0, 550);
      return { score, valueLabel: `${c >= 0 ? '+' : ''}${c.toFixed(0)}%`, explanation: 'Evita di comprare il top tardivo di un trend virale.' };
    },
  },
  {
    id: 'RSK-05', name: 'Soglia Costi vs Expected Move', group: 'risk_management', weight: 1.3,
    metric: 'fees_drag', formula: 'costi < 15% di TP1 (+25%)', thresholdLabel: '≤ 3.5%', dataSource: 'risk_engine',
    evalFn: (t) => {
      const drag = (t.jupiter?.roundTripLossPct ?? 1.8) + 0.6;
      return { score: linearScore(6 - drag, 0, 4.5), valueLabel: `${drag.toFixed(2)}%`, explanation: 'Garantisce aspettativa positiva dopo commissioni e slippage.' };
    },
  },
  {
    id: 'RSK-06', name: 'Indice Liquidazione Immediata', group: 'risk_management', weight: 1.2,
    metric: 'liq_score', formula: 'sells5m presenti e stabili', thresholdLabel: 'Attiva', dataSource: 'derived',
    evalFn: (t) => ({ score: linearScore(t.sells5m, 0, 18), valueLabel: `${t.sells5m} sell/5m`, explanation: 'Conferma controparte reale per chiudere la posizione.' }),
  },
  {
    id: 'RSK-07', name: 'Profilo Volatilità Multi-TF', group: 'risk_management', weight: 1.1,
    metric: 'vol_spread', formula: 'coerenza Δ5m/Δ1h/Δ6h', thresholdLabel: 'Bilanciata', dataSource: 'derived',
    evalFn: (t) => {
      const spread = Math.abs(t.priceChange5m) + Math.abs(t.priceChange1h) * 0.25;
      return { score: linearScore(65 - spread, 0, 50), valueLabel: `${spread.toFixed(1)}`, explanation: 'Pesi di rischio sulla dispersione del movimento.' };
    },
  },
  {
    id: 'RSK-08', name: 'Cap Esposizione Singola €5', group: 'risk_management', weight: 1.4,
    metric: 'max_size_eur', formula: 'cap fisso indipendente dal modello', thresholdLabel: '≤ €5.00', dataSource: 'risk_engine',
    evalFn: () => ({ score: 100, valueLabel: '€5.00 cap', explanation: 'Nessun modello AI può superare il limite massimo di rischio.' }),
  },

  // ===================== 12. EXECUTION INTELLIGENCE (8) =====================
  {
    id: 'EXE-01', name: 'Disponibilità Route Acquisto Jupiter', group: 'execution', weight: 2.0,
    metric: 'buyRouteAvailable', formula: 'SOL -> Token via Jupiter', thresholdLabel: 'Route attiva', dataSource: 'jupiter',
    evalFn: (t) => {
      if (t.jupiter?.buyRouteAvailable == null) return { score: 50, valueLabel: 'Da verificare', status: 'UNAVAILABLE', explanation: 'Quote Jupiter non ancora interrogata.' };
      return { score: t.jupiter.buyRouteAvailable ? 96 : 0, valueLabel: t.jupiter.buyRouteAvailable ? 'Attiva' : 'Assente', status: t.jupiter.buyRouteAvailable ? 'PASS' : 'FAIL', explanation: t.jupiter.buyRouteAvailable ? 'Percorso ottimale trovato su aggregatore Jupiter.' : 'Impossibile instradare ordine buy via Jupiter.' };
    },
  },
  {
    id: 'EXE-02', name: 'Disponibilità Route Vendita Jupiter', group: 'execution', weight: 2.2,
    metric: 'sellRouteAvailable', formula: 'Token -> SOL via Jupiter', thresholdLabel: 'Route attiva', dataSource: 'jupiter',
    evalFn: (t) => {
      if (t.jupiter?.sellRouteAvailable == null) return { score: 50, valueLabel: 'Da verificare', status: 'UNAVAILABLE', explanation: 'Quote Jupiter sell non ancora interrogata.' };
      return { score: t.jupiter.sellRouteAvailable ? 96 : 0, valueLabel: t.jupiter.sellRouteAvailable ? 'Attiva' : 'Assente', status: t.jupiter.sellRouteAvailable ? 'PASS' : 'FAIL', explanation: t.jupiter.sellRouteAvailable ? 'Uscita eseguibile via aggregatore Jupiter.' : 'Attenzione: nessuna route sell disponibile.' };
    },
  },
  {
    id: 'EXE-03', name: 'Price Impact Acquisto', group: 'execution', weight: 1.8,
    metric: 'buyPriceImpactPct', formula: 'linear(3 - impact, 0, 2.9)', thresholdLabel: '≤ 1.5%', dataSource: 'jupiter',
    evalFn: (t) => {
      const imp = t.jupiter?.buyPriceImpactPct ?? Math.min(5.5 / Math.max(t.liquidityUsd, 1) * 100 * 2.5, 5);
      return { score: linearScore(3 - imp, 0, 2.95), valueLabel: `${imp.toFixed(3)}%`, explanation: 'Stima impatto prezzo su ordine di €5.' };
    },
  },
  {
    id: 'EXE-04', name: 'Price Impact Vendita', group: 'execution', weight: 1.8,
    metric: 'sellPriceImpactPct', formula: 'linear(3 - impact, 0, 2.9)', thresholdLabel: '≤ 1.5%', dataSource: 'jupiter',
    evalFn: (t) => {
      const imp = t.jupiter?.sellPriceImpactPct ?? Math.min(5.5 / Math.max(t.liquidityUsd, 1) * 100 * 2.8, 5);
      return { score: linearScore(3 - imp, 0, 2.95), valueLabel: `${imp.toFixed(3)}%`, explanation: 'Stima impatto prezzo alla chiusura posizione.' };
    },
  },
  {
    id: 'EXE-05', name: 'Efficienza Hop Routing', group: 'execution', weight: 1.0,
    metric: 'routeHops', formula: '1-2 hop ottimali', thresholdLabel: '≤ 3 hop', dataSource: 'jupiter',
    evalFn: (t) => {
      if (t.jupiter?.routeHops == null) return { score: 65, valueLabel: 'Stima ~1-2', explanation: 'Numero di pool attraversate nello swap.' };
      const h = t.jupiter.routeHops;
      return { score: h <= 1 ? 98 : h === 2 ? 88 : h === 3 ? 65 : 35, valueLabel: `${h} hop`, explanation: 'Meno passaggi riducono slippage e rischio fallimento.' };
    },
  },
  {
    id: 'EXE-06', name: 'Tolleranza Slippage vs Volatilità', group: 'execution', weight: 1.2,
    metric: 'slippage_fit', formula: 'compatibile con max 150 bps', thresholdLabel: '≤ 1.5%', dataSource: 'risk_engine',
    evalFn: (t) => {
      const req = Math.min(Math.abs(t.priceChange5m) * 0.12 + 0.4, 5);
      return { score: linearScore(2.8 - req, 0, 2.3), valueLabel: `~${req.toFixed(2)}%`, explanation: 'Valuta probabilità di swap revert per slippage stretto.' };
    },
  },
  {
    id: 'EXE-07', name: 'Efficienza Fee Solana', group: 'execution', weight: 0.9,
    metric: 'gas_drag', formula: '0.000105 SOL vs ordine', thresholdLabel: '< 0.5%', dataSource: 'risk_engine',
    evalFn: () => ({ score: 94, valueLabel: '~0.3%', explanation: 'La rete Solana consente esecuzioni economiche rispetto a ordini da €5.' }),
  },
  {
    id: 'EXE-08', name: 'Controllo Conferma On-Chain', group: 'execution', weight: 1.5,
    metric: 'tx_confirm_rule', formula: 'conferma obbligatoria getSignatureStatuses', thresholdLabel: 'Attivo', dataSource: 'risk_engine',
    evalFn: () => ({ score: 100, valueLabel: 'Obbligatorio', explanation: 'Nessuno swap live è registrato come riuscito senza conferma blockchain.' }),
  },
  {
    id: 'EXE-09', name: 'Coerenza Spread Acquisto / Vendita', group: 'execution', weight: 1.3,
    metric: 'impact_asymmetry', formula: '|sellImpact - buyImpact|', thresholdLabel: '≤ 1.0%', dataSource: 'jupiter',
    evalFn: (t) => {
      if (t.jupiter?.buyPriceImpactPct == null || t.jupiter?.sellPriceImpactPct == null) {
        return { score: 50, valueLabel: 'N/D', status: 'UNAVAILABLE', explanation: 'Richiede entrambe le quote Jupiter buy e sell.' };
      }
      const diff = Math.abs(t.jupiter.sellPriceImpactPct - t.jupiter.buyPriceImpactPct);
      return { score: linearScore(2.2 - diff, 0, 2.0), valueLabel: `Δ${diff.toFixed(2)}%`, explanation: diff <= 1 ? 'Simmetria di liquidità coerente tra ingresso e uscita.' : 'Asimmetria elevata in uscita: possibile tassa di vendita nascosta.' };
    },
  },
];

export const TOTAL_ANALYZER_COUNT = ANALYZER_SPECS.length;

export function runAllAnalyzers(token: TokenCandidate): {
  analyzers: AnalyzerResult[];
  groupSummaries: AnalyzerGroupSummary[];
  safetyScore: number;
  opportunityScore: number;
  compositeScore: number;
  criticalRisks: string[];
  buyReasons: string[];
} {
  const analyzers: AnalyzerResult[] = ANALYZER_SPECS.map((spec, idx) => {
    const out = spec.evalFn(token);
    const status = out.status ?? statusFromScore(out.score);
    return {
      id: spec.id,
      index: idx + 1,
      name: spec.name,
      group: spec.group,
      groupLabel: GROUP_LABEL_MAP[spec.group],
      weight: spec.weight,
      metric: spec.metric,
      formula: spec.formula,
      valueLabel: out.valueLabel,
      thresholdLabel: spec.thresholdLabel,
      score: clampScore(out.score),
      status,
      explanation: out.explanation,
      dataSource: spec.dataSource,
    };
  });

  const groupSummaries: AnalyzerGroupSummary[] = ANALYZER_GROUPS.map((g) => {
    const items = analyzers.filter((a) => a.group === g.id);
    const weightSum = items.reduce((acc, i) => acc + i.weight, 0);
    const weightedScore = weightSum > 0
      ? items.reduce((acc, i) => acc + i.score * i.weight, 0) / weightSum
      : 0;
    const criticalFailed = items.some((i) => i.status === 'FAIL' && i.weight >= 2.2);
    return {
      group: g.id,
      label: g.label,
      count: items.length,
      passCount: items.filter((i) => i.status === 'PASS').length,
      warnCount: items.filter((i) => i.status === 'WARN').length,
      failCount: items.filter((i) => i.status === 'FAIL').length,
      unavailableCount: items.filter((i) => i.status === 'UNAVAILABLE').length,
      averageScore: Math.round(weightedScore),
      criticalFailed,
    };
  });

  const safetyGroups: AnalyzerGroupId[] = ['liquidity', 'rug_pull', 'contract_security', 'holder', 'manipulation', 'risk_management', 'execution'];
  const opportunityGroups: AnalyzerGroupId[] = ['volume', 'momentum', 'price_prediction', 'whale', 'social'];

  const weightedAvg = (groups: AnalyzerGroupId[]) => {
    const subset = analyzers.filter((a) => groups.includes(a.group) && a.status !== 'UNAVAILABLE');
    const wSum = subset.reduce((s, a) => s + a.weight, 0);
    if (wSum === 0) return 50;
    return Math.round(subset.reduce((s, a) => s + a.score * a.weight, 0) / wSum);
  };

  let safetyScore = weightedAvg(safetyGroups);
  const opportunityScore = weightedAvg(opportunityGroups);

  const criticalRisks: string[] = [];
  for (const a of analyzers) {
    if (a.status === 'FAIL' && a.weight >= 2.0) {
      criticalRisks.push(`${a.id} · ${a.name}: ${a.valueLabel}`);
    }
  }

  // Hard penalties for verified critical failures
  if (token.onChain?.mintAuthorityRevoked === false) safetyScore = Math.min(safetyScore, 22);
  if (token.onChain?.freezeAuthorityRevoked === false) safetyScore = Math.min(safetyScore, 25);
  if (token.jupiter?.sellable === false) safetyScore = Math.min(safetyScore, 10);
  if (token.sells1h === 0) safetyScore = Math.min(safetyScore, 28);
  if (token.liquidityUsd < 10000) safetyScore = Math.min(safetyScore, 35);
  if (token.priceChange5m <= -25) safetyScore = Math.min(safetyScore, 30);

  const compositeScore = Math.round(safetyScore * 0.62 + opportunityScore * 0.38);

  const buyReasons = groupSummaries
    .filter((g) => g.averageScore >= 72 && !g.criticalFailed)
    .sort((a, b) => b.averageScore - a.averageScore)
    .slice(0, 4)
    .map((g) => `${g.label} (${g.averageScore}/100)`);

  return {
    analyzers,
    groupSummaries,
    safetyScore: clampScore(safetyScore),
    opportunityScore: clampScore(opportunityScore),
    compositeScore: clampScore(compositeScore),
    criticalRisks,
    buyReasons,
  };
}
