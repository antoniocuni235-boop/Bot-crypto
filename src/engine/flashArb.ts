import {
  FlashArbOpportunity,
  FlashArbScanReport,
  FlashArbSizePoint,
  OwnerEvmConfig,
} from './types';

export const ROBINHOOD_CHAIN_DEFAULTS = {
  chainId: 4663,
  chainName: 'Robinhood Chain',
  rpcUrl: 'https://rpc.mainnet.chain.robinhood.com',
  explorerUrl: 'https://robinhoodchain.blockscout.com',
  morphoAddress: '0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010',
  uniswapRouterAddress: '0xcaf681a66d020601342297493863e78c959e5cb2',
  usdgAddress: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
  wethAddress: '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73',
} as const;

export const DEFAULT_OWNER_EVM_CONFIG: OwnerEvmConfig = {
  ...ROBINHOOD_CHAIN_DEFAULTS,
  ownerAddress: null,
  contractAddress: null,
  contractVerified: false,
  contractOwnerOnChain: null,
  ethBalance: null,
  minProfitEur: 0.5,
  autoMonitorEnabled: true,
  autoSignEnabled: true,
  lastCheckedAt: null,
  checkError: null,
};

export interface DexPoolQuote {
  pairAddress: string;
  dexId: string;
  tokenSymbol: string;
  tokenAddress: string;
  quoteSymbol: string;
  quoteAddress: string;
  priceUsd: number;
  liquidityUsd: number;
  volume24hUsd: number;
}

export const FLASH_LOAN_TEST_SIZES_USDG = [
  1_000,
  2_500,
  5_000,
  10_000,
  25_000,
  50_000,
  100_000,
  250_000,
  500_000,
  1_000_000,
  5_000_000,
  10_000_000,
  25_000_000,
] as const;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function isValidEvmAddress(addr: string | null | undefined): addr is string {
  return typeof addr === 'string' && /^0x[a-fA-F0-9]{40}$/.test(addr.trim());
}

/**
 * ABI-encodes PhantomOwnerFlashArb constructor(address _owner, address _morpho, uint256 _minProfitAmount)
 * onto the compiled EVM deployment bytecode without external libraries.
 */
export function encodeOwnerFlashDeployData(
  bytecodeHex: string,
  ownerAddress: string,
  morphoAddress: string,
  minProfitUsdg6: bigint
): string {
  if (!isValidEvmAddress(ownerAddress)) {
    throw new Error('Indirizzo owner Phantom EVM non valido.');
  }
  if (!isValidEvmAddress(morphoAddress)) {
    throw new Error('Indirizzo Morpho non valido.');
  }
  const cleanBytecode = bytecodeHex.startsWith('0x') ? bytecodeHex : `0x${bytecodeHex}`;
  const ownerWord = ownerAddress.toLowerCase().slice(2).padStart(64, '0');
  const morphoWord = morphoAddress.toLowerCase().slice(2).padStart(64, '0');
  const minProfitWord = (minProfitUsdg6 >= 0n ? minProfitUsdg6 : 0n).toString(16).padStart(64, '0');
  return `${cleanBytecode}${ownerWord}${morphoWord}${minProfitWord}`;
}

function abiAddressWord(addr: string): string {
  return addr.toLowerCase().replace(/^0x/, '').padStart(64, '0');
}

function abiUintWord(val: bigint): string {
  const safe = val >= 0n ? val : 0n;
  return safe.toString(16).padStart(64, '0');
}

function abiDynamicBytes(hexWithPrefix: string): string {
  const clean = hexWithPrefix.replace(/^0x/, '').toLowerCase();
  const byteLen = BigInt(clean.length / 2);
  const padded = clean.length === 0 ? '' : clean.padEnd(Math.ceil(clean.length / 64) * 64, '0');
  return `${abiUintWord(byteLen)}${padded}`;
}

/**
 * ABI-encodes Uniswap SwapRouter02 exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))
 * Verified selector via solc: 0x04e45aaf
 */
