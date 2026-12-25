// server.ts
import "dotenv/config";
import express from "express";
import path2 from "node:path";
import fs2 from "node:fs";
import { GoogleGenAI } from "@google/genai";

// src/engine/analyzers.ts
var ANALYZER_GROUPS = [
  { id: "liquidity", label: "Liquidity Intelligence", description: "Profondit\xE0, rapporto MC/LP, stabilit\xE0 pool e rischio svuotamento." },
  { id: "volume", label: "Volume Intelligence", description: "Accelerazione volume, turnover, consistenza multi-timeframe." },
  { id: "whale", label: "Whale Tracking", description: "Concentrazione top wallet, pressione vendita/acquisto e dimensioni medie." },
  { id: "price_prediction", label: "Price Prediction", description: "Estensione statistica, mean reversion e rapporto rischio/rendimento." },
  { id: "momentum", label: "Momentum Detection", description: "Forza relativa 5m/1h/6h/24h, breakout e velocit\xE0 trend." },
  { id: "holder", label: "Holder Analysis", description: "Distribuzione possessori, densit\xE0 transazioni e adozione organica." },
  { id: "rug_pull", label: "Rug Pull Detection", description: "Segnali honeypot, autorit\xE0 attive, asimmetria buy/sell e anomalie pool." },
  { id: "contract_security", label: "Contract Security", description: "Mint authority, freeze authority, metadata on-chain e standard SPL." },
  { id: "social", label: "Social Intelligence", description: "Presenza verificabile canali social, sito web e segnali comunit\xE0." },
  { id: "manipulation", label: "Market Manipulation", description: "Wash trading, volume artificiale, spike isolati e pattern pump-and-dump." },
  { id: "risk_management", label: "Risk Management", description: "Et\xE0 coppia, volatilit\xE0 estrema, dimensionamento e drawdown tollerabile." },
  { id: "execution", label: "Execution Intelligence", description: "Route Jupiter, vendibilit\xE0 round-trip, slippage stimato e price impact." }
];
function clampScore(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}
function linearScore(val, bad, good) {
  if (good === bad) return val >= good ? 100 : 0;
  return clampScore((val - bad) / (good - bad) * 100);
}
function thresholdScore(val, floor, threshold, ceiling) {
  if (val <= floor) return 0;
  if (val < threshold) return clampScore((val - floor) / Math.max(threshold - floor, 1e-9) * 64);
  if (val >= ceiling) return 100;
  return clampScore(66 + (val - threshold) / Math.max(ceiling - threshold, 1e-9) * 34);
}
function statusFromScore(score, passAt = 65, warnAt = 40) {
  if (score >= passAt) return "PASS";
  if (score >= warnAt) return "WARN";
  return "FAIL";
}
var GROUP_LABEL_MAP = Object.fromEntries(
  ANALYZER_GROUPS.map((g) => [g.id, g.label])
);
var safeDiv = (num, den, fallback = 0) => den > 0 ? num / den : fallback;
var ANALYZER_SPECS = [
  // ===================== 1. LIQUIDITY INTELLIGENCE (9) =====================
  {
    id: "LIQ-01",
    name: "Soglia Liquidit\xE0 Assoluta",
    group: "liquidity",
    weight: 2.2,
    metric: "liquidityUsd",
    formula: "threshold(LP, 3k, 15k, 120k)",
    thresholdLabel: "\u2265 $15.000",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const score = thresholdScore(t.liquidityUsd, 3e3, 15e3, 12e4);
      return { score, valueLabel: `$${Math.round(t.liquidityUsd).toLocaleString("en-US")}`, explanation: t.liquidityUsd >= 15e3 ? "Profondit\xE0 pool sufficiente per ordini contenuti." : "Liquidit\xE0 troppo bassa: alto rischio slippage o svuotamento." };
    }
  },
  {
    id: "LIQ-02",
    name: "Rapporto Liquidit\xE0 / Market Cap",
    group: "liquidity",
    weight: 1.8,
    metric: "LP/MC",
    formula: "LP / max(MC, FDV)",
    thresholdLabel: "\u2265 8%",
    dataSource: "derived",
    evalFn: (t) => {
      const cap = Math.max(t.marketCapUsd, t.fdvUsd, 1);
      const ratio = t.liquidityUsd / cap * 100;
      const score = thresholdScore(ratio, 1.5, 8, 22);
      return { score, valueLabel: `${ratio.toFixed(1)}%`, explanation: ratio >= 8 ? "Copertura liquidit\xE0 equilibrata rispetto alla valutazione." : "Pool sottile rispetto alla capitalizzazione dichiarata." };
    }
  },
  {
    id: "LIQ-03",
    name: "Copertura Ordine Test (\u20AC5)",
    group: "liquidity",
    weight: 1.6,
    metric: "order/LP",
    formula: "5.5 USD / LP",
    thresholdLabel: "< 0.15%",
    dataSource: "derived",
    evalFn: (t) => {
      const pct = safeDiv(5.5, t.liquidityUsd, 100) * 100;
      const score = linearScore(0.5 - pct, 0, 0.48);
      return { score, valueLabel: `${pct.toFixed(4)}%`, explanation: pct < 0.15 ? "Impatto nominale minimo per acquisto di \u20AC5." : "L\u2019ordine incide sensibilmente sulla pool." };
    }
  },
  {
    id: "LIQ-04",
    name: "Stabilit\xE0 Liquidit\xE0 vs Volume 1h",
    group: "liquidity",
    weight: 1.4,
    metric: "vol1h/LP",
    formula: "ottimo 0.3x\u20133.5x",
    thresholdLabel: "0.2x \u2013 5x",
    dataSource: "derived",
    evalFn: (t) => {
      const r = safeDiv(t.volume1h, t.liquidityUsd, 0);
      const score = r < 0.15 ? linearScore(r, 0, 0.35) : r <= 4.5 ? 92 : linearScore(12 - r, 0, 7.5);
      return { score, valueLabel: `${r.toFixed(2)}x`, explanation: r >= 0.2 && r <= 5 ? "Ricambio sano della liquidit\xE0 oraria." : r < 0.2 ? "Attivit\xE0 stagnante nella pool." : "Turnover estremo, possibile volatilit\xE0 anomala." };
    }
  },
  {
    id: "LIQ-05",
    name: "Qualit\xE0 DEX Primario",
    group: "liquidity",
    weight: 1.4,
    metric: "dexId",
    formula: "Raydium / Orca / Meteora / PumpSwap",
    thresholdLabel: "DEX noto",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const d = t.dexId.toLowerCase();
      const score = d.includes("raydium") || d.includes("orca") ? 95 : d.includes("meteora") || d.includes("pumpswap") ? 82 : d.includes("pumpfun") ? 52 : 45;
      return { score, valueLabel: t.dexId, explanation: score >= 80 ? "Pool ospitata su AMM consolidato su Solana." : "Pool su venue emergente: maggiore rischio migrazione." };
    }
  },
  {
    id: "LIQ-06",
    name: "Profondit\xE0 per Transazione 1h",
    group: "liquidity",
    weight: 1.1,
    metric: "LP/tx1h",
    formula: "LP / max(buys1h+sells1h, 1)",
    thresholdLabel: "\u2265 $40/tx",
    dataSource: "derived",
    evalFn: (t) => {
      const tx = t.buys1h + t.sells1h;
      const ratio = safeDiv(t.liquidityUsd, Math.max(tx, 1), 0);
      const score = thresholdScore(ratio, 10, 40, 220);
      return { score, valueLabel: `$${ratio.toFixed(0)}/tx`, explanation: "Valuta la tenuta della pool per singolo scambio." };
    }
  },
  {
    id: "LIQ-07",
    name: "Cuscinetto Volatilit\xE0 5m",
    group: "liquidity",
    weight: 1.2,
    metric: "LP/|\u03945m|",
    formula: "LP / max(|priceChange5m|, 1)",
    thresholdLabel: "\u2265 2000",
    dataSource: "derived",
    evalFn: (t) => {
      const cushion = safeDiv(t.liquidityUsd, Math.max(Math.abs(t.priceChange5m), 1));
      const score = thresholdScore(cushion, 500, 2e3, 12e3);
      return { score, valueLabel: `$${Math.round(cushion).toLocaleString("en-US")}`, explanation: "Rapporto tra riserva LP e ampiezza dell\u2019ultima oscillazione." };
    }
  },
  {
    id: "LIQ-08",
    name: "Presenza FDV Coerente",
    group: "liquidity",
    weight: 1,
    metric: "FDV",
    formula: "10k \u2264 FDV \u2264 50M",
    thresholdLabel: "$20k \u2013 $25M",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const score = t.fdvUsd >= 2e4 && t.fdvUsd <= 15e6 ? 90 : t.fdvUsd < 2e4 ? linearScore(t.fdvUsd, 2e3, 2e4) : linearScore(1e8 - t.fdvUsd, 0, 85e6);
      return { score, valueLabel: `$${Math.round(t.fdvUsd).toLocaleString("en-US")}`, explanation: "Gamma di capitalizzazione adatta a opportunit\xE0 memecoin early-stage." };
    }
  },
  {
    id: "LIQ-09",
    name: "Riserva Uscita d\u2019Emergenza",
    group: "liquidity",
    weight: 1.5,
    metric: "LP_exit_buffer",
    formula: "LP * 0.5 \u2265 ordine * 200",
    thresholdLabel: "Buffer \u2265 200x",
    dataSource: "derived",
    evalFn: (t) => {
      const mult = safeDiv(t.liquidityUsd * 0.5, 5.5);
      const score = linearScore(mult, 200, 5e3);
      return { score, valueLabel: `${Math.round(mult)}x`, explanation: "Capacit\xE0 della pool di assorbire vendite multiple in uscita." };
    }
  },
  // ===================== 2. VOLUME INTELLIGENCE (9) =====================
  {
    id: "VOL-01",
    name: "Volume 5m Assoluto",
    group: "volume",
    weight: 1.6,
    metric: "volume5m",
    formula: "threshold(vol5m, 200, 2k, 25k)",
    thresholdLabel: "\u2265 $2.000",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: thresholdScore(t.volume5m, 200, 2e3, 25e3), valueLabel: `$${Math.round(t.volume5m).toLocaleString("en-US")}`, explanation: "Misura la domanda immediata negli ultimi 5 minuti." })
  },
  {
    id: "VOL-02",
    name: "Volume 1h Assoluto",
    group: "volume",
    weight: 1.8,
    metric: "volume1h",
    formula: "threshold(vol1h, 2k, 15k, 180k)",
    thresholdLabel: "\u2265 $15.000",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: thresholdScore(t.volume1h, 2e3, 15e3, 18e4), valueLabel: `$${Math.round(t.volume1h).toLocaleString("en-US")}`, explanation: "Verifica interesse sostenuto nell\u2019ultima ora." })
  },
  {
    id: "VOL-03",
    name: "Accelerazione 5m vs Media 1h",
    group: "volume",
    weight: 2,
    metric: "(vol5m*12)/vol1h",
    formula: "ratio accelerazione",
    thresholdLabel: "\u2265 1.0x",
    dataSource: "derived",
    evalFn: (t) => {
      const ratio = safeDiv(t.volume5m * 12, t.volume1h, 0);
      const score = ratio <= 4 ? thresholdScore(ratio, 0.2, 1, 2.4) : linearScore(9 - ratio, 0, 5);
      return { score, valueLabel: `${ratio.toFixed(2)}x`, explanation: ratio >= 1 ? "Accelerazione attiva dei flussi recenti." : "Ritmo degli scambi in rallentamento rispetto all\u2019ora." };
    }
  },
  {
    id: "VOL-04",
    name: "Accelerazione 1h vs Media 6h",
    group: "volume",
    weight: 1.4,
    metric: "(vol1h*6)/vol6h",
    formula: "ratio trend medio",
    thresholdLabel: "\u2265 0.9x",
    dataSource: "derived",
    evalFn: (t) => {
      const ratio = safeDiv(t.volume1h * 6, Math.max(t.volume6h, t.volume1h), 1);
      return { score: linearScore(ratio, 0.4, 2.2), valueLabel: `${ratio.toFixed(2)}x`, explanation: "Confronta la trazione oraria con le ultime 6 ore." };
    }
  },
  {
    id: "VOL-05",
    name: "Volume 24h Totale",
    group: "volume",
    weight: 1.2,
    metric: "volume24h",
    formula: "linear(vol24h, 15k, 1M)",
    thresholdLabel: "\u2265 $40.000",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: linearScore(t.volume24h, 1e4, 8e5), valueLabel: `$${Math.round(t.volume24h).toLocaleString("en-US")}`, explanation: "Volume giornaliero complessivo della coppia." })
  },
  {
    id: "VOL-06",
    name: "Dimensione Media Scambio 1h",
    group: "volume",
    weight: 1.2,
    metric: "vol1h/tx1h",
    formula: "ottimo $60\u2013$1.500",
    thresholdLabel: "$50 \u2013 $2.000",
    dataSource: "derived",
    evalFn: (t) => {
      const avg = safeDiv(t.volume1h, Math.max(t.buys1h + t.sells1h, 1));
      const score = avg >= 50 && avg <= 1800 ? 88 : avg < 50 ? linearScore(avg, 5, 50) : linearScore(6e3 - avg, 0, 4200);
      return { score, valueLabel: `$${avg.toFixed(0)}`, explanation: "Scambi troppo minuscoli suggeriscono bot spam; troppo grandi rischio balene." };
    }
  },
  {
    id: "VOL-07",
    name: "Continuit\xE0 Volumi Multi-Window",
    group: "volume",
    weight: 1.3,
    metric: "vol_presence",
    formula: "attivo su 5m, 1h, 6h, 24h",
    thresholdLabel: "\u2265 3 finestre",
    dataSource: "derived",
    evalFn: (t) => {
      const active = [t.volume5m > 0, t.volume1h > 0, t.volume6h > 0, t.volume24h > 0].filter(Boolean).length;
      return { score: active * 25, valueLabel: `${active}/4 finestre`, explanation: "Verifica assenza di pause improvvise negli scambi." };
    }
  },
  {
    id: "VOL-08",
    name: "Rapporto Volume 1h / FDV",
    group: "volume",
    weight: 1.1,
    metric: "vol1h/FDV",
    formula: "ottimo 2%\u201345%",
    thresholdLabel: "\u2265 2%",
    dataSource: "derived",
    evalFn: (t) => {
      const pct = safeDiv(t.volume1h, Math.max(t.fdvUsd, 1)) * 100;
      const score = pct <= 50 ? linearScore(pct, 0.5, 22) : linearScore(130 - pct, 0, 80);
      return { score, valueLabel: `${pct.toFixed(1)}%`, explanation: "Misura il turnover speculativo rispetto alla valutazione." };
    }
  },
  {
    id: "VOL-09",
    name: "Efficienza Volume/Prezzo 1h",
    group: "volume",
    weight: 1.3,
    metric: "vol1h vs \u03941h",
    formula: "crescita sostenuta da volume",
    thresholdLabel: "Sostenuto",
    dataSource: "derived",
    evalFn: (t) => {
      const eff = t.priceChange1h > 0 ? safeDiv(t.volume1h, t.priceChange1h * 500 + 1) : 0.6;
      const score = t.priceChange1h >= 0 ? linearScore(eff, 0.4, 3) : linearScore(30 + t.priceChange1h, 0, 30);
      return { score, valueLabel: `${eff.toFixed(2)} idx`, explanation: "Rialzi senza volume sono deboli e facilmente invertiti." };
    }
  },
  // ===================== 3. WHALE TRACKING (8) =====================
  {
    id: "WHL-01",
    name: "Concentrazione Top 1 Holder",
    group: "whale",
    weight: 2.2,
    metric: "top1HolderPct",
    formula: "linear(25 - top1, 0, 20)",
    thresholdLabel: "\u2264 8%",
    dataSource: "solana_rpc",
    evalFn: (t) => {
      if (t.onChain?.top1HolderPct == null) {
        return { score: 50, valueLabel: "N/D", status: "UNAVAILABLE", explanation: "Dato on-chain top holder non disponibile da RPC in questo ciclo." };
      }
      const p = t.onChain.top1HolderPct;
      return { score: linearScore(25 - p, 0, 21), valueLabel: `${p.toFixed(1)}%`, explanation: p <= 8 ? "Singolo wallet principale sotto soglia di pericolo." : "Elevata concentrazione in un singolo indirizzo." };
    }
  },
  {
    id: "WHL-02",
    name: "Concentrazione Top 10 Holder",
    group: "whale",
    weight: 2,
    metric: "top10HoldersPct",
    formula: "linear(65 - top10, 0, 45)",
    thresholdLabel: "\u2264 35%",
    dataSource: "solana_rpc",
    evalFn: (t) => {
      if (t.onChain?.top10HoldersPct == null) {
        return { score: 50, valueLabel: "N/D", status: "UNAVAILABLE", explanation: "Richiede verifica RPC getTokenLargestAccounts." };
      }
      const p = t.onChain.top10HoldersPct;
      return { score: linearScore(65 - p, 0, 40), valueLabel: `${p.toFixed(1)}%`, explanation: p <= 35 ? "Distribuzione accettabile tra i primi 10 indirizzi." : "Rischio dump coordinato dei top holder." };
    }
  },
  {
    id: "WHL-03",
    name: "Pressione Acquisto Netta 5m",
    group: "whale",
    weight: 1.5,
    metric: "(buys5m-sells5m)/tot",
    formula: "net buy ratio",
    thresholdLabel: "\u2265 +5%",
    dataSource: "derived",
    evalFn: (t) => {
      const tot = t.buys5m + t.sells5m;
      const net = safeDiv(t.buys5m - t.sells5m, Math.max(tot, 1)) * 100;
      return { score: linearScore(net, -40, 45), valueLabel: `${net >= 0 ? "+" : ""}${net.toFixed(0)}%`, explanation: "Bilancio immediato tra compratori e venditori." };
    }
  },
  {
    id: "WHL-04",
    name: "Pressione Acquisto Netta 1h",
    group: "whale",
    weight: 1.4,
    metric: "(buys1h-sells1h)/tot",
    formula: "net buy ratio 1h",
    thresholdLabel: "\u2265 0%",
    dataSource: "derived",
    evalFn: (t) => {
      const tot = t.buys1h + t.sells1h;
      const net = safeDiv(t.buys1h - t.sells1h, Math.max(tot, 1)) * 100;
      return { score: linearScore(net, -35, 35), valueLabel: `${net >= 0 ? "+" : ""}${net.toFixed(0)}%`, explanation: "Accumulazione o distribuzione nell\u2019ultima ora." };
    }
  },
  {
    id: "WHL-05",
    name: "Rilevamento Spike Distribuzione",
    group: "whale",
    weight: 1.5,
    metric: "sells5m/buys5m",
    formula: "assenza sell wall",
    thresholdLabel: "\u2264 1.3x",
    dataSource: "derived",
    evalFn: (t) => {
      const r = safeDiv(t.sells5m, Math.max(t.buys5m, 1), 0);
      return { score: linearScore(2.6 - r, 0, 1.9), valueLabel: `${r.toFixed(2)}x`, explanation: r <= 1.3 ? "Nessuna scarica anomala rispetto agli acquisti." : "Vendite rapide superiori alla domanda." };
    }
  },
  {
    id: "WHL-06",
    name: "Sospetto Ordine Balena Singolo",
    group: "whale",
    weight: 1.2,
    metric: "vol5m/tx5m",
    formula: "media ticket 5m",
    thresholdLabel: "\u2264 $2.500/tx",
    dataSource: "derived",
    evalFn: (t) => {
      const avg = safeDiv(t.volume5m, Math.max(t.buys5m + t.sells5m, 1));
      return { score: linearScore(4e3 - avg, 0, 3500), valueLabel: `$${avg.toFixed(0)}`, explanation: "Se il ticket medio \xE8 molto alto, pochi wallet guidano il prezzo." };
    }
  },
  {
    id: "WHL-07",
    name: "Coerenza Flussi 1h vs 24h",
    group: "whale",
    weight: 1,
    metric: "buyRatioDelta",
    formula: "buyRatio1h - buyRatio24h",
    thresholdLabel: "\u2265 -10%",
    dataSource: "derived",
    evalFn: (t) => {
      const b1 = safeDiv(t.buys1h, Math.max(t.buys1h + t.sells1h, 1));
      const b24 = safeDiv(t.buys24h, Math.max(t.buys24h + t.sells24h, 1));
      const delta = (b1 - b24) * 100;
      return { score: linearScore(delta, -25, 20), valueLabel: `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}pp`, explanation: "Verifica se i compratori restano attivi rispetto al giorno." };
    }
  },
  {
    id: "WHL-08",
    name: "Rapporto Impatto Ordine Grande",
    group: "whale",
    weight: 1.1,
    metric: "(vol1h/tx1h)/LP",
    formula: "ticket medio / LP",
    thresholdLabel: "< 1.5%",
    dataSource: "derived",
    evalFn: (t) => {
      const avg = safeDiv(t.volume1h, Math.max(t.buys1h + t.sells1h, 1));
      const pct = safeDiv(avg, t.liquidityUsd, 100) * 100;
      return { score: linearScore(3 - pct, 0, 2.8), valueLabel: `${pct.toFixed(2)}%`, explanation: "Valuta quanto una singola balena pu\xF2 spostare il prezzo." };
    }
  },
  // ===================== 4. PRICE PREDICTION (8) =====================
  {
    id: "PRC-01",
    name: "Filtro Anti-Estensione 1h",
    group: "price_prediction",
    weight: 1.6,
    metric: "priceChange1h",
    formula: "evita pump verticali > +180%",
    thresholdLabel: "-5% \u2013 +120%",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const c = t.priceChange1h;
      const score = c >= 0 && c <= 95 ? 88 : c > 95 ? linearScore(260 - c, 0, 165) : linearScore(40 + c, 0, 40);
      return { score, valueLabel: `${c >= 0 ? "+" : ""}${c.toFixed(1)}%`, explanation: c > 150 ? "Prezzo fortemente esteso: rischio ritracciamento immediato." : "Movimento orario gestibile per ingresso controllato." };
    }
  },
  {
    id: "PRC-02",
    name: "Filtro Anti-Crollo 24h",
    group: "price_prediction",
    weight: 1.3,
    metric: "priceChange24h",
    formula: "evita knife-catching",
    thresholdLabel: "> -35%",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: linearScore(t.priceChange24h, -55, 65), valueLabel: `${t.priceChange24h >= 0 ? "+" : ""}${t.priceChange24h.toFixed(1)}%`, explanation: "Scarta token in distribuzione prolungata." })
  },
  {
    id: "PRC-03",
    name: "Convergenza Trend 5m/1h",
    group: "price_prediction",
    weight: 1.5,
    metric: "sign(\u03945m, \u03941h)",
    formula: "allineamento rialzista moderato",
    thresholdLabel: "Positivi",
    dataSource: "derived",
    evalFn: (t) => {
      const both = t.priceChange5m >= 0 && t.priceChange1h >= 0;
      const score = both && t.priceChange5m < 45 ? 90 : both ? 65 : t.priceChange5m > 0 ? 58 : 28;
      return { score, valueLabel: `${t.priceChange5m.toFixed(1)}% / ${t.priceChange1h.toFixed(1)}%`, explanation: both ? "Struttura di breve e medio periodo allineata." : "Divergenza tra timeframe 5m e 1h." };
    }
  },
  {
    id: "PRC-04",
    name: "Score Pullback Controllato",
    group: "price_prediction",
    weight: 1.1,
    metric: "pullback_quality",
    formula: "\u03941h > 0 & \u03945m in range -8%..+18%",
    thresholdLabel: "Range ideale",
    dataSource: "derived",
    evalFn: (t) => {
      const ideal = t.priceChange1h > 5 && t.priceChange5m >= -8 && t.priceChange5m <= 18;
      const score = ideal ? 92 : t.priceChange5m < -15 ? 25 : 58;
      return { score, valueLabel: `5m ${t.priceChange5m.toFixed(1)}%`, explanation: "Favorisce ingressi su consolidamento anzich\xE9 picchi verticali." };
    }
  },
  {
    id: "PRC-05",
    name: "Stima Potenziale Upside vs FDV",
    group: "price_prediction",
    weight: 1.2,
    metric: "fdv_room",
    formula: "sweet spot $50k\u2013$2.5M",
    thresholdLabel: "$50k \u2013 $5M",
    dataSource: "derived",
    evalFn: (t) => {
      const score = t.fdvUsd >= 5e4 && t.fdvUsd <= 25e5 ? 92 : t.fdvUsd < 5e4 ? 60 : linearScore(2e7 - t.fdvUsd, 0, 175e5);
      return { score, valueLabel: `$${(t.fdvUsd / 1e3).toFixed(0)}k`, explanation: "Capitalizzazioni contenute offrono maggiore asimmetria se liquide." };
    }
  },
  {
    id: "PRC-06",
    name: "Asimmetria Rischio / Rendimento",
    group: "price_prediction",
    weight: 1.4,
    metric: "R:R_proxy",
    formula: "momentum sostenuto / volatilit\xE0",
    thresholdLabel: "\u2265 1.6x",
    dataSource: "derived",
    evalFn: (t) => {
      const vol = Math.max(Math.abs(t.priceChange5m) * 2, 10);
      const reward = Math.max(t.priceChange1h * 0.6 + 25, 10);
      const rr = reward / vol;
      return { score: linearScore(rr, 0.7, 2.6), valueLabel: `${rr.toFixed(2)}x`, explanation: "Confronta lo slancio atteso con la volatilit\xE0 recente." };
    }
  },
  {
    id: "PRC-07",
    name: "Stabilit\xE0 Curva 6h",
    group: "price_prediction",
    weight: 1,
    metric: "priceChange6h",
    formula: "evita crolli > -30% su 6h",
    thresholdLabel: "-25% \u2013 +250%",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const c = t.priceChange6h;
      const score = c >= -10 && c <= 200 ? 85 : c > 200 ? 55 : linearScore(60 + c, 0, 50);
      return { score, valueLabel: `${c >= 0 ? "+" : ""}${c.toFixed(1)}%`, explanation: "Misura la tenuta del trend su orizzonte 6 ore." };
    }
  },
  {
    id: "PRC-08",
    name: "Volatilit\xE0 Implicita 5m",
    group: "price_prediction",
    weight: 1.1,
    metric: "|\u03945m|",
    formula: "ideale < 25% per evitare stop cacciati",
    thresholdLabel: "\u2264 25%",
    dataSource: "derived",
    evalFn: (t) => {
      const v = Math.abs(t.priceChange5m);
      return { score: linearScore(45 - v, 0, 38), valueLabel: `\xB1${v.toFixed(1)}%`, explanation: "Volatilit\xE0 estrema aumenta il rischio di falsi stop loss." };
    }
  },
  // ===================== 5. MOMENTUM DETECTION (8) =====================
  {
    id: "MOM-01",
    name: "Velocit\xE0 Acquisti 5m",
    group: "momentum",
    weight: 1.5,
    metric: "buys5m",
    formula: "linear(buys5m, 3, 60)",
    thresholdLabel: "\u2265 8 buy/5m",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: linearScore(t.buys5m, 2, 55), valueLabel: `${t.buys5m} buy`, explanation: "Frequenza di nuovi ordini in acquisto." })
  },
  {
    id: "MOM-02",
    name: "Velocit\xE0 Acquisti 1h",
    group: "momentum",
    weight: 1.3,
    metric: "buys1h",
    formula: "linear(buys1h, 20, 400)",
    thresholdLabel: "\u2265 40 buy/1h",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: linearScore(t.buys1h, 15, 350), valueLabel: `${t.buys1h} buy`, explanation: "Continuit\xE0 della domanda oraria." })
  },
  {
    id: "MOM-03",
    name: "Accelerazione Transazioni 5m/1h",
    group: "momentum",
    weight: 1.5,
    metric: "(tx5m*12)/tx1h",
    formula: "accelerazione conteggio tx",
    thresholdLabel: "\u2265 1.0x",
    dataSource: "derived",
    evalFn: (t) => {
      const r = safeDiv((t.buys5m + t.sells5m) * 12, t.buys1h + t.sells1h, 0);
      return { score: linearScore(r, 0.4, 2.3), valueLabel: `${r.toFixed(2)}x`, explanation: "Segnala se l\u2019interesse sta aumentando in questo momento." };
    }
  },
  {
    id: "MOM-04",
    name: "Forza Momentum 5m",
    group: "momentum",
    weight: 1.2,
    metric: "priceChange5m",
    formula: "ottimo +1%..+22%",
    thresholdLabel: "+1% \u2013 +25%",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const c = t.priceChange5m;
      const score = c >= 1 && c <= 22 ? 90 : c > 22 ? linearScore(60 - c, 0, 38) : linearScore(18 + c, 0, 19);
      return { score, valueLabel: `${c >= 0 ? "+" : ""}${c.toFixed(1)}%`, explanation: "Rileva spinta direzionale iniziale." };
    }
  },
  {
    id: "MOM-05",
    name: "Forza Momentum 1h",
    group: "momentum",
    weight: 1.2,
    metric: "priceChange1h",
    formula: "ottimo +5%..+80%",
    thresholdLabel: "\u2265 +3%",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const c = t.priceChange1h;
      const score = c >= 5 && c <= 80 ? 92 : c > 80 ? linearScore(220 - c, 0, 140) : linearScore(25 + c, 0, 30);
      return { score, valueLabel: `${c >= 0 ? "+" : ""}${c.toFixed(1)}%`, explanation: "Conferma del trend su base oraria." };
    }
  },
  {
    id: "MOM-06",
    name: "Dominanza Acquisti 5m",
    group: "momentum",
    weight: 1.4,
    metric: "buys5m/(buys5m+sells5m)",
    formula: "linear(ratio, 0.35, 0.72)",
    thresholdLabel: "\u2265 52%",
    dataSource: "derived",
    evalFn: (t) => {
      const r = safeDiv(t.buys5m, Math.max(t.buys5m + t.sells5m, 1)) * 100;
      return { score: linearScore(r, 32, 72), valueLabel: `${r.toFixed(0)}% buy`, explanation: "Quota di transazioni in acquisto negli ultimi 5 minuti." };
    }
  },
  {
    id: "MOM-07",
    name: "Dominanza Acquisti 1h",
    group: "momentum",
    weight: 1.3,
    metric: "buys1h/(buys1h+sells1h)",
    formula: "linear(ratio, 0.40, 0.68)",
    thresholdLabel: "\u2265 50%",
    dataSource: "derived",
    evalFn: (t) => {
      const r = safeDiv(t.buys1h, Math.max(t.buys1h + t.sells1h, 1)) * 100;
      return { score: linearScore(r, 36, 68), valueLabel: `${r.toFixed(0)}% buy`, explanation: "Quota di transazioni in acquisto nell\u2019ultima ora." };
    }
  },
  {
    id: "MOM-08",
    name: "Indice Breakout Relativo",
    group: "momentum",
    weight: 1.4,
    metric: "breakout_idx",
    formula: "0.5*volAccel + 0.5*buyDom",
    thresholdLabel: "\u2265 60",
    dataSource: "derived",
    evalFn: (t) => {
      const va = linearScore(safeDiv(t.volume5m * 12, t.volume1h, 0), 0.5, 2.5);
      const bd = linearScore(safeDiv(t.buys5m, Math.max(t.buys5m + t.sells5m, 1)) * 100, 35, 70);
      const score = Math.round(va * 0.5 + bd * 0.5);
      return { score, valueLabel: `${score}/100`, explanation: "Combina spinta di volume e dominanza buy per breakout iniziali." };
    }
  },
  // ===================== 6. HOLDER ANALYSIS (8) =====================
  {
    id: "HLD-01",
    name: "Densit\xE0 Partecipazione 24h",
    group: "holder",
    weight: 1.2,
    metric: "tx24h",
    formula: "linear(tx24h, 100, 3000)",
    thresholdLabel: "\u2265 250 tx",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const tx = t.buys24h + t.sells24h;
      return { score: linearScore(tx, 60, 2500), valueLabel: `${tx} tx`, explanation: "Ampiezza base utenti che hanno scambiato il token." };
    }
  },
  {
    id: "HLD-02",
    name: "Tasso Adozione Recente",
    group: "holder",
    weight: 1.3,
    metric: "buys1h/age",
    formula: "nuovi acquisti/min",
    thresholdLabel: "\u2265 0.5/min",
    dataSource: "derived",
    evalFn: (t) => {
      const rate = safeDiv(t.buys1h, Math.min(Math.max(t.ageMinutes, 5), 60));
      return { score: linearScore(rate, 0.2, 4.5), valueLabel: `${rate.toFixed(2)}/min`, explanation: "Stima del ritmo di ingresso di nuovi acquirenti." };
    }
  },
  {
    id: "HLD-03",
    name: "Distribuzione Organica Supply",
    group: "holder",
    weight: 1.6,
    metric: "100 - top10%",
    formula: "quota non concentrata",
    thresholdLabel: "\u2265 60%",
    dataSource: "solana_rpc",
    evalFn: (t) => {
      if (t.onChain?.top10HoldersPct == null) {
        return { score: 50, valueLabel: "N/D", status: "UNAVAILABLE", explanation: "In attesa di scansione RPC conti maggiori." };
      }
      const free = Math.max(0, 100 - t.onChain.top10HoldersPct);
      return { score: linearScore(free, 25, 80), valueLabel: `${free.toFixed(1)}% libero`, explanation: "Percentuale di token fuori dai primi 10 indirizzi." };
    }
  },
  {
    id: "HLD-04",
    name: "Equilibrio Compratori / Venditori",
    group: "holder",
    weight: 1.2,
    metric: "buys24h/sells24h",
    formula: "range sano 0.9\u20132.2",
    thresholdLabel: "0.9x \u2013 2.5x",
    dataSource: "derived",
    evalFn: (t) => {
      const r = safeDiv(t.buys24h, Math.max(t.sells24h, 1), 1);
      const score = r >= 0.9 && r <= 2.4 ? 88 : r > 2.4 ? linearScore(7 - r, 0, 4.6) : linearScore(r, 0.3, 0.9);
      return { score, valueLabel: `${r.toFixed(2)}x`, explanation: "Rapporto troppo alto pu\xF2 indicare blocco vendite (honeypot)." };
    }
  },
  {
    id: "HLD-05",
    name: "Persistenza Attivit\xE0 vs Et\xE0",
    group: "holder",
    weight: 1,
    metric: "tx1h/max(age,1)",
    formula: "vitalit\xE0 pool",
    thresholdLabel: "Costante",
    dataSource: "derived",
    evalFn: (t) => {
      const tx = t.buys1h + t.sells1h;
      const score = linearScore(tx, 15, 280);
      return { score, valueLabel: `${tx} tx/1h`, explanation: "Verifica che la community non sia svanita dopo il lancio." };
    }
  },
  {
    id: "HLD-06",
    name: "Dispersione Ticket 24h",
    group: "holder",
    weight: 1,
    metric: "vol24h/tx24h",
    formula: "ticket medio retail",
    thresholdLabel: "$40 \u2013 $1.200",
    dataSource: "derived",
    evalFn: (t) => {
      const avg = safeDiv(t.volume24h, Math.max(t.buys24h + t.sells24h, 1));
      const score = avg >= 40 && avg <= 1200 ? 86 : avg < 40 ? linearScore(avg, 5, 40) : linearScore(5e3 - avg, 0, 3800);
      return { score, valueLabel: `$${avg.toFixed(0)}`, explanation: "Indica presenza di pubblico retail reale." };
    }
  },
  {
    id: "HLD-07",
    name: "Assenza Dominanza Sviluppatore",
    group: "holder",
    weight: 1.7,
    metric: "top1 < 15%",
    formula: "controllo anti-dev-dump",
    thresholdLabel: "< 15%",
    dataSource: "solana_rpc",
    evalFn: (t) => {
      if (t.onChain?.top1HolderPct == null) {
        return { score: 50, valueLabel: "N/D", status: "UNAVAILABLE", explanation: "Controllo wallet dev richiede lettura RPC supply." };
      }
      const p = t.onChain.top1HolderPct;
      return { score: p < 10 ? 95 : p < 15 ? 65 : 10, valueLabel: `${p.toFixed(1)}%`, explanation: p < 15 ? "Nessun indirizzo singolo con potere di dump critico." : "Possibile wallet sviluppatore o tesoreria sbilanciata." };
    }
  },
  {
    id: "HLD-08",
    name: "Turnover Retail Orario",
    group: "holder",
    weight: 1.1,
    metric: "buys1h/(MC/1000)",
    formula: "trazione relativa",
    thresholdLabel: "\u2265 0.3",
    dataSource: "derived",
    evalFn: (t) => {
      const val = safeDiv(t.buys1h, Math.max(t.marketCapUsd / 1e3, 1));
      return { score: linearScore(val, 0.05, 1.8), valueLabel: `${val.toFixed(2)}`, explanation: "Normalizza gli acquirenti rispetto alla capitalizzazione." };
    }
  },
  // ===================== 7. RUG PULL DETECTION (9) =====================
  {
    id: "RUG-01",
    name: "Verifica Honeypot (Sell Count)",
    group: "rug_pull",
    weight: 2.5,
    metric: "sells1h > 0",
    formula: "conferma vendite reali avvenute",
    thresholdLabel: "\u2265 5 vendite",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const s = t.sells1h;
      const score = s === 0 ? 0 : s < 5 ? 30 : linearScore(s, 3, 40);
      return { score, valueLabel: `${s} sell/1h`, status: s === 0 ? "FAIL" : statusFromScore(score), explanation: s > 0 ? "Vendite reali registrate nella pool nell\u2019ultima ora." : "Nessuna vendita registrata: forte sospetto honeypot!" };
    }
  },
  {
    id: "RUG-02",
    name: "Asimmetria Estrema Buy/Sell",
    group: "rug_pull",
    weight: 2.2,
    metric: "buys1h/sells1h",
    formula: "blocca se > 6x con > 20 buy",
    thresholdLabel: "\u2264 4.0x",
    dataSource: "derived",
    evalFn: (t) => {
      const ratio = safeDiv(t.buys1h, Math.max(t.sells1h, 1));
      const suspicious = t.buys1h >= 20 && ratio > 6;
      const score = suspicious ? 5 : ratio <= 4 ? 90 : linearScore(8 - ratio, 0, 4);
      return { score, valueLabel: `${ratio.toFixed(2)}x`, explanation: suspicious ? "Troppi acquisti senza vendite corrispondenti: potenziale blocco sell." : "Flusso bidirezionale coerente." };
    }
  },
  {
    id: "RUG-03",
    name: "Rischio Pool Vuota Imminente",
    group: "rug_pull",
    weight: 2.3,
    metric: "LP >= 8000",
    formula: "hard floor liquidit\xE0",
    thresholdLabel: "\u2265 $10.000",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: t.liquidityUsd < 5e3 ? 0 : t.liquidityUsd < 1e4 ? 30 : linearScore(t.liquidityUsd, 8e3, 45e3), valueLabel: `$${Math.round(t.liquidityUsd).toLocaleString("en-US")}`, explanation: t.liquidityUsd < 1e4 ? "Pool troppo fragile, rischio rimozione totale liquidit\xE0." : "Liquidit\xE0 oltre la soglia minima di sicurezza." })
  },
  {
    id: "RUG-04",
    name: "Allarme Drop Prezzo Improvviso",
    group: "rug_pull",
    weight: 2,
    metric: "priceChange5m",
    formula: "penalizza crash > -20% in 5m",
    thresholdLabel: "> -18%",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const score = t.priceChange5m <= -25 ? 0 : t.priceChange5m <= -15 ? 30 : linearScore(t.priceChange5m, -20, 12);
      return { score, valueLabel: `${t.priceChange5m >= 0 ? "+" : ""}${t.priceChange5m.toFixed(1)}%`, explanation: t.priceChange5m <= -20 ? "Crollo verticale in 5 minuti: possibile rug in corso." : "Nessun segnale di dump istantaneo." };
    }
  },
  {
    id: "RUG-05",
    name: "Allarme Rapporto FDV/LP",
    group: "rug_pull",
    weight: 1.8,
    metric: "FDV/LP",
    formula: "penalizza se > 25x",
    thresholdLabel: "\u2264 15x",
    dataSource: "derived",
    evalFn: (t) => {
      const r = safeDiv(t.fdvUsd, Math.max(t.liquidityUsd, 1));
      const score = r <= 12 ? 95 : linearScore(32 - r, 0, 20);
      return { score, valueLabel: `${r.toFixed(1)}x`, explanation: r <= 15 ? "Valutazione coperta da liquidit\xE0 adeguata." : "Capitalizzazione gonfiata rispetto alla liquidit\xE0 reale." };
    }
  },
  {
    id: "RUG-06",
    name: "Rischio Soft-Rug 1h",
    group: "rug_pull",
    weight: 1.6,
    metric: "\u03941h vs sells1h",
    formula: "evita scariche continue",
    thresholdLabel: "Controllato",
    dataSource: "derived",
    evalFn: (t) => {
      const softRug = t.priceChange1h < -30 && t.sells1h > t.buys1h * 1.4;
      const score = softRug ? 10 : t.priceChange1h < -15 ? 45 : 88;
      return { score, valueLabel: softRug ? "ALERT" : "OK", explanation: softRug ? "Pressione ribassista persistente tipica di soft-rug." : "Nessun pattern di svuotamento graduale." };
    }
  },
  {
    id: "RUG-07",
    name: "Verifica Vendibilit\xE0 Jupiter",
    group: "rug_pull",
    weight: 2.5,
    metric: "jupiter.sellable",
    formula: "quote token -> SOL",
    thresholdLabel: "Vendibile",
    dataSource: "jupiter",
    evalFn: (t) => {
      if (t.jupiter?.sellable == null) {
        return { score: 50, valueLabel: "In attesa", status: "UNAVAILABLE", explanation: "Test route di vendita Jupiter non ancora eseguito." };
      }
      return { score: t.jupiter.sellable ? 96 : 0, valueLabel: t.jupiter.sellable ? "SI" : "NO", status: t.jupiter.sellable ? "PASS" : "FAIL", explanation: t.jupiter.sellable ? "Confermata route di vendita verso SOL." : "Nessuna route di vendita valida: BLOCCO ACQUISTO." };
    }
  },
  {
    id: "RUG-08",
    name: "Anomalia Round-Trip Loss",
    group: "rug_pull",
    weight: 2,
    metric: "roundTripLossPct",
    formula: "perdita simulata buy\u2192sell",
    thresholdLabel: "\u2264 6%",
    dataSource: "jupiter",
    evalFn: (t) => {
      if (t.jupiter?.roundTripLossPct == null) {
        return { score: 50, valueLabel: "N/D", status: "UNAVAILABLE", explanation: "Richiede doppia quote Jupiter buy/sell." };
      }
      const l = t.jupiter.roundTripLossPct;
      return { score: linearScore(14 - l, 0, 12), valueLabel: `-${l.toFixed(2)}%`, explanation: l <= 6 ? "Spread/tasse implicite compatibili col trading rapido." : "Tassa occulta o spread proibitivo in uscita." };
    }
  },
  {
    id: "RUG-09",
    name: "Nome/Simbolo Anomalo",
    group: "rug_pull",
    weight: 0.9,
    metric: "symbol_sanity",
    formula: "lunghezza e caratteri validi",
    thresholdLabel: "Pulito",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const ok = t.symbol.length >= 2 && t.symbol.length <= 12 && !/airdrop|claim|free|bonus/i.test(t.name);
      return { score: ok ? 92 : 18, valueLabel: ok ? "Standard" : "Sospetto", explanation: ok ? "Nessuna parola chiave tipica di scam." : "Possibile token esca o phishing." };
    }
  },
  // ===================== 8. CONTRACT SECURITY (8) =====================
  {
    id: "SEC-01",
    name: "Mint Authority Revocata",
    group: "contract_security",
    weight: 2.6,
    metric: "mintAuthority",
    formula: "mintAuthority === null",
    thresholdLabel: "Revocata",
    dataSource: "solana_rpc",
    evalFn: (t) => {
      if (t.onChain?.mintAuthorityRevoked == null) {
        return { score: 50, valueLabel: "N/D", status: "UNAVAILABLE", explanation: "Verifica on-chain RPC in corso o non raggiungibile." };
      }
      return { score: t.onChain.mintAuthorityRevoked ? 100 : 0, valueLabel: t.onChain.mintAuthorityRevoked ? "Revocata" : "ATTIVA", status: t.onChain.mintAuthorityRevoked ? "PASS" : "FAIL", explanation: t.onChain.mintAuthorityRevoked ? "Nessuno pu\xF2 stampare nuovi token arbitrariamente." : "Rischio inflazione infinita/rug mint!" };
    }
  },
  {
    id: "SEC-02",
    name: "Freeze Authority Revocata",
    group: "contract_security",
    weight: 2.4,
    metric: "freezeAuthority",
    formula: "freezeAuthority === null",
    thresholdLabel: "Revocata",
    dataSource: "solana_rpc",
    evalFn: (t) => {
      if (t.onChain?.freezeAuthorityRevoked == null) {
        return { score: 50, valueLabel: "N/D", status: "UNAVAILABLE", explanation: "Verifica freeze authority richiede Solana RPC." };
      }
      return { score: t.onChain.freezeAuthorityRevoked ? 100 : 0, valueLabel: t.onChain.freezeAuthorityRevoked ? "Revocata" : "ATTIVA", status: t.onChain.freezeAuthorityRevoked ? "PASS" : "FAIL", explanation: t.onChain.freezeAuthorityRevoked ? "I fondi non possono essere congelati dall\u2019emittente." : "L\u2019emittente pu\xF2 bloccare i trasferimenti del wallet!" };
    }
  },
  {
    id: "SEC-03",
    name: "Validit\xE0 Indirizzo Mint Base58",
    group: "contract_security",
    weight: 1.4,
    metric: "base58_len",
    formula: "32\u201344 char Solana pubkey",
    thresholdLabel: "Valido",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const ok = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(t.address);
      return { score: ok ? 100 : 0, valueLabel: ok ? "Base58 OK" : "INVALIDO", status: ok ? "PASS" : "FAIL", explanation: "Previene errori di routing o indirizzi malformati." };
    }
  },
  {
    id: "SEC-04",
    name: "Standard Decimali SPL",
    group: "contract_security",
    weight: 0.9,
    metric: "decimals",
    formula: "0 \u2264 decimals \u2264 9",
    thresholdLabel: "6 \u2013 9 dec",
    dataSource: "solana_rpc",
    evalFn: (t) => {
      if (t.onChain?.decimals == null) return { score: 50, valueLabel: "N/D", status: "UNAVAILABLE", explanation: "Letto tramite Solana RPC getAccountInfo." };
      const d = t.onChain.decimals;
      const ok = d >= 5 && d <= 9;
      return { score: ok ? 95 : 55, valueLabel: `${d}`, explanation: "Decimali standard per calcolo precisione swap." };
    }
  },
  {
    id: "SEC-05",
    name: "Esclusione Indirizzi Stabili/Core",
    group: "contract_security",
    weight: 1,
    metric: "not_stablecoin",
    formula: "esclude USDC/USDT/WSOL",
    thresholdLabel: "Memecoin/Alt",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const core = ["USDC", "USDT", "SOL", "WSOL", "PYUSD", "EURC"].includes(t.symbol.toUpperCase());
      return { score: core ? 0 : 95, valueLabel: core ? "Core Asset" : "Target Valido", explanation: core ? "Escluso dallo scanner memecoin." : "Asset idoneo per strategia memecoin." };
    }
  },
  {
    id: "SEC-06",
    name: "Coerenza Indirizzo Pair",
    group: "contract_security",
    weight: 1.1,
    metric: "pairAddress_valid",
    formula: "base58 valid pair",
    thresholdLabel: "Valido",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const ok = t.pairAddress.length >= 30;
      return { score: ok ? 95 : 0, valueLabel: ok ? "Pair OK" : "INVALIDO", explanation: "Pool verificata su DexScreener." };
    }
  },
  {
    id: "SEC-07",
    name: "Verifica Supply Non Zero",
    group: "contract_security",
    weight: 1,
    metric: "supply > 0",
    formula: "supply on-chain positiva",
    thresholdLabel: "> 0",
    dataSource: "solana_rpc",
    evalFn: (t) => {
      if (t.onChain?.supply == null) return { score: 50, valueLabel: "N/D", status: "UNAVAILABLE", explanation: "Atteso dato RPC mint supply." };
      return { score: t.onChain.supply > 0 ? 95 : 0, valueLabel: t.onChain.supply > 1e9 ? `${(t.onChain.supply / 1e9).toFixed(2)}B` : `${Math.round(t.onChain.supply).toLocaleString("en-US")}`, explanation: "Conferma esistenza della fornitura circolante." };
    }
  },
  {
    id: "SEC-08",
    name: "Integrit\xE0 Fonte Dati",
    group: "contract_security",
    weight: 1.2,
    metric: "dataOrigin",
    formula: "live vs fallback",
    thresholdLabel: "API Live",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: t.dataOrigin === "live_dexscreener" ? 98 : 40, valueLabel: t.dataOrigin === "live_dexscreener" ? "Live" : "Cache", status: t.dataOrigin === "live_dexscreener" ? "PASS" : "WARN", explanation: t.dataOrigin === "live_dexscreener" ? "Dati ricevuti in tempo reale da DexScreener." : "Modalit\xE0 fallback: acquisto live disabilitato." })
  },
  // ===================== 9. SOCIAL INTELLIGENCE (8) =====================
  {
    id: "SOC-01",
    name: "Presenza Sito Web Ufficiale",
    group: "social",
    weight: 1,
    metric: "hasWebsite",
    formula: "URL nei metadata DEX",
    thresholdLabel: "Presente",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: t.hasWebsite ? 90 : 35, valueLabel: t.hasWebsite ? "Presente" : "Assente", explanation: "Sito web dichiarato nel profilo DexScreener." })
  },
  {
    id: "SOC-02",
    name: "Presenza Canale X / Twitter",
    group: "social",
    weight: 1.2,
    metric: "hasTwitter",
    formula: "Link X nei metadata",
    thresholdLabel: "Presente",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: t.hasTwitter ? 92 : 30, valueLabel: t.hasTwitter ? "Presente" : "Assente", explanation: "Visibilit\xE0 pubblica e narrativa verificabile." })
  },
  {
    id: "SOC-03",
    name: "Presenza Gruppo Telegram",
    group: "social",
    weight: 1,
    metric: "hasTelegram",
    formula: "Link TG nei metadata",
    thresholdLabel: "Presente",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: t.hasTelegram ? 88 : 35, valueLabel: t.hasTelegram ? "Presente" : "Assente", explanation: "Canale comunitario attivo per aggiornamenti." })
  },
  {
    id: "SOC-04",
    name: "Completezza Profilo Social",
    group: "social",
    weight: 1.1,
    metric: "socialCount",
    formula: "(web+x+tg)/3",
    thresholdLabel: "\u2265 2/3",
    dataSource: "derived",
    evalFn: (t) => {
      const c = [t.hasWebsite, t.hasTwitter, t.hasTelegram].filter(Boolean).length;
      return { score: c === 3 ? 100 : c === 2 ? 78 : c === 1 ? 48 : 20, valueLabel: `${c}/3 canali`, explanation: "Pi\xF9 canali aumentano la trasparenza, senza garantire sicurezza." };
    }
  },
  {
    id: "SOC-05",
    name: "Immagine Brand Presente",
    group: "social",
    weight: 0.6,
    metric: "imageUrl",
    formula: "bool(imageUrl)",
    thresholdLabel: "Presente",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: t.imageUrl ? 85 : 40, valueLabel: t.imageUrl ? "Si" : "No", explanation: "Asset grafico configurato sul profilo token." })
  },
  {
    id: "SOC-06",
    name: "Segnale Boost DexScreener",
    group: "social",
    weight: 0.8,
    metric: "boostAmount",
    formula: "moderato ottimo, zero neutro",
    thresholdLabel: "Informativo",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const score = t.boostAmount > 0 && t.boostAmount <= 500 ? 82 : t.boostAmount > 500 ? 60 : 55;
      return { score, valueLabel: `${t.boostAmount}`, explanation: "I boost indicano visibilit\xE0 pagata, non qualit\xE0 intrinseca." };
    }
  },
  {
    id: "SOC-07",
    name: "Coerenza Social vs Volume",
    group: "social",
    weight: 0.9,
    metric: "soc_vol_align",
    formula: "volume sostenuto + canali",
    thresholdLabel: "Coerente",
    dataSource: "derived",
    evalFn: (t) => {
      const c = [t.hasWebsite, t.hasTwitter, t.hasTelegram].filter(Boolean).length;
      const score = c >= 1 && t.volume1h >= 1e4 ? 86 : t.volume1h >= 3e4 ? 65 : 42;
      return { score, valueLabel: c >= 1 ? "Allineato" : "Solo market", explanation: "Controlla se l\u2019interesse di mercato ha un minimo riscontro social." };
    }
  },
  {
    id: "SOC-08",
    name: "Maturit\xE0 Identit\xE0 Digitale",
    group: "social",
    weight: 0.7,
    metric: "url_present",
    formula: "link explorer/dex valido",
    thresholdLabel: "Verificato",
    dataSource: "dexscreener",
    evalFn: (t) => ({ score: t.url ? 90 : 40, valueLabel: t.url ? "Link OK" : "Mancante", explanation: "Scheda DexScreener consultabile direttamente." })
  },
  // ===================== 10. MARKET MANIPULATION (8) =====================
  {
    id: "MAN-01",
    name: "Indice Wash Trading (Vol/LP)",
    group: "manipulation",
    weight: 1.8,
    metric: "vol24h/LP",
    formula: "allarme se > 25x",
    thresholdLabel: "\u2264 15x",
    dataSource: "derived",
    evalFn: (t) => {
      const r = safeDiv(t.volume24h, Math.max(t.liquidityUsd, 1));
      const score = r <= 10 ? 92 : linearScore(32 - r, 0, 22);
      return { score, valueLabel: `${r.toFixed(1)}x`, explanation: r > 18 ? "Volume sproporzionato alla pool: possibile volume artificiale." : "Volume giornaliero credibile rispetto alla liquidit\xE0." };
    }
  },
  {
    id: "MAN-02",
    name: "Simmetria Artificiale Buy/Sell",
    group: "manipulation",
    weight: 1.4,
    metric: "|buys1h-sells1h|",
    formula: "troppa perfezione con vol alto",
    thresholdLabel: "Organico",
    dataSource: "derived",
    evalFn: (t) => {
      const tot = t.buys1h + t.sells1h;
      const diffPct = safeDiv(Math.abs(t.buys1h - t.sells1h), Math.max(tot, 1)) * 100;
      const suspicious = tot > 150 && diffPct < 2 && t.volume1h > 6e4;
      return { score: suspicious ? 32 : 84, valueLabel: `\u0394${diffPct.toFixed(1)}%`, explanation: suspicious ? "Scambi sospettosamente bilanciati tipici di volume bot." : "Distribuzione buy/sell compatibile con flusso naturale." };
    }
  },
  {
    id: "MAN-03",
    name: "Filtro Micro-Spam Bot",
    group: "manipulation",
    weight: 1.3,
    metric: "vol1h/tx1h >= 20",
    formula: "rileva spam da $1-$10",
    thresholdLabel: "\u2265 $25/tx",
    dataSource: "derived",
    evalFn: (t) => {
      const avg = safeDiv(t.volume1h, Math.max(t.buys1h + t.sells1h, 1));
      return { score: linearScore(avg, 12, 95), valueLabel: `$${avg.toFixed(0)}/tx`, explanation: avg < 25 ? "Alta incidenza di micro-transazioni bot." : "Dimensione media ordini realistica." };
    }
  },
  {
    id: "MAN-04",
    name: "Spike Isolato 5m vs 6h",
    group: "manipulation",
    weight: 1.4,
    metric: "vol5m/max(vol6h/72,1)",
    formula: "allarme > 20x improvviso",
    thresholdLabel: "\u2264 12x",
    dataSource: "derived",
    evalFn: (t) => {
      const base = Math.max(t.volume6h / 72, 100);
      const ratio = t.volume5m / base;
      const score = ratio <= 6 ? 90 : ratio <= 12 ? 72 : linearScore(28 - ratio, 0, 16);
      return { score, valueLabel: `${ratio.toFixed(1)}x`, explanation: "Evita di entrare su candele manipolate isolate." };
    }
  },
  {
    id: "MAN-05",
    name: "Sospetto Pump & Dump 5m/1h",
    group: "manipulation",
    weight: 1.5,
    metric: "reversal_pattern",
    formula: "\u03941h > +60% & \u03945m < -12%",
    thresholdLabel: "Assente",
    dataSource: "derived",
    evalFn: (t) => {
      const pnd = t.priceChange1h > 60 && t.priceChange5m < -12;
      return { score: pnd ? 12 : 88, valueLabel: pnd ? "RILEVATO" : "Assente", explanation: pnd ? "Possibile distribuzione dopo spike improvviso." : "Nessun pattern classico pump-and-dump in atto." };
    }
  },
  {
    id: "MAN-06",
    name: "Rapporto Prezzo/Volume Divergence",
    group: "manipulation",
    weight: 1.1,
    metric: "price_vol_div",
    formula: "crescita prezzo coerente",
    thresholdLabel: "Normale",
    dataSource: "derived",
    evalFn: (t) => {
      const div = t.priceChange1h > 80 && t.volume1h < 15e3;
      return { score: div ? 18 : 85, valueLabel: div ? "Divergente" : "Coerente", explanation: div ? "Prezzo spinto su con pochissimo volume: fragile." : "Prezzo supportato da scambi effettivi." };
    }
  },
  {
    id: "MAN-07",
    name: "Indice Coerenza Liquidit\xE0",
    group: "manipulation",
    weight: 1,
    metric: "LP_ratio_health",
    formula: "LP/FDV tra 5% e 80%",
    thresholdLabel: "5% \u2013 80%",
    dataSource: "derived",
    evalFn: (t) => {
      const pct = safeDiv(t.liquidityUsd, Math.max(t.fdvUsd, 1)) * 100;
      const score = pct >= 5 && pct <= 80 ? 90 : 35;
      return { score, valueLabel: `${pct.toFixed(1)}%`, explanation: "Rileva anomalie di valutazione artificiosa." };
    }
  },
  {
    id: "MAN-08",
    name: "Verifica Attivit\xE0 Notturna Anomala",
    group: "manipulation",
    weight: 0.9,
    metric: "vol5m_floor",
    formula: "evita zero-activity alternata",
    thresholdLabel: "Continua",
    dataSource: "derived",
    evalFn: (t) => {
      const ok = t.volume5m > 250 && t.buys5m + t.sells5m >= 4;
      return { score: ok ? 88 : 38, valueLabel: `${t.buys5m + t.sells5m} tx/5m`, explanation: "Rileva pool dormienti o riattivate artificialmente." };
    }
  },
  // ===================== 11. RISK MANAGEMENT (8) =====================
  {
    id: "RSK-01",
    name: "Et\xE0 Minima Coppia",
    group: "risk_management",
    weight: 1.6,
    metric: "ageMinutes",
    formula: "evita sniper trap < 15 min",
    thresholdLabel: "\u2265 20 min",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const m = t.ageMinutes;
      const score = m < 10 ? 15 : m < 25 ? 55 : m <= 10080 ? 90 : 72;
      return { score, valueLabel: m < 60 ? `${Math.round(m)}m` : m < 1440 ? `${(m / 60).toFixed(1)}h` : `${(m / 1440).toFixed(1)}g`, explanation: m < 15 ? "Token appena lanciato: altissimo rischio sniper/rug." : "Anzianit\xE0 sufficiente per filtro base." };
    }
  },
  {
    id: "RSK-02",
    name: "Compatibilit\xE0 Stop Loss -15%",
    group: "risk_management",
    weight: 1.4,
    metric: "stop_clearance",
    formula: "|\u03945m| < 12%",
    thresholdLabel: "\u2264 12%",
    dataSource: "derived",
    evalFn: (t) => {
      const v = Math.abs(t.priceChange5m);
      return { score: linearScore(25 - v, 0, 20), valueLabel: `${v.toFixed(1)}% / 5m`, explanation: "Evita token che oscillano oltre lo stop loss in una sola candela." };
    }
  },
  {
    id: "RSK-03",
    name: "Rischio Drawdown Pool",
    group: "risk_management",
    weight: 1.5,
    metric: "LP_tier",
    formula: "classificazione resilienza LP",
    thresholdLabel: "\u2265 $20k",
    dataSource: "derived",
    evalFn: (t) => ({ score: linearScore(t.liquidityUsd, 1e4, 1e5), valueLabel: `$${(t.liquidityUsd / 1e3).toFixed(1)}k`, explanation: "Dimensiona la probabilit\xE0 di uscita pulita in caso di stress." })
  },
  {
    id: "RSK-04",
    name: "Limitatore FOMO Estremo",
    group: "risk_management",
    weight: 1.5,
    metric: "priceChange24h",
    formula: "penalizza rally > +400%",
    thresholdLabel: "\u2264 +350%",
    dataSource: "dexscreener",
    evalFn: (t) => {
      const c = t.priceChange24h;
      const score = c <= 250 ? 90 : linearScore(800 - c, 0, 550);
      return { score, valueLabel: `${c >= 0 ? "+" : ""}${c.toFixed(0)}%`, explanation: "Evita di comprare il top tardivo di un trend virale." };
    }
  },
  {
    id: "RSK-05",
    name: "Soglia Costi vs Expected Move",
    group: "risk_management",
    weight: 1.3,
    metric: "fees_drag",
    formula: "costi < 15% di TP1 (+25%)",
    thresholdLabel: "\u2264 3.5%",
    dataSource: "risk_engine",
    evalFn: (t) => {
      const drag = (t.jupiter?.roundTripLossPct ?? 1.8) + 0.6;
      return { score: linearScore(6 - drag, 0, 4.5), valueLabel: `${drag.toFixed(2)}%`, explanation: "Garantisce aspettativa positiva dopo commissioni e slippage." };
    }
  },
  {
    id: "RSK-06",
    name: "Indice Liquidazione Immediata",
    group: "risk_management",
    weight: 1.2,
    metric: "liq_score",
    formula: "sells5m presenti e stabili",
    thresholdLabel: "Attiva",
    dataSource: "derived",
    evalFn: (t) => ({ score: linearScore(t.sells5m, 0, 18), valueLabel: `${t.sells5m} sell/5m`, explanation: "Conferma controparte reale per chiudere la posizione." })
  },
  {
    id: "RSK-07",
    name: "Profilo Volatilit\xE0 Multi-TF",
    group: "risk_management",
    weight: 1.1,
    metric: "vol_spread",
    formula: "coerenza \u03945m/\u03941h/\u03946h",
    thresholdLabel: "Bilanciata",
    dataSource: "derived",
    evalFn: (t) => {
      const spread = Math.abs(t.priceChange5m) + Math.abs(t.priceChange1h) * 0.25;
      return { score: linearScore(65 - spread, 0, 50), valueLabel: `${spread.toFixed(1)}`, explanation: "Pesi di rischio sulla dispersione del movimento." };
    }
  },
  {
    id: "RSK-08",
    name: "Cap Esposizione Singola \u20AC5",
    group: "risk_management",
    weight: 1.4,
    metric: "max_size_eur",
    formula: "cap fisso indipendente dal modello",
    thresholdLabel: "\u2264 \u20AC5.00",
    dataSource: "risk_engine",
    evalFn: () => ({ score: 100, valueLabel: "\u20AC5.00 cap", explanation: "Nessun modello AI pu\xF2 superare il limite massimo di rischio." })
  },
  // ===================== 12. EXECUTION INTELLIGENCE (8) =====================
  {
    id: "EXE-01",
    name: "Disponibilit\xE0 Route Acquisto Jupiter",
    group: "execution",
    weight: 2,
    metric: "buyRouteAvailable",
    formula: "SOL -> Token via Jupiter",
    thresholdLabel: "Route attiva",
    dataSource: "jupiter",
    evalFn: (t) => {
      if (t.jupiter?.buyRouteAvailable == null) return { score: 50, valueLabel: "Da verificare", status: "UNAVAILABLE", explanation: "Quote Jupiter non ancora interrogata." };
      return { score: t.jupiter.buyRouteAvailable ? 96 : 0, valueLabel: t.jupiter.buyRouteAvailable ? "Attiva" : "Assente", status: t.jupiter.buyRouteAvailable ? "PASS" : "FAIL", explanation: t.jupiter.buyRouteAvailable ? "Percorso ottimale trovato su aggregatore Jupiter." : "Impossibile instradare ordine buy via Jupiter." };
    }
  },
  {
    id: "EXE-02",
    name: "Disponibilit\xE0 Route Vendita Jupiter",
    group: "execution",
    weight: 2.2,
    metric: "sellRouteAvailable",
    formula: "Token -> SOL via Jupiter",
    thresholdLabel: "Route attiva",
    dataSource: "jupiter",
    evalFn: (t) => {
      if (t.jupiter?.sellRouteAvailable == null) return { score: 50, valueLabel: "Da verificare", status: "UNAVAILABLE", explanation: "Quote Jupiter sell non ancora interrogata." };
      return { score: t.jupiter.sellRouteAvailable ? 96 : 0, valueLabel: t.jupiter.sellRouteAvailable ? "Attiva" : "Assente", status: t.jupiter.sellRouteAvailable ? "PASS" : "FAIL", explanation: t.jupiter.sellRouteAvailable ? "Uscita eseguibile via aggregatore Jupiter." : "Attenzione: nessuna route sell disponibile." };
    }
  },
  {
    id: "EXE-03",
    name: "Price Impact Acquisto",
    group: "execution",
    weight: 1.8,
    metric: "buyPriceImpactPct",
    formula: "linear(3 - impact, 0, 2.9)",
    thresholdLabel: "\u2264 1.5%",
    dataSource: "jupiter",
    evalFn: (t) => {
      const imp = t.jupiter?.buyPriceImpactPct ?? Math.min(5.5 / Math.max(t.liquidityUsd, 1) * 100 * 2.5, 5);
      return { score: linearScore(3 - imp, 0, 2.95), valueLabel: `${imp.toFixed(3)}%`, explanation: "Stima impatto prezzo su ordine di \u20AC5." };
    }
  },
  {
    id: "EXE-04",
    name: "Price Impact Vendita",
    group: "execution",
    weight: 1.8,
    metric: "sellPriceImpactPct",
    formula: "linear(3 - impact, 0, 2.9)",
    thresholdLabel: "\u2264 1.5%",
    dataSource: "jupiter",
    evalFn: (t) => {
      const imp = t.jupiter?.sellPriceImpactPct ?? Math.min(5.5 / Math.max(t.liquidityUsd, 1) * 100 * 2.8, 5);
      return { score: linearScore(3 - imp, 0, 2.95), valueLabel: `${imp.toFixed(3)}%`, explanation: "Stima impatto prezzo alla chiusura posizione." };
    }
  },
  {
    id: "EXE-05",
    name: "Efficienza Hop Routing",
    group: "execution",
    weight: 1,
    metric: "routeHops",
    formula: "1-2 hop ottimali",
    thresholdLabel: "\u2264 3 hop",
    dataSource: "jupiter",
    evalFn: (t) => {
      if (t.jupiter?.routeHops == null) return { score: 65, valueLabel: "Stima ~1-2", explanation: "Numero di pool attraversate nello swap." };
      const h = t.jupiter.routeHops;
      return { score: h <= 1 ? 98 : h === 2 ? 88 : h === 3 ? 65 : 35, valueLabel: `${h} hop`, explanation: "Meno passaggi riducono slippage e rischio fallimento." };
    }
  },
  {
    id: "EXE-06",
    name: "Tolleranza Slippage vs Volatilit\xE0",
    group: "execution",
    weight: 1.2,
    metric: "slippage_fit",
    formula: "compatibile con max 150 bps",
    thresholdLabel: "\u2264 1.5%",
    dataSource: "risk_engine",
    evalFn: (t) => {
      const req = Math.min(Math.abs(t.priceChange5m) * 0.12 + 0.4, 5);
      return { score: linearScore(2.8 - req, 0, 2.3), valueLabel: `~${req.toFixed(2)}%`, explanation: "Valuta probabilit\xE0 di swap revert per slippage stretto." };
    }
  },
  {
    id: "EXE-07",
    name: "Efficienza Fee Solana",
    group: "execution",
    weight: 0.9,
    metric: "gas_drag",
    formula: "0.000105 SOL vs ordine",
    thresholdLabel: "< 0.5%",
    dataSource: "risk_engine",
    evalFn: () => ({ score: 94, valueLabel: "~0.3%", explanation: "La rete Solana consente esecuzioni economiche rispetto a ordini da \u20AC5." })
  },
  {
    id: "EXE-08",
    name: "Controllo Conferma On-Chain",
    group: "execution",
    weight: 1.5,
    metric: "tx_confirm_rule",
    formula: "conferma obbligatoria getSignatureStatuses",
    thresholdLabel: "Attivo",
    dataSource: "risk_engine",
    evalFn: () => ({ score: 100, valueLabel: "Obbligatorio", explanation: "Nessuno swap live \xE8 registrato come riuscito senza conferma blockchain." })
  },
  {
    id: "EXE-09",
    name: "Coerenza Spread Acquisto / Vendita",
    group: "execution",
    weight: 1.3,
    metric: "impact_asymmetry",
    formula: "|sellImpact - buyImpact|",
    thresholdLabel: "\u2264 1.0%",
    dataSource: "jupiter",
    evalFn: (t) => {
      if (t.jupiter?.buyPriceImpactPct == null || t.jupiter?.sellPriceImpactPct == null) {
        return { score: 50, valueLabel: "N/D", status: "UNAVAILABLE", explanation: "Richiede entrambe le quote Jupiter buy e sell." };
      }
      const diff = Math.abs(t.jupiter.sellPriceImpactPct - t.jupiter.buyPriceImpactPct);
      return { score: linearScore(2.2 - diff, 0, 2), valueLabel: `\u0394${diff.toFixed(2)}%`, explanation: diff <= 1 ? "Simmetria di liquidit\xE0 coerente tra ingresso e uscita." : "Asimmetria elevata in uscita: possibile tassa di vendita nascosta." };
    }
  }
];
var TOTAL_ANALYZER_COUNT = ANALYZER_SPECS.length;
function runAllAnalyzers(token) {
  const analyzers = ANALYZER_SPECS.map((spec, idx) => {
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
      dataSource: spec.dataSource
    };
  });
  const groupSummaries = ANALYZER_GROUPS.map((g) => {
    const items = analyzers.filter((a) => a.group === g.id);
    const weightSum = items.reduce((acc, i) => acc + i.weight, 0);
    const weightedScore = weightSum > 0 ? items.reduce((acc, i) => acc + i.score * i.weight, 0) / weightSum : 0;
    const criticalFailed = items.some((i) => i.status === "FAIL" && i.weight >= 2.2);
    return {
      group: g.id,
      label: g.label,
      count: items.length,
      passCount: items.filter((i) => i.status === "PASS").length,
      warnCount: items.filter((i) => i.status === "WARN").length,
      failCount: items.filter((i) => i.status === "FAIL").length,
      unavailableCount: items.filter((i) => i.status === "UNAVAILABLE").length,
      averageScore: Math.round(weightedScore),
      criticalFailed
    };
  });
  const safetyGroups = ["liquidity", "rug_pull", "contract_security", "holder", "manipulation", "risk_management", "execution"];
  const opportunityGroups = ["volume", "momentum", "price_prediction", "whale", "social"];
  const weightedAvg = (groups) => {
    const subset = analyzers.filter((a) => groups.includes(a.group) && a.status !== "UNAVAILABLE");
    const wSum = subset.reduce((s, a) => s + a.weight, 0);
    if (wSum === 0) return 50;
    return Math.round(subset.reduce((s, a) => s + a.score * a.weight, 0) / wSum);
  };
  let safetyScore = weightedAvg(safetyGroups);
  const opportunityScore = weightedAvg(opportunityGroups);
  const criticalRisks = [];
  for (const a of analyzers) {
    if (a.status === "FAIL" && a.weight >= 2) {
      criticalRisks.push(`${a.id} \xB7 ${a.name}: ${a.valueLabel}`);
    }
  }
  if (token.onChain?.mintAuthorityRevoked === false) safetyScore = Math.min(safetyScore, 22);
  if (token.onChain?.freezeAuthorityRevoked === false) safetyScore = Math.min(safetyScore, 25);
  if (token.jupiter?.sellable === false) safetyScore = Math.min(safetyScore, 10);
  if (token.sells1h === 0) safetyScore = Math.min(safetyScore, 28);
  if (token.liquidityUsd < 1e4) safetyScore = Math.min(safetyScore, 35);
  if (token.priceChange5m <= -25) safetyScore = Math.min(safetyScore, 30);
  const compositeScore = Math.round(safetyScore * 0.62 + opportunityScore * 0.38);
  const buyReasons = groupSummaries.filter((g) => g.averageScore >= 72 && !g.criticalFailed).sort((a, b) => b.averageScore - a.averageScore).slice(0, 4).map((g) => `${g.label} (${g.averageScore}/100)`);
  return {
    analyzers,
    groupSummaries,
    safetyScore: clampScore(safetyScore),
    opportunityScore: clampScore(opportunityScore),
    compositeScore: clampScore(compositeScore),
    criticalRisks,
    buyReasons
  };
}

