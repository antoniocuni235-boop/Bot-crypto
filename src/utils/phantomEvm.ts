import { ROBINHOOD_CHAIN_DEFAULTS, encodeOwnerFlashDeployData, isValidEvmAddress } from '../engine/flashArb';

export interface EvmProvider {
  isPhantom?: boolean;
  request: (args: { method: string; params?: unknown[] | object }) => Promise<unknown>;
}

export function getPhantomEvmProvider(): EvmProvider | null {
  if (typeof window === 'undefined') return null;
  if (window.phantom?.ethereum && typeof window.phantom.ethereum.request === 'function') {
    return window.phantom.ethereum;
  }
  if (window.ethereum?.isPhantom && typeof window.ethereum.request === 'function') {
    return window.ethereum;
  }
  return null;
}

export async function connectPhantomEvmWallet(): Promise<string> {
  const provider = getPhantomEvmProvider();
  if (!provider) {
    throw new Error(
      'Provider EVM di Phantom non rilevato in questo browser. Apri il sito dentro Phantom o attiva l’estensione Phantom multichain.'
    );
  }
  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[] | undefined;
  const first = accounts?.[0]?.trim();
  if (!isValidEvmAddress(first)) {
    throw new Error('Phantom EVM non ha restituito un indirizzo 0x valido.');
  }
  return first;
}

export async function ensureRobinhoodChainSelected(provider: EvmProvider): Promise<void> {
  const hexChainId = `0x${ROBINHOOD_CHAIN_DEFAULTS.chainId.toString(16)}`;
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexChainId }],
    });
  } catch (err: unknown) {
    const code = typeof err === 'object' && err && 'code' in err ? Number((err as { code?: number }).code) : 0;
    if (code === 4902 || /unrecognized chain|not added|addEthereumChain/i.test(String(err))) {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: hexChainId,
            chainName: ROBINHOOD_CHAIN_DEFAULTS.chainName,
            nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
            rpcUrls: [ROBINHOOD_CHAIN_DEFAULTS.rpcUrl],
            blockExplorerUrls: [ROBINHOOD_CHAIN_DEFAULTS.explorerUrl],
          },
        ],
      });
      return;
    }
    throw err;
  }
}

export async function deployOwnerFlashContractFromPhantom(params: {
  bytecodeHex: string;
  ownerAddress: string;
  morphoAddress: string;
  minProfitEur: number;
  usdEurRate: number;
}): Promise<{ txHash: string }> {
  const provider = getPhantomEvmProvider();
  if (!provider) {
    throw new Error('Collega Phantom EVM per firmare il deploy del contratto proprietario.');
  }
  await ensureRobinhoodChainSelected(provider);
  const minUsdg = BigInt(Math.max(10_000_000, Math.round((params.minProfitEur / Math.max(params.usdEurRate, 0.5)) * 1e6)));
  const data = encodeOwnerFlashDeployData(
    params.bytecodeHex,
    params.ownerAddress,
    params.morphoAddress,
    minUsdg
  );
  const txHash = (await provider.request({
    method: 'eth_sendTransaction',
    params: [
      {
        from: params.ownerAddress,
        data,
      },
    ],
  })) as string;
  if (!txHash || typeof txHash !== 'string') {
    throw new Error('Deploy contratto annullato su Phantom.');
  }
  return { txHash };
}

export async function executeOwnerFlashArbFromPhantom(params: {
  ownerAddress: string;
  contractAddress: string;
  data: string;
}): Promise<{ txHash: string }> {
  const provider = getPhantomEvmProvider();
  if (!provider) {
    throw new Error('Collega Phantom EVM per firmare la transazione Flash Loan Morpho.');
  }
  await ensureRobinhoodChainSelected(provider);
  const txHash = (await provider.request({
    method: 'eth_sendTransaction',
    params: [
      {
        from: params.ownerAddress,
        to: params.contractAddress,
        data: params.data,
      },
    ],
  })) as string;
  if (!txHash || typeof txHash !== 'string') {
    throw new Error('Transazione Flash Loan annullata su Phantom.');
  }
  return { txHash };
}