export function encodeUniswapExactInputSingle(params: {
  tokenIn: string;
  tokenOut: string;
  fee: number;
  recipient: string;
  amountIn: bigint;
  amountOutMinimum: bigint;
  sqrtPriceLimitX96?: bigint;
}): string {
  if (!isValidEvmAddress(params.tokenIn) || !isValidEvmAddress(params.tokenOut) || !isValidEvmAddress(params.recipient)) {
    throw new Error('Indirizzo EVM non valido per exactInputSingle.');
  }
  return (
    '0x04e45aaf' +
    abiAddressWord(params.tokenIn) +
    abiAddressWord(params.tokenOut) +
    abiUintWord(BigInt(params.fee)) +
    abiAddressWord(params.recipient) +
    abiUintWord(params.amountIn) +
    abiUintWord(params.amountOutMinimum) +
    abiUintWord(params.sqrtPriceLimitX96 ?? 0n)
  );
}

/**
 * ABI-encodes PhantomOwnerFlashArb.executeFlashArb(...)
 * Verified selector via solc: 0x9cd3bccb
 */
export function encodeExecuteFlashArbCalldata(params: {
  flashAsset: string;
  flashAmount: bigint;
  intermediateToken: string;
  routerA: string;
  routerB: string;
  swapACalldata: string;
  swapBCalldata: string;
  minProfitOverride: bigint;
}): string {
  if (
    !isValidEvmAddress(params.flashAsset) ||
    !isValidEvmAddress(params.intermediateToken) ||
    !isValidEvmAddress(params.routerA) ||
    !isValidEvmAddress(params.routerB)
  ) {
    throw new Error('Parametro EVM non valido per executeFlashArb.');
  }
  const encodedA = abiDynamicBytes(params.swapACalldata);
  const encodedB = abiDynamicBytes(params.swapBCalldata);
  // 8 head slots = 8 * 32 = 256 bytes (0x100)
  const offsetA = 256n;
  const offsetB = offsetA + BigInt(encodedA.length / 2);

  return (
    '0x9cd3bccb' +
    abiAddressWord(params.flashAsset) +
    abiUintWord(params.flashAmount) +
    abiAddressWord(params.intermediateToken) +
    abiAddressWord(params.routerA) +
    abiAddressWord(params.routerB) +
    abiUintWord(offsetA) +
    abiUintWord(offsetB) +
    abiUintWord(params.minProfitOverride) +
    encodedA +
    encodedB
  );
}

export function simulateFlashLoanTradeAtSize(params: {
  sizeUsdg: number;
  buyPriceUsd: number;
  sellPriceUsd: number;
  poolBuyLiqUsd: number;
  poolSellLiqUsd: number;
  gasCostEur: number;
  usdEurRate: number;
  minProfitEur: number;
}): FlashArbSizePoint {
  const {
    sizeUsdg,
    buyPriceUsd,
    sellPriceUsd,
    poolBuyLiqUsd,
    poolSellLiqUsd,
    gasCostEur,
    usdEurRate,
    minProfitEur,
  } = params;

  // Constant-product AMM price impact using single-side reserve (~50% of TVL)
  const reserveBuy = Math.max(poolBuyLiqUsd * 0.5, 500);
  const reserveSell = Math.max(poolSellLiqUsd * 0.5, 500);
  const impactBuy = sizeUsdg / (reserveBuy + sizeUsdg);
  const impactSell = sizeUsdg / (reserveSell + sizeUsdg);
  const priceImpactPct = round2((impactBuy + impactSell) * 100);

  // DEX swap fee per leg (0.10% for >$500k pools, 0.25% for smaller pools; Morpho flash fee = 0%)
  const feeRateBuy = poolBuyLiqUsd >= 500_000 ? 0.001 : 0.0025;
  const feeRateSell = poolSellLiqUsd >= 500_000 ? 0.001 : 0.0025;
  const dexFeesUsd = sizeUsdg * (feeRateBuy + feeRateSell);
  const dexFeesEur = round2(dexFeesUsd * usdEurRate);

  const rawSpreadRatio = buyPriceUsd > 0 ? (sellPriceUsd - buyPriceUsd) / buyPriceUsd : 0;
  const grossProfitUsd = sizeUsdg * rawSpreadRatio;
  const slippageLossUsd = sizeUsdg * (impactBuy + impactSell);
  const netBeforeGasEur = (grossProfitUsd - slippageLossUsd - dexFeesUsd) * usdEurRate;
  const expectedNetEur = round2(netBeforeGasEur - gasCostEur);

  return {
    sizeUsdg,
    priceImpactPct,
    dexFeesEur,
    gasEur: round2(gasCostEur),
    expectedNetEur,
    verdict: expectedNetEur >= minProfitEur ? 'GO' : 'NO_GO',
  };
}

