import { VersionedTransaction } from '@solana/web3.js';

export interface PhantomProvider {
  isPhantom?: boolean;
  publicKey?: { toString(): string };
  isConnected?: boolean;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{ publicKey: { toString(): string } }>;
  disconnect: () => Promise<void>;
  signAndSendTransaction: (
    transaction: VersionedTransaction
  ) => Promise<{ signature: string }>;
  on?: (event: string, cb: (...args: unknown[]) => void) => void;
  off?: (event: string, cb: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, cb: (...args: unknown[]) => void) => void;
}

declare global {
  interface Window {
    phantom?: {
      solana?: PhantomProvider;
      ethereum?: {
        isPhantom?: boolean;
        request: (args: { method: string; params?: unknown[] | object }) => Promise<unknown>;
      };
    };
    solana?: PhantomProvider;
    ethereum?: {
      isPhantom?: boolean;
      request: (args: { method: string; params?: unknown[] | object }) => Promise<unknown>;
    };
  }
}

export function getPhantomProvider(): PhantomProvider | null {
  if (typeof window === 'undefined') return null;
  if (window.phantom?.solana && (window.phantom.solana.isPhantom || typeof window.phantom.solana.connect === 'function')) {
    return window.phantom.solana;
  }
  if (window.solana?.isPhantom) return window.solana;
  return null;
}

/**
 * Inside Android Phantom WebView, window.phantom.solana can be injected a few hundred ms after hydration.
 */
export async function waitForPhantomProvider(timeoutMs = 1500): Promise<PhantomProvider | null> {
  const immediate = getPhantomProvider();
  if (immediate) return immediate;
  if (typeof window === 'undefined') return null;

  return new Promise((resolve) => {
    const start = Date.now();
    const timer = window.setInterval(() => {
      const found = getPhantomProvider();
      if (found) {
        window.clearInterval(timer);
        resolve(found);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        window.clearInterval(timer);
        resolve(null);
      }
    }, 100);
  });
}

export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

export function isPrivatePreviewUrl(url?: string): boolean {
  const target = url || (typeof window !== 'undefined' ? window.location.href : '');
  return /https?:\/\/ais-dev-/i.test(target);
}

export function isValidSolanaPublicAddress(input: string): boolean {
  const trimmed = input.trim();
  if (/\s/.test(trimmed)) return false; // Never accept seed phrases
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed);
}

/**
 * Official Phantom Universal Link for Android / Mobile in-app browser.
 * Reference: https://docs.phantom.com/solana/deeplinks
 */
export function buildPhantomBrowseDeepLink(targetUrl?: string): string {
  const url = targetUrl || (typeof window !== 'undefined' ? window.location.href : '');
  let ref = url;
  try {
    ref = new URL(url).origin;
  } catch {
    ref = typeof window !== 'undefined' ? window.location.origin : url;
  }
  return `https://phantom.app/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(ref)}`;
}

export async function connectPhantomWallet(onlyIfTrusted = false): Promise<string> {
  const provider = await waitForPhantomProvider(1500);
  if (!provider) {
    throw new Error(
      isMobileDevice()
        ? 'Phantom non rilevato in questo browser. Apri l’URL pubblico pubblicato dentro il browser interno dell’app Phantom oppure usa la verifica indirizzo pubblico in sola lettura.'
        : 'Estensione Phantom Wallet non rilevata. Installa l’estensione ufficiale da phantom.com oppure usa la verifica indirizzo pubblico in sola lettura.'
    );
  }
  try {
    const resp = await provider.connect(onlyIfTrusted ? { onlyIfTrusted: true } : undefined);
    const pubkey = resp?.publicKey?.toString?.() ?? provider.publicKey?.toString?.();
    if (!pubkey) {
      throw new Error('Phantom non ha restituito alcun indirizzo pubblico.');
    }
    return pubkey;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/reject|denied|cancel|annull/i.test(message)) {
      throw new Error('Connessione rifiutata dall’utente in Phantom Wallet.');
    }
    throw new Error(message || 'Errore durante la connessione con Phantom Wallet.');
  }
}

export async function disconnectPhantomWallet(): Promise<void> {
  const provider = getPhantomProvider();
  if (provider && provider.isConnected) {
    await provider.disconnect();
  }
}

/**
 * Deserializes a Jupiter base64 VersionedTransaction and requests official Phantom signature & broadcast.
 * Never bypasses user approval.
 */
export async function signAndSendJupiterSwap(swapTransactionBase64: string): Promise<string> {
  const provider = await waitForPhantomProvider(1000);
  if (!provider) {
    throw new Error('Phantom Wallet non collegato o non disponibile in questo browser.');
  }
  const binary = atob(swapTransactionBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const tx = VersionedTransaction.deserialize(bytes);
  const result = await provider.signAndSendTransaction(tx);
  if (!result?.signature) {
    throw new Error('Transazione annullata o firma non ricevuta da Phantom.');
  }
  return result.signature;
}
