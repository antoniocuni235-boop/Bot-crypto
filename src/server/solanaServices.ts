import { TokenCandidate } from '../engine/types';

export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM_ID = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export function getSolanaRpcUrl(): string {
  return process.env.SOLANA_RPC_URL?.trim() || 'https://api.mainnet-beta.solana.com';
}

export function getJupiterApiBase(): string {
  return process.env.JUPITER_API_BASE?.trim() || 'https://lite-api.jup.ag';
}

async function fetchJsonWithTimeout<T>(url: string, init?: RequestInit, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'PhantomHunterAI/1.0',
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function solanaRpcCall<T>(method: string, params: unknown[], timeoutMs = 8000): Promise<T> {
  const rpcUrl = getSolanaRpcUrl();
  const payload = await fetchJsonWithTimeout<{ result?: T; error?: { message?: string; code?: number } }>(
    rpcUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    },
    timeoutMs
  );
  if (payload.error) {
    throw new Error(`Solana RPC error (${method}): ${payload.error.message ?? 'unknown'}`);
  }
  return payload.result as T;
}

export async function fetchLiveSolRates(): Promise<{ solUsd: number; solEur: number; usdEur: number } | null> {
  try {
    const data = await fetchJsonWithTimeout<Record<string, { eur?: number; usd?: number }>>(
      'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd,eur',
      undefined,
      6000
    );
    const solUsd = data?.solana?.usd;
    const solEur = data?.solana?.eur;
    if (solUsd && solEur && solUsd > 20 && solUsd < 2000 && solEur > 15) {
      return { solUsd, solEur, usdEur: solEur / solUsd };
    }
  } catch {
    // Fallback to highest-liquidity WSOL/USDC or WSOL/USDT pair on DexScreener
  }
  try {
    const ds = await fetchJsonWithTimeout<{
      pairs?: Array<{
        chainId?: string;
        priceUsd?: string;
        liquidity?: { usd?: number };
        quoteToken?: { symbol?: string };
      }>;
    }>(`https://api.dexscreener.com/latest/dex/tokens/${SOL_MINT}`, undefined, 6000);
    const candidates = (ds?.pairs ?? [])
      .filter((p) => {
        const q = (p.quoteToken?.symbol ?? '').toUpperCase();
        const price = Number(p.priceUsd ?? 0);
        return (
          p.chainId === 'solana' &&
          (q === 'USDC' || q === 'USDT') &&
          price > 20 &&
          price < 2000 &&
          Number(p.liquidity?.usd ?? 0) > 100000
        );
      })
      .sort((a, b) => Number(b.liquidity?.usd ?? 0) - Number(a.liquidity?.usd ?? 0));
    const best = candidates[0];
    const p = Number(best?.priceUsd ?? 0);
    if (p > 20 && p < 2000) {
      const usdEur = 0.92;
      return { solUsd: p, solEur: p * usdEur, usdEur };
    }
  } catch {
    // ignore
  }
  return null;
}

interface DexPairRaw {
  chainId?: string;
  dexId?: string;
  url?: string;
  pairAddress?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  txns?: {
    m5?: { buys?: number; sells?: number };
    h1?: { buys?: number; sells?: number };
    h6?: { buys?: number; sells?: number };
    h24?: { buys?: number; sells?: number };
  };
  volume?: { m5?: number; h1?: number; h6?: number; h24?: number };
  priceChange?: { m5?: number; h1?: number; h6?: number; h24?: number };
  liquidity?: { usd?: number };
  fdv?: number;
  marketCap?: number;
  pairCreatedAt?: number;
  info?: {
    imageUrl?: string;
    websites?: Array<{ url?: string }>;
    socials?: Array<{ type?: string; url?: string }>;
  };
  boosts?: { active?: number };
}