/**
 * Evaluates live multi-DEX pools on Robinhood Chain to find optimal Morpho 0-fee flash loan size.
 * Crucially NEVER forces 10M USDG into shallow pools: compares 1k..100k optimal sizing vs 10M
 * and only triggers GO when net expected profit >= minProfitEur (default €10).
 */
export function evaluateCrossDexFlashArb(params: {
  pools: DexPoolQuote[];
  morphoUsdgLiquidity: number | null;
  gasPriceGwei: number | null;
  ethPriceUsd: number;
  usdEurRate: number;
  minProfitEur: number;
  now?: number;
}): FlashArbScanReport {
  const {
    pools,
    morphoUsdgLiquidity,
    gasPriceGwei,
    ethPriceUsd,
    usdEurRate,
    minProfitEur,
    now = Date.now(),
  } = params;

  // Estimate ~360,000 gas for Morpho flashLoan + 2 Uniswap/DEX swaps
  const effectiveGwei = gasPriceGwei != null && gasPriceGwei > 0 ? gasPriceGwei : 0.02;
  const txGasEth = (360_000 * effectiveGwei) / 1e9;
  const estimatedTxGasEur = Math.max(0.01, round2(txGasEth * Math.max(ethPriceUsd, 100) * usdEurRate));

  // Group pools by EXACT directional pair key (baseToken:quoteToken) so USDG/WETH is NEVER compared to WETH/USDG
  const grouped = new Map<string, DexPoolQuote[]>();
  for (const p of pools) {
    if (!p.tokenAddress || !p.quoteAddress || p.priceUsd <= 0 || p.liquidityUsd < 1000) continue;
    const key = `${p.tokenAddress.toLowerCase()}:${p.quoteAddress.toLowerCase()}`;
    const arr = grouped.get(key) ?? [];
    arr.push(p);
    grouped.set(key, arr);
  }

  const maxMorpho = morphoUsdgLiquidity != null && morphoUsdgLiquidity > 0
    ? morphoUsdgLiquidity
    : 10_000_000;

  const opportunities: FlashArbOpportunity[] = [];

  for (const [, list] of grouped.entries()) {
    if (list.length < 2) continue;
    // Sort by price ascending so cheapest pool is buy side, highest pool is sell side
    const sorted = [...list].sort((a, b) => a.priceUsd - b.priceUsd);
    const buyPool = sorted[0];
    const sellPool = sorted[sorted.length - 1];
    if (buyPool.pairAddress === sellPool.pairAddress) continue;
    if (buyPool.priceUsd <= 0 || sellPool.priceUsd <= buyPool.priceUsd) continue;

    const spreadPct = ((sellPool.priceUsd - buyPool.priceUsd) / buyPool.priceUsd) * 100;
    const minPoolLiq = Math.min(buyPool.liquidityUsd, sellPool.liquidityUsd);
    // Reject broken/stale/inverted price feeds (realistic cross-DEX arb spreads on liquid pools are < 15-25%)
    if (spreadPct > 25 && minPoolLiq < 500_000) continue;
    if (spreadPct > 80) continue;

    const sizeBreakdown = FLASH_LOAN_TEST_SIZES_USDG
      .filter((s) => s <= Math.max(10_000, maxMorpho))
      .map((sizeUsdg) =>
        simulateFlashLoanTradeAtSize({
          sizeUsdg,
          buyPriceUsd: buyPool.priceUsd,
          sellPriceUsd: sellPool.priceUsd,
          poolBuyLiqUsd: buyPool.liquidityUsd,
          poolSellLiqUsd: sellPool.liquidityUsd,
          gasCostEur: estimatedTxGasEur,
          usdEurRate,
          minProfitEur,
        })
      );

    // Choose optimal size (highest expectedNetEur across realistic sizes)
    const bestPoint = [...sizeBreakdown].sort((a, b) => b.expectedNetEur - a.expectedNetEur)[0];
    const point10m = sizeBreakdown.find((s) => s.sizeUsdg === 10_000_000) ??
      simulateFlashLoanTradeAtSize({
        sizeUsdg: 10_000_000,
        buyPriceUsd: buyPool.priceUsd,
        sellPriceUsd: sellPool.priceUsd,
        poolBuyLiqUsd: buyPool.liquidityUsd,
        poolSellLiqUsd: sellPool.liquidityUsd,
        gasCostEur: estimatedTxGasEur,
        usdEurRate,
        minProfitEur,
      });

    const goReady = bestPoint.expectedNetEur >= minProfitEur && bestPoint.sizeUsdg <= maxMorpho;

    opportunities.push({
      id: `${buyPool.pairAddress.slice(0, 8)}_${sellPool.pairAddress.slice(0, 8)}`,
      pairLabel: `${buyPool.tokenSymbol}/${buyPool.quoteSymbol}`,
      tokenSymbol: buyPool.tokenSymbol,
      tokenAddress: buyPool.tokenAddress,
      quoteSymbol: buyPool.quoteSymbol,
      quoteAddress: buyPool.quoteAddress,
      dexBuy: buyPool.dexId,
      dexSell: sellPool.dexId,
      buyPriceUsd: buyPool.priceUsd,
      sellPriceUsd: sellPool.priceUsd,
      spreadPct: round2(spreadPct),
      poolBuyLiqUsd: Math.round(buyPool.liquidityUsd),
      poolSellLiqUsd: Math.round(sellPool.liquidityUsd),
      optimalSizeUsdg: bestPoint.sizeUsdg,
      optimalNetEur: bestPoint.expectedNetEur,
      forced10mNetEur: point10m.expectedNetEur,
      priceImpactOptimalPct: bestPoint.priceImpactPct,
      priceImpact10mPct: point10m.priceImpactPct,
      gasCostEur: estimatedTxGasEur,
      sizeBreakdown,
      goReady,
      reason: goReady
        ? `GO: taglia ottimale ${bestPoint.sizeUsdg.toLocaleString('it-IT')} USDG genera +€${bestPoint.expectedNetEur.toFixed(2)} netti (≥ €${minProfitEur}).`
        : `NO-GO: spread reale ${spreadPct.toFixed(3)}% non copre ancora fee DEX e slippage (nessun prestito avviato, €0 spesi).`,
    });
  }

  opportunities.sort((a, b) => b.optimalNetEur - a.optimalNetEur);
  const top = opportunities[0] ?? null;
  const bestNetEur = top ? top.optimalNetEur : 0;
  const hasGo = Boolean(top && top.goReady);

  return {
    scannedAt: now,
    chainId: ROBINHOOD_CHAIN_DEFAULTS.chainId,
    chainName: ROBINHOOD_CHAIN_DEFAULTS.chainName,
    morphoUsdgLiquidity: morphoUsdgLiquidity != null ? Math.round(morphoUsdgLiquidity) : null,
    gasPriceGwei: gasPriceGwei != null ? Math.round(gasPriceGwei * 10000) / 10000 : null,
    ethPriceUsd: round2(ethPriceUsd),
    estimatedTxGasEur,
    bestNetEur,
    status: hasGo ? 'GO' : 'NO_GO',
    statusMessage: hasGo && top
      ? `GO TROVATO (+€${top.optimalNetEur.toFixed(2)} ≥ €${minProfitEur}): opportunità verificata su ${top.pairLabel}.`
      : `In attesa di un'opportunità reale ≥ +€${minProfitEur}: nessun prestito preso e €0 persi. Le pool vengono controllate H24.`,
    opportunities: opportunities.slice(0, 8),
  };
}
