import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, LogOut, RefreshCw, Search, ShieldCheck, Smartphone, Wallet } from 'lucide-react';
import { AutoSignerStatus, PersistedSystemState } from '../engine/types';
import {
  buildPhantomBrowseDeepLink,
  getPhantomProvider,
  isPrivatePreviewUrl,
  isValidSolanaPublicAddress,
  waitForPhantomProvider,
} from '../utils/phantom';
import { fmtAddr, fmtAgo, fmtDateTime, fmtEur } from '../utils/format';

interface WalletViewProps {
  state: PersistedSystemState;
  autoSigner: AutoSignerStatus | null;
  onConnectPhantom: (role: 'operational' | 'main_readonly') => void;
  onWatchPublicAddress: (address: string) => void;
  onSyncWallet: () => void;
  onDisconnectPhantom: () => void;
  busy: boolean;
  walletError: string | null;
}

export function WalletView({
  state,
  autoSigner,
  onConnectPhantom,
  onWatchPublicAddress,
  onSyncWallet,
  onDisconnectPhantom,
  busy,
  walletError,
}: WalletViewProps) {
  const wallet = state.operationalWallet;
  const [hasPhantomInjected, setHasPhantomInjected] = useState(() => Boolean(getPhantomProvider()));
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [manualAddress, setManualAddress] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void waitForPhantomProvider(1500).then((provider) => {
      if (active && provider) setHasPhantomInjected(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';
  const deepLink = buildPhantomBrowseDeepLink(currentUrl);
  const onPrivatePreview = isPrivatePreviewUrl(currentUrl);
  const availableTradingEur = Math.max(0, state.cashEur);
  const liveSpendableSol = wallet.solBalance != null
    ? Math.max(0, wallet.solBalance - state.riskConfig.solGasReserve)
    : null;
  const liveSpendableEur = liveSpendableSol != null
    ? liveSpendableSol * state.riskConfig.solEurRate
    : null;

  const handleCopyUrl = async () => {
    if (!currentUrl) return;
    try {
      await navigator.clipboard.writeText(currentUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      setCopiedUrl(false);
    }
  };

  const handleWatchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualAddress.trim();
    if (/\s/.test(cleaned)) {
      setManualError('Sicurezza: non inserire mai frasi di recupero (seed phrase). Inserisci solo un indirizzo pubblico Solana.');
      return;
    }
    if (!isValidSolanaPublicAddress(cleaned)) {
      setManualError('Indirizzo pubblico Solana non valido (atteso Base58 di 32–44 caratteri).');
      return;
    }
    setManualError(null);
    onWatchPublicAddress(cleaned);
    setManualAddress('');
  };

  return (
    <div className="space-y-5">
      {/* Main Connection Card */}
      <section className="panel-surface gold-hairline rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
        <div className="space-y-1.5 max-w-2xl">
          <div className="flex items-center gap-2 text-xs text-[#E8CA64] font-medium">
            <Wallet className="w-4 h-4" />
            <span>Integrazione ufficiale Phantom Wallet</span>
          </div>
          <h2 className="font-display text-lg font-semibold text-[#F2F4F7]">
            {wallet.connectedAddress
              ? `Wallet collegato: ${fmtAddr(wallet.connectedAddress, 6, 6)}`
              : 'Collega il tuo wallet Phantom operativo'}
          </h2>
          <p className="text-xs text-[#9BA3B0] leading-relaxed">
            Non richiediamo né memorizziamo mai la Secret Recovery Phrase o le chiavi private. Collega un <strong className="text-[#F2F4F7]">wallet operativo separato</strong> con il capitale che scegli tu: vedrai subito il tuo saldo reale SOL/EUR, <strong className="text-[#F2F4F7]">{state.riskConfig.solGasReserve} SOL</strong> restano protetti per le fee e la taglia degli ordini si adatta automaticamente (attuale max {fmtEur(state.riskConfig.maxSingleBuyEur)}/ordine).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {!wallet.connectedAddress ? (
            <>
              <button
                onClick={() => onConnectPhantom('operational')}
                disabled={busy}
                className="px-4 py-2.5 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {busy ? 'Connessione…' : 'Connetti Phantom (Operativo)'}
              </button>
              <button
                onClick={() => onConnectPhantom('main_readonly')}
                disabled={busy}
                className="px-4 py-2.5 rounded-lg text-xs font-medium border border-white/[0.14] text-[#F2F4F7] hover:bg-white/[0.06] transition-colors whitespace-nowrap disabled:opacity-50"
              >
                Collega sola lettura
              </button>
            </>
          ) : (
            <>
              <button
                onClick={onSyncWallet}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#13171F] border border-white/[0.14] text-[#F2F4F7] hover:bg-white/[0.08] transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                Aggiorna saldo
              </button>
              <button
                onClick={onDisconnectPhantom}
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-[#F87171] border border-[#EF4444]/30 hover:bg-[#EF4444]/10 transition-colors whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                Disconnetti
              </button>
            </>
          )}
        </div>
      </section>

      {(walletError || wallet.syncError) && (
        <div className="rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#F87171]">
          {walletError || wallet.syncError}
        </div>
      )}

      {/* Server-Side Solana Unattended Auto-Signer Card */}
      <section className="panel-surface rounded-xl p-4 space-y-1.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-semibold text-[#F2F4F7]">
            Firma Automatica Bot Solana 24/7 (Jupiter)
          </h3>
          <span
            className={`font-mono text-[11px] font-semibold ${
              autoSigner?.solanaConfigured && autoSigner.autoSignEnabled ? 'text-[#10B981]' : 'text-[#F59E0B]'
            }`}
          >
            {autoSigner?.solanaConfigured ? 'FIRMA AUTOMATICA ATTIVA' : 'RICHIEDE SECRET SERVER'}
          </span>
        </div>
        {autoSigner?.solanaConfigured && autoSigner.solanaPublicKey ? (
          <p className="text-[#D1D5DB] leading-relaxed">
            Wallet operativo bot: <code className="text-[#E8CA64]">{fmtAddr(autoSigner.solanaPublicKey, 6, 6)}</code> · Saldo:{' '}
            <strong>{autoSigner.solanaBalanceSol != null ? `${autoSigner.solanaBalanceSol.toFixed(4)} SOL` : 'lettura…'}</strong>{' '}
            {autoSigner.solanaSpendableEur != null ? `(spendibili €${autoSigner.solanaSpendableEur.toFixed(2)})` : ''}
            {autoSigner.lastAutoSolTxHash ? ` · Ultima auto-tx: ${fmtAddr(autoSigner.lastAutoSolTxHash, 6, 4)}` : ''}
          </p>
        ) : (
          <p className="text-[#9BA3B0] leading-relaxed">
            L’estensione Phantom del browser per sicurezza richiede il tuo clic su ogni operazione. Per far comprare e vendere il bot <strong className="text-[#F2F4F7]">totalmente da solo H24</strong>, crea un piccolo wallet operativo con il budget che vuoi rischiare e imposta la variabile server <code className="text-[#E8CA64]">SOLANA_BOT_PRIVATE_KEY</code> nelle impostazioni Render / Secrets. Nessuna chiave privata va mai inserita nel sito.
          </p>
        )}
        {autoSigner?.lastAutoSolError && (
          <p className="text-[11px] text-[#F59E0B]">Nota ultima auto-firma SOL: {autoSigner.lastAutoSolError}</p>
        )}
      </section>

      {/* Android / Mobile Browser Deep-Link Helper */}
      <section className="panel-surface rounded-xl p-5 flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <Smartphone className="w-5 h-5 text-[#E8CA64] shrink-0 mt-0.5" />
            <div className="text-xs">
              <h3 className="font-semibold text-[#F2F4F7]">Collegamento da Android (Browser interno Phantom)</h3>
              <p className="text-[#9BA3B0] mt-0.5 max-w-xl">
                {hasPhantomInjected
                  ? 'Estensione o browser interno Phantom rilevato in questa finestra: puoi autorizzare la connessione direttamente.'
                  : 'Su Android apri l’URL pubblico pubblicato dentro il browser interno dell’app Phantom tramite il link universale ufficiale docs.phantom.com.'}
              </p>
              {onPrivatePreview && (
                <p className="text-[#E8CA64] mt-1.5">
                  Nota: stai visualizzando l’anteprima privata di sviluppo (`ais-dev`), che richiede sessione Google e non si apre nel browser interno di Phantom. Usa l’URL pubblico generato da Pubblica.
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-white/[0.14] text-[#F2F4F7] hover:bg-white/[0.06] transition-colors whitespace-nowrap"
            >
              {copiedUrl ? <Check className="w-3.5 h-3.5 text-[#10B981]" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedUrl ? 'Copiato' : 'Copia link'}
            </button>
            <a
              href={deepLink}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium border border-[#D4AF37]/40 text-[#E8CA64] hover:bg-[#D4AF37]/10 transition-colors whitespace-nowrap"
            >
              Apri nell’app Phantom
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Read-only public address verification (never accepts private keys or seed phrases) */}
        <form onSubmit={handleWatchSubmit} className="pt-4 border-t border-white/[0.06] flex flex-col sm:flex-row sm:items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-[#7B8494] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={manualAddress}
              onChange={(e) => {
                setManualAddress(e.target.value);
                if (manualError) setManualError(null);
              }}
              placeholder="Verifica indirizzo pubblico Solana (sola lettura — mai chiave privata o seed)"
              aria-label="Indirizzo pubblico Solana in sola lettura"
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0B0E14] border border-white/[0.12] text-xs font-mono text-[#F2F4F7] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !manualAddress.trim()}
            className="px-4 py-2 rounded-lg text-xs font-medium border border-white/[0.14] text-[#F2F4F7] hover:bg-white/[0.06] transition-colors whitespace-nowrap disabled:opacity-40"
          >
            Leggi saldo on-chain
          </button>
        </form>
        {manualError && <p className="text-xs text-[#F87171]">{manualError}</p>}
      </section>

      {/* Wallet KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="panel-surface rounded-xl p-4">
          <p className="text-xs text-[#9BA3B0]">Saldo SOL on-chain</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F2F4F7]">
            {wallet.solBalance != null ? `${wallet.solBalance.toFixed(4)} SOL` : '—'}
          </p>
          <p className="mt-1 text-xs text-[#7B8494]">
            Riserva gas protetta: {state.riskConfig.solGasReserve} SOL
          </p>
        </div>

        <div className="panel-surface rounded-xl p-4">
          <p className="text-xs text-[#9BA3B0]">Controvalore SOL</p>
          <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#E8CA64]">
            {wallet.solEurValue != null ? fmtEur(wallet.solEurValue) : '—'}
          </p>
          <p className="mt-1 text-xs text-[#7B8494]">
            Ruolo: {wallet.connectedAddress ? (wallet.walletRole === 'operational' ? 'Operativo' : 'Solo lettura') : 'Non collegato'}
          </p>
        </div>

        <div className="panel-surface rounded-xl p-4">
          <p className="text-xs text-[#9BA3B0]">
            {wallet.connectedAddress ? 'Live spendibile (oltre gas)' : 'Capitale Paper disponibile'}
          </p>
          <p className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
            wallet.connectedAddress && (liveSpendableEur ?? 0) < 1.5 ? 'text-[#F59E0B]' : 'text-[#10B981]'
          }`}>
            {wallet.connectedAddress && liveSpendableEur != null
              ? fmtEur(liveSpendableEur)
              : fmtEur(availableTradingEur)}
          </p>
          <p className="mt-1 text-xs text-[#7B8494]">
            {wallet.connectedAddress && liveSpendableSol != null
              ? `${liveSpendableSol.toFixed(4)} SOL liberi · Paper ${fmtEur(availableTradingEur)}`
              : `Max per singola operazione: ${fmtEur(state.riskConfig.maxSingleBuyEur)}`}
          </p>
        </div>

        <div className="panel-surface rounded-xl p-4">
          <p className="text-xs text-[#9BA3B0]">Ultima sincronizzazione RPC</p>
          <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#F2F4F7]">
            {wallet.lastSyncedAt ? fmtAgo(wallet.lastSyncedAt) : 'Mai'}
          </p>
          <p className="mt-1 text-xs text-[#7B8494] truncate">{wallet.rpcSource}</p>
        </div>
      </div>

      {/* Token Holdings + On-Chain Signatures */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="panel-surface rounded-xl p-5">
          <h3 className="font-display text-sm font-semibold text-[#F2F4F7] mb-3">
            Token SPL posseduti (on-chain)
          </h3>
          {!wallet.connectedAddress ? (
            <p className="text-xs text-[#7B8494] py-6">Collega Phantom per leggere i token reali presenti sul wallet tramite Solana RPC.</p>
          ) : wallet.tokenHoldings.length === 0 ? (
            <p className="text-xs text-[#7B8494] py-6">Nessun token SPL rilevato (solo saldo SOL).</p>
          ) : (
            <div className="divide-y divide-white/[0.06] text-xs">
              {wallet.tokenHoldings.map((h) => (
                <div key={h.mint} className="py-2.5 flex items-center justify-between gap-3">
                  <a
                    href={`https://solscan.io/token/${h.mint}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-[#E8CA64] hover:underline truncate"
                  >
                    {fmtAddr(h.mint, 6, 6)}
                  </a>
                  <span className="font-mono tabular-nums text-[#F2F4F7]">
                    {h.amount.toLocaleString('en-US', { maximumFractionDigits: 4 })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="panel-surface rounded-xl p-5">
          <h3 className="font-display text-sm font-semibold text-[#F2F4F7] mb-3">
            Storico transazioni on-chain (Solscan)
          </h3>
          {!wallet.connectedAddress ? (
            <p className="text-xs text-[#7B8494] py-6">Nessuna cronologia finché un wallet Phantom non viene collegato.</p>
          ) : wallet.recentSignatures.length === 0 ? (
            <p className="text-xs text-[#7B8494] py-6">Nessuna transazione recente restituita da RPC.</p>
          ) : (
            <div className="divide-y divide-white/[0.06] text-xs">
              {wallet.recentSignatures.map((sig) => (
                <div key={sig.signature} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <a
                      href={`https://solscan.io/tx/${sig.signature}`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-[#E8CA64] hover:underline inline-flex items-center gap-1"
                    >
                      {fmtAddr(sig.signature, 8, 6)}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    <p className="text-[11px] text-[#7B8494]">
                      {sig.blockTime ? fmtDateTime(sig.blockTime * 1000) : `Slot ${sig.slot}`}
                    </p>
                  </div>
                  <span className={sig.err ? 'text-[#EF4444] font-medium' : 'text-[#10B981] font-medium'}>
                    {sig.err ? 'Fallita' : 'Confermata'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Security Guarantee Footer */}
      <div className="flex items-start gap-2.5 text-xs text-[#7B8494] px-1">
        <ShieldCheck className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
        <p>
          Il sistema non include funzioni di prelievo verso indirizzi esterni. Tramite estensione browser Phantom ogni swap richiede conferma manuale; con un wallet bot separato impostato nei secret del server (<code className="text-[#E8CA64]">SOLANA_BOT_PRIVATE_KEY</code>) il bot firma automaticamente entro i limiti di rischio configurati. Documentazione: <a href="https://docs.phantom.com/" target="_blank" rel="noreferrer" className="text-[#E8CA64] hover:underline">docs.phantom.com</a>.
        </p>
      </div>
    </div>
  );
}
