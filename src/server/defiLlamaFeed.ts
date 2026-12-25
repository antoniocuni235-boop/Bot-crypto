import {
  LiveDefiLlamaChain,
  LiveExternalIntelSnapshot,
  LiveStablecoinQuote,
} from '../engine/v3/types';

let cachedIntel: LiveExternalIntelSnapshot | null = null;
const CACHE_TTL_MS = 120_000;

async function fetchWithTimeout(url: string, timeoutMs = 6_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches real, public, read-only DeFiLlama TVL & Stablecoin price feeds
 * powering M004, M005, M081, and M089. Zero API keys required.
 */
export async function getLiveExternalIntel(force = false): Promise<LiveExternalIntelSnapshot> {
  const now = Date.now();
  if (!force && cachedIntel && now - cachedIntel.fetchedAt < CACHE_TTL_MS) {
    return cachedIntel;
  }

  let defiLlamaOk = false;
  let totalTvlUsd = 0;
  let solanaTvlUsd = 0;
  let ethereumTvlUsd = 0;
  let topChains: LiveDefiLlamaChain[] = [];
  let stablecoinsOk = false;
  let stablecoins: LiveStablecoinQuote[] = [];
  const errors: string[] = [];

  const [chainsRes, stablesRes] = await Promise.allSettled([
    fetchWithTimeout('https://api.llama.fi/v2/chains', 6_000),
    fetchWithTimeout('https://stablecoins.llama.fi/stablecoins?includePrices=true', 6_000),
  ]);

  if (chainsRes.status === 'fulfilled' && chainsRes.value.ok) {
    try {
      const json = (await chainsRes.value.json()) as Array<{
        name?: string;
        tvl?: number;
        tokenSymbol?: string | null;
      }>;
      if (Array.isArray(json)) {
        defiLlamaOk = true;
        const valid = json.filter((c) => typeof c.name === 'string' && Number.isFinite(c.tvl) && (c.tvl ?? 0) > 0);
        totalTvlUsd = valid.reduce((sum, c) => sum + (c.tvl ?? 0), 0);
        solanaTvlUsd = valid.find((c) => c.name?.toLowerCase() === 'solana')?.tvl ?? 0;
        ethereumTvlUsd = valid.find((c) => c.name?.toLowerCase() === 'ethereum')?.tvl ?? 0;
        topChains = valid
          .sort((a, b) => (b.tvl ?? 0) - (a.tvl ?? 0))
          .slice(0, 8)
          .map((c) => ({
            name: String(c.name),
            tvlUsd: Math.round(c.tvl ?? 0),
            tokenSymbol: c.tokenSymbol ?? null,
          }));
      }
    } catch {
      errors.push('Parse DeFiLlama chains fallito');
    }
  } else {
    errors.push('DeFiLlama chains non raggiungibile');
  }

  if (stablesRes.status === 'fulfilled' && stablesRes.value.ok) {
    try {
      const json = (await stablesRes.value.json()) as {
        peggedAssets?: Array<{
          symbol?: string;
          name?: string;
          price?: number;
          circulating?: { peggedUSD?: number };
        }>;
      };
      const assets = Array.isArray(json.peggedAssets) ? json.peggedAssets : [];
      const targets = new Set(['USDC', 'USDT', 'DAI', 'USDS', 'FDUSD', 'USDE']);
      stablecoins = assets
        .filter(
          (a) =>
            a.symbol &&
            targets.has(a.symbol.toUpperCase()) &&
            typeof a.price === 'number' &&
            Number.isFinite(a.price) &&
            a.price > 0
        )
        .slice(0, 6)
        .map((a) => {
          const priceUsd = Number(a.price);
          const deviationPct = Math.round(((priceUsd - 1) / 1) * 10000) / 100;
          const absDev = Math.abs(deviationPct);
          return {
            symbol: String(a.symbol).toUpperCase(),
            name: String(a.name ?? a.symbol),
            priceUsd,
            deviationPct,
            circulatingUsd: Math.round(Number(a.circulating?.peggedUSD ?? 0)),
            depegRisk: absDev >= 1.0 ? 'ALTO' : absDev >= 0.4 ? 'MEDIO' : 'BASSO',
          };
        });
      stablecoinsOk = stablecoins.length > 0;
    } catch {
      errors.push('Parse stablecoins DeFiLlama fallito');
    }
  } else {
    errors.push('DeFiLlama stablecoins non raggiungibile');
  }

  cachedIntel = {
    fetchedAt: now,
    defiLlamaOk,
    totalTvlUsd: Math.round(totalTvlUsd),
    solanaTvlUsd: Math.round(solanaTvlUsd),
    ethereumTvlUsd: Math.round(ethereumTvlUsd),
    topChains,
    stablecoinsOk,
    stablecoins,
    error: errors.length > 0 ? errors.join(' · ') : null,
  };

  return cachedIntel;
}