// src/engine/risk.ts
var DEFAULT_RISK_CONFIG = {
  startingCapitalEur: 50,
  maxSingleBuyEur: 5,
  maxOpenPositions: 3,
  solGasReserve: 0.05,
  dailyLossLimitPct: 5,
  stopLossPct: 10,
  tp1Pct: 20,
  tp1SellShare: 0.4,
  tp2Pct: 45,
  tp2SellShare: 0.35,
  tp3Pct: 100,
  tp3SellShare: 1,
  trailingStopActivationPct: 15,
  trailingStopDistancePct: 7,
  liquidityDropExitPct: 18,
  maxSlippageBps: 100,
  priorityFeeSol: 1e-4,
  dexFeePct: 0.25,
  minLiquidityUsd: 3e4,
  minSafetyScore: 76,
  minOpportunityScore: 68,
  maxConsecutiveApiErrors: 5,
  solEurRate: 145,
  // Fallback reference; refreshed from live API on server when reachable
  usdEurRate: 0.92,
  autoTradingEnabled: true,
  autoScannerEnabled: true,
  mode: "paper"
};
function computeDailyLossPct(dayStartEquityEur, currentEquityEur) {
  if (dayStartEquityEur <= 0) return 0;
  return (dayStartEquityEur - currentEquityEur) / dayStartEquityEur * 100;
}
function estimateTradeCostEur(sizeEur, config, liquidityUsd, jupiterPriceImpactPct) {
  const networkFeeSol = 5e-6 + config.priorityFeeSol;
  const networkFeeEur = networkFeeSol * config.solEurRate;
  const dexFeeEur = sizeEur * (config.dexFeePct / 100);
  const feeEur = networkFeeEur + dexFeeEur;
  const sizeUsd = sizeEur / Math.max(config.usdEurRate, 0.01);
  const fallbackImpact = Math.min(sizeUsd / Math.max(liquidityUsd, 1) * 100 * 2.5, 4.5);
  const rawSlippagePct = jupiterPriceImpactPct != null ? Math.max(jupiterPriceImpactPct + 0.25, 0.35) : Math.max(fallbackImpact + 0.35, 0.45);
  const slippagePct = Math.min(rawSlippagePct, config.maxSlippageBps / 100 + 0.5);
  const totalDragPct = sizeEur > 0 ? feeEur / sizeEur * 100 + slippagePct : 0;
  return { feeEur, slippagePct, totalDragPct };
}
function calculateSafeOrderSizeEur(ctx, safetyScore) {
  const { config, cashEur } = ctx;
  const hardCap = Math.min(config.maxSingleBuyEur, cashEur);
  if (hardCap < 1) return 0;
  const dailyLossPct = computeDailyLossPct(ctx.dayStartEquityEur, ctx.currentEquityEur);
  const drawdownThrottle = dailyLossPct >= 2 ? 0.5 : dailyLossPct >= 1 ? 0.75 : 1;
  const qualityFactor = safetyScore >= 85 ? 1 : safetyScore >= 78 ? 0.8 : 0.6;
  const sized = Math.round(config.maxSingleBuyEur * qualityFactor * drawdownThrottle * 100) / 100;
  return Math.max(0, Math.min(sized, hardCap));
}
function checkGlobalRiskGates(ctx) {
  const reasons = [];
  if (ctx.emergencyStop) {
    reasons.push("EMERGENCY STOP attivo: ogni nuova operazione \xE8 bloccata.");
  }
  if (ctx.consecutiveApiErrors >= ctx.config.maxConsecutiveApiErrors) {
    reasons.push(`Blocco anomalie API: ${ctx.consecutiveApiErrors} errori consecutivi.`);
  }
  const dailyLossPct = computeDailyLossPct(ctx.dayStartEquityEur, ctx.currentEquityEur);
  if (dailyLossPct >= ctx.config.dailyLossLimitPct) {
    reasons.push(`Limite perdita giornaliera raggiunto (${dailyLossPct.toFixed(2)}% \u2265 ${ctx.config.dailyLossLimitPct}%).`);
  }
  if (ctx.openPositions.length >= ctx.config.maxOpenPositions) {
    reasons.push(`Limite posizioni aperte raggiunto (${ctx.openPositions.length}/${ctx.config.maxOpenPositions}).`);
  }
  if (ctx.cashEur < 1.5) {
    reasons.push(`Capitale disponibile insufficiente (\u20AC${ctx.cashEur.toFixed(2)}).`);
  }
  if (ctx.config.mode === "live_assisted" && ctx.operationalSolBalance != null) {
    if (ctx.operationalSolBalance <= ctx.config.solGasReserve) {
      reasons.push(`Riserva SOL gas protetta (${ctx.operationalSolBalance.toFixed(4)} \u2264 ${ctx.config.solGasReserve} SOL).`);
    }
  }
  return { allowed: reasons.length === 0, reasons };
}
function evaluateTokenCandidate(token, ctx) {
  const analysis = runAllAnalyzers(token);
  const { feeEur, slippagePct } = estimateTradeCostEur(
    ctx.config.maxSingleBuyEur,
    ctx.config,
    token.liquidityUsd,
    token.jupiter?.buyPriceImpactPct
  );
  const alreadyHolding = ctx.openPositions.some((p) => p.tokenAddress === token.address);
  const globalGate = checkGlobalRiskGates(ctx);
  const orderSizeEur = calculateSafeOrderSizeEur(ctx, analysis.safetyScore);
  const sellablePass = token.jupiter?.sellable === true || token.jupiter?.sellable == null && token.sells1h >= 5;
  const fallingKnifeBlocked = token.priceChange5m < -2.5 || token.priceChange1h < -5;
  const fomoTopBlocked = token.priceChange5m > 35 || token.priceChange1h > 180;
  const buyPressureOk = token.buys1h > token.sells1h && token.buys5m >= token.sells5m * 0.9 && token.sells1h >= 5;
  const momentumQualityPass = !fallingKnifeBlocked && !fomoTopBlocked && buyPressureOk;
  const rugHardPass = analysis.criticalRisks.length === 0 && token.onChain?.mintAuthorityRevoked !== false && token.onChain?.freezeAuthorityRevoked !== false && token.sells1h > 0 && !fallingKnifeBlocked;
  const liqPass = token.liquidityUsd >= ctx.config.minLiquidityUsd;
  const scorePass = analysis.safetyScore >= ctx.config.minSafetyScore && analysis.opportunityScore >= ctx.config.minOpportunityScore;
  const costPass = slippagePct <= ctx.config.maxSlippageBps / 100 + 0.1;
  const capitalPass = orderSizeEur >= 1 && !alreadyHolding && globalGate.allowed;
  const executionPipeline = [
    {
      step: 1,
      label: "Acquisizione dati mercato",
      status: token.priceUsd > 0 ? "PASS" : "FAIL",
      detail: `${token.dataOrigin === "live_dexscreener" ? "DexScreener live" : "Cache di riferimento"} \xB7 $${token.priceUsd.toPrecision(4)}`
    },
    {
      step: 2,
      label: "Verifica vendibilit\xE0 token",
      status: sellablePass ? "PASS" : "FAIL",
      detail: token.jupiter?.sellable === true ? `Route Jupiter sell confermata` : token.jupiter?.sellable === false ? `Bloccato: nessuna route vendita Jupiter` : `${token.sells1h} vendite reali rilevate nell\u2019ultima ora`
    },
    {
      step: 3,
      label: "Controllo profondit\xE0 liquidit\xE0",
      status: liqPass ? "PASS" : "FAIL",
      detail: `$${Math.round(token.liquidityUsd).toLocaleString("en-US")} (soglia $${ctx.config.minLiquidityUsd.toLocaleString("en-US")})`
    },
    {
      step: 4,
      label: "Analisi anti-rug & autorit\xE0",
      status: rugHardPass && momentumQualityPass ? "PASS" : "FAIL",
      detail: !rugHardPass ? `${analysis.criticalRisks[0] ?? (fallingKnifeBlocked ? "Bloccato filtro anti-crollo (5m/1h negativo)" : "Controllo di sicurezza fallito")}` : fomoTopBlocked ? `Bloccato anti-FOMO (rialzo eccessivo ${token.priceChange5m.toFixed(1)}% / 5m)` : !buyPressureOk ? `Pressione acquisto debole (${token.buys1h} buy vs ${token.sells1h} sell / 1h)` : `Nessun rischio critico \xB7 sicurezza ${analysis.safetyScore}/100`
    },
    {
      step: 5,
      label: "Calcolo prezzo ingresso",
      status: token.priceUsd > 0 ? "PASS" : "FAIL",
      detail: `$${token.priceUsd.toPrecision(5)} (${token.dexId})`
    },
    {
      step: 6,
      label: "Calcolo fee e slippage",
      status: costPass ? "PASS" : "FAIL",
      detail: `Slippage ~${slippagePct.toFixed(2)}% \xB7 Fee ~\u20AC${feeEur.toFixed(3)}`
    },
    {
      step: 7,
      label: "Controllo capitale e limiti",
      status: capitalPass ? "PASS" : "FAIL",
      detail: alreadyHolding ? "Posizione gi\xE0 aperta su questo token" : globalGate.allowed ? `Disponibili \u20AC${ctx.cashEur.toFixed(2)} \xB7 posizioni ${ctx.openPositions.length}/${ctx.config.maxOpenPositions}` : globalGate.reasons[0]
    },
    {
      step: 8,
      label: "Dimensionamento sicuro ordine",
      status: orderSizeEur >= 1 ? "PASS" : "FAIL",
      detail: `\u20AC${orderSizeEur.toFixed(2)} (max \u20AC${ctx.config.maxSingleBuyEur.toFixed(2)}, anti-martingala)`
    },
    {
      step: 9,
      label: "Invio ordine BUY autorizzato",
      status: !scorePass || !momentumQualityPass ? "SKIP" : !ctx.config.autoTradingEnabled || ctx.emergencyStop ? "PENDING" : sellablePass && liqPass && rugHardPass && costPass && capitalPass ? "PENDING" : "SKIP",
      detail: ctx.config.mode === "paper" ? "Pronto per esecuzione Paper Trading istantanea" : "Prepara transazione Jupiter per firma Phantom"
    },
    {
      step: 10,
      label: "Registrazione ledger e audit",
      status: "PENDING",
      detail: "Salvataggio indicatori ingresso per modulo apprendimento"
    },
    {
      step: 11,
      label: "Verifica conferma on-chain",
      status: ctx.config.mode === "paper" ? "SKIP" : "PENDING",
      detail: ctx.config.mode === "paper" ? "Modalit\xE0 Paper: simulazione con prezzi e costi reali" : "Attesa getSignatureStatuses Solana RPC"
    }
  ];
  let verdict = "SCARTATO";
  if (rugHardPass && momentumQualityPass && sellablePass && liqPass && costPass && scorePass) {
    verdict = "APPROVATO";
  } else if (rugHardPass && token.liquidityUsd >= 15e3 && analysis.safetyScore >= 64 && analysis.opportunityScore >= 56) {
    verdict = "OSSERVAZIONE";
  }
  return {
    token,
    analyzers: analysis.analyzers,
    groupSummaries: analysis.groupSummaries,
    safetyScore: analysis.safetyScore,
    opportunityScore: analysis.opportunityScore,
    compositeScore: analysis.compositeScore,
    verdict,
    criticalRisks: analysis.criticalRisks,
    buyReasons: analysis.buyReasons,
    executionPipeline,
    suggestedSizeEur: orderSizeEur,
    estimatedFeesEur: feeEur,
    estimatedSlippagePct: slippagePct,
    evaluatedAt: Date.now()
  };
}

