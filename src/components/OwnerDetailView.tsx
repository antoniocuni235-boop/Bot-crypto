import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Copy,
  ExternalLink,
  Fuel,
  Lock,
  RefreshCw,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { AutoSignerStatus, PersistedSystemState } from '../engine/types';
import { DEFAULT_OWNER_EVM_CONFIG } from '../engine/flashArb';
import { fmtAddr, fmtAgo, fmtDateTime, fmtEur, fmtUsdCompact } from '../utils/format';

interface OwnerDetailViewProps {
  state: PersistedSystemState;
  autoSigner: AutoSignerStatus | null;
  onConnectEvmPhantom: () => void;
  onVerifyOwnerState: (payload: {
    ownerAddress: string | null;
    contractAddress: string | null;
    minProfitEur: number;
    autoSignEnabled?: boolean;
  }) => void;
  onDeployContract: (ownerAddress: string, minProfitEur: number) => void;
  onAutoDeployContract: () => void;
  onScanRobinhood: () => void;
  onExecuteFlashLoan: (opportunityId?: string) => void;
  busyAction: string | null;
}

export function OwnerDetailView({
  state,
  autoSigner,
  onConnectEvmPhantom,
  onVerifyOwnerState,
  onDeployContract,
  onAutoDeployContract,
  onScanRobinhood,
  onExecuteFlashLoan,
  busyAction,
}: OwnerDetailViewProps) {
  const cfg = state.ownerFlash?.config ?? DEFAULT_OWNER_EVM_CONFIG;
  const scan = state.ownerFlash?.scan ?? null;

  const [ownerInput, setOwnerInput] = useState(cfg.ownerAddress ?? '');
  const [contractInput, setContractInput] = useState(cfg.contractAddress ?? '');
  const [minProfitInput, setMinProfitInput] = useState(String(cfg.minProfitEur));
  const [showSource, setShowSource] = useState(false);
  const [contractSource, setContractSource] = useState<string | null>(null);
  const [copiedSource, setCopiedSource] = useState(false);

  const effectiveOwner = ownerInput.trim() || cfg.ownerAddress || '';
  const effectiveContract = contractInput.trim() || cfg.contractAddress || '';
  const solBalance = state.operationalWallet.solBalance;
  const solEurValue = state.operationalWallet.solEurValue ?? 0;
  const hasSolWallet = Boolean(state.operationalWallet.connectedAddress && solBalance != null);
  const ethPriceUsd = scan?.ethPriceUsd ?? 1600;
  const ethBalanceEur =
    cfg.ethBalance != null ? cfg.ethBalance * ethPriceUsd * state.riskConfig.usdEurRate : null;
  const hasEthGas = cfg.ethBalance != null && cfg.ethBalance >= 0.00005;
  const flashHistory = state.flashLoanHistory ?? [];
  const confirmedLoans = flashHistory.filter((l) => l.status === 'CONFIRMED');
  const confirmedVolumeUsdg = confirmedLoans.reduce((sum, l) => sum + l.amountUsdg, 0);
  const confirmedProfitEur = confirmedLoans.reduce((sum, l) => sum + l.netProfitEur, 0);
  const isGo = Boolean(scan && scan.status === 'GO');
  const topOpp = scan?.opportunities?.[0] ?? null;

  const handleLoadSource = async () => {
    if (showSource) {
      setShowSource(false);
      return;
    }
    setShowSource(true);
    if (!contractSource) {
      try {
        const res = await fetch('/api/owner/artifact');
        const data = await res.json();
        if (data?.source) setContractSource(String(data.source));
      } catch {
        // Ignore
      }
    }
  };

  const handleCopySource = async () => {
    if (!contractSource) return;
    try {
      await navigator.clipboard.writeText(contractSource);
      setCopiedSource(true);
      setTimeout(() => setCopiedSource(false), 2000);
    } catch {
      setCopiedSource(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Live Decision Banner: GO >= 10€ vs NO-GO (Non firmare niente) */}
      <section
        className={`rounded-xl p-5 border flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 ${
          isGo
            ? 'border-[#10B981]/50 bg-[#10B981]/10'
            : 'border-[#F59E0B]/40 bg-[#F59E0B]/8'
        }`}
      >
        <div className="space-y-1 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2">
            {isGo ? (
              <CheckCircle2 className="w-5 h-5 text-[#10B981] shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-[#F59E0B] shrink-0" />
            )}
            <h2 className="font-display text-base sm:text-lg font-bold text-[#F2F4F7]">
              Dettaglio padrone — {isGo ? `GO PRONTO (≥ €${cfg.minProfitEur})` : 'NO-GO: NON FIRMARE NIENTE'}
            </h2>
          </div>
          <p className="text-xs text-[#E5E7EB] leading-relaxed">
            {scan
              ? scan.statusMessage
              : 'Scansiona ora le pool live di Robinhood Chain (4663) per verificare se esiste uno spread netto ≥ €10 dopo slippage, fee DEX e gas.'}
          </p>
          <p className="text-[11px] text-[#9BA3B0]">
            Rete: {cfg.chainName} (Chain ID {cfg.chainId}) · Monitoraggio H24:{' '}
            <strong className={cfg.autoMonitorEnabled !== false ? 'text-[#10B981]' : 'text-[#F59E0B]'}>
              {cfg.autoMonitorEnabled !== false ? 'ATTIVO' : 'PAUSA'}
            </strong>{' '}
            · Morpho Flash 0 fee:{' '}
            {scan?.morphoUsdgLiquidity != null
              ? `${(scan.morphoUsdgLiquidity / 1_000_000).toFixed(2)}M USDG disponibili`
              : 'verifica live'}
            {scan?.scannedAt ? ` · Aggiornato ${fmtAgo(scan.scannedAt)}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isGo && topOpp && (
            <button
              type="button"
              onClick={() => onExecuteFlashLoan(topOpp.id)}
              disabled={busyAction === 'owner_flash_exec'}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-bold bg-[#10B981] text-[#052016] hover:bg-[#34D399] transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5" />
              {busyAction === 'owner_flash_exec'
                ? 'Simulazione & Firma…'
                : `Esegui Prestito GO (${topOpp.optimalSizeUsdg.toLocaleString('it-IT')} USDG · +€${topOpp.optimalNetEur.toFixed(2)})`}
            </button>
          )}
          <button
            type="button"
            onClick={onScanRobinhood}
            disabled={busyAction === 'owner_scan'}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'owner_scan' ? 'animate-spin' : ''}`} />
            {busyAction === 'owner_scan' ? 'Scansione pool…' : 'Scansiona pool Robinhood'}
          </button>
        </div>
      </section>

      {/* Unattended Auto-Signing Status Card (Server Secret Only - Zero Key Inputs) */}
      <section className="panel-surface rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1 max-w-3xl text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-sm font-semibold text-[#F2F4F7]">
              Firma Automatica Bot (senza popup Phantom)
            </h3>
            <span
              className={`font-mono text-[11px] font-semibold ${
                autoSigner?.evmConfigured && cfg.autoSignEnabled !== false
                  ? 'text-[#10B981]'
                  : 'text-[#F59E0B]'
              }`}
            >
              {autoSigner?.evmConfigured
                ? cfg.autoSignEnabled !== false
                  ? 'ATTIVA H24'
                  : 'IN PAUSA'
                : 'RICHIEDE SECRET SERVER'}
            </span>
          </div>
          {autoSigner?.evmConfigured && autoSigner.evmPublicKey ? (
            <p className="text-[#D1D5DB] leading-relaxed">
              Wallet bot EVM attivo sul server: <code className="text-[#E8CA64]">{fmtAddr(autoSigner.evmPublicKey, 6, 4)}</code> · Gas:{' '}
              <strong>{autoSigner.evmBalanceEth != null ? `${autoSigner.evmBalanceEth.toFixed(6)} ETH` : 'verifica…'}</strong> · Owner contratto:{' '}
              <strong className={autoSigner.evmMatchesContractOwner ? 'text-[#10B981]' : 'text-[#F59E0B]'}>
                {autoSigner.evmMatchesContractOwner ? 'CORRISPONDE' : cfg.contractAddress ? 'Owner diverso / verifica' : 'Da deployare'}
              </strong>
              {autoSigner.lastAutoFlashTxHash && ` · Ultima tx: ${fmtAddr(autoSigner.lastAutoFlashTxHash, 6, 4)}`}
            </p>
          ) : (
            <p className="text-[#9BA3B0] leading-relaxed">
              Per far firmare al bot automaticamente quando trova un <strong className="text-[#F2F4F7]">GO ≥ €{cfg.minProfitEur}</strong> (e pre-simulare senza perdere ETH se fallisce), crea un piccolo wallet operativo separato e aggiungi la variabile ambiente <code className="text-[#E8CA64]">EVM_BOT_PRIVATE_KEY</code> su Render / Secrets. Nessuna chiave viene mai chiesta o salvata nel sito.
            </p>
          )}
          {autoSigner?.lastAutoFlashError && (
            <p className="text-[11px] text-[#F59E0B]">Ultimo controllo auto-firma: {autoSigner.lastAutoFlashError}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {autoSigner?.evmConfigured && !cfg.contractAddress && (
            <button
              type="button"
              onClick={onAutoDeployContract}
              disabled={busyAction === 'owner_auto_deploy'}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors whitespace-nowrap disabled:opacity-50"
            >
              {busyAction === 'owner_auto_deploy' ? 'Auto-Deploy…' : 'Auto-Deploy Contratto (Bot)'}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              onVerifyOwnerState({
                ownerAddress: effectiveOwner || null,
                contractAddress: effectiveContract || null,
                minProfitEur: Number(minProfitInput) || 0.5,
                autoSignEnabled: cfg.autoSignEnabled === false,
              })
            }
            disabled={busyAction === 'owner_verify'}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap disabled:opacity-50 ${
              cfg.autoSignEnabled !== false
                ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]'
                : 'border-white/[0.14] bg-[#13171F] text-[#9BA3B0]'
            }`}
          >
            Auto-Firma GO: {cfg.autoSignEnabled !== false ? 'ON' : 'OFF'}
          </button>
        </div>
      </section>

      {/* "Prima" — 3 Real Prerequisites Cards */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Card 1: Contratto Proprietario Deployato */}
        <article className="panel-surface rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-[#F2F4F7] inline-flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-[#E8CA64]" />
              1. Contratto solo Phantom tuo
            </h3>
            <span
              className={`font-mono text-[11px] font-semibold ${
                cfg.contractVerified ? 'text-[#10B981]' : 'text-[#F59E0B]'
              }`}
            >
              {cfg.contractVerified ? 'VERIFICATO' : cfg.contractAddress ? 'DA VERIFICARE' : 'NON DEPLOYATO'}
            </span>
          </div>
          <p className="text-xs text-[#9BA3B0] leading-relaxed">
            Smart contract proprietario (<code className="text-[#E8CA64]">onlyOwner</code> = solo tuo indirizzo Phantom EVM). Nessun altro può avviare prestiti o prelevare profitti.
          </p>
          <div className="space-y-2 text-xs">
            <div>
              <label className="block text-[11px] text-[#7B8494] mb-1">Tuo Phantom EVM (0x...)</label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={ownerInput}
                  onChange={(e) => setOwnerInput(e.target.value)}
                  placeholder="0x... (collega Phantom EVM)"
                  className="flex-1 min-w-0 bg-[#0B0E14] border border-white/[0.12] rounded-lg px-2.5 py-1.5 font-mono text-[11px] text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
                />
                <button
                  type="button"
                  onClick={onConnectEvmPhantom}
                  disabled={busyAction === 'owner_evm_connect'}
                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-[#D4AF37]/40 text-[#E8CA64] hover:bg-[#D4AF37]/10 whitespace-nowrap disabled:opacity-50"
                >
                  Collega 0x
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[#7B8494] mb-1">Indirizzo contratto deployato (0x...)</label>
              <input
                type="text"
                value={contractInput}
                onChange={(e) => setContractInput(e.target.value)}
                placeholder="0x... oppure premi Deploy contratto"
                className="w-full bg-[#0B0E14] border border-white/[0.12] rounded-lg px-2.5 py-1.5 font-mono text-[11px] text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  onVerifyOwnerState({
                    ownerAddress: effectiveOwner || null,
                    contractAddress: effectiveContract || null,
                    minProfitEur: Number(minProfitInput) || 0.5,
                  })
                }
                disabled={busyAction === 'owner_verify'}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[#13171F] border border-white/[0.14] text-[#F2F4F7] hover:bg-white/[0.06] disabled:opacity-50"
              >
                {busyAction === 'owner_verify' ? 'Verifica…' : 'Verifica on-chain'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (effectiveOwner) {
                    onDeployContract(effectiveOwner, Number(minProfitInput) || 0.5);
                  } else {
                    onConnectEvmPhantom();
                  }
                }}
                disabled={busyAction === 'owner_deploy'}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] disabled:opacity-50"
              >
                {busyAction === 'owner_deploy' ? 'Deploy…' : 'Deploy contratto (1 firma)'}
              </button>
            </div>
            {cfg.contractOwnerOnChain && (
              <p className="text-[11px] text-[#10B981] font-mono">
                Owner on-chain: {fmtAddr(cfg.contractOwnerOnChain, 6, 4)}
              </p>
            )}
          </div>
        </article>

        {/* Card 2: Regole dentro al contratto */}
        <article className="panel-surface rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-[#F2F4F7] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#10B981]" />
              2. Dentro al contratto
            </h3>
            <button
              type="button"
              onClick={() => void handleLoadSource()}
              className="inline-flex items-center gap-1 text-[11px] text-[#E8CA64] hover:underline"
            >
              <Code2 className="w-3.5 h-3.5" />
              {showSource ? 'Nascondi Solidity' : 'Vedi Solidity'}
            </button>
          </div>
          <dl className="divide-y divide-white/[0.06] text-xs">
            <div className="py-1.5 flex items-center justify-between gap-2">
              <dt className="text-[#9BA3B0]">Morpho Robinhood Flash</dt>
              <dd className="font-mono text-[#10B981]">0% fee ({fmtAddr(cfg.morphoAddress, 6, 4)})</dd>
            </div>
            <div className="py-1.5 flex items-center justify-between gap-2">
              <dt className="text-[#9BA3B0]">Router Uniswap V3/02</dt>
              <dd className="font-mono text-[#F2F4F7]">{fmtAddr(cfg.uniswapRouterAddress, 6, 4)}</dd>
            </div>
            <div className="py-1.5 flex items-center justify-between gap-2">
              <dt className="text-[#9BA3B0]">Asset flash principale</dt>
              <dd className="font-mono text-[#F2F4F7]">USDG ({fmtAddr(cfg.usdgAddress, 6, 4)})</dd>
            </div>
            <div className="py-1.5 flex items-center justify-between gap-2">
              <dt className="text-[#9BA3B0]">Guard profitto minimo</dt>
              <dd className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  aria-label="Guard profitto minimo in euro"
                  value={minProfitInput}
                  onChange={(e) => setMinProfitInput(e.target.value)}
                  className="w-16 bg-[#0B0E14] border border-white/[0.14] rounded px-2 py-0.5 font-mono text-xs text-right text-[#E8CA64]"
                />
                <span className="font-mono text-[#E8CA64]">€</span>
              </dd>
            </div>
            <div className="py-1.5 flex items-center justify-between gap-2">
              <dt className="text-[#9BA3B0]">Restituzione obbligatoria</dt>
              <dd className="font-medium text-[#10B981]">Revert se &lt; prestito + {minProfitInput || 0.5}€</dd>
            </div>
          </dl>
        </article>

        {/* Card 3: Gas Real Check (ETH Robinhood vs SOL Solana) */}
        <article className="panel-surface rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-[#F2F4F7] inline-flex items-center gap-1.5">
              <Fuel className="w-4 h-4 text-[#E8CA64]" />
              3. Saldi reali e gas firma
            </h3>
            <span className={`font-mono text-[11px] font-semibold ${hasEthGas ? 'text-[#10B981]' : 'text-[#F59E0B]'}`}>
              {hasEthGas ? 'GAS €1–€3 OK' : 'ETH MANCANTE'}
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="rounded-lg bg-[#0A0D12] border border-white/[0.07] p-3">
              <p className="text-[11px] text-[#9BA3B0]">ETH su Robinhood Chain (4663) per prestiti Morpho</p>
              <p className="font-mono text-base font-semibold text-[#F2F4F7] mt-0.5 tabular-nums">
                {cfg.ethBalance != null
                  ? `${fmtEur(ethBalanceEur ?? 0)} (${cfg.ethBalance.toFixed(6)} ETH)`
                  : 'Collega 0x per leggere'}
              </p>
              <p className="text-[11px] text-[#7B8494] mt-0.5">
                {scan?.estimatedTxGasEur != null
                  ? `Costo medio tx: ~€${scan.estimatedTxGasEur.toFixed(2)} (${scan.gasPriceGwei?.toFixed(3) ?? '0.020'} gwei). Anche solo €1, €2 o €3 di ETH bastano per firmare molti prestiti.`
                  : 'Anche solo €1, €2 o €3 di ETH bastano per decine di esecuzioni Morpho 0-fee.'}
              </p>
            </div>

            <div className="rounded-lg bg-[#0A0D12] border border-white/[0.07] p-3">
              <p className="text-[11px] text-[#9BA3B0]">SOL su Solana (bot memecoin)</p>
              <p className="font-mono text-sm font-semibold text-[#E8CA64] mt-0.5 tabular-nums">
                {hasSolWallet
                  ? `${fmtEur(solEurValue)} (${solBalance!.toFixed(4)} SOL)`
                  : 'Wallet SOL non collegato'}
              </p>
              <p className="text-[11px] text-[#9BA3B0] mt-1 leading-snug">
                {!hasEthGas
                  ? 'I tuoi SOL sono sulla rete Solana (per il bot Solana 20 posizioni). Per i prestiti Morpho su Robinhood Chain bastano anche €1–€3 di ETH sul tuo indirizzo Phantom 0x.'
                  : 'Saldo gas ETH pronto! Appena esce un GO ≥ €' + cfg.minProfitEur + ' il sistema può prendere il prestito Morpho 0-fee e inviarti il guadagno.'}
              </p>
            </div>
          </div>
        </article>
      </section>

      {/* Real Flash Loan History Ledger (Loans Taken & Real Profit Earned) */}
      <section className="panel-surface gold-hairline rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-[#F2F4F7]">
              Registro Prestiti Morpho (presi e guadagnato reali)
            </h3>
            <p className="text-xs text-[#9BA3B0]">
              Qui vengono salvati solo prestiti realmente inviati o confermati on-chain su Robinhood Chain (nessuna simulazione finta).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
            <div>
              <p className="text-[#7B8494]">Prestiti confermati</p>
              <p className="font-mono text-base font-semibold text-[#F2F4F7]">{confirmedLoans.length}</p>
            </div>
            <div>
              <p className="text-[#7B8494]">Volume prestato</p>
              <p className="font-mono text-base font-semibold text-[#E8CA64]">
                {confirmedVolumeUsdg > 0 ? `${confirmedVolumeUsdg.toLocaleString('it-IT')} USDG` : '0 USDG'}
              </p>
            </div>
            <div>
              <p className="text-[#7B8494]">Guadagno reale</p>
              <p className={`font-mono text-base font-semibold ${confirmedProfitEur > 0 ? 'text-[#10B981]' : 'text-[#F2F4F7]'}`}>
                {fmtEur(confirmedProfitEur, confirmedProfitEur > 0)}
              </p>
            </div>
          </div>
        </div>

        {flashHistory.length === 0 ? (
          <div className="rounded-lg bg-[#0A0D12] border border-white/[0.06] px-4 py-5 text-xs text-[#9BA3B0]">
            0 prestiti eseguiti finora · €0,00 guadagnati e €0,00 persi. Il monitor H24 sta controllando le pool live in continuo: appena trova uno spread netto reale ≥ €{cfg.minProfitEur}, eseguirà o preparerà la firma in 1 click e lo scriverà qui.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[700px]">
              <thead>
                <tr className="border-b border-white/[0.08] text-[#7B8494]">
                  <th className="py-2 pr-3">Data</th>
                  <th className="py-2 px-3">Coppia / DEX</th>
                  <th className="py-2 px-3 text-right">Prestito USDG</th>
                  <th className="py-2 px-3 text-right">Guadagno Netto</th>
                  <th className="py-2 px-3">Esito</th>
                  <th className="py-2 pl-3 text-right">Tx</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {flashHistory.map((item) => (
                  <tr key={item.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-[#9BA3B0]">
                      {fmtDateTime(item.timestamp)}
                    </td>
                    <td className="py-2.5 px-3">
                      <p className="font-semibold text-[#F2F4F7]">{item.pairLabel}</p>
                      <p className="text-[11px] text-[#7B8494]">{item.dexBuy} → {item.dexSell}</p>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#F2F4F7]">
                      {item.amountUsdg.toLocaleString('it-IT')} USDG
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                        item.netProfitEur > 0 ? 'text-[#10B981]' : 'text-[#9BA3B0]'
                      }`}
                    >
                      {fmtEur(item.netProfitEur, item.netProfitEur > 0)}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          item.status === 'CONFIRMED'
                            ? 'text-[#10B981]'
                            : item.status === 'SIMULATION_BLOCKED'
                            ? 'text-[#E8CA64]'
                            : 'text-[#F59E0B]'
                        }`}
                      >
                        {item.status === 'CONFIRMED'
                          ? 'CONFERMATO'
                          : item.status === 'SIMULATION_BLOCKED'
                          ? 'BLOCCATO PRE-SIM'
                          : item.status === 'REVERTED_GUARD'
                          ? 'REVERT GUARD'
                          : 'FALLITO'}
                      </span>
                      <p className="text-[11px] text-[#7B8494] max-w-[220px] truncate">{item.note}</p>
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      {item.txHash ? (
                        <a
                          href={`${cfg.explorerUrl}/tx/${item.txHash}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-[#E8CA64] hover:underline"
                        >
                          {fmtAddr(item.txHash, 5, 4)}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-[#7B8494]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showSource && contractSource && (
        <section className="panel-surface rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-[#F2F4F7]">
              Smart Contract verificato: PhantomOwnerFlashArb.sol
            </h3>
            <button
              type="button"
              onClick={() => void handleCopySource()}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs border border-white/[0.14] text-[#F2F4F7] hover:bg-white/[0.06]"
            >
              <Copy className="w-3.5 h-3.5" />
              {copiedSource ? 'Copiato' : 'Copia codice'}
            </button>
          </div>
          <pre className="max-h-[260px] overflow-auto rounded-lg bg-[#07080A] border border-white/[0.08] p-3 text-[11px] font-mono text-[#C7CDD8]">
            {contractSource}
          </pre>
        </section>
      )}

      {/* 7-Step Execution Flow + Size Truth Model */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <section className="panel-surface rounded-xl p-5 lg:col-span-6 space-y-3">
          <h3 className="font-display text-base font-semibold text-[#F2F4F7]">
            Quando bot trova GO ≥ €{cfg.minProfitEur} (flusso reale in 1 firma)
          </h3>
          <ol className="space-y-2 text-xs text-[#D1D5DB]">
            <li>
              <strong className="text-[#E8CA64]">1.</strong> Tu firmi <strong>1 sola transazione</strong> in Phantom.
            </li>
            <li>
              <strong className="text-[#E8CA64]">2.</strong> Il contratto chiede a Morpho il prestito ottimale (es. 1k–100k su pool piccole, fino a <strong>10.000.000 USDG</strong> su pool profonde).
            </li>
            <li>
              <strong className="text-[#E8CA64]">3.</strong> Morpho manda i USDG direttamente al <strong>contratto</strong>, mai a Phantom.
            </li>
            <li>
              <strong className="text-[#E8CA64]">4.</strong> Il contratto compra su <strong>DEX A</strong> e vende su <strong>DEX B</strong> nella stessa transazione atomica.
            </li>
            <li>
              <strong className="text-[#E8CA64]">5.</strong> Il contratto restituisce esattamente il capitale prestato a Morpho (<strong>0 fee</strong>).
            </li>
            <li>
              <strong className="text-[#10B981]">6.</strong> Se resta ad esempio <strong>10.050</strong> (o 10.000.050 su 10M): il profitto <strong>50 USDG va direttamente al tuo Phantom</strong>.
            </li>
            <li>
              <strong className="text-[#EF4444]">7.</strong> Se resta <strong>9.999.000</strong> o meno di +{cfg.minProfitEur}€: non può restituire, <strong>tutto annullato</strong> e perdi solo pochi centesimi di gas.
            </li>
          </ol>
        </section>

        <section className="panel-surface rounded-xl p-5 lg:col-span-6 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-semibold text-[#F2F4F7]">
                Limite vero: 1k–100k ottimale vs 10M forzato
              </h3>
              <p className="text-xs text-[#9BA3B0]">
                Su pool Robinhood piccole, 10M muove il prezzo troppo e perde. Il bot sceglie la taglia che massimizza il netto.
              </p>
            </div>
            <Zap className="w-4 h-4 text-[#E8CA64] shrink-0 mt-1" />
          </div>

          {topOpp ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-lg bg-[#0A0D12] border border-white/[0.07] p-3">
                  <p className="text-[#7B8494]">Taglia migliore ({topOpp.pairLabel})</p>
                  <p className="font-mono text-base font-semibold text-[#E8CA64] mt-0.5">
                    {topOpp.optimalSizeUsdg.toLocaleString('it-IT')} USDG
                  </p>
                  <p className={`font-mono text-xs mt-0.5 ${topOpp.optimalNetEur >= cfg.minProfitEur ? 'text-[#10B981]' : 'text-[#EF4444]'}`}>
                    Netto stimato: {fmtEur(topOpp.optimalNetEur, true)} (impatto {topOpp.priceImpactOptimalPct}%)
                  </p>
                </div>
                <div className="rounded-lg bg-[#0A0D12] border border-white/[0.07] p-3">
                  <p className="text-[#7B8494]">Simulazione ipotetica 10M (non eseguita)</p>
                  <p className="font-mono text-base font-semibold text-[#EF4444] mt-0.5">
                    {fmtEur(topOpp.forced10mNetEur, true)}
                  </p>
                  <p className="text-[11px] text-[#7B8494] mt-0.5">
                    Impatto prezzo: {topOpp.priceImpact10mPct}% (bloccato dal guard)
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[#7B8494]">
                      <th className="py-1.5 pr-2">Prestito Morpho</th>
                      <th className="py-1.5 px-2 text-right">Impatto</th>
                      <th className="py-1.5 px-2 text-right">Fee DEX + Gas</th>
                      <th className="py-1.5 pl-2 text-right">Netto stimato</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                    {topOpp.sizeBreakdown
                      .filter((r) => [1000, 10000, 50000, 100000, 1000000, 10000000].includes(r.sizeUsdg))
                      .map((row) => (
                        <tr key={row.sizeUsdg} className={row.sizeUsdg === topOpp.optimalSizeUsdg ? 'bg-[#D4AF37]/10' : ''}>
                          <td className="py-1.5 pr-2 text-[#F2F4F7]">
                            {row.sizeUsdg.toLocaleString('it-IT')} USDG
                          </td>
                          <td className="py-1.5 px-2 text-right text-[#9BA3B0]">
                            {row.priceImpactPct.toFixed(2)}%
                          </td>
                          <td className="py-1.5 px-2 text-right text-[#9BA3B0]">
                            {fmtEur(row.dexFeesEur + row.gasEur)}
                          </td>
                          <td className={`py-1.5 pl-2 text-right font-semibold ${row.expectedNetEur >= cfg.minProfitEur ? 'text-[#10B981]' : 'text-[#EF4444]'}`}>
                            {fmtEur(row.expectedNetEur, true)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#7B8494] py-6">
              Premi "Scansiona pool Robinhood" per calcolare in tempo reale le curve di slippage tra 1k e 10M USDG.
            </p>
          )}
        </section>
      </div>

      {/* Live Robinhood Chain Multi-DEX Scanner Table */}
      <section className="panel-surface rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-base font-semibold text-[#F2F4F7]">
              Spread live cross-DEX su Robinhood Chain ({scan?.opportunities.length ?? 0})
            </h3>
            <p className="text-xs text-[#9BA3B0]">
              Confronto reale in tempo reale tra pool Uniswap, Aero, Ramses, Metric e SushiSwap con verifica liquidità Morpho.
            </p>
          </div>
          <a
            href={cfg.explorerUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-[#E8CA64] hover:underline"
          >
            Explorer Robinhood
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        {!scan || scan.opportunities.length === 0 ? (
          <p className="text-xs text-[#7B8494] py-4">
            Nessuna coppia multi-DEX con liquidità sufficiente rilevata in questo istante.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[740px]">
              <thead>
                <tr className="border-b border-white/[0.08] text-[#7B8494]">
                  <th className="py-2 pr-3">Coppia</th>
                  <th className="py-2 px-3">Compra DEX A → Vendi DEX B</th>
                  <th className="py-2 px-3 text-right">Liquidità min</th>
                  <th className="py-2 px-3 text-right">Spread lordo</th>
                  <th className="py-2 px-3 text-right">Importo migliore</th>
                  <th className="py-2 px-3 text-right">Se 10M</th>
                  <th className="py-2 pl-3 text-right">Esito</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {scan.opportunities.map((opp) => (
                  <tr key={opp.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3 font-semibold text-[#F2F4F7]">{opp.pairLabel}</td>
                    <td className="py-2.5 px-3 text-[#9BA3B0]">
                      {opp.dexBuy} → {opp.dexSell}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#F2F4F7]">
                      {fmtUsdCompact(Math.min(opp.poolBuyLiqUsd, opp.poolSellLiqUsd))}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#E8CA64]">
                      +{opp.spreadPct.toFixed(3)}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#F2F4F7]">
                      {opp.optimalSizeUsdg.toLocaleString('it-IT')} USDG ({fmtEur(opp.optimalNetEur, true)})
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#EF4444]">
                      {fmtEur(opp.forced10mNetEur, true)}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-semibold">
                      {opp.goReady ? (
                        <button
                          type="button"
                          onClick={() => onExecuteFlashLoan(opp.id)}
                          disabled={busyAction === 'owner_flash_exec'}
                          className="px-2.5 py-1 rounded-md bg-[#10B981] text-[#052016] hover:bg-[#34D399] transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          {busyAction === 'owner_flash_exec' ? 'Firma…' : `Firma GO ≥ €${cfg.minProfitEur}`}
                        </button>
                      ) : (
                        <span className="text-[#F59E0B]">NON FIRMARE</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
