import bs58 from 'bs58';
import { Keypair, VersionedTransaction } from '@solana/web3.js';
import { createPublicClient, createWalletClient, defineChain, http } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import {
  ROBINHOOD_CHAIN_DEFAULTS,
  encodeExecuteFlashArbCalldata,
  encodeOwnerFlashDeployData,
  encodeUniswapExactInputSingle,
  isValidEvmAddress,
} from '../engine/flashArb';
import { FLASH_ARB_BYTECODE } from '../engine/flashArbArtifact';
import { FlashArbOpportunity } from '../engine/types';
import { buildJupiterSwapTransaction, fetchJupiterQuote, solanaRpcCall } from './solanaServices';
import { simulateOwnerFlashExecution } from './evmServices';

export async function parseSolanaBotKeypair(raw?: string | null): Promise<Keypair | null> {
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  if (!cleaned) return null;
  try {
    if (cleaned.startsWith('[')) {
      const parsed = JSON.parse(cleaned);
      if (!Array.isArray(parsed) || parsed.length !== 64) return null;
      const bytes = Uint8Array.from(parsed.map((n) => Number(n) & 0xff));
      return await Keypair.fromSecretKey(bytes);
    }
    const decoded = bs58.decode(cleaned);
    if (decoded.length === 64) {
      return await Keypair.fromSecretKey(decoded);
    }
    if (decoded.length === 32) {
      return await Keypair.fromSeed(decoded);
    }
    return null;
  } catch {
    return null;
  }
}

export function parseEvmBotAccount(raw?: string | null): PrivateKeyAccount | null {
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  if (!cleaned) return null;
  const hex = cleaned.startsWith('0x') ? cleaned.slice(2) : cleaned;
  if (!/^[a-fA-F0-9]{64}$/.test(hex)) return null;
  try {
    return privateKeyToAccount(`0x${hex}`);
  } catch {
    return null;
  }
}

export async function signJupiterBase64Transaction(
  swapTransactionBase64: string,
  keypair: Keypair
): Promise<string> {
  const raw = Buffer.from(swapTransactionBase64, 'base64');
  const tx = VersionedTransaction.deserialize(raw);
  await tx.sign([keypair]);
  return Buffer.from(tx.serialize()).toString('base64');
}

export async function executeAutoSolanaSwap(params: {
  keypair: Keypair;
  inputMint: string;
  outputMint: string;
  amountAtomic: string;
  slippageBps: number;
  priorityFeeLamports?: number;
}): Promise<{
  ok: boolean;
  signature?: string;
  confirmed: boolean;
  outAmount?: string;
  error?: string;
}> {
  try {
    const userPublicKey = params.keypair.publicKey.toBase58();
    const quote = await fetchJupiterQuote(
      params.inputMint,
      params.outputMint,
      params.amountAtomic,
      params.slippageBps
    );
    const built = await buildJupiterSwapTransaction({
      quoteResponse: quote,
      userPublicKey,
      priorityFeeLamports: params.priorityFeeLamports ?? 100_000,
    });
    const signedBase64 = await signJupiterBase64Transaction(built.swapTransaction, params.keypair);
    const signature = await solanaRpcCall<string>(
      'sendTransaction',
      [signedBase64, { encoding: 'base64', skipPreflight: false, maxRetries: 3 }],
      12_000
    );

    if (!signature || typeof signature !== 'string') {
      return { ok: false, confirmed: false, error: 'RPC non ha restituito una signature valida.' };
    }

    let confirmed = false;
    let txErr: unknown = null;
    for (let attempt = 0; attempt < 8; attempt++) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const st = await solanaRpcCall<{
          value?: Array<{ confirmationStatus?: string; err?: unknown } | null>;
        }>('getSignatureStatuses', [[signature], { searchTransactionHistory: true }], 8000);
        const info = st?.value?.[0];
        if (info?.err) {
          txErr = info.err;
          break;
        }
        if (info && (info.confirmationStatus === 'confirmed' || info.confirmationStatus === 'finalized')) {
          confirmed = true;
          break;
        }
      } catch {
        // Retry status poll
      }
    }

    if (txErr) {
      return {
        ok: false,
        signature,
        confirmed: false,
        error: `Transazione revertita on-chain: ${JSON.stringify(txErr)}`,
      };
    }

    return {
      ok: true,
      signature,
      confirmed,
      outAmount: quote.outAmount,
    };
  } catch (err) {
    return {
      ok: false,
      confirmed: false,
      error: err instanceof Error ? err.message : 'Errore firma automatica Jupiter',
    };
  }
}

