import {
  DexPoolQuote,
  ROBINHOOD_CHAIN_DEFAULTS,
  evaluateCrossDexFlashArb,
  isValidEvmAddress,
} from '../engine/flashArb';
import { FlashArbScanReport } from '../engine/types';

async function fetchJsonTimeout<T>(url: string, init?: RequestInit, timeoutMs = 8000): Promise<T> {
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
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function evmRpcCall<T>(
  rpcUrl: string,
  method: string,
  params: unknown[],
  timeoutMs = 8000
): Promise<T> {
  const target = rpcUrl?.trim() || ROBINHOOD_CHAIN_DEFAULTS.rpcUrl;
  const payload = await fetchJsonTimeout<{ result?: T; error?: { message?: string; code?: number } }>(
    target,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    },
    timeoutMs
  );
  if (payload.error) {
    throw new Error(`EVM RPC (${method}): ${payload.error.message ?? 'errore sconosciuto'}`);
  }
  return payload.result as T;
}

export async function readEvmOwnerStatus(params: {
  ownerAddress?: string | null;
  contractAddress?: string | null;
  rpcUrl?: string;
}): Promise<{
  ethBalance: number | null;
  contractDeployed: boolean;
  contractOwnerOnChain: string | null;
  contractVerified: boolean;
  checkError: string | null;
}> {
  const rpcUrl = params.rpcUrl || ROBINHOOD_CHAIN_DEFAULTS.rpcUrl;
  const ownerAddr = params.ownerAddress?.trim() || null;
  const contractAddr = params.contractAddress?.trim() || null;

  let ethBalance: number | null = null;
  let contractDeployed = false;
  let contractOwnerOnChain: string | null = null;
  let contractVerified = false;

  try {
    const tasks: Array<Promise<void>> = [];

    if (isValidEvmAddress(ownerAddr)) {
      tasks.push(
        evmRpcCall<string>(rpcUrl, 'eth_getBalance', [ownerAddr, 'latest']).then((hex) => {
          const wei = BigInt(hex || '0x0');
          ethBalance = Number(wei) / 1e18;
        })
      );
    }

    if (isValidEvmAddress(contractAddr)) {
      tasks.push(
        (async () => {
          const code = await evmRpcCall<string>(rpcUrl, 'eth_getCode', [contractAddr, 'latest']);
          contractDeployed = Boolean(code && code !== '0x' && code.length > 4);
          if (contractDeployed) {
            try {
              // owner() selector = 0x8da5cb5b
              const rawOwner = await evmRpcCall<string>(rpcUrl, 'eth_call', [
                { to: contractAddr, data: '0x8da5cb5b' },
                'latest',
              ]);
              if (rawOwner && rawOwner.length >= 66) {
                contractOwnerOnChain = `0x${rawOwner.slice(-40)}`;
                if (isValidEvmAddress(ownerAddr)) {
                  contractVerified = contractOwnerOnChain.toLowerCase() === ownerAddr.toLowerCase();
                }
              }
            } catch {
              // Contract may not expose owner() if custom
            }
          }
        })()
      );
    }

    await Promise.all(tasks);
    return {
      ethBalance,
      contractDeployed,
      contractOwnerOnChain,
      contractVerified,
      checkError: null,
    };
  } catch (err) {
    return {
      ethBalance,
      contractDeployed,
      contractOwnerOnChain,
      contractVerified,
      checkError: err instanceof Error ? err.message : 'Errore lettura RPC Robinhood Chain',
    };
  }
}

export async function fetchMorphoUsdgLiquidity(rpcUrl: string = ROBINHOOD_CHAIN_DEFAULTS.rpcUrl): Promise<number | null> {
  try {
    const morphoClean = ROBINHOOD_CHAIN_DEFAULTS.morphoAddress.toLowerCase().slice(2).padStart(64, '0');
    const data = `0x70a08231${morphoClean}`;
    const hex = await evmRpcCall<string>(rpcUrl, 'eth_call', [
      { to: ROBINHOOD_CHAIN_DEFAULTS.usdgAddress, data },
      'latest',
    ]);
    const raw = BigInt(hex || '0x0');
    return Number(raw) / 1e6;
  } catch {
    return null;
  }
}

export async function fetchRobinhoodGasPriceGwei(rpcUrl: string = ROBINHOOD_CHAIN_DEFAULTS.rpcUrl): Promise<number | null> {
  try {
    const hex = await evmRpcCall<string>(rpcUrl, 'eth_gasPrice', []);
    const wei = BigInt(hex || '0x0');
    return Number(wei) / 1e9;
  } catch {
    return null;
  }
}