function mapDexPairToCandidate(p: DexPairRaw, boostMap: Map<string, number>): TokenCandidate | null {
  if (p.chainId !== 'solana') return null;
  const address = p.baseToken?.address ?? '';
  const symbol = (p.baseToken?.symbol ?? '').trim();
  const priceUsd = Number(p.priceUsd ?? 0);
  if (!address || !symbol || !Number.isFinite(priceUsd) || priceUsd <= 0) return null;
  if (address === SOL_MINT || ['USDC', 'USDT', 'WSOL', 'SOL'].includes(symbol.toUpperCase())) return null;

  const created = p.pairCreatedAt ?? Date.now() - 120 * 60000;
  const ageMinutes = Math.max(1, (Date.now() - created) / 60000);
  const socials = p.info?.socials ?? [];
  const hasTwitter = socials.some((s) => (s.type ?? '').toLowerCase() === 'twitter');
  const hasTelegram = socials.some((s) => (s.type ?? '').toLowerCase() === 'telegram');
  const hasWebsite = (p.info?.websites?.length ?? 0) > 0;

  return {
    address,
    pairAddress: p.pairAddress ?? address,
    dexId: p.dexId ?? 'solana-dex',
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
    dataOrigin: 'live_dexscreener',
  };
}

export async function discoverSolanaCandidates(): Promise<{
  tokens: TokenCandidate[];
  origin: 'live_dexscreener' | 'fallback_reference';
  error: string | null;
}> {
  try {
    const boostMap = new Map<string, number>();
    const discoveredAddresses = new Set<string>();

    const [boostsRes, profilesRes] = await Promise.allSettled([
      fetchJsonWithTimeout<Array<{ chainId?: string; tokenAddress?: string; totalAmount?: number }>>(
        'https://api.dexscreener.com/token-boosts/latest/v1',
        undefined,
        7000
      ),
      fetchJsonWithTimeout<Array<{ chainId?: string; tokenAddress?: string }>>(
        'https://api.dexscreener.com/token-profiles/latest/v1',
        undefined,
        7000
      ),
    ]);

    if (boostsRes.status === 'fulfilled' && Array.isArray(boostsRes.value)) {
      for (const b of boostsRes.value) {
        if (b.chainId === 'solana' && b.tokenAddress) {
          discoveredAddresses.add(b.tokenAddress);
          boostMap.set(b.tokenAddress, Number(b.totalAmount ?? 0));
        }
      }
    }

    if (profilesRes.status === 'fulfilled' && Array.isArray(profilesRes.value)) {
      for (const p of profilesRes.value) {
        if (p.chainId === 'solana' && p.tokenAddress) {
          discoveredAddresses.add(p.tokenAddress);
        }
      }
    }

    // Add major liquid Solana community tokens & search results so scanner always sees breadth
    const addrList = Array.from(discoveredAddresses).slice(0, 28);
    const pairMap = new Map<string, TokenCandidate>();

    if (addrList.length > 0) {
      const batches = [];
      for (let i = 0; i < addrList.length; i += 25) {
        batches.push(addrList.slice(i, i + 25));
      }
      for (const batch of batches) {
        try {
          const data = await fetchJsonWithTimeout<{ pairs?: DexPairRaw[] }>(
            `https://api.dexscreener.com/latest/dex/tokens/${batch.join(',')}`,
            undefined,
            8000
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
          // continue
        }
      }
    }

    // Broaden discovery via DexScreener search for active Solana pools
    for (const q of ['pump raydium', 'solana meme']) {
      try {
        const s = await fetchJsonWithTimeout<{ pairs?: DexPairRaw[] }>(
          `https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(q)}`,
          undefined,
          7000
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
        // continue
      }
    }

    const tokens = Array.from(pairMap.values())
      .sort((a, b) => (b.volume1h * 0.6 + b.liquidityUsd * 0.4) - (a.volume1h * 0.6 + a.liquidityUsd * 0.4))
      .slice(0, 28);

    if (tokens.length > 0) {
      return { tokens, origin: 'live_dexscreener', error: null };
    }
    throw new Error('DexScreener ha restituito 0 coppie Solana attive.');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Errore connessione DexScreener';
    return {
      tokens: buildFallbackReferenceCandidates(),
      origin: 'fallback_reference',
      error: `Modalità offline/fallback attiva (${msg}). Gli ordini live sono bloccati finché le API reali non rispondono.`,
    };
  }
}

export async function fetchPricesForMints(mints: string[]): Promise<Map<string, { priceUsd: number; liquidityUsd: number }>> {
  const out = new Map<string, { priceUsd: number; liquidityUsd: number }>();
  if (mints.length === 0) return out;
  const unique = Array.from(new Set(mints)).slice(0, 28);
  try {
    const data = await fetchJsonWithTimeout<{ pairs?: DexPairRaw[] }>(
      `https://api.dexscreener.com/latest/dex/tokens/${unique.join(',')}`,
      undefined,
      7000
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
    // caller handles unchanged prices gracefully
  }
  return out;
}

export async function enrichTokenOnChain(token: TokenCandidate): Promise<TokenCandidate['onChain']> {
  const now = Date.now();
  try {
    const mintInfo = await solanaRpcCall<{
      value?: {
        data?: {
          parsed?: {
            info?: {
              mintAuthority?: string | null;
              freezeAuthority?: string | null;
              decimals?: number;
              supply?: string;
            };
          };
        };
      };
    }>('getAccountInfo', [token.address, { encoding: 'jsonParsed' }], 6000);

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
        source: 'unavailable',
        checkedAt: now,
      };
    }

    const decimals = Number(info.decimals ?? 6);
    const rawSupply = Number(info.supply ?? 0);
    const supply = rawSupply / Math.pow(10, decimals);

    let top1HolderPct: number | null = null;
    let top10HoldersPct: number | null = null;
    let largestAccountsChecked = false;

    try {
      const largest = await solanaRpcCall<{
        value?: Array<{ uiAmount?: number; amount?: string }>;
      }>('getTokenLargestAccounts', [token.address], 6000);
      const list = largest?.value ?? [];
      if (list.length > 0 && supply > 0) {
        const amounts = list.map((a) => Number(a.uiAmount ?? (Number(a.amount ?? 0) / Math.pow(10, decimals))));
        top1HolderPct = Math.min(100, (amounts[0] / supply) * 100);
        const top10Sum = amounts.slice(0, 10).reduce((s, v) => s + v, 0);
        top10HoldersPct = Math.min(100, (top10Sum / supply) * 100);
        largestAccountsChecked = true;
      }
    } catch {
      // Rate limited RPC may deny getTokenLargestAccounts; keep null honestly
    }

    return {
      mintAuthorityRevoked: info.mintAuthority == null,
      freezeAuthorityRevoked: info.freezeAuthority == null,
      decimals,
      supply,
      top1HolderPct,
      top10HoldersPct,
      largestAccountsChecked,
      source: 'solana_rpc',
      checkedAt: now,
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
      source: 'unavailable',
      checkedAt: now,
    };
  }
}

export interface JupiterQuoteResponse {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  priceImpactPct?: string;
  routePlan?: Array<unknown>;
  slippageBps?: number;
}

export async function fetchJupiterQuote(
  inputMint: string,
  outputMint: string,
  amountAtomic: string,
  slippageBps = 150
): Promise<JupiterQuoteResponse> {
  const base = getJupiterApiBase();
  const urls = [
    `${base}/swap/v1/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountAtomic}&slippageBps=${slippageBps}`,
    `https://quote-api.jup.ag/v6/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amountAtomic}&slippageBps=${slippageBps}`,
  ];
  let lastErr: unknown;
  for (const url of urls) {
    try {
      const q = await fetchJsonWithTimeout<JupiterQuoteResponse>(url, undefined, 7000);
      if (q && q.outAmount && Number(q.outAmount) > 0) {
        return q;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Jupiter quote non disponibile');
}

export async function verifyJupiterRoundTrip(
  tokenMint: string,
  solLamportsIn = '35000000', // ~0.035 SOL (~€5)
  slippageBps = 150
): Promise<NonNullable<TokenCandidate['jupiter']>> {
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
      const roundTripLossPct = inVal > 0 ? Math.max(0, ((inVal - outVal) / inVal) * 100) : null;
      return {
        sellable: true,
        buyRouteAvailable: true,
        sellRouteAvailable: true,
        buyPriceImpactPct: buyImpact,
        sellPriceImpactPct: sellImpact,
        roundTripLossPct,
        routeHops: hops,
        checkedAt: now,
        source: 'jupiter_api',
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
        source: 'jupiter_api',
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
      source: 'estimated',
    };
  }
}

export async function buildJupiterSwapTransaction(params: {
  quoteResponse: JupiterQuoteResponse;
  userPublicKey: string;
  priorityFeeLamports?: number;
}): Promise<{ swapTransaction: string; lastValidBlockHeight?: number }> {
  const base = getJupiterApiBase();
  const body = JSON.stringify({
    quoteResponse: params.quoteResponse,
    userPublicKey: params.userPublicKey,
    wrapAndUnwrapSol: true,
    dynamicComputeUnitLimit: true,
    prioritizationFeeLamports: params.priorityFeeLamports ?? 100000,
  });
  const urls = [`${base}/swap/v1/swap`, 'https://quote-api.jup.ag/v6/swap'];
  let lastErr: unknown;
  for (const url of urls) {
    try {
      const data = await fetchJsonWithTimeout<{ swapTransaction?: string; lastValidBlockHeight?: number }>(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        },
        10000
      );
      if (data.swapTransaction) {
        return { swapTransaction: data.swapTransaction, lastValidBlockHeight: data.lastValidBlockHeight };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Impossibile costruire la transazione Jupiter');
}

export async function syncWalletOnChain(address: string, solEurRate: number) {
  type ParsedTokenAccounts = {
    value?: Array<{
      account?: {
        data?: {
          parsed?: {
            info?: {
              mint?: string;
              tokenAmount?: { uiAmount?: number; decimals?: number };
            };
          };
        };
      };
    }>;
  };

  const [balRes, tokRes, tok2022Res, sigRes] = await Promise.allSettled([
    solanaRpcCall<{ value: number }>('getBalance', [address], 8000),
    solanaRpcCall<ParsedTokenAccounts>(
      'getTokenAccountsByOwner',
      [address, { programId: TOKEN_PROGRAM_ID }, { encoding: 'jsonParsed' }],
      8000
    ),
    solanaRpcCall<ParsedTokenAccounts>(
      'getTokenAccountsByOwner',
      [address, { programId: TOKEN_2022_PROGRAM_ID }, { encoding: 'jsonParsed' }],
      8000
    ),
    solanaRpcCall<Array<{ signature: string; slot: number; err: unknown; blockTime: number | null }>>(
      'getSignaturesForAddress',
      [address, { limit: 15 }],
      8000
    ),
  ]);

  if (balRes.status === 'rejected') {
    throw balRes.reason instanceof Error ? balRes.reason : new Error('Errore lettura saldo Solana RPC');
  }

  const solBalance = (balRes.value?.value ?? 0) / 1e9;
  const parseAccounts = (res: PromiseSettledResult<ParsedTokenAccounts>) =>
    res.status === 'fulfilled'
      ? (res.value?.value ?? [])
          .map((item) => {
            const info = item.account?.data?.parsed?.info as
              | { mint?: string; tokenAmount?: { amount?: string; uiAmount?: number; decimals?: number } }
              | undefined;
            const amount = Number(info?.tokenAmount?.uiAmount ?? 0);
            const decimals = Number(info?.tokenAmount?.decimals ?? 0);
            const rawAmount = String(info?.tokenAmount?.amount ?? '0');
            return info?.mint && amount > 0 ? { mint: info.mint, amount, rawAmount, decimals } : null;
          })
          .filter((x): x is { mint: string; amount: number; rawAmount: string; decimals: number } => x !== null)
      : [];

  const holdingsMap = new Map<string, { mint: string; amount: number; rawAmount: string; decimals: number }>();
  for (const h of [...parseAccounts(tokRes), ...parseAccounts(tok2022Res)]) {
    const prev = holdingsMap.get(h.mint);
    if (prev) {
      prev.amount += h.amount;
      try {
        prev.rawAmount = (BigInt(prev.rawAmount) + BigInt(h.rawAmount)).toString();
      } catch {
        // Keep previous rawAmount
      }
    } else {
      holdingsMap.set(h.mint, { ...h });
    }
  }
  const holdings = Array.from(holdingsMap.values());

  const recentSignatures =
    sigRes.status === 'fulfilled' && Array.isArray(sigRes.value) ? sigRes.value : [];

  return {
    connectedAddress: address,
    solBalance,
    solEurValue: solBalance * solEurRate,
    tokenHoldings: holdings,
    recentSignatures,
    lastSyncedAt: Date.now(),
    rpcSource: getSolanaRpcUrl(),
    syncError: null,
  };
}

export function buildFallbackReferenceCandidates(): TokenCandidate[] {
  const now = Date.now();
  return [
    {
      address: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
      pairAddress: 'EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKbdjyxbBycU',
      dexId: 'raydium',
      symbol: 'WIF',
      name: 'dogwifhat (Ref)',
      priceUsd: 1.82,
      liquidityUsd: 14200000,
      fdvUsd: 1810000000,
      marketCapUsd: 1810000000,
      volume5m: 98000,
      volume1h: 1120000,
      volume6h: 5800000,
      volume24h: 24500000,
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
      pairCreatedAt: now - 400 * 1440 * 60000,
      ageMinutes: 400 * 1440,
      hasTwitter: true,
      hasTelegram: true,
      hasWebsite: true,
      boostAmount: 0,
      url: 'https://dexscreener.com/solana/EP2ib6dYdEeqD8MfE2ezHCxX3kP3K2eLKbdjyxbBycU',
      dataOrigin: 'fallback_reference',
    },
    {
      address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      pairAddress: '8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj',
      dexId: 'orca',
      symbol: 'BONK',
      name: 'Bonk (Ref)',
      priceUsd: 0.0000284,
      liquidityUsd: 9800000,
      fdvUsd: 2100000000,
      marketCapUsd: 2100000000,
      volume5m: 62000,
      volume1h: 740000,
      volume6h: 3900000,
      volume24h: 16200000,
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
      pairCreatedAt: now - 600 * 1440 * 60000,
      ageMinutes: 600 * 1440,
      hasTwitter: true,
      hasTelegram: true,
      hasWebsite: true,
      boostAmount: 0,
      url: 'https://dexscreener.com/solana/8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj',
      dataOrigin: 'fallback_reference',
    },
    {
      address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
      pairAddress: '2wX7P49w2S9y6b1rP2aV7j9mN3p4q5r6s7t8u9v0w1x2',
      dexId: 'raydium',
      symbol: 'NOVAQ',
      name: 'Nova Pulse (Ref)',
      priceUsd: 0.000842,
      liquidityUsd: 64000,
      fdvUsd: 420000,
      marketCapUsd: 420000,
      volume5m: 8400,
      volume1h: 68000,
      volume6h: 210000,
      volume24h: 495000,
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
      pairCreatedAt: now - 210 * 60000,
      ageMinutes: 210,
      hasTwitter: true,
      hasTelegram: true,
      hasWebsite: true,
      boostAmount: 100,
      url: 'https://dexscreener.com/solana',
      dataOrigin: 'fallback_reference',
    },
    {
      address: '9zKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosTest',
      pairAddress: '3yX7P49w2S9y6b1rP2aV7j9mN3p4q5r6s7t8u9v0w3y4',
      dexId: 'pumpfun',
      symbol: 'SCAMCLAIM',
      name: 'Free Airdrop Test (Ref)',
      priceUsd: 0.000012,
      liquidityUsd: 3800,
      fdvUsd: 190000,
      marketCapUsd: 190000,
      volume5m: 4200,
      volume1h: 41000,
      volume6h: 41000,
      volume24h: 41000,
      priceChange5m: -29.5,
      priceChange1h: 180.0,
      priceChange6h: 180.0,
      priceChange24h: 180.0,
      buys5m: 19,
      sells5m: 0,
      buys1h: 140,
      sells1h: 0,
      buys24h: 140,
      sells24h: 0,
      pairCreatedAt: now - 8 * 60000,
      ageMinutes: 8,
      hasTwitter: false,
      hasTelegram: false,
      hasWebsite: false,
      boostAmount: 0,
      url: 'https://dexscreener.com/solana',
      dataOrigin: 'fallback_reference',
      onChain: {
        mintAuthorityRevoked: false,
        freezeAuthorityRevoked: false,
        decimals: 6,
        supply: 1000000000,
        top1HolderPct: 44.2,
        top10HoldersPct: 89.5,
        largestAccountsChecked: true,
        source: 'solana_rpc',
        checkedAt: now,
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
        source: 'jupiter_api',
      },
    },
  ];
}