// src/engine/positions.ts
function openPaperPosition(evaluated, sizeEur, config, now = Date.now()) {
  const { token } = evaluated;
  const { feeEur, slippagePct } = estimateTradeCostEur(
    sizeEur,
    config,
    token.liquidityUsd,
    token.jupiter?.buyPriceImpactPct
  );
  const effectiveEntryPriceUsd = token.priceUsd * (1 + slippagePct / 100);
  const netInvestedUsd = (sizeEur - feeEur) / Math.max(config.usdEurRate, 0.01);
  const quantity = Math.max(0, netInvestedUsd / Math.max(effectiveEntryPriceUsd, 1e-12));
  return {
    id: `pos_${now}_${token.address.slice(0, 6)}`,
    mode: "paper",
    tokenAddress: token.address,
    symbol: token.symbol,
    name: token.name,
    pairAddress: token.pairAddress,
    dexId: token.dexId,
    entryPriceUsd: effectiveEntryPriceUsd,
    currentPriceUsd: token.priceUsd,
    peakPriceUsd: token.priceUsd,
    entryLiquidityUsd: token.liquidityUsd,
    currentLiquidityUsd: token.liquidityUsd,
    initialInvestedEur: sizeEur,
    remainingCostBasisEur: sizeEur,
    initialQuantity: quantity,
    remainingQuantity: quantity,
    entryFeesEur: feeEur,
    entrySlippagePct: slippagePct,
    openedAt: now,
    updatedAt: now,
    tp1Hit: false,
    tp2Hit: false,
    tp3Hit: false,
    trailingActive: false,
    realizedPnlEur: 0,
    unrealizedPnlEur: -feeEur,
    unrealizedPnlPct: sizeEur > 0 ? -feeEur / sizeEur * 100 : 0,
    safetyScoreAtEntry: evaluated.safetyScore,
    opportunityScoreAtEntry: evaluated.opportunityScore,
    approvingGroups: evaluated.buyReasons,
    buyReasons: evaluated.buyReasons,
    entryIndicators: {
      volume1h: token.volume1h,
      buys1h: token.buys1h,
      sells1h: token.sells1h,
      priceChange5m: token.priceChange5m,
      priceChange1h: token.priceChange1h,
      liquidityUsd: token.liquidityUsd,
      ageMinutes: token.ageMinutes
    },
    verifiedOnChain: false
  };
}
function refreshPositionMarket(position, marketPriceUsd, marketLiquidityUsd, config, now = Date.now()) {
  const price = marketPriceUsd > 0 ? marketPriceUsd : position.currentPriceUsd;
  const liq = marketLiquidityUsd >= 0 ? marketLiquidityUsd : position.currentLiquidityUsd;
  const peakPriceUsd = Math.max(position.peakPriceUsd, price);
  const priceChangePct = position.entryPriceUsd > 0 ? (price - position.entryPriceUsd) / position.entryPriceUsd * 100 : 0;
  const trailingActive = position.trailingActive || priceChangePct >= config.trailingStopActivationPct;
  const grossValueUsd = position.remainingQuantity * price;
  const grossValueEur = grossValueUsd * config.usdEurRate;
  const estExitCost = estimateTradeCostEur(grossValueEur, config, liq);
  const netValueEur = Math.max(0, grossValueEur * (1 - estExitCost.slippagePct / 100) - estExitCost.feeEur);
  const unrealizedPnlEur = netValueEur - position.remainingCostBasisEur;
  const unrealizedPnlPct = position.remainingCostBasisEur > 0 ? unrealizedPnlEur / position.remainingCostBasisEur * 100 : 0;
  return {
    ...position,
    currentPriceUsd: price,
    peakPriceUsd,
    currentLiquidityUsd: liq,
    trailingActive,
    unrealizedPnlEur,
    unrealizedPnlPct,
    updatedAt: now
  };
}
function evaluateAutoSellSignal(position, config, latestToken) {
  const rawPriceGainPct = position.entryPriceUsd > 0 ? (position.currentPriceUsd - position.entryPriceUsd) / position.entryPriceUsd * 100 : 0;
  const peakDrawdownPct = position.peakPriceUsd > 0 ? (position.peakPriceUsd - position.currentPriceUsd) / position.peakPriceUsd * 100 : 0;
  const liqDropPct = position.entryLiquidityUsd > 0 ? (position.entryLiquidityUsd - position.currentLiquidityUsd) / position.entryLiquidityUsd * 100 : 0;
  if (latestToken) {
    if (latestToken.onChain?.freezeAuthorityRevoked === false || latestToken.onChain?.mintAuthorityRevoked === false) {
      return {
        shouldSell: true,
        fractionToSell: 1,
        label: "RUG_ALERT",
        reason: "Uscita di emergenza: rilevata autorit\xE0 mint/freeze attiva sul contratto."
      };
    }
    if (latestToken.jupiter?.sellable === false) {
      return {
        shouldSell: true,
        fractionToSell: 1,
        label: "RUG_ALERT",
        reason: "Allarme vendibilit\xE0: route di vendita Jupiter scomparsa."
      };
    }
    if (latestToken.sells5m >= 15 && latestToken.sells5m >= Math.max(latestToken.buys5m, 1) * 2.5 && latestToken.priceChange5m <= -8) {
      return {
        shouldSell: true,
        fractionToSell: 1,
        label: "RUG_ALERT",
        reason: `Uscita anticipata: raffica di vendite rilevata (${latestToken.sells5m} sell vs ${latestToken.buys5m} buy in 5m).`
      };
    }
  }
  if (liqDropPct >= config.liquidityDropExitPct && position.entryLiquidityUsd > 0) {
    return {
      shouldSell: true,
      fractionToSell: 1,
      label: "LIQUIDITY_DROP",
      reason: `Deterioramento liquidit\xE0 rilevato (-${liqDropPct.toFixed(1)}% rispetto all\u2019ingresso).`
    };
  }
  const dynamicStopPct = position.tp2Hit ? 25 : position.tp1Hit ? 2 : -Math.abs(config.stopLossPct);
  if (rawPriceGainPct <= dynamicStopPct) {
    return {
      shouldSell: true,
      fractionToSell: 1,
      label: position.tp2Hit || position.tp1Hit ? "TRAILING_STOP" : "STOP_LOSS",
      reason: position.tp2Hit ? `Protezione profitto post-TP2 attivata (${rawPriceGainPct.toFixed(1)}% \u2264 +25.0%).` : position.tp1Hit ? `Protezione profitto post-TP1 attivata (${rawPriceGainPct.toFixed(1)}% \u2264 +2.0%).` : `Stop Loss automatico attivato (${rawPriceGainPct.toFixed(1)}% \u2264 -${config.stopLossPct}%).`
    };
  }
  if (latestToken && rawPriceGainPct >= 12 && latestToken.sells5m >= 10 && latestToken.sells5m >= Math.max(latestToken.buys5m, 1) * 1.6 && latestToken.priceChange5m <= -2) {
    return {
      shouldSell: true,
      fractionToSell: 1,
      label: "TRAILING_STOP",
      reason: `Incasso anticipato profitto (+${rawPriceGainPct.toFixed(1)}%): vendite in aumento (${latestToken.sells5m} sell vs ${latestToken.buys5m} buy / 5m).`
    };
  }
  const peakGainPct = position.entryPriceUsd > 0 ? (position.peakPriceUsd - position.entryPriceUsd) / position.entryPriceUsd * 100 : 0;
  if (peakGainPct >= 15 && rawPriceGainPct <= 5) {
    return {
      shouldSell: true,
      fractionToSell: 1,
      label: "TRAILING_STOP",
      reason: `Protezione guadagno: picco +${peakGainPct.toFixed(1)}% rientrato sotto +5.0%.`
    };
  }
  if (position.trailingActive && peakDrawdownPct >= config.trailingStopDistancePct) {
    return {
      shouldSell: true,
      fractionToSell: 1,
      label: "TRAILING_STOP",
      reason: `Trailing Stop attivato (-${peakDrawdownPct.toFixed(1)}% dal picco).`
    };
  }
  const ageMinutes = (position.updatedAt - position.openedAt) / 6e4;
  if (ageMinutes >= 60 && rawPriceGainPct <= -3 && (!latestToken || latestToken.priceChange5m < 0)) {
    return {
      shouldSell: true,
      fractionToSell: 1,
      label: "STOP_LOSS",
      reason: `Rotazione capitale: posizione ferma in perdita da ${Math.round(ageMinutes)} min (${rawPriceGainPct.toFixed(1)}%).`
    };
  }
  if (!position.tp3Hit && rawPriceGainPct >= config.tp3Pct) {
    return {
      shouldSell: true,
      fractionToSell: Math.min(1, Math.max(0.1, config.tp3SellShare)),
      label: "TP3",
      reason: `Take Profit 3 raggiunto (+${rawPriceGainPct.toFixed(1)}% \u2265 +${config.tp3Pct}%).`,
      markTp1: true,
      markTp2: true,
      markTp3: true
    };
  }
  if (!position.tp2Hit && rawPriceGainPct >= config.tp2Pct) {
    return {
      shouldSell: true,
      fractionToSell: Math.min(0.9, Math.max(0.1, config.tp2SellShare)),
      label: "TP2",
      reason: `Take Profit 2 raggiunto (+${rawPriceGainPct.toFixed(1)}% \u2265 +${config.tp2Pct}%).`,
      markTp1: true,
      markTp2: true
    };
  }
  if (!position.tp1Hit && rawPriceGainPct >= config.tp1Pct) {
    return {
      shouldSell: true,
      fractionToSell: Math.min(0.9, Math.max(0.1, config.tp1SellShare)),
      label: "TP1",
      reason: `Take Profit 1 raggiunto (+${rawPriceGainPct.toFixed(1)}% \u2265 +${config.tp1Pct}%).`,
      markTp1: true
    };
  }
  return { shouldSell: false, fractionToSell: 0, label: "MANUAL", reason: "Posizione monitorata nei limiti." };
}
function executePaperSell(position, signal, config, now = Date.now()) {
  const fraction = Math.max(0.05, Math.min(1, signal.fractionToSell));
  const sellFull = fraction >= 0.99;
  const qtyToSell = sellFull ? position.remainingQuantity : position.remainingQuantity * fraction;
  const costSliceEur = sellFull ? position.remainingCostBasisEur : position.remainingCostBasisEur * fraction;
  const entryFeeSliceEur = sellFull ? position.entryFeesEur * (position.remainingCostBasisEur / Math.max(position.initialInvestedEur, 0.01)) : position.entryFeesEur * (costSliceEur / Math.max(position.initialInvestedEur, 0.01));
  const grossProceedsEur = qtyToSell * position.currentPriceUsd * config.usdEurRate;
  const exitCost = estimateTradeCostEur(grossProceedsEur, config, position.currentLiquidityUsd);
  const exitFillPriceUsd = position.currentPriceUsd * (1 - exitCost.slippagePct / 100);
  const proceedsAfterSlippageEur = qtyToSell * exitFillPriceUsd * config.usdEurRate;
  const netProceedsEur = Math.max(0, proceedsAfterSlippageEur - exitCost.feeEur);
  const grossPnlEur = grossProceedsEur - costSliceEur;
  const totalFeesEur = exitCost.feeEur + entryFeeSliceEur;
  const netPnlEur = netProceedsEur - costSliceEur;
  const netPnlPct = costSliceEur > 0 ? netPnlEur / costSliceEur * 100 : 0;
  const closedTrade = {
    id: `tr_${now}_${position.tokenAddress.slice(0, 6)}`,
    positionId: position.id,
    mode: position.mode,
    tokenAddress: position.tokenAddress,
    symbol: position.symbol,
    name: position.name,
    entryPriceUsd: position.entryPriceUsd,
    exitPriceUsd: exitFillPriceUsd,
    investedEur: costSliceEur,
    proceedsEur: netProceedsEur,
    grossPnlEur,
    totalFeesEur,
    entrySlippagePct: position.entrySlippagePct,
    exitSlippagePct: exitCost.slippagePct,
    netPnlEur,
    netPnlPct,
    openedAt: position.openedAt,
    closedAt: now,
    durationMinutes: Math.max(0.1, (now - position.openedAt) / 6e4),
    exitReason: signal.reason,
    sellPortionLabel: sellFull ? "100%" : `${Math.round(fraction * 100)}%`,
    safetyScoreAtEntry: position.safetyScoreAtEntry,
    opportunityScoreAtEntry: position.opportunityScoreAtEntry,
    approvingGroups: position.approvingGroups,
    buyReasons: position.buyReasons,
    entryIndicators: position.entryIndicators,
    verifiedOnChain: false
  };
  if (sellFull) {
    return { updatedPosition: null, closedTrade, proceedsEur: netProceedsEur };
  }
  const remainingQuantity = position.remainingQuantity - qtyToSell;
  const remainingCostBasisEur = position.remainingCostBasisEur - costSliceEur;
  const updatedPosition = {
    ...position,
    remainingQuantity,
    remainingCostBasisEur,
    tp1Hit: position.tp1Hit || Boolean(signal.markTp1),
    tp2Hit: position.tp2Hit || Boolean(signal.markTp2),
    tp3Hit: position.tp3Hit || Boolean(signal.markTp3),
    realizedPnlEur: position.realizedPnlEur + netPnlEur,
    updatedAt: now
  };
  return {
    updatedPosition: refreshPositionMarket(updatedPosition, position.currentPriceUsd, position.currentLiquidityUsd, config, now),
    closedTrade,
    proceedsEur: netProceedsEur
  };
}