export interface FlashAutoGateInput {
  autoSignEnabled: boolean;
  emergencyStop: boolean;
  evmSignerAddress: string | null;
  contractAddress: string | null;
  contractOwnerOnChain: string | null;
  ethBalance: number | null;
  opportunity: FlashArbOpportunity | null;
  minProfitEur: number;
  lastFlashTxAt: number | null;
  now?: number;
  cooldownMs?: number;
}

export function shouldAutoExecuteFlashLoan(input: FlashAutoGateInput): {
  allowed: boolean;
  reason: string;
} {
  const now = input.now ?? Date.now();
  const cooldownMs = input.cooldownMs ?? 30_000;

  if (input.emergencyStop) {
    return { allowed: false, reason: 'EMERGENCY STOP attivo.' };
  }
  if (!input.autoSignEnabled) {
    return { allowed: false, reason: 'Firma automatica Flash disattivata.' };
  }
  if (!isValidEvmAddress(input.evmSignerAddress)) {
    return { allowed: false, reason: 'Chiave EVM_BOT_PRIVATE_KEY non configurata sul server.' };
  }
  if (!isValidEvmAddress(input.contractAddress)) {
    return { allowed: false, reason: 'Contratto Flash non ancora deployato.' };
  }
  if (
    !isValidEvmAddress(input.contractOwnerOnChain) ||
    input.contractOwnerOnChain.toLowerCase() !== input.evmSignerAddress.toLowerCase()
  ) {
    return {
      allowed: false,
      reason: 'Il signer EVM del server non coincide con owner() on-chain del contratto.',
    };
  }
  if (input.ethBalance == null || input.ethBalance < 0.00005) {
    return {
      allowed: false,
      reason: 'Gas ETH insufficiente sul wallet EVM bot (min ~0.00005 ETH / ~€0,10; €1–€3 bastano ampiamente).',
    };
  }
  if (!input.opportunity || !input.opportunity.goReady || input.opportunity.optimalNetEur < input.minProfitEur) {
    return {
      allowed: false,
      reason: `Nessun GO >= €${input.minProfitEur} attivo adesso.`,
    };
  }
  if (input.lastFlashTxAt != null && now - input.lastFlashTxAt < cooldownMs) {
    return { allowed: false, reason: 'Cooldown di sicurezza tra esecuzioni Flash attivo.' };
  }
  return { allowed: true, reason: 'Tutti i gate di sicurezza EVM Flash superati.' };
}

function makeRobinhoodViemChain(rpcUrl: string) {
  return defineChain({
    id: ROBINHOOD_CHAIN_DEFAULTS.chainId,
    name: ROBINHOOD_CHAIN_DEFAULTS.chainName,
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: {
      default: { http: [rpcUrl] },
    },
    blockExplorers: {
      default: { name: 'Blockscout', url: ROBINHOOD_CHAIN_DEFAULTS.explorerUrl },
    },
  });
}

export async function deployOwnerContractWithBotSigner(params: {
  account: PrivateKeyAccount;
  minProfitEur: number;
  usdEurRate: number;
  rpcUrl?: string;
}): Promise<{
  ok: boolean;
  txHash?: string;
  contractAddress?: string;
  error?: string;
}> {
  const rpcUrl = params.rpcUrl || ROBINHOOD_CHAIN_DEFAULTS.rpcUrl;
  try {
    const chain = makeRobinhoodViemChain(rpcUrl);
    const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
    const walletClient = createWalletClient({ account: params.account, chain, transport: http(rpcUrl) });

    const minProfitUsdg6 = BigInt(
      Math.max(1_000_000, Math.round((params.minProfitEur / Math.max(params.usdEurRate, 0.5)) * 1e6))
    );
    const deployData = encodeOwnerFlashDeployData(
      FLASH_ARB_BYTECODE,
      params.account.address,
      ROBINHOOD_CHAIN_DEFAULTS.morphoAddress,
      minProfitUsdg6
    ) as `0x${string}`;

    const gasEstimate = await publicClient.estimateGas({
      account: params.account.address,
      data: deployData,
    });
    const txHash = await walletClient.sendTransaction({
      data: deployData,
      gas: (gasEstimate * 125n) / 100n,
      chain,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 30_000 });
    if (receipt.status !== 'success' || !receipt.contractAddress) {
      return { ok: false, txHash, error: 'Deploy revertito on-chain o contractAddress assente.' };
    }
    return {
      ok: true,
      txHash,
      contractAddress: receipt.contractAddress,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Errore deploy automatico contratto EVM',
    };
  }
}