interface DsPair {
  chainId?: string;
  dexId?: string;
  pairAddress?: string;
  baseToken?: { address?: string; symbol?: string };
  quoteToken?: { address?: string; symbol?: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
  volume?: { h24?: number };
}

export async function scanRobinhoodChainArb(
  minProfitEur = 0.5,
  usdEurRate = 0.92,
  rpcUrl: string = ROBINHOOD_CHAIN_DEFAULTS.rpcUrl
): Promise<FlashArbScanReport> {
  const [morphoLiqRes, gasRes, usdgRes, wethRes, searchRes] = await Promise.allSettled([
    fetchMorphoUsdgLiquidity(rpcUrl),
    fetchRobinhoodGasPriceGwei(rpcUrl),
    fetchJsonTimeout<{ pairs?: DsPair[] }>(
      `https://api.dexscreener.com/latest/dex/tokens/${ROBINHOOD_CHAIN_DEFAULTS.usdgAddress}`,
      undefined,
      8000
    ),
    fetchJsonTimeout<{ pairs?: DsPair[] }>(
      `https://api.dexscreener.com/latest/dex/tokens/${ROBINHOOD_CHAIN_DEFAULTS.wethAddress}`,
      undefined,
      8000
    ),
    fetchJsonTimeout<{ pairs?: DsPair[] }>(
      'https://api.dexscreener.com/latest/dex/search?q=USDG',
      undefined,
      8000
    ),
  ]);

  const morphoUsdgLiquidity = morphoLiqRes.status === 'fulfilled' ? morphoLiqRes.value : null;
  const gasPriceGwei = gasRes.status === 'fulfilled' ? gasRes.value : null;

  const rawPairs: DsPair[] = [];
  if (usdgRes.status === 'fulfilled') rawPairs.push(...(usdgRes.value.pairs ?? []));
  if (wethRes.status === 'fulfilled') rawPairs.push(...(wethRes.value.pairs ?? []));
  if (searchRes.status === 'fulfilled') rawPairs.push(...(searchRes.value.pairs ?? []));

  const uniqueMap = new Map<string, DexPoolQuote>();
  let ethPriceUsd = 1565;

  for (const p of rawPairs) {
    if (p.chainId !== 'robinhood') continue;
    const pairAddress = p.pairAddress ?? '';
    const tokenAddress = p.baseToken?.address ?? '';
    const quoteAddress = p.quoteToken?.address ?? '';
    const tokenSymbol = (p.baseToken?.symbol ?? '').trim();
    const quoteSymbol = (p.quoteToken?.symbol ?? '').trim();
    const priceUsd = Number(p.priceUsd ?? 0);
    const liquidityUsd = Number(p.liquidity?.usd ?? 0);
    if (!pairAddress || !tokenAddress || !quoteAddress || !Number.isFinite(priceUsd) || priceUsd <= 0) continue;

    if (tokenAddress.toLowerCase() === ROBINHOOD_CHAIN_DEFAULTS.wethAddress.toLowerCase() && liquidityUsd > 50_000) {
      ethPriceUsd = priceUsd;
    }

    uniqueMap.set(pairAddress.toLowerCase(), {
      pairAddress,
      dexId: p.dexId ?? 'uniswap',
      tokenSymbol,
      tokenAddress,
      quoteSymbol,
      quoteAddress,
      priceUsd,
      liquidityUsd,
      volume24hUsd: Number(p.volume?.h24 ?? 0),
    });
  }

  return evaluateCrossDexFlashArb({
    pools: Array.from(uniqueMap.values()),
    morphoUsdgLiquidity,
    gasPriceGwei,
    ethPriceUsd,
    usdEurRate,
    minProfitEur,
  });
}

export async function simulateOwnerFlashExecution(params: {
  ownerAddress: string;
  contractAddress: string;
  calldata: string;
  rpcUrl?: string;
}): Promise<{ ok: boolean; gasEstimateHex?: string; error?: string }> {
  const rpcUrl = params.rpcUrl || ROBINHOOD_CHAIN_DEFAULTS.rpcUrl;
  try {
    const gasEstimateHex = await evmRpcCall<string>(
      rpcUrl,
      'eth_estimateGas',
      [
        {
          from: params.ownerAddress,
          to: params.contractAddress,
          data: params.calldata,
        },
      ],
      8000
    );
    return { ok: true, gasEstimateHex };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Simulazione RPC revertita: nessuna perdita ETH subita.',
    };
  }
}