// src/engine/backtest.ts
function runStrategyBacktest(trades, params, startingCapitalEur = 50) {
  if (trades.length === 0) {
    return {
      params,
      totalTrades: 0,
      inSampleTrades: 0,
      outOfSampleTrades: 0,
      winRatePct: 0,
      outOfSampleWinRatePct: 0,
      netPnlEur: 0,
      outOfSampleNetPnlEur: 0,
      totalFeesAndSlippageEur: 0,
      profitFactor: 0,
      expectancyEur: 0,
      maxDrawdownPct: 0,
      avgDurationMinutes: 0,
      equityCurve: [{ index: 0, label: "Start", equityEur: startingCapitalEur, segment: "in_sample" }],
      caveat: "Nessuna operazione chiusa disponibile nel registro: esegui prima sessioni di paper trading per attivare la validazione."
    };
  }
  const ordered = [...trades].sort((a, b) => a.closedAt - b.closedAt);
  const splitIdx = Math.max(1, Math.floor(ordered.length * 0.7));
  let equity = startingCapitalEur;
  let peakEquity = startingCapitalEur;
  let maxDrawdownPct = 0;
  let wins = 0;
  let oosWins = 0;
  let oosCount = 0;
  let oosPnl = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let totalFeesAndSlippage = 0;
  let totalDuration = 0;
  const equityCurve = [
    { index: 0, label: "Start", equityEur: round2(startingCapitalEur), segment: "in_sample" }
  ];
  ordered.forEach((tr, idx) => {
    const isOos = idx >= splitIdx;
    const rawMovePct = tr.entryPriceUsd > 0 ? (tr.exitPriceUsd - tr.entryPriceUsd) / tr.entryPriceUsd * 100 : tr.netPnlPct;
    let effectiveMovePct = rawMovePct;
    if (rawMovePct <= -params.stopLossPct) {
      effectiveMovePct = -params.stopLossPct;
    } else if (rawMovePct >= params.tp3Pct) {
      effectiveMovePct = 0.35 * params.tp1Pct + 0.35 * params.tp2Pct + 0.3 * params.tp3Pct;
    } else if (rawMovePct >= params.tp2Pct) {
      effectiveMovePct = 0.35 * params.tp1Pct + 0.35 * params.tp2Pct + 0.3 * Math.max(rawMovePct - params.trailingStopDistancePct, params.tp1Pct);
    } else if (rawMovePct >= params.tp1Pct) {
      effectiveMovePct = 0.35 * params.tp1Pct + 0.65 * Math.max(rawMovePct - params.trailingStopDistancePct * 0.6, 0);
    }
    const roundTripSlippagePct = params.slippageBps / 100 * 2;
    const roundTripFeePct = params.feePct * 2;
    const costEur = tr.investedEur * ((roundTripSlippagePct + roundTripFeePct) / 100) + 0.03;
    const netPnlEur2 = tr.investedEur * (effectiveMovePct / 100) - costEur;
    totalFeesAndSlippage += costEur;
    totalDuration += tr.durationMinutes;
    equity += netPnlEur2;
    peakEquity = Math.max(peakEquity, equity);
    const ddPct = peakEquity > 0 ? (peakEquity - equity) / peakEquity * 100 : 0;
    maxDrawdownPct = Math.max(maxDrawdownPct, ddPct);
    if (netPnlEur2 > 0) {
      wins += 1;
      grossProfit += netPnlEur2;
    } else {
      grossLoss += Math.abs(netPnlEur2);
    }
    if (isOos) {
      oosCount += 1;
      oosPnl += netPnlEur2;
      if (netPnlEur2 > 0) oosWins += 1;
    }
    equityCurve.push({
      index: idx + 1,
      label: tr.symbol,
      equityEur: round2(equity),
      segment: isOos ? "out_of_sample" : "in_sample"
    });
  });
  const netPnlEur = equity - startingCapitalEur;
  const winRatePct = wins / ordered.length * 100;
  const oosWinRatePct = oosCount > 0 ? oosWins / oosCount * 100 : 0;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 9.99 : 0;
  const expectancyEur = netPnlEur / ordered.length;
  return {
    params,
    totalTrades: ordered.length,
    inSampleTrades: splitIdx,
    outOfSampleTrades: oosCount,
    winRatePct: round2(winRatePct),
    outOfSampleWinRatePct: round2(oosWinRatePct),
    netPnlEur: round2(netPnlEur),
    outOfSampleNetPnlEur: round2(oosPnl),
    totalFeesAndSlippageEur: round2(totalFeesAndSlippage),
    profitFactor: round2(profitFactor),
    expectancyEur: round2(expectancyEur),
    maxDrawdownPct: round2(maxDrawdownPct),
    avgDurationMinutes: round2(totalDuration / ordered.length),
    equityCurve,
    caveat: ordered.length < 15 ? "Campione ridotto (<15 operazioni): non trattare questi livelli come statisticamente definitivi. I modelli non possono alterare i limiti di rischio." : "Validazione split 70% in-sample / 30% out-of-sample dopo commissioni e slippage simulati."
  };
}
function round2(n) {
  return Math.round(n * 100) / 100;
}