export async function executeAutoFlashArb(params: {
  account: PrivateKeyAccount;
  contractAddress: string;
  uniswapRouterAddress: string;
  opportunity: FlashArbOpportunity;
  minProfitEur: number;
  usdEurRate: number;
  rpcUrl?: string;
}): Promise<{
  ok: boolean;
  txHash?: string;
  confirmed: boolean;
  error?: string;
}> {
  const rpcUrl = params.rpcUrl || ROBINHOOD_CHAIN_DEFAULTS.rpcUrl;
  try {
    const flashAsset = ROBINHOOD_CHAIN_DEFAULTS.usdgAddress;
    const intermediateToken =
      params.opportunity.tokenAddress.toLowerCase() === flashAsset.toLowerCase()
        ? params.opportunity.quoteAddress || ROBINHOOD_CHAIN_DEFAULTS.wethAddress
        : params.opportunity.tokenAddress;

    const flashAmount = BigInt(Math.round(params.opportunity.optimalSizeUsdg)) * 1_000_000n;
    const minProfitUsdg = BigInt(
      Math.max(10_000_000, Math.round((params.minProfitEur / Math.max(params.usdEurRate, 0.5)) * 1e6))
    );
    const router = params.uniswapRouterAddress || ROBINHOOD_CHAIN_DEFAULTS.uniswapRouterAddress;

    const swapACalldata = encodeUniswapExactInputSingle({
      tokenIn: flashAsset,
      tokenOut: intermediateToken,
      fee: 3000,
      recipient: params.contractAddress,
      amountIn: flashAmount,
      amountOutMinimum: 1n,
    });
    const swapBCalldata = encodeUniswapExactInputSingle({
      tokenIn: intermediateToken,
      tokenOut: flashAsset,
      fee: 3000,
      recipient: params.contractAddress,
      amountIn: 0n,
      amountOutMinimum: flashAmount + minProfitUsdg,
    });
    const calldata = encodeExecuteFlashArbCalldata({
      flashAsset,
      flashAmount,
      intermediateToken,
      routerA: router,
      routerB: router,
      swapACalldata,
      swapBCalldata,
      minProfitOverride: minProfitUsdg,
    }) as `0x${string}`;

    // Mandatory pre-flight RPC simulation before spending 1 wei of gas
    const sim = await simulateOwnerFlashExecution({
      ownerAddress: params.account.address,
      contractAddress: params.contractAddress,
      calldata,
      rpcUrl,
    });
    if (!sim.ok || !sim.gasEstimateHex) {
      return {
        ok: false,
        confirmed: false,
        error: `Pre-simulazione revertita (${sim.error ?? 'guard profitto attivo'}): 0 gas perso.`,
      };
    }

    const chain = makeRobinhoodViemChain(rpcUrl);
    const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
    const walletClient = createWalletClient({ account: params.account, chain, transport: http(rpcUrl) });

    const estGas = BigInt(sim.gasEstimateHex);
    const txHash = await walletClient.sendTransaction({
      to: params.contractAddress as `0x${string}`,
      data: calldata,
      gas: (estGas * 125n) / 100n,
      chain,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 30_000 });
    return {
      ok: receipt.status === 'success',
      txHash,
      confirmed: receipt.status === 'success',
      error: receipt.status === 'success' ? undefined : 'Transazione Flash revertita on-chain',
    };
  } catch (err) {
    return {
      ok: false,
      confirmed: false,
      error: err instanceof Error ? err.message : 'Errore firma automatica Flash Loan',
    };
  }
}