// src/server/store.ts
import fs from "node:fs";
import path from "node:path";
var DATA_DIR = path.resolve(process.cwd(), "data");
var STATE_FILE = path.join(DATA_DIR, "phantom-hunter-state.json");
function getTodayKey() {
  return (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
}
function createInitialState() {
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
        label: new Date(now).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }),
        equityEur: DEFAULT_RISK_CONFIG.startingCapitalEur,
        realizedPnlEur: 0,
        cashEur: DEFAULT_RISK_CONFIG.startingCapitalEur
      }
    ],
    auditLogs: [
      {
        id: `log_init_${now}`,
        timestamp: now,
        level: "SECURITY",
        category: "Sistema",
        message: "Phantom Hunter AI inizializzato in modalit\xE0 Paper Trading sicura (\u20AC50 sperimentali, max \u20AC5/ordine).",
        details: "Nessuna chiave privata o seed phrase richiesta o memorizzata."
      }
    ],
    operationalWallet: {
      connectedAddress: null,
      walletRole: "operational",
      solBalance: null,
      solEurValue: null,
      tokenHoldings: [],
      recentSignatures: [],
      lastSyncedAt: null,
      rpcSource: process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com",
      syncError: null
    },
    lastScanAt: null,
    lastScanOrigin: null,
    lastScanError: null,
    stats: {
      totalDiscovered: 0,
      totalAnalyzed: 0,
      totalRejected: 0,
      totalSelected: 0,
      scanCycles: 0
    },
    aiInsights: {},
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
      emergencyStopTested: false
    }
  };
}
function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      const initial = createInitialState();
      return {
        ...initial,
        ...parsed,
        riskConfig: { ...initial.riskConfig, ...parsed.riskConfig ?? {} },
        stats: { ...initial.stats, ...parsed.stats ?? {} },
        operationalWallet: { ...initial.operationalWallet, ...parsed.operationalWallet ?? {} },
        verificationFlags: { ...initial.verificationFlags, ...parsed.verificationFlags ?? {} }
      };
    }
  } catch (err) {
    console.error("[Store] Failed to load state, using fresh state:", err);
  }
  return createInitialState();
}
function saveState(state2) {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(state2, null, 2), "utf-8");
  } catch (err) {
    console.error("[Store] Failed to persist state:", err);
  }
}
function appendAuditLog(state2, level, category, message, details) {
  state2.auditLogs.unshift({
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    level,
    category,
    message,
    details
  });
  if (state2.auditLogs.length > 250) {
    state2.auditLogs = state2.auditLogs.slice(0, 250);
  }
}

// src/server/solanaServices.ts
var SOL_MINT = "So11111111111111111111111111111111111111112";
var TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
var TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
function getSolanaRpcUrl() {
  return process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com";
}
function getJupiterApiBase() {
  return process.env.JUPITER_API_BASE?.trim() || "https://lite-api.jup.ag";
}
async function fetchJsonWithTimeout(url, init, timeoutMs = 8e3) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "PhantomHunterAI/1.0",
        ...init?.headers ?? {}
      }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}
async function solanaRpcCall(method, params, timeoutMs = 8e3) {
  const rpcUrl = getSolanaRpcUrl();
  const payload = await fetchJsonWithTimeout(
    rpcUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
    },
    timeoutMs
  );
  if (payload.error) {
    throw new Error(`Solana RPC error (${method}): ${payload.error.message ?? "unknown"}`);
  }
  return payload.result;
}
async function fetchLiveSolRates() {
  try {
    const data = await fetchJsonWithTimeout(
      "https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd,eur",
      void 0,
      6e3
    );
    const solUsd = data?.solana?.usd;
    const solEur = data?.solana?.eur;
    if (solUsd && solEur && solUsd > 20 && solUsd < 2e3 && solEur > 15) {
      return { solUsd, solEur, usdEur: solEur / solUsd };
    }
  } catch {
  }
  try {
    const ds = await fetchJsonWithTimeout(`https://api.dexscreener.com/latest/dex/tokens/${SOL_MINT}`, void 0, 6e3);
    const candidates = (ds?.pairs ?? []).filter((p2) => {
      const q = (p2.quoteToken?.symbol ?? "").toUpperCase();
      const price = Number(p2.priceUsd ?? 0);
      return p2.chainId === "solana" && (q === "USDC" || q === "USDT") && price > 20 && price < 2e3 && Number(p2.liquidity?.usd ?? 0) > 1e5;
    }).sort((a, b) => Number(b.liquidity?.usd ?? 0) - Number(a.liquidity?.usd ?? 0));
    const best = candidates[0];
    const p = Number(best?.priceUsd ?? 0);
    if (p > 20 && p < 2e3) {
      const usdEur = 0.92;
      return { solUsd: p, solEur: p * usdEur, usdEur };
    }
  } catch {
  }
  return null;
}
function mapDexPairToCandidate(p, boostMap) {
  if (p.chainId !== "solana") return null;
  const address = p.baseToken?.address ?? "";
  const symbol = (p.baseToken?.symbol ?? "").trim();
  const priceUsd = Number(p.priceUsd ?? 0);
  if (!address || !symbol || !Number.isFinite(priceUsd) || priceUsd <= 0) return null;
  if (address === SOL_MINT || ["USDC", "USDT", "WSOL", "SOL"].includes(symbol.toUpperCase())) return null;
  const created = p.pairCreatedAt ?? Date.now() - 120 * 6e4;
  const ageMinutes = Math.max(1, (Date.now() - created) / 6e4);
  const socials = p.info?.socials ?? [];
  const hasTwitter = socials.some((s) => (s.type ?? "").toLowerCase() === "twitter");
  const hasTelegram = socials.some((s) => (s.type ?? "").toLowerCase() === "telegram");
  const hasWebsite = (p.info?.websites?.length ?? 0) > 0;
  return {
    address,
    pairAddress: p.pairAddress ?? address,
    dexId: p.dexId ?? "solana-dex",
    symbol,
    name: p.baseToken?.name ?? symbol,
    priceUsd,
    liquidityUsd: Number(p.liquidity?.usd ?? 0),
    fdvUsd: Number(p.fdv ?? p.marketCap ?? 0),
    marketCapUsd: Number(p.marketCap ?? p.fdv ?? 0),
    volume5m: Number(p.volume?.m5 ?? 0),
    volume1h: Number(p.volume?.h1 ?? 0),
    volume6h: Number(p.volume?.h6 ?? 0),
    volume24h: Number(p.volume?.h24 ?? 0),
    priceChange5m: Number(p.priceChange?.m5 ?? 0),
    priceChange1h: Number(p.priceChange?.h1 ?? 0),
    priceChange6h: Number(p.priceChange?.h6 ?? 0),
    priceChange24h: Number(p.priceChange?.h24 ?? 0),
    buys5m: Number(p.txns?.m5?.buys ?? 0),
    sells5m: Number(p.txns?.m5?.sells ?? 0),
    buys1h: Number(p.txns?.h1?.buys ?? 0),
    sells1h: Number(p.txns?.h1?.sells ?? 0),
    buys24h: Number(p.txns?.h24?.buys ?? 0),
    sells24h: Number(p.txns?.h24?.sells ?? 0),
    pairCreatedAt: created,
    ageMinutes,
    hasTwitter,
    hasTelegram,
    hasWebsite,
    boostAmount: Number(p.boosts?.active ?? boostMap.get(address) ?? 0),
    url: p.url ?? `https://dexscreener.com/solana/${p.pairAddress ?? address}`,
    imageUrl: p.info?.imageUrl,
    dataOrigin: "live_dexscreener"
  };
}
async function discoverSolanaCandidates() {
  try {
    const boostMap = /* @__PURE__ */ new Map();
    const discoveredAddresses = /* @__PURE__ */ new Set();
    const [boostsRes, profilesRes] = await Promise.allSettled([
      fetchJsonWithTimeout(
        "https://api.dexscreener.com/token-boosts/latest/v1",
        void 0,
        7e3
      ),
      fetchJsonWithTimeout(
        "https://api.dexscreener.com/token-profiles/latest/v1",
        void 0,
        7e3
      )
    ]);
    if (boostsRes.status === "fulfilled" && Array.isArray(boostsRes.value)) {
      for (const b of boostsRes.value) {
        if (b.chainId === "solana" && b.tokenAddress) {
          discoveredAddresses.add(b.tokenAddress);
          boostMap.set(b.tokenAddress, Number(b.totalAmount ?? 0));
        }
      }
    }
    if (profilesRes.status === "fulfilled" && Array.isArray(profilesRes.value)) {
      for (const p of profilesRes.value) {
        if (p.chainId === "solana" && p.tokenAddress) {
          discoveredAddresses.add(p.tokenAddress);
        }
      }
    }
    const addrList = Array.from(discoveredAddresses).slice(0, 28);
    const pairMap = /* @__PURE__ */ new Map();
    if (addrList.length > 0) {
      const batches = [];
      for (let i = 0; i < addrList.length; i += 25) {
        batches.push(addrList.slice(i, i + 25));
      }
      for (const batch of batches) {
        try {
          const data = await fetchJsonWithTimeout(
            `https://api.dexscreener.com/latest/dex/tokens/${batch.join(",")}`,
            void 0,
            8e3
          );
          for (const pair of data.pairs ?? []) {
            const c = mapDexPairToCandidate(pair, boostMap);
            if (!c) continue;
            const prev = pairMap.get(c.address);
            if (!prev || c.liquidityUsd > prev.liquidityUsd) {
              pairMap.set(c.address, c);
            }
          }
        } catch {
        }
      }
    }
    for (const q of ["pump raydium", "solana meme"]) {
      try {
        const s = await fetchJsonWithTimeout(
          `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(q)}`,
          void 0,
          7e3
        );
        for (const pair of s.pairs ?? []) {
          const c = mapDexPairToCandidate(pair, boostMap);
          if (!c) continue;
          const prev = pairMap.get(c.address);
          if (!prev || c.liquidityUsd > prev.liquidityUsd) {
            pairMap.set(c.address, c);
          }
        }
      } catch {
      }
    }
    const tokens = Array.from(pairMap.values()).sort((a, b) => b.volume1h * 0.6 + b.liquidityUsd * 0.4 - (a.volume1h * 0.6 + a.liquidityUsd * 0.4)).slice(0, 28);
    if (tokens.length > 0) {
      return { tokens, origin: "live_dexscreener", error: null };
    }
    throw new Error("DexScreener ha restituito 0 coppie Solana attive.");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Errore connessione DexScreener";
    return {
      tokens: buildFallbackReferenceCandidates(),
      origin: "fallback_reference",
      error: `Modalit\xE0 offline/fallback attiva (${msg}). Gli ordini live sono bloccati finch\xE9 le API reali non rispondono.`
    };
  }
}
async function fetchPricesForMints(mints) {
  const out = /* @__PURE__ */ new Map();
  if (mints.length === 0) return out;
  const unique = Array.from(new Set(mints)).slice(0, 28);
  try {
    const data = await fetchJsonWithTimeout(
      `https://api.dexscreener.com/latest/dex/tokens/${unique.join(",")}`,
      void 0,
      7e3
    );
    for (const p of data.pairs ?? []) {
      const addr = p.baseToken?.address;
      const price = Number(p.priceUsd ?? 0);
      const liq = Number(p.liquidity?.usd ?? 0);
      if (!addr || price <= 0) continue;
      const prev = out.get(addr);
      if (!prev || liq > prev.liquidityUsd) {
        out.set(addr, { priceUsd: price, liquidityUsd: liq });
      }
    }
  } catch {
  }
  return out;
}
async function enrichTokenOnChain(token) {
  const now = Date.now();
  try {
    const mintInfo = await solanaRpcCall("getAccountInfo", [token.address, { encoding: "jsonParsed" }], 6e3);
    const info = mintInfo?.value?.data?.parsed?.info;
    if (!info) {
      return {
        mintAuthorityRevoked: null,
        freezeAuthorityRevoked: null,
        decimals: null,
        supply: null,
        top1HolderPct: null,
        top10HoldersPct: null,
        largestAccountsChecked: false,
        source: "unavailable",
        checkedAt: now
      };
    }
    const decimals = Number(info.decimals ?? 6);
    const rawSupply = Number(info.supply ?? 0);
    const supply = rawSupply / Math.pow(10, decimals);
    let top1HolderPct = null;
    let top10HoldersPct = null;
    let largestAccountsChecked = false;
    try {
      const largest = await solanaRpcCall("getTokenLargestAccounts", [token.address], 6e3);
      const list = largest?.value ?? [];
      if (list.length > 0 && supply > 0) {
        const amounts = list.map((a) => Number(a.uiAmount ?? Number(a.amount ?? 0) / Math.pow(10, decimals)));
        top1HolderPct = Math.min(100, amounts[0] / supply * 100);
        const top10Sum = amounts.slice(0, 10).reduce((s, v) => s + v, 0);
        top10HoldersPct = Math.min(100, top10Sum / supply * 100);
        largestAccountsChecked = true;
      }
    } catch {
    }
    return {
      mintAuthorityRevoked: info.mintAuthority == null,
      freezeAuthorityRevoked: info.freezeAuthority == null,
      decimals,
      supply,
      top1HolderPct,
      top10HoldersPct,
      largestAccountsChecked,
      source: "solana_rpc",
      checkedAt: now
    };
  } catch {
    return {
      mintAuthorityRevoked: null,
      freezeAuthorityRevoked: null,
      decimals: null,
      supply: null,
      top1HolderPct: null,
      top10HoldersPct: null,
      largestAccountsChecked: false,
      source: "unavailable",
      checkedAt: now
    };
  }
}
async function fetchJupiterQuote(inputMint, outputMint, amountAtomic, slippageBps = 150) {
  const base = getJupiterApiBase();
  const urls = [
    `${base}/swap/v1/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountAtomic}&slippageBps=${slippageBps}`,
    `https://quote-api.jup.ag/v6/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountAtomic}&slippageBps=${slippageBps}`
  ];
  let lastErr;
  for (const url of urls) {
    try {
      const q = await fetchJsonWithTimeout(url, void 0, 7e3);
      if (q && q.outAmount && Number(q.outAmount) > 0) {
        return q;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Jupiter quote non disponibile");
}
async function verifyJupiterRoundTrip(tokenMint, solLamportsIn = "35000000", slippageBps = 150) {
  const now = Date.now();
  try {
    const buyQ = await fetchJupiterQuote(SOL_MINT, tokenMint, solLamportsIn, slippageBps);
    const buyImpact = Math.abs(Number(buyQ.priceImpactPct ?? 0)) * 100;
    const hops = Array.isArray(buyQ.routePlan) ? buyQ.routePlan.length : 1;
    try {
      const sellQ = await fetchJupiterQuote(tokenMint, SOL_MINT, buyQ.outAmount, slippageBps);
      const sellImpact = Math.abs(Number(sellQ.priceImpactPct ?? 0)) * 100;
      const inVal = Number(solLamportsIn);
      const outVal = Number(sellQ.outAmount);
      const roundTripLossPct = inVal > 0 ? Math.max(0, (inVal - outVal) / inVal * 100) : null;
      return {
        sellable: true,
        buyRouteAvailable: true,
        sellRouteAvailable: true,
        buyPriceImpactPct: buyImpact,
        sellPriceImpactPct: sellImpact,
        roundTripLossPct,
        routeHops: hops,
        checkedAt: now,
        source: "jupiter_api"
      };
    } catch {
      return {
        sellable: false,
        buyRouteAvailable: true,
        sellRouteAvailable: false,
        buyPriceImpactPct: buyImpact,
        sellPriceImpactPct: null,
        roundTripLossPct: null,
        routeHops: hops,
        checkedAt: now,
        source: "jupiter_api"
      };
    }
  } catch {
    return {
      sellable: null,
      buyRouteAvailable: null,
      sellRouteAvailable: null,
      buyPriceImpactPct: null,
      sellPriceImpactPct: null,
      roundTripLossPct: null,
      routeHops: null,
      checkedAt: now,
      source: "estimated"
    };
  }
}
async function buildJupiterSwapTransaction(params) {
  const base = getJupiterApiBase();
  const body = JSON.stringify({
    quoteResponse: params.quoteResponse,
    userPublicKey: params.userPublicKey,
    wrapAndUnwrapSol: true,
    dynamicComputeUnitLimit: true,
    prioritizationFeeLamports: params.priorityFeeLamports ?? 1e5
  });
  const urls = [`${base}/swap/v1/swap`, "https://quote-api.jup.ag/v6/swap"];
  let lastErr;
  for (const url of urls) {
    try {
      const data = await fetchJsonWithTimeout(
        url,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body
        },
        1e4
      );
      if (data.swapTransaction) {
        return { swapTransaction: data.swapTransaction, lastValidBlockHeight: data.lastValidBlockHeight };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Impossibile costruire la transazione Jupiter");
}
async function syncWalletOnChain(address, solEurRate) {
  const [balRes, tokRes, tok2022Res, sigRes] = await Promise.allSettled([
    solanaRpcCall("getBalance", [address], 8e3),
    solanaRpcCall(
      "getTokenAccountsByOwner",
      [address, { programId: TOKEN_PROGRAM_ID }, { encoding: "jsonParsed" }],
      8e3
    ),
    solanaRpcCall(
      "getTokenAccountsByOwner",
      [address, { programId: TOKEN_2022_PROGRAM_ID }, { encoding: "jsonParsed" }],
      8e3
    ),
    solanaRpcCall(
      "getSignaturesForAddress",
      [address, { limit: 15 }],
      8e3
    )
  ]);
  if (balRes.status === "rejected") {
    throw balRes.reason instanceof Error ? balRes.reason : new Error("Errore lettura saldo Solana RPC");
  }
  const solBalance = (balRes.value?.value ?? 0) / 1e9;
  const parseAccounts = (res) => res.status === "fulfilled" ? (res.value?.value ?? []).map((item) => {
    const info = item.account?.data?.parsed?.info;
    const amount = Number(info?.tokenAmount?.uiAmount ?? 0);
    const decimals = Number(info?.tokenAmount?.decimals ?? 0);
    return info?.mint && amount > 0 ? { mint: info.mint, amount, decimals } : null;
  }).filter((x) => x !== null) : [];
  const holdingsMap = /* @__PURE__ */ new Map();
  for (const h of [...parseAccounts(tokRes), ...parseAccounts(tok2022Res)]) {
    const prev = holdingsMap.get(h.mint);
    if (prev) {
      prev.amount += h.amount;
    } else {
      holdingsMap.set(h.mint, { ...h });
    }
  }
  const holdings = Array.from(holdingsMap.values());
  const recentSignatures = sigRes.status === "fulfilled" && Array.isArray(sigRes.value) ? sigRes.value : [];
  return {
    connectedAddress: address,
    solBalance,
    solEurValue: solBalance * solEurRate,
    tokenHoldings: holdings,
    recentSignatures,
    lastSyncedAt: Date.now(),
    rpcSource: getSolanaRpcUrl(),
    syncError: null
  };
}
function buildFallbackReferenceCandidates() {
  const now = Date.now();
  return [
    {
      address: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
      pairAddress: "EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKbdjyxbBycU",
      dexId: "raydium",
      symbol: "WIF",
      name: "dogwifhat (Ref)",
      priceUsd: 1.82,
      liquidityUsd: 142e5,
      fdvUsd: 181e7,
      marketCapUsd: 181e7,
      volume5m: 98e3,
      volume1h: 112e4,
      volume6h: 58e5,
      volume24h: 245e5,
      priceChange5m: 1.4,
      priceChange1h: 4.8,
      priceChange6h: 8.2,
      priceChange24h: 12.6,
      buys5m: 142,
      sells5m: 118,
      buys1h: 1620,
      sells1h: 1380,
      buys24h: 28400,
      sells24h: 25900,
      pairCreatedAt: now - 400 * 1440 * 6e4,
      ageMinutes: 400 * 1440,
      hasTwitter: true,
      hasTelegram: true,
      hasWebsite: true,
      boostAmount: 0,
      url: "https://dexscreener.com/solana/EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKbdjyxbBycU",
      dataOrigin: "fallback_reference"
    },
    {
      address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
      pairAddress: "8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj",
      dexId: "orca",
      symbol: "BONK",
      name: "Bonk (Ref)",
      priceUsd: 284e-7,
      liquidityUsd: 98e5,
      fdvUsd: 21e8,
      marketCapUsd: 21e8,
      volume5m: 62e3,
      volume1h: 74e4,
      volume6h: 39e5,
      volume24h: 162e5,
      priceChange5m: 2.1,
      priceChange1h: 6.2,
      priceChange6h: 10.4,
      priceChange24h: 15.1,
      buys5m: 96,
      sells5m: 74,
      buys1h: 1190,
      sells1h: 980,
      buys24h: 19400,
      sells24h: 17100,
      pairCreatedAt: now - 600 * 1440 * 6e4,
      ageMinutes: 600 * 1440,
      hasTwitter: true,
      hasTelegram: true,
      hasWebsite: true,
      boostAmount: 0,
      url: "https://dexscreener.com/solana/8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj",
      dataOrigin: "fallback_reference"
    },
    {
      address: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
      pairAddress: "2wX7P49w2S9y6b1rP2aV7j9mN3p4q5r6s7t8u9v0w1x2",
      dexId: "raydium",
      symbol: "NOVAQ",
      name: "Nova Pulse (Ref)",
      priceUsd: 842e-6,
      liquidityUsd: 64e3,
      fdvUsd: 42e4,
      marketCapUsd: 42e4,
      volume5m: 8400,
      volume1h: 68e3,
      volume6h: 21e4,
      volume24h: 495e3,
      priceChange5m: 4.8,
      priceChange1h: 21.4,
      priceChange6h: 46.2,
      priceChange24h: 72.8,
      buys5m: 26,
      sells5m: 14,
      buys1h: 184,
      sells1h: 108,
      buys24h: 1240,
      sells24h: 920,
      pairCreatedAt: now - 210 * 6e4,
      ageMinutes: 210,
      hasTwitter: true,
      hasTelegram: true,
      hasWebsite: true,
      boostAmount: 100,
      url: "https://dexscreener.com/solana",
      dataOrigin: "fallback_reference"
    },
    {
      address: "9zKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosTest",
      pairAddress: "3yX7P49w2S9y6b1rP2aV7j9mN3p4q5r6s7t8u9v0w3y4",
      dexId: "pumpfun",
      symbol: "SCAMCLAIM",
      name: "Free Airdrop Test (Ref)",
      priceUsd: 12e-6,
      liquidityUsd: 3800,
      fdvUsd: 19e4,
      marketCapUsd: 19e4,
      volume5m: 4200,
      volume1h: 41e3,
      volume6h: 41e3,
      volume24h: 41e3,
      priceChange5m: -29.5,
      priceChange1h: 180,
      priceChange6h: 180,
      priceChange24h: 180,
      buys5m: 19,
      sells5m: 0,
      buys1h: 140,
      sells1h: 0,
      buys24h: 140,
      sells24h: 0,
      pairCreatedAt: now - 8 * 6e4,
      ageMinutes: 8,
      hasTwitter: false,
      hasTelegram: false,
      hasWebsite: false,
      boostAmount: 0,
      url: "https://dexscreener.com/solana",
      dataOrigin: "fallback_reference",
      onChain: {
        mintAuthorityRevoked: false,
        freezeAuthorityRevoked: false,
        decimals: 6,
        supply: 1e9,
        top1HolderPct: 44.2,
        top10HoldersPct: 89.5,
        largestAccountsChecked: true,
        source: "solana_rpc",
        checkedAt: now
      },
      jupiter: {
        sellable: false,
        buyRouteAvailable: true,
        sellRouteAvailable: false,
        buyPriceImpactPct: 4.9,
        sellPriceImpactPct: null,
        roundTripLossPct: null,
        routeHops: 4,
        checkedAt: now,
        source: "jupiter_api"
      }
    }
  ];
}

// server.ts
var app = express();
app.use(express.json({ limit: "2mb" }));
var PORT = Number(process.env.PORT ?? 3e3);
var aiClient = process.env.GEMINI_API_KEY ? new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } }
}) : null;
var state = loadState();
var latestEvaluated = [];
var scanInFlight = false;
function computePortfolioMetrics() {
  const openValueEur = state.positions.reduce((sum, p) => sum + p.remainingCostBasisEur + p.unrealizedPnlEur, 0);
  const investedEur = state.positions.reduce((sum, p) => sum + p.remainingCostBasisEur, 0);
  const equityEur = Math.max(0, state.cashEur + openValueEur);
  const realizedPnlEur = state.closedTrades.reduce((s, t) => s + t.netPnlEur, 0);
  const unrealizedPnlEur = state.positions.reduce((s, p) => s + p.unrealizedPnlEur, 0);
  const totalNetPnlEur = realizedPnlEur + unrealizedPnlEur;
  const totalFeesEur = state.closedTrades.reduce((s, t) => s + t.totalFeesEur, 0) + state.positions.reduce((s, p) => s + p.entryFeesEur, 0);
  const wins = state.closedTrades.filter((t) => t.netPnlEur > 0).length;
  const winRatePct = state.closedTrades.length > 0 ? wins / state.closedTrades.length * 100 : 0;
  let peak = state.riskConfig.startingCapitalEur;
  let maxDrawdownPct = 0;
  for (const pt of state.equityHistory) {
    peak = Math.max(peak, pt.equityEur);
    const dd = peak > 0 ? (peak - pt.equityEur) / peak * 100 : 0;
    maxDrawdownPct = Math.max(maxDrawdownPct, dd);
  }
  const now = Date.now();
  const dayMs = 864e5;
  const dailyPnlEur = state.closedTrades.filter((t) => now - t.closedAt <= dayMs).reduce((s, t) => s + t.netPnlEur, 0);
  const weeklyPnlEur = state.closedTrades.filter((t) => now - t.closedAt <= dayMs * 7).reduce((s, t) => s + t.netPnlEur, 0);
  const monthlyPnlEur = state.closedTrades.filter((t) => now - t.closedAt <= dayMs * 30).reduce((s, t) => s + t.netPnlEur, 0);
  return {
    cashEur: round22(state.cashEur),
    investedEur: round22(investedEur),
    openValueEur: round22(openValueEur),
    equityEur: round22(equityEur),
    realizedPnlEur: round22(realizedPnlEur),
    unrealizedPnlEur: round22(unrealizedPnlEur),
    totalNetPnlEur: round22(totalNetPnlEur),
    totalFeesEur: round22(totalFeesEur),
    winRatePct: round22(winRatePct),
    maxDrawdownPct: round22(maxDrawdownPct),
    dailyLossPct: round22(computeDailyLossPct(state.dayStartEquityEur, equityEur)),
    dailyPnlEur: round22(dailyPnlEur),
    weeklyPnlEur: round22(weeklyPnlEur),
    monthlyPnlEur: round22(monthlyPnlEur)
  };
}
function round22(n) {
  return Math.round(n * 100) / 100;
}
function recordEquitySnapshot() {
  const m = computePortfolioMetrics();
  const now = Date.now();
  state.equityHistory.push({
    timestamp: now,
    label: new Date(now).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    equityEur: m.equityEur,
    realizedPnlEur: m.realizedPnlEur,
    cashEur: m.cashEur
  });
  if (state.equityHistory.length > 120) {
    state.equityHistory = state.equityHistory.slice(-120);
  }
}
function rollDayIfNeeded() {
  const today = getTodayKey();
  if (state.dayStartDate !== today) {
    const m = computePortfolioMetrics();
    state.dayStartDate = today;
    state.dayStartEquityEur = m.equityEur;
    appendAuditLog(state, "INFO", "Rischio", `Nuova giornata contabile (${today}): equity di riferimento \u20AC${m.equityEur.toFixed(2)}.`);
  }
}
function getRiskCtx() {
  const m = computePortfolioMetrics();
  return {
    config: state.riskConfig,
    cashEur: state.cashEur,
    dayStartEquityEur: state.dayStartEquityEur,
    currentEquityEur: m.equityEur,
    openPositions: state.positions,
    emergencyStop: state.emergencyStop,
    consecutiveApiErrors: state.consecutiveApiErrors,
    operationalSolBalance: state.operationalWallet.solBalance
  };
}
async function runScanCycle(reason = "auto") {
  if (scanInFlight) {
    return {
      evaluated: latestEvaluated,
      origin: state.lastScanOrigin ?? "live_dexscreener",
      error: null
    };
  }
  scanInFlight = true;
  try {
    rollDayIfNeeded();
    const liveRates = await fetchLiveSolRates();
    if (liveRates) {
      state.riskConfig.solEurRate = round22(liveRates.solEur);
      state.riskConfig.usdEurRate = Math.round(liveRates.usdEur * 1e4) / 1e4;
    }
    const discovery = await discoverSolanaCandidates();
    state.lastScanAt = Date.now();
    state.lastScanOrigin = discovery.origin;
    state.lastScanError = discovery.error;
    state.stats.scanCycles += 1;
    if (discovery.origin === "live_dexscreener") {
      state.consecutiveApiErrors = 0;
      state.verificationFlags.realScannerVerified = true;
      state.verificationFlags.realTokenAnalyzed = true;
    } else {
      state.consecutiveApiErrors += 1;
      if (state.consecutiveApiErrors >= state.riskConfig.maxConsecutiveApiErrors && !state.emergencyStop) {
        state.emergencyStop = true;
        state.emergencyStopReason = `Auto-stop anomalie API dopo ${state.consecutiveApiErrors} errori consecutivi.`;
        appendAuditLog(state, "CRITICAL", "Sicurezza", state.emergencyStopReason);
      }
    }
    const enrichedTokens = [...discovery.tokens];
    if (discovery.origin === "live_dexscreener") {
      const topToVerify = enrichedTokens.slice(0, 4);
      await Promise.allSettled(
        topToVerify.map(async (tok, idx) => {
          const [onChain, jup] = await Promise.all([
            enrichTokenOnChain(tok),
            verifyJupiterRoundTrip(tok.address, "35000000", state.riskConfig.maxSlippageBps)
          ]);
          enrichedTokens[idx] = { ...tok, onChain, jupiter: jup };
        })
      );
    }
    const evaluated = enrichedTokens.map((t) => evaluateTokenCandidate(t, getRiskCtx())).sort((a, b) => b.compositeScore - a.compositeScore);
    latestEvaluated = evaluated;
    const approvedCount = evaluated.filter((e) => e.verdict === "APPROVATO").length;
    const rejectedCount = evaluated.filter((e) => e.verdict === "SCARTATO").length;
    if (rejectedCount > 0) state.verificationFlags.rugDetectionTested = true;
    state.stats.totalDiscovered += evaluated.length;
    state.stats.totalAnalyzed += evaluated.length;
    state.stats.totalRejected += rejectedCount;
    state.stats.totalSelected += approvedCount;
    if (state.positions.length > 0) {
      const priceMap = await fetchPricesForMints(state.positions.map((p) => p.tokenAddress));
      const candidateByMint = new Map(enrichedTokens.map((t) => [t.address, t]));
      const nextPositions = [];
      for (const pos of state.positions) {
        const live = priceMap.get(pos.tokenAddress);
        const latestTok = candidateByMint.get(pos.tokenAddress);
        const updated = refreshPositionMarket(
          pos,
          live?.priceUsd ?? latestTok?.priceUsd ?? pos.currentPriceUsd,
          live?.liquidityUsd ?? latestTok?.liquidityUsd ?? pos.currentLiquidityUsd,
          state.riskConfig
        );
        if (state.emergencyStop) {
          nextPositions.push(updated);
          continue;
        }
        const sellSignal = evaluateAutoSellSignal(updated, state.riskConfig, latestTok);
        if (sellSignal.shouldSell && pos.mode === "paper") {
          const { updatedPosition, closedTrade, proceedsEur } = executePaperSell(
            updated,
            sellSignal,
            state.riskConfig
          );
          state.cashEur += proceedsEur;
          state.closedTrades.unshift(closedTrade);
          state.verificationFlags.netProfitCalculated = true;
          state.verificationFlags.paperTradeSimulated = true;
          appendAuditLog(
            state,
            "EXECUTION",
            `Auto-Sell (${sellSignal.label})`,
            `${closedTrade.symbol} venduto (${closedTrade.sellPortionLabel}) \xB7 Net ${closedTrade.netPnlEur >= 0 ? "+" : ""}\u20AC${closedTrade.netPnlEur.toFixed(2)}`,
            sellSignal.reason
          );
          if (updatedPosition) nextPositions.push(updatedPosition);
        } else if (sellSignal.shouldSell && pos.mode === "live_assisted") {
          const existingPending = state.pendingLiveOrders.some(
            (o) => o.tokenAddress === pos.tokenAddress && o.side === "SELL" && o.status === "AWAITING_SIGNATURE"
          );
          if (!existingPending) {
            state.pendingLiveOrders.unshift({
              id: `ord_${Date.now()}_${pos.symbol}`,
              tokenAddress: pos.tokenAddress,
              symbol: pos.symbol,
              name: pos.name,
              side: "SELL",
              amountEur: updated.remainingCostBasisEur * sellSignal.fractionToSell,
              expectedPriceUsd: updated.currentPriceUsd,
              slippageBps: state.riskConfig.maxSlippageBps,
              safetyScore: updated.safetyScoreAtEntry,
              opportunityScore: updated.opportunityScoreAtEntry,
              reason: sellSignal.reason,
              createdAt: Date.now(),
              status: "AWAITING_SIGNATURE"
            });
            appendAuditLog(state, "WARN", "Live Sell Alert", `Richiesta firma Phantom per vendere ${pos.symbol}: ${sellSignal.reason}`);
          }
          nextPositions.push(updated);
        } else {
          nextPositions.push(updated);
        }
      }
      state.positions = nextPositions;
    }
    const metricsAfterMtM = computePortfolioMetrics();
    const dailyLoss = computeDailyLossPct(state.dayStartEquityEur, metricsAfterMtM.equityEur);
    if (dailyLoss >= state.riskConfig.dailyLossLimitPct && !state.emergencyStop) {
      state.emergencyStop = true;
      state.emergencyStopReason = `Limite perdita giornaliera superato (${dailyLoss.toFixed(2)}% \u2265 ${state.riskConfig.dailyLossLimitPct}%). Bot fermato automaticamente.`;
      appendAuditLog(state, "CRITICAL", "Risk Stop", state.emergencyStopReason);
    }
    if (!state.emergencyStop && state.riskConfig.autoTradingEnabled && reason !== "init_only") {
      const ctx = getRiskCtx();
      const gate = checkGlobalRiskGates(ctx);
      if (gate.allowed) {
        const twoHoursMs = 2 * 60 * 60 * 1e3;
        const nowTs = Date.now();
        const candidatesToBuy = evaluated.filter((e) => {
          if (e.verdict !== "APPROVATO" || e.token.dataOrigin !== "live_dexscreener") return false;
          if (state.positions.some((p) => p.tokenAddress === e.token.address)) return false;
          const recentLoss = state.closedTrades.some(
            (t) => t.tokenAddress === e.token.address && t.netPnlEur < 0 && nowTs - t.closedAt < twoHoursMs
          );
          return !recentLoss;
        });
        if (candidatesToBuy.length > 0) {
          const top = candidatesToBuy[0];
          const sizeEur = calculateSafeOrderSizeEur(ctx, top.safetyScore);
          if (sizeEur >= 1) {
            if (state.riskConfig.mode === "paper") {
              const pos = openPaperPosition(top, sizeEur, state.riskConfig);
              state.cashEur = Math.max(0, state.cashEur - sizeEur);
              state.positions.unshift(pos);
              state.verificationFlags.paperTradeSimulated = true;
              appendAuditLog(
                state,
                "EXECUTION",
                "Auto-Buy (Paper)",
                `Acquistato ${pos.symbol} per \u20AC${sizeEur.toFixed(2)} @ $${pos.entryPriceUsd.toPrecision(5)} (Sicurezza ${top.safetyScore}, Opp ${top.opportunityScore})`,
                top.buyReasons.join(" \xB7 ")
              );
            } else {
              const exists = state.pendingLiveOrders.some(
                (o) => o.tokenAddress === top.token.address && o.side === "BUY" && o.status === "AWAITING_SIGNATURE"
              );
              if (!exists) {
                const lamports = Math.round(sizeEur / Math.max(state.riskConfig.solEurRate, 1) * 1e9);
                state.pendingLiveOrders.unshift({
                  id: `ord_${Date.now()}_${top.token.symbol}`,
                  tokenAddress: top.token.address,
                  symbol: top.token.symbol,
                  name: top.token.name,
                  side: "BUY",
                  amountEur: sizeEur,
                  amountLamports: String(lamports),
                  expectedPriceUsd: top.token.priceUsd,
                  slippageBps: state.riskConfig.maxSlippageBps,
                  safetyScore: top.safetyScore,
                  opportunityScore: top.opportunityScore,
                  reason: `Approvato da ${top.buyReasons.slice(0, 2).join(", ")}`,
                  createdAt: Date.now(),
                  status: "AWAITING_SIGNATURE"
                });
                appendAuditLog(
                  state,
                  "WARN",
                  "Live Buy Queued",
                  `Opportunit\xE0 live ${top.token.symbol} (\u20AC${sizeEur.toFixed(2)}) in attesa di firma Phantom autorizzata.`
                );
              }
            }
          }
        }
      }
    }
    recordEquitySnapshot();
    saveState(state);
    return { evaluated, origin: discovery.origin, error: discovery.error };
  } finally {
    scanInFlight = false;
  }
}
var monitorInFlight = false;
async function monitorOpenPositionsOnly() {
  if (monitorInFlight || scanInFlight || state.emergencyStop || state.positions.length === 0) return;
  monitorInFlight = true;
  try {
    const priceMap = await fetchPricesForMints(state.positions.map((p) => p.tokenAddress));
    if (priceMap.size === 0) return;
    const candidateByMint = new Map(latestEvaluated.map((e) => [e.token.address, e.token]));
    let changed = false;
    const nextPositions = [];
    for (const pos of state.positions) {
      const live = priceMap.get(pos.tokenAddress);
      const latestTok = candidateByMint.get(pos.tokenAddress);
      const updated = refreshPositionMarket(
        pos,
        live?.priceUsd ?? latestTok?.priceUsd ?? pos.currentPriceUsd,
        live?.liquidityUsd ?? latestTok?.liquidityUsd ?? pos.currentLiquidityUsd,
        state.riskConfig
      );
      if (live) changed = true;
      const sellSignal = evaluateAutoSellSignal(updated, state.riskConfig, latestTok);
      if (sellSignal.shouldSell && pos.mode === "paper") {
        const { updatedPosition, closedTrade, proceedsEur } = executePaperSell(
          updated,
          sellSignal,
          state.riskConfig
        );
        state.cashEur += proceedsEur;
        state.closedTrades.unshift(closedTrade);
        state.verificationFlags.netProfitCalculated = true;
        state.verificationFlags.paperTradeSimulated = true;
        appendAuditLog(
          state,
          "EXECUTION",
          `Auto-Sell Fast (${sellSignal.label})`,
          `${closedTrade.symbol} venduto (${closedTrade.sellPortionLabel}) \xB7 Net ${closedTrade.netPnlEur >= 0 ? "+" : ""}\u20AC${closedTrade.netPnlEur.toFixed(2)}`,
          sellSignal.reason
        );
        changed = true;
        if (updatedPosition) nextPositions.push(updatedPosition);
      } else if (sellSignal.shouldSell && pos.mode === "live_assisted") {
        const exists = state.pendingLiveOrders.some(
          (o) => o.tokenAddress === pos.tokenAddress && o.side === "SELL" && o.status === "AWAITING_SIGNATURE"
        );
        if (!exists) {
          state.pendingLiveOrders.unshift({
            id: `ord_${Date.now()}_${pos.symbol}`,
            tokenAddress: pos.tokenAddress,
            symbol: pos.symbol,
            name: pos.name,
            side: "SELL",
            amountEur: updated.remainingCostBasisEur * sellSignal.fractionToSell,
            expectedPriceUsd: updated.currentPriceUsd,
            slippageBps: state.riskConfig.maxSlippageBps,
            safetyScore: updated.safetyScoreAtEntry,
            opportunityScore: updated.opportunityScoreAtEntry,
            reason: sellSignal.reason,
            createdAt: Date.now(),
            status: "AWAITING_SIGNATURE"
          });
          appendAuditLog(state, "WARN", "Live Sell Alert", `Richiesta firma Phantom per vendere ${pos.symbol}: ${sellSignal.reason}`);
          changed = true;
        }
        nextPositions.push(updated);
      } else {
        nextPositions.push(updated);
      }
    }
    if (changed) {
      state.positions = nextPositions;
      const metricsAfterMtM = computePortfolioMetrics();
      const dailyLoss = computeDailyLossPct(state.dayStartEquityEur, metricsAfterMtM.equityEur);
      if (dailyLoss >= state.riskConfig.dailyLossLimitPct && !state.emergencyStop) {
        state.emergencyStop = true;
        state.emergencyStopReason = `Limite perdita giornaliera superato (${dailyLoss.toFixed(2)}% \u2265 ${state.riskConfig.dailyLossLimitPct}%). Bot fermato automaticamente.`;
        appendAuditLog(state, "CRITICAL", "Risk Stop", state.emergencyStopReason);
      }
      recordEquitySnapshot();
      saveState(state);
    }
  } finally {
    monitorInFlight = false;
  }
}
function summarizeEvaluated(item) {
  return {
    ...item,
    analyzers: []
  };
}
app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    status: "ready",
    uptimeSec: Math.round(process.uptime()),
    scanCycles: state.stats.scanCycles,
    tokensLoaded: latestEvaluated.length
  });
});
app.get("/api/state", (_req, res) => {
  res.json({
    state,
    metrics: computePortfolioMetrics(),
    evaluatedCount: latestEvaluated.length,
    evaluatedTokens: latestEvaluated.map(summarizeEvaluated),
    geminiAvailable: Boolean(aiClient)
  });
});
app.get("/api/scanner/token/:mint", (req, res) => {
  const mint = String(req.params.mint || "").trim();
  const found = latestEvaluated.find((e) => e.token.address === mint);
  if (!found) {
    res.status(404).json({ ok: false, error: "Token non trovato nello scanner attivo." });
    return;
  }
  res.json({ ok: true, evaluated: found });
});
app.post("/api/scanner/scan", async (_req, res) => {
  try {
    const result = await runScanCycle("manual");
    res.json({
      ok: true,
      origin: result.origin,
      error: result.error,
      evaluatedTokens: result.evaluated.map(summarizeEvaluated),
      state,
      metrics: computePortfolioMetrics()
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Errore scansione" });
  }
});
app.post("/api/scanner/enrich/:mint", async (req, res) => {
  try {
    const mint = String(req.params.mint || "").trim();
    const target = latestEvaluated.find((e) => e.token.address === mint);
    if (!target) {
      res.status(404).json({ ok: false, error: "Token non trovato nello scanner attivo." });
      return;
    }
    const [onChain, jupiter] = await Promise.all([
      enrichTokenOnChain(target.token),
      verifyJupiterRoundTrip(mint, "35000000", state.riskConfig.maxSlippageBps)
    ]);
    const updatedToken = { ...target.token, onChain, jupiter };
    const reevaluated = evaluateTokenCandidate(updatedToken, getRiskCtx());
    latestEvaluated = latestEvaluated.map((e) => e.token.address === mint ? reevaluated : e);
    appendAuditLog(
      state,
      "INFO",
      "Verifica On-Chain",
      `Controllo approfondito ${target.token.symbol}: mint ${onChain?.mintAuthorityRevoked === true ? "revocata" : onChain?.mintAuthorityRevoked === false ? "ATTIVA" : "N/D"} \xB7 Jupiter sell ${jupiter?.sellable === true ? "OK" : jupiter?.sellable === false ? "BLOCCATA" : "N/D"}`
    );
    saveState(state);
    res.json({ ok: true, evaluated: reevaluated, state });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Errore verifica on-chain" });
  }
});
app.post("/api/trade/paper-buy", (req, res) => {
  const { tokenAddress, amountEur } = req.body ?? {};
  if (state.emergencyStop) {
    res.status(400).json({ ok: false, error: "EMERGENCY STOP attivo. Disattivare il blocco prima di operare." });
    return;
  }
  const evaluated = latestEvaluated.find((e) => e.token.address === tokenAddress);
  if (!evaluated) {
    res.status(404).json({ ok: false, error: "Token non trovato nello scanner." });
    return;
  }
  const gate = checkGlobalRiskGates(getRiskCtx());
  if (!gate.allowed) {
    res.status(400).json({ ok: false, error: gate.reasons[0] });
    return;
  }
  const requested = Number(amountEur ?? evaluated.suggestedSizeEur);
  const safeSize = Math.min(requested, state.riskConfig.maxSingleBuyEur, state.cashEur);
  if (!Number.isFinite(safeSize) || safeSize < 1) {
    res.status(400).json({ ok: false, error: "Importo non valido o capitale insufficiente (min \u20AC1)." });
    return;
  }
  if (evaluated.token.onChain?.freezeAuthorityRevoked === false || evaluated.token.jupiter?.sellable === false) {
    res.status(400).json({ ok: false, error: "Acquisto bloccato dai controlli di sicurezza anti-rug." });
    return;
  }
  if (state.positions.some((p) => p.tokenAddress === tokenAddress)) {
    res.status(400).json({ ok: false, error: "Posizione gi\xE0 aperta su questo token." });
    return;
  }
  const pos = openPaperPosition(evaluated, safeSize, state.riskConfig);
  state.cashEur = Math.max(0, state.cashEur - safeSize);
  state.positions.unshift(pos);
  state.verificationFlags.paperTradeSimulated = true;
  appendAuditLog(
    state,
    "EXECUTION",
    "Paper Buy Manuale",
    `Acquistato ${pos.symbol} per \u20AC${safeSize.toFixed(2)} @ $${pos.entryPriceUsd.toPrecision(5)} (Fee \u20AC${pos.entryFeesEur.toFixed(3)}, Slippage ${pos.entrySlippagePct.toFixed(2)}%)`
  );
  recordEquitySnapshot();
  saveState(state);
  res.json({ ok: true, position: pos, state, metrics: computePortfolioMetrics() });
});
app.post("/api/trade/paper-sell", (req, res) => {
  const { positionId, fraction } = req.body ?? {};
  const idx = state.positions.findIndex((p) => p.id === positionId);
  if (idx === -1) {
    res.status(404).json({ ok: false, error: "Posizione non trovata." });
    return;
  }
  const pos = state.positions[idx];
  const f = Math.max(0.1, Math.min(1, Number(fraction ?? 1)));
  const { updatedPosition, closedTrade, proceedsEur } = executePaperSell(
    pos,
    { shouldSell: true, fractionToSell: f, label: "MANUAL", reason: `Vendita manuale (${Math.round(f * 100)}%)` },
    state.riskConfig
  );
  state.cashEur += proceedsEur;
  if (updatedPosition) {
    state.positions[idx] = updatedPosition;
  } else {
    state.positions.splice(idx, 1);
  }
  state.closedTrades.unshift(closedTrade);
  state.verificationFlags.netProfitCalculated = true;
  state.verificationFlags.paperTradeSimulated = true;
  appendAuditLog(
    state,
    "EXECUTION",
    "Paper Sell Manuale",
    `${closedTrade.symbol} venduto (${closedTrade.sellPortionLabel}) \xB7 Net ${closedTrade.netPnlEur >= 0 ? "+" : ""}\u20AC${closedTrade.netPnlEur.toFixed(2)}`
  );
  recordEquitySnapshot();
  saveState(state);
  res.json({ ok: true, closedTrade, state, metrics: computePortfolioMetrics() });
});
app.post("/api/config", (req, res) => {
  const patch = req.body;
  const safePatch = {};
  const numericBounds = [
    ["startingCapitalEur", 10, 1e4],
    ["maxSingleBuyEur", 1, 500],
    ["maxOpenPositions", 1, 10],
    ["solGasReserve", 0.01, 5],
    ["dailyLossLimitPct", 1, 25],
    ["stopLossPct", 3, 50],
    ["tp1Pct", 5, 200],
    ["tp1SellShare", 0.1, 0.9],
    ["tp2Pct", 10, 400],
    ["tp2SellShare", 0.1, 0.9],
    ["tp3Pct", 20, 1e3],
    ["trailingStopActivationPct", 5, 100],
    ["trailingStopDistancePct", 2, 40],
    ["liquidityDropExitPct", 10, 70],
    ["maxSlippageBps", 25, 500],
    ["priorityFeeSol", 1e-5, 0.01],
    ["minLiquidityUsd", 3e3, 1e6],
    ["minSafetyScore", 40, 95],
    ["minOpportunityScore", 30, 95]
  ];
  for (const [k, min, max] of numericBounds) {
    if (patch[k] !== void 0) {
      const n = Number(patch[k]);
      if (Number.isFinite(n)) {
        safePatch[k] = Math.max(min, Math.min(max, n));
      }
    }
  }
  if (typeof patch.autoTradingEnabled === "boolean") safePatch.autoTradingEnabled = patch.autoTradingEnabled;
  if (typeof patch.autoScannerEnabled === "boolean") safePatch.autoScannerEnabled = patch.autoScannerEnabled;
  if (patch.mode === "paper" || patch.mode === "live_assisted") safePatch.mode = patch.mode;
  state.riskConfig = { ...state.riskConfig, ...safePatch };
  appendAuditLog(state, "SECURITY", "Configurazione Rischio", "Parametri di rischio aggiornati dal proprietario.", JSON.stringify(safePatch));
  saveState(state);
  res.json({ ok: true, state, metrics: computePortfolioMetrics() });
});
app.post("/api/control/emergency-stop", (req, res) => {
  const active = Boolean(req.body?.active);
  const reason = String(req.body?.reason ?? (active ? "Blocco manuale di emergenza attivato dal proprietario." : "Sistema riarmato manualmente dopo verifica."));
  state.emergencyStop = active;
  state.emergencyStopReason = active ? reason : null;
  if (active) {
    state.riskConfig.autoTradingEnabled = false;
    state.pendingLiveOrders = state.pendingLiveOrders.map(
      (o) => o.status === "AWAITING_SIGNATURE" ? { ...o, status: "REJECTED", errorMessage: "Annullato da EMERGENCY STOP" } : o
    );
    state.verificationFlags.emergencyStopTested = true;
    appendAuditLog(state, "CRITICAL", "EMERGENCY STOP", reason);
  } else {
    state.consecutiveApiErrors = 0;
    appendAuditLog(state, "SECURITY", "Riarmo Sistema", reason);
  }
  saveState(state);
  res.json({ ok: true, state, metrics: computePortfolioMetrics() });
});
app.post("/api/control/reset-paper", (_req, res) => {
  const keepWallet = state.operationalWallet;
  const keepConfig = { ...state.riskConfig, autoTradingEnabled: true };
  state = createInitialState();
  state.riskConfig = keepConfig;
  state.cashEur = keepConfig.startingCapitalEur;
  state.dayStartEquityEur = keepConfig.startingCapitalEur;
  state.operationalWallet = keepWallet;
  state.equityHistory = [{
    timestamp: Date.now(),
    label: (/* @__PURE__ */ new Date()).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }),
    equityEur: keepConfig.startingCapitalEur,
    realizedPnlEur: 0,
    cashEur: keepConfig.startingCapitalEur
  }];
  appendAuditLog(state, "INFO", "Reset Paper", `Portafoglio Paper resettato a \u20AC${keepConfig.startingCapitalEur.toFixed(2)}.`);
  saveState(state);
  res.json({ ok: true, state, metrics: computePortfolioMetrics() });
});
app.post("/api/wallet/sync", async (req, res) => {
  const address = String(req.body?.address ?? "").trim();
  const walletRole = req.body?.walletRole === "main_readonly" ? "main_readonly" : "operational";
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
    res.status(400).json({ ok: false, error: "Indirizzo pubblico Solana non valido." });
    return;
  }
  try {
    const synced = await syncWalletOnChain(address, state.riskConfig.solEurRate);
    state.operationalWallet = { ...synced, walletRole };
    state.verificationFlags.realPhantomConnected = true;
    state.verificationFlags.realBalanceRead = true;
    appendAuditLog(
      state,
      "SECURITY",
      "Phantom Collegato",
      `Wallet (${walletRole === "operational" ? "Operativo" : "Principale sola lettura"}) ${address.slice(0, 4)}\u2026${address.slice(-4)} \xB7 Saldo ${synced.solBalance.toFixed(4)} SOL`
    );
    saveState(state);
    res.json({ ok: true, wallet: state.operationalWallet, state });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Impossibile leggere il saldo da Solana RPC";
    state.operationalWallet = {
      ...state.operationalWallet,
      connectedAddress: address,
      walletRole,
      syncError: msg
    };
    saveState(state);
    res.status(502).json({ ok: false, error: msg, wallet: state.operationalWallet });
  }
});
app.post("/api/wallet/disconnect", (_req, res) => {
  state.operationalWallet = {
    ...state.operationalWallet,
    connectedAddress: null,
    solBalance: null,
    solEurValue: null,
    tokenHoldings: [],
    recentSignatures: [],
    lastSyncedAt: null,
    syncError: null
  };
  appendAuditLog(state, "INFO", "Wallet", "Disconnesso Phantom Wallet.");
  saveState(state);
  res.json({ ok: true, state });
});
app.post("/api/jupiter/prepare-swap", async (req, res) => {
  const { inputMint, outputMint, amountAtomic, userPublicKey, slippageBps, orderId } = req.body ?? {};
  if (!inputMint || !outputMint || !amountAtomic || !userPublicKey) {
    res.status(400).json({ ok: false, error: "Parametri swap incompleti." });
    return;
  }
  if (state.emergencyStop) {
    res.status(400).json({ ok: false, error: "EMERGENCY STOP attivo: impossibile preparare transazioni." });
    return;
  }
  if (state.operationalWallet.walletRole === "main_readonly") {
    res.status(400).json({ ok: false, error: "Sicurezza: collega un wallet OPERATIVO separato per firmare swap live." });
    return;
  }
  try {
    const quote = await fetchJupiterQuote(
      String(inputMint),
      String(outputMint),
      String(amountAtomic),
      Number(slippageBps ?? state.riskConfig.maxSlippageBps)
    );
    const tx = await buildJupiterSwapTransaction({
      quoteResponse: quote,
      userPublicKey: String(userPublicKey),
      priorityFeeLamports: Math.round(state.riskConfig.priorityFeeSol * 1e9)
    });
    state.verificationFlags.liveTestSwapAuthorized = true;
    appendAuditLog(state, "SECURITY", "Jupiter Swap Preparato", `Transazione generata per firma Phantom (${orderId ?? "manuale"}) \xB7 outAmount ${quote.outAmount}`);
    saveState(state);
    res.json({ ok: true, quote, swapTransaction: tx.swapTransaction, lastValidBlockHeight: tx.lastValidBlockHeight });
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : "Errore preparazione swap Jupiter" });
  }
});
app.post("/api/solana/confirm-tx", async (req, res) => {
  const { signature, orderId, side } = req.body ?? {};
  if (!signature || typeof signature !== "string") {
    res.status(400).json({ ok: false, error: "Signature mancante." });
    return;
  }
  try {
    const statusRes = await solanaRpcCall("getSignatureStatuses", [[signature], { searchTransactionHistory: true }], 8e3);
    const info = statusRes?.value?.[0];
    const confirmed = Boolean(info && (info.confirmationStatus === "confirmed" || info.confirmationStatus === "finalized") && !info.err);
    if (orderId) {
      state.pendingLiveOrders = state.pendingLiveOrders.map(
        (o) => o.id === orderId ? {
          ...o,
          txSignature: signature,
          status: info?.err ? "FAILED" : confirmed ? "CONFIRMED" : "AWAITING_SIGNATURE",
          errorMessage: info?.err ? JSON.stringify(info.err) : void 0
        } : o
      );
    }
    if (confirmed) {
      if (side === "BUY") state.verificationFlags.onChainBuyConfirmed = true;
      if (side === "SELL") state.verificationFlags.onChainSellConfirmed = true;
      appendAuditLog(state, "EXECUTION", "On-Chain Confermato", `Transazione ${side ?? "SWAP"} confermata: ${signature.slice(0, 12)}\u2026`, `https://solscan.io/tx/${signature}`);
      saveState(state);
    }
    res.json({ ok: true, confirmed, status: info ?? null, state });
  } catch (err) {
    res.status(502).json({ ok: false, error: err instanceof Error ? err.message : "Errore verifica conferma Solana RPC" });
  }
});
app.post("/api/backtest", (req, res) => {
  const params = req.body ?? {};
  const result = runStrategyBacktest(
    state.closedTrades,
    {
      stopLossPct: Number(params.stopLossPct ?? state.riskConfig.stopLossPct),
      tp1Pct: Number(params.tp1Pct ?? state.riskConfig.tp1Pct),
      tp2Pct: Number(params.tp2Pct ?? state.riskConfig.tp2Pct),
      tp3Pct: Number(params.tp3Pct ?? state.riskConfig.tp3Pct),
      trailingStopDistancePct: Number(params.trailingStopDistancePct ?? state.riskConfig.trailingStopDistancePct),
      slippageBps: Number(params.slippageBps ?? state.riskConfig.maxSlippageBps),
      feePct: Number(params.feePct ?? state.riskConfig.dexFeePct)
    },
    state.riskConfig.startingCapitalEur
  );
  res.json({ ok: true, result });
});
app.post("/api/ai/analyze-token", async (req, res) => {
  if (!aiClient) {
    res.status(503).json({
      ok: false,
      error: "Chiave GEMINI_API_KEY non configurata sul server. I 100 analizzatori deterministici restano pienamente operativi."
    });
    return;
  }
  const tokenAddress = String(req.body?.tokenAddress ?? "");
  const evaluated = latestEvaluated.find((e) => e.token.address === tokenAddress);
  if (!evaluated) {
    res.status(404).json({ ok: false, error: "Token non presente nello scanner." });
    return;
  }
  try {
    const prompt = `Analizza questo token Solana per una strategia memecoin prudente (capitale test \u20AC50, max ordine \u20AC5, stop loss -15%, TP1 +25%).
Dati reali:
- Nome/Simbolo: ${evaluated.token.name} (${evaluated.token.symbol})
- DEX: ${evaluated.token.dexId}
- Liquidit\xE0: $${Math.round(evaluated.token.liquidityUsd)}
- FDV: $${Math.round(evaluated.token.fdvUsd)}
- Vol 5m / 1h / 24h: $${Math.round(evaluated.token.volume5m)} / $${Math.round(evaluated.token.volume1h)} / $${Math.round(evaluated.token.volume24h)}
- \u03945m / \u03941h / \u039424h: ${evaluated.token.priceChange5m}% / ${evaluated.token.priceChange1h}% / ${evaluated.token.priceChange24h}%
- Buys/Sells 1h: ${evaluated.token.buys1h} / ${evaluated.token.sells1h}
- Punteggio Sicurezza (100 analizzatori): ${evaluated.safetyScore}/100
- Punteggio Opportunit\xE0: ${evaluated.opportunityScore}/100
- Rischi critici rilevati: ${evaluated.criticalRisks.join("; ") || "nessuno"}
- On-chain mint revocata: ${String(evaluated.token.onChain?.mintAuthorityRevoked)}
- On-chain freeze revocata: ${String(evaluated.token.onChain?.freezeAuthorityRevoked)}
- Jupiter vendibile: ${String(evaluated.token.jupiter?.sellable)}
Rispondi SOLO in italiano e in formato JSON rigoroso. Sii critico, concreto e prudente: non promettere mai guadagni.`;
    const interaction = await aiClient.interactions.create({
      model: "gemini-helium",
      input: prompt,
      system_instruction: "Sei un quantitativo senior e revisore sicurezza DeFi Solana. Fornisci valutazioni sobrie, basate esclusivamente sui numeri ricevuti, evidenziando prima i rischi di rug pull, slippage e liquidit\xE0.",
      store: false,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            summary: { type: "string" },
            strengths: { type: "array", items: { type: "string" } },
            risks: { type: "array", items: { type: "string" } },
            recommendation: { type: "string", enum: ["PROCEDERE_CAUTELA", "ATTENDERE", "EVITARE"] }
          },
          required: ["summary", "strengths", "risks", "recommendation"]
        }
      }
    });
    const parsed = JSON.parse(interaction.output_text?.trim() || "{}");
    const insight = {
      tokenAddress: evaluated.token.address,
      symbol: evaluated.token.symbol,
      generatedAt: Date.now(),
      summary: String(parsed.summary ?? ""),
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.map(String) : [],
      risks: Array.isArray(parsed.risks) ? parsed.risks.map(String) : [],
      recommendation: ["PROCEDERE_CAUTELA", "ATTENDERE", "EVITARE"].includes(parsed.recommendation) ? parsed.recommendation : "ATTENDERE",
      model: "gemini-helium"
    };
    state.aiInsights[evaluated.token.address] = insight;
    saveState(state);
    res.json({ ok: true, insight });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Errore chiamata Gemini AI" });
  }
});
app.post("/api/ai/learning-report", async (_req, res) => {
  if (!aiClient) {
    res.status(503).json({
      ok: false,
      error: "Chiave GEMINI_API_KEY non configurata sul server."
    });
    return;
  }
  if (state.closedTrades.length === 0) {
    res.status(400).json({ ok: false, error: "Nessuna operazione chiusa da analizzare." });
    return;
  }
  try {
    const sample = state.closedTrades.slice(0, 20).map((t) => ({
      symbol: t.symbol,
      netPnlEur: round22(t.netPnlEur),
      netPnlPct: round22(t.netPnlPct),
      feesEur: round22(t.totalFeesEur),
      exitReason: t.exitReason,
      safetyAtEntry: t.safetyScoreAtEntry,
      oppAtEntry: t.opportunityScoreAtEntry,
      durationMin: round22(t.durationMinutes)
    }));
    const interaction = await aiClient.interactions.create({
      model: "gemini-helium",
      input: `Revisiona queste operazioni chiuse di trading memecoin su Solana e proponi 3 miglioramenti concreti (senza mai suggerire di rimuovere limiti di rischio o usare martingale):
${JSON.stringify(sample)}`,
      system_instruction: "Sei un responsabile risk management quantitativo. Rispondi in italiano in JSON con summary e actions.",
      store: false,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: {
          type: "object",
          properties: {
            summary: { type: "string" },
            actions: { type: "array", items: { type: "string" } }
          },
          required: ["summary", "actions"]
        }
      }
    });
    const parsed = JSON.parse(interaction.output_text?.trim() || "{}");
    state.learningReport = {
      generatedAt: Date.now(),
      summary: String(parsed.summary ?? ""),
      actions: Array.isArray(parsed.actions) ? parsed.actions.map(String) : [],
      model: "gemini-helium"
    };
    saveState(state);
    res.json({ ok: true, report: state.learningReport });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : "Errore analisi apprendimento Gemini" });
  }
});
async function startServer() {
  const distDir = path2.resolve(process.cwd(), "dist");
  const hasBuiltDist = fs2.existsSync(path2.join(distDir, "index.html"));
  const isBundledServer = process.argv[1]?.endsWith("server.js") ?? false;
  const isProd = process.env.NODE_ENV === "production" || isBundledServer && hasBuiltDist;
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const srcAssets = path2.resolve(process.cwd(), "src/assets");
    if (fs2.existsSync(srcAssets)) {
      app.use("/src/assets", express.static(srcAssets));
    }
    app.use("/api", (_req, res) => {
      res.status(404).json({ ok: false, error: "Endpoint API non trovato." });
    });
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexFile = path2.join(distDir, "index.html");
      if (fs2.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(503).send("Build non disponibile. Eseguire npm run build.");
      }
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Phantom Hunter AI] Server active on http://localhost:${PORT}`);
    setTimeout(() => {
      void runScanCycle("init_only");
    }, 800);
    setInterval(() => {
      if (state.riskConfig.autoScannerEnabled && !state.emergencyStop) {
        void runScanCycle("auto");
      }
    }, 25e3);
    setInterval(() => {
      if (!state.emergencyStop && state.positions.length > 0) {
        void monitorOpenPositionsOnly();
      }
    }, 1e4);
  });
}
void startServer();
