import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Brain,
  Cpu,
  Crown,
  FileSearch,
  History,
  Layers,
  LayoutDashboard,
  Menu,
  Play,
  Radar,
  Server,
  Settings,
  Shield,
  ShieldAlert,
  TrendingUp,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  AutoSignerStatus,
  BacktestResult,
  EvaluatedToken,
  OneClickChecklistItem,
  PendingLiveOrder,
  PersistedSystemState,
  RiskConfig,
} from './engine/types';
import { OverviewView, PortfolioMetrics, EmergencyBanner } from './components/OverviewView';
import { ScannerView } from './components/ScannerView';
import { AiView } from './components/AiView';
import { AiCouncilSection } from './components/AiCouncilSection';
import { WalletView } from './components/WalletView';
import { LearningView } from './components/LearningView';
import { SecurityView } from './components/SecurityView';
import { OwnerDetailView } from './components/OwnerDetailView';
import { UltimateOpportunitiesView } from './components/UltimateOpportunitiesView';
import { AutonomousExecutionView } from './components/AutonomousExecutionView';
import { PnLView } from './components/PnLView';
import { TradeHistoryView } from './components/TradeHistoryView';
import { BlockchainAuditView } from './components/BlockchainAuditView';
import { ServerMonitorView } from './components/ServerMonitorView';
import { SettingsView } from './components/SettingsView';
import { ProfitModulesV3View } from './components/ProfitModulesV3View';
import {
  connectPhantomWallet,
  disconnectPhantomWallet,
  getPhantomProvider,
  signAndSendJupiterSwap,
} from './utils/phantom';
import {
  connectPhantomEvmWallet,
  deployOwnerFlashContractFromPhantom,
  executeOwnerFlashArbFromPhantom,
} from './utils/phantomEvm';
import { fmtAddr, fmtDuration, fmtEur } from './utils/format';

type TabId =
  | 'overview'
  | 'scanner'
  | 'ai'
  | 'strategists'
  | 'owner'
  | 'opportunities'
  | 'modules100'
  | 'autonomous'
  | 'wallet'
  | 'pnl'
  | 'history'
  | 'audit'
  | 'security'
  | 'server'
  | 'settings';

const SOL_MINT = 'So11111111111111111111111111111111111111112';

const NAV_ITEMS: Array<{ id: TabId; label: string; group: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Command Center', group: 'Operazioni', icon: LayoutDashboard },
  { id: 'opportunities', label: 'Profit Opportunities', group: 'Operazioni', icon: Zap },
  { id: 'modules100', label: '100 Profit Modules', group: 'Operazioni', icon: Layers },
  { id: 'scanner', label: 'Solana Hunter', group: 'Operazioni', icon: Radar },
  { id: 'owner', label: 'Morpho Flash Engine', group: 'Operazioni', icon: Crown },
  { id: 'autonomous', label: 'Autonomous Execution', group: 'Operazioni', icon: Play },
  { id: 'ai', label: 'AI 1000', group: 'Intelligenza', icon: Cpu },
  { id: 'strategists', label: '12 Strategists', group: 'Intelligenza', icon: Brain },
  { id: 'wallet', label: 'Real Wallet', group: 'Capitale', icon: Wallet },
  { id: 'pnl', label: 'Profit & Loss', group: 'Capitale', icon: TrendingUp },
  { id: 'history', label: 'Trade History', group: 'Capitale', icon: History },
  { id: 'audit', label: 'Blockchain Audit', group: 'Sistema', icon: FileSearch },
  { id: 'security', label: 'Risk Control', group: 'Sistema', icon: Shield },
  { id: 'server', label: 'Server Monitor', group: 'Sistema', icon: Server },
  { id: 'settings', label: 'Settings', group: 'Sistema', icon: Settings },
];

const MOBILE_TABS: Array<{ id: TabId; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Home', icon: LayoutDashboard },
  { id: 'opportunities', label: 'Profitto', icon: Zap },
  { id: 'owner', label: 'Morpho', icon: Crown },
  { id: 'ai', label: 'AI 1000', icon: Cpu },
  { id: 'server', label: 'Server', icon: Activity },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [state, setState] = useState<PersistedSystemState | null>(null);
  const [metrics, setMetrics] = useState<PortfolioMetrics | null>(null);
  const [evaluatedTokens, setEvaluatedTokens] = useState<EvaluatedToken[]>([]);
  const [geminiAvailable, setGeminiAvailable] = useState(false);
  const [autoSigner, setAutoSigner] = useState<AutoSignerStatus | null>(null);

  const [selectedAiMint, setSelectedAiMint] = useState<string | null>(null);
  const [aiTokenDetail, setAiTokenDetail] = useState<EvaluatedToken | null>(null);
  const [loadingAiDetail, setLoadingAiDetail] = useState(false);
  const [backtestResult, setBacktestResult] = useState<BacktestResult | null>(null);

  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [oneClickChecklist, setOneClickChecklist] = useState<OneClickChecklistItem[] | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const notify = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  }, []);

  const fetchState = useCallback(async (quiet = false) => {
    try {
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setState(data.state);
      setMetrics(data.metrics);
      setEvaluatedTokens(data.evaluatedTokens ?? []);
      setGeminiAvailable(Boolean(data.geminiAvailable));
      if (data.autoSigner) setAutoSigner(data.autoSigner);
      if (!selectedAiMint && data.evaluatedTokens?.length > 0) {
        setSelectedAiMint(data.evaluatedTokens[0].token.address);
      }
    } catch (err) {
      if (!quiet) notify('err', err instanceof Error ? err.message : 'Errore connessione server');
    } finally {
      setLoading(false);
    }
  }, [notify, selectedAiMint]);

  useEffect(() => {
    void fetchState(false);
    const id = setInterval(() => {
      void fetchState(true);
    }, 10000);
    return () => clearInterval(id);
  }, [fetchState]);

  // Silent auto-reconnect for previously trusted Phantom wallet on page load (no popup)
  const [autoConnectTried, setAutoConnectTried] = useState(false);
  useEffect(() => {
    if (autoConnectTried || !state) return;
    setAutoConnectTried(true);
    if (!state.operationalWallet.connectedAddress && getPhantomProvider()) {
      void connectPhantomWallet(true)
        .then((pubkey) => {
          if (!pubkey) return;
          return fetch('/api/wallet/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address: pubkey, walletRole: 'operational' }),
          })
            .then((r) => r.json())
            .then((d) => {
              if (d?.state) setState(d.state);
              if (d?.metrics) setMetrics(d.metrics);
            });
        })
        .catch(() => undefined);
    }
  }, [autoConnectTried, state]);

  const effectiveAiMint = selectedAiMint ?? evaluatedTokens[0]?.token.address ?? null;

  useEffect(() => {
    if (activeTab !== 'ai' || !effectiveAiMint) return;
    let cancelled = false;
    setLoadingAiDetail(true);
    fetch(`/api/scanner/token/${encodeURIComponent(effectiveAiMint)}`)
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (!cancelled && ok && data?.evaluated) {
          setAiTokenDetail(data.evaluated);
        }
      })
      .catch(() => {
        // Silent fallback: summary charts still render
      })
      .finally(() => {
        if (!cancelled) setLoadingAiDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, effectiveAiMint, state?.lastScanAt]);

  // Listen to official Phantom provider accountChanged / disconnect events when injected
  useEffect(() => {
    const provider = getPhantomProvider();
    if (!provider?.on) return;
    const handleAccountChanged = (newKey: unknown) => {
      const addr = typeof newKey === 'object' && newKey && 'toString' in newKey ? String(newKey) : '';
      if (!addr) {
        void fetch('/api/wallet/disconnect', { method: 'POST' })
          .then((r) => r.json())
          .then((d) => d.state && setState(d.state))
          .catch(() => undefined);
      } else {
        void fetch('/api/wallet/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address: addr, walletRole: state?.operationalWallet.walletRole ?? 'operational' }),
        })
          .then((r) => r.json())
          .then((d) => d.state && setState(d.state))
          .catch(() => undefined);
      }
    };
    const handleDisconnect = () => {
      void fetch('/api/wallet/disconnect', { method: 'POST' })
        .then((r) => r.json())
        .then((d) => d.state && setState(d.state))
        .catch(() => undefined);
    };
    provider.on('accountChanged', handleAccountChanged);
    provider.on('disconnect', handleDisconnect);
    return () => {
      const remove = provider.off ?? provider.removeListener;
      if (remove) {
        remove.call(provider, 'accountChanged', handleAccountChanged);
        remove.call(provider, 'disconnect', handleDisconnect);
      }
    };
  }, [state?.operationalWallet.walletRole]);

  const handleScanNow = async () => {
    setScanning(true);
    try {
      const res = await fetch('/api/scanner/scan', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore scansione');
      setState(data.state);
      setMetrics(data.metrics);
      setEvaluatedTokens(data.evaluatedTokens ?? []);
      if (data.autoSigner) setAutoSigner(data.autoSigner);
      notify(
        data.origin === 'live_dexscreener' ? 'ok' : 'err',
        data.origin === 'live_dexscreener'
          ? `Scansione completata: ${data.evaluatedTokens.length} token analizzati su 100 controlli.`
          : 'API esterne non raggiungibili: usati riferimenti di fallback.'
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Errore scansione');
    } finally {
      setScanning(false);
    }
  };

  const handleEnrichToken = async (mint: string) => {
    setBusyAction(mint);
    try {
      const res = await fetch(`/api/scanner/enrich/${encodeURIComponent(mint)}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore verifica on-chain');
      setState(data.state);
      setEvaluatedTokens((prev) => prev.map((e) => (e.token.address === mint ? data.evaluated : e)));
      notify('ok', `Verifica Solana RPC e Jupiter completata per ${data.evaluated.token.symbol}.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Verifica on-chain fallita');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePaperBuy = async (tokenAddress: string, amountEur: number) => {
    setBusyAction(tokenAddress);
    try {
      const res = await fetch('/api/trade/paper-buy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tokenAddress, amountEur }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Ordine paper rifiutato');
      setState(data.state);
      setMetrics(data.metrics);
      notify('ok', `Acquisto Paper registrato: ${data.position.symbol} (${fmtEur(amountEur)}).`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Errore acquisto');
    } finally {
      setBusyAction(null);
    }
  };

  const handleManualSell = async (positionId: string, fraction: number) => {
    setBusyAction(positionId);
    try {
      const res = await fetch('/api/trade/paper-sell', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ positionId, fraction }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Vendita fallita');
      setState(data.state);
      setMetrics(data.metrics);
      notify('ok', `Vendita eseguita: ${data.closedTrade.symbol} · Net ${fmtEur(data.closedTrade.netPnlEur, true)}`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Errore vendita');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveConfig = async (patch: Partial<RiskConfig>) => {
    setBusyAction('config');
    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore salvataggio');
      setState(data.state);
      setMetrics(data.metrics);
      if (data.autoSigner) setAutoSigner(data.autoSigner);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Errore configurazione');
    } finally {
      setBusyAction(null);
    }
  };

  const handleEmergencyStop = async (active: boolean) => {
    setBusyAction('emergency');
    try {
      const res = await fetch('/api/control/emergency-stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore blocco');
      setState(data.state);
      setMetrics(data.metrics);
      notify(active ? 'err' : 'ok', active ? 'EMERGENCY STOP attivato: trading bloccato.' : 'Sistema riarmato.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Errore controllo emergenza');
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetPaper = async () => {
    setBusyAction('reset');
    try {
      const res = await fetch('/api/control/reset-paper', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore reset');
      setState(data.state);
      setMetrics(data.metrics);
      setBacktestResult(null);
      notify('ok', 'Portafoglio Paper resettato.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Errore reset');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartAllSystems = async () => {
    setBusyAction('start_all');
    try {
      // Optionally silent-sync SOL Phantom if user already trusted this origin in browser
      if (!state?.operationalWallet.connectedAddress && getPhantomProvider()) {
        try {
          const silentPubkey = await connectPhantomWallet(true);
          if (silentPubkey) {
            await fetch('/api/wallet/sync', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ address: silentPubkey, walletRole: 'operational' }),
            });
          }
        } catch {
          // Silent skip when not connected yet
        }
      }

      const res = await fetch('/api/control/autonomous-start', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Impossibile avviare il sistema');
      setState(data.state);
      setMetrics(data.metrics);
      if (data.evaluatedTokens) setEvaluatedTokens(data.evaluatedTokens);
      if (data.autoSigner) setAutoSigner(data.autoSigner);
      if (Array.isArray(data.checklist)) setOneClickChecklist(data.checklist);

      const scan = data.state?.ownerFlash?.scan;
      const flashSummary = scan
        ? scan.status === 'GO'
          ? `Prestito Morpho GO (+€${scan.bestNetEur.toFixed(2)}) pronto!`
          : `Prestiti Morpho attivi H24 (in attesa GO ≥€${data.state?.ownerFlash?.config.minProfitEur ?? 10})`
        : 'Prestiti Morpho attivi H24';

      notify(
        'ok',
        `Tutto avviato in 1 click: 1.000 IA + ${data.state.aiCouncil?.agents?.length ?? 12} strategist, Bot Solana (max ${data.state.riskConfig.maxOpenPositions} pos.) e ${flashSummary}.`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Errore avvio unificato');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStudyCouncil = async () => {
    setBusyAction('council');
    try {
      const res = await fetch('/api/ai/council-study', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore studio multi-IA');
      setState(data.state);
      if (data.metrics) setMetrics(data.metrics);
      notify(
        'ok',
        data.geminiWarning
          ? `11 IA quantitative aggiornate (${data.geminiWarning}).`
          : `Tutte le IA (${data.aiCouncil?.activeAgentsCount ?? 12} agenti) hanno completato lo studio su mercato e storico.`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Errore studio multi-IA');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectPhantom = async (role: 'operational' | 'main_readonly' = 'operational') => {
    setWalletError(null);
    setBusyAction('wallet');
    try {
      const pubkey = await connectPhantomWallet(false);
      const res = await fetch('/api/wallet/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: pubkey, walletRole: role }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore lettura saldo RPC');
      setState(data.state);
      if (data.metrics) setMetrics(data.metrics);
      notify('ok', `Phantom collegato: ${fmtAddr(pubkey)} (${data.wallet?.solBalance?.toFixed(4) ?? '0'} SOL)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Impossibile collegare Phantom Wallet';
      setWalletError(msg);
      notify('err', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleWatchPublicAddress = async (address: string) => {
    setWalletError(null);
    setBusyAction('wallet');
    try {
      const res = await fetch('/api/wallet/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address, walletRole: 'main_readonly' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore lettura saldo RPC');
      setState(data.state);
      if (data.metrics) setMetrics(data.metrics);
      notify('ok', `Saldo on-chain letto (sola lettura): ${fmtAddr(address)} (${data.wallet?.solBalance?.toFixed(4) ?? '0'} SOL)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Impossibile leggere il saldo RPC';
      setWalletError(msg);
      notify('err', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncWallet = async () => {
    if (!state?.operationalWallet.connectedAddress) return;
    setWalletError(null);
    setBusyAction('wallet');
    try {
      const res = await fetch('/api/wallet/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address: state.operationalWallet.connectedAddress,
          walletRole: state.operationalWallet.walletRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Errore sincronizzazione');
      setState(data.state);
      if (data.metrics) setMetrics(data.metrics);
      notify('ok', 'Saldo e storico RPC aggiornati.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore RPC';
      setWalletError(msg);
      notify('err', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnectPhantom = async () => {
    setBusyAction('wallet');
    try {
      await disconnectPhantomWallet();
      const res = await fetch('/api/wallet/disconnect', { method: 'POST' });
      const data = await res.json();
      if (data.state) setState(data.state);
      if (data.metrics) setMetrics(data.metrics);
      notify('ok', 'Wallet disconnesso.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyOwnerState = async (payload: {
    ownerAddress: string | null;
    contractAddress: string | null;
    minProfitEur: number;
    autoSignEnabled?: boolean;
  }) => {
    setBusyAction('owner_verify');
    try {
      const res = await fetch('/api/owner/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore verifica Robinhood Chain');
      setState(data.state);
      if (data.autoSigner) setAutoSigner(data.autoSigner);
      notify(
        'ok',
        data.status?.contractVerified
          ? `Contratto verificato on-chain: solo il tuo indirizzo 0x è owner.`
          : `Stato Robinhood Chain aggiornato (${data.status?.ethBalance != null ? `${data.status.ethBalance.toFixed(6)} ETH` : 'nessun gas ETH letto'}).`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Errore verifica Robinhood Chain');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAutoDeployOwnerContract = async () => {
    setBusyAction('owner_auto_deploy');
    try {
      const res = await fetch('/api/owner/auto-deploy', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Auto-deploy contratto fallito');
      if (data.state) setState(data.state);
      if (data.autoSigner) setAutoSigner(data.autoSigner);
      notify('ok', `Contratto proprietario auto-deployato: ${fmtAddr(data.contractAddress, 6, 4)}`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Auto-deploy fallito');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectEvmPhantom = async () => {
    setBusyAction('owner_evm');
    try {
      const evmAddress = await connectPhantomEvmWallet();
      const res = await fetch('/api/owner/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerAddress: evmAddress,
          contractAddress: state?.ownerFlash?.config.contractAddress ?? null,
          minProfitEur: state?.ownerFlash?.config.minProfitEur ?? 10,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore verifica indirizzo EVM');
      setState(data.state);
      notify(
        'ok',
        `Phantom EVM collegato (${fmtAddr(evmAddress, 6, 4)}) · Gas Robinhood: ${data.status?.ethBalance != null ? `${data.status.ethBalance.toFixed(6)} ETH` : 'non letto'}.`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Impossibile collegare Phantom EVM');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeployOwnerContract = async (ownerAddress: string, minProfitEur: number) => {
    setBusyAction('owner_deploy');
    try {
      let effectiveOwner = ownerAddress;
      if (!effectiveOwner) {
        effectiveOwner = await connectPhantomEvmWallet();
      }
      const artRes = await fetch('/api/owner/artifact');
      const art = await artRes.json();
      if (!artRes.ok || !art.ok) throw new Error(art.error || 'Artifact contratto non disponibile');

      const { txHash } = await deployOwnerFlashContractFromPhantom({
        bytecodeHex: art.bytecode,
        ownerAddress: effectiveOwner,
        morphoAddress: art.defaults.morphoAddress,
        minProfitEur,
        usdEurRate: state?.riskConfig.usdEurRate ?? 0.9337,
      });

      notify('ok', `Deploy inviato su Robinhood Chain (${fmtAddr(txHash, 6, 4)}). Attendo conferma on-chain…`);

      const confRes = await fetch('/api/owner/confirm-deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txHash, ownerAddress: effectiveOwner }),
      });
      const conf = await confRes.json();
      if (!confRes.ok || !conf.ok) throw new Error(conf.error || 'Errore verifica deploy');
      if (conf.state) setState(conf.state);
      notify(
        'ok',
        conf.pending
          ? conf.message
          : `Contratto proprietario deployato: ${fmtAddr(conf.contractAddress, 6, 4)} (solo tuo Phantom).`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Deploy contratto annullato o fallito');
    } finally {
      setBusyAction(null);
    }
  };

  const handleScanRobinhood = async () => {
    setBusyAction('owner_scan');
    try {
      const res = await fetch('/api/owner/scan', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore scansione Robinhood Chain');
      if (data.state) setState(data.state);
      if (data.autoSigner) setAutoSigner(data.autoSigner);
      const top = data.scan?.opportunities?.[0];
      notify(
        data.scan?.status === 'GO' ? 'ok' : 'err',
        data.scan?.status === 'GO' && top
          ? `GO TROVATO su ${top.pairLabel}: +€${top.optimalNetEur.toFixed(2)} stimato con prestito ${top.optimalSizeUsdg.toLocaleString('it-IT')} USDG!`
          : `NO-GO: miglior spread attuale ${top ? `€${top.optimalNetEur.toFixed(2)}` : 'nessuno'} (sotto soglia +€${state?.ownerFlash?.config.minProfitEur ?? 10}). Non firmare.`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Errore scansione Robinhood');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExecuteOwnerFlashLoan = async (opportunityId?: string) => {
    setBusyAction('owner_flash_exec');
    try {
      let ownerAddr = state?.ownerFlash?.config.ownerAddress ?? '';
      if (!ownerAddr) {
        ownerAddr = await connectPhantomEvmWallet();
      }
      const contractAddr = state?.ownerFlash?.config.contractAddress ?? '';
      if (!contractAddr) {
        setActiveTab('owner');
        throw new Error('Deploya o collega prima il tuo contratto proprietario in "Dettaglio padrone".');
      }

      const prepRes = await fetch('/api/owner/prepare-flash-tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerAddress: ownerAddr,
          contractAddress: contractAddr,
          opportunityId,
        }),
      });
      const prep = await prepRes.json();
      if (!prepRes.ok || !prep.ok) throw new Error(prep.error || 'Opportunità Flash Loan bloccata dal guard');

      const { txHash } = await executeOwnerFlashArbFromPhantom({
        ownerAddress: prep.from,
        contractAddress: prep.to,
        data: prep.data,
      });
      notify('ok', `Flash Loan Morpho firmato (${fmtAddr(txHash, 6, 4)}). Verifica ricevuta on-chain…`);

      const confRes = await fetch('/api/owner/confirm-flash-tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          txHash,
          pairLabel: prep.opportunity?.pairLabel ?? 'USDG/WETH',
          dexBuy: prep.opportunity?.dexBuy ?? 'uniswap',
          dexSell: prep.opportunity?.dexSell ?? 'uniswap',
          amountUsdg: prep.opportunity?.optimalSizeUsdg ?? 0,
          expectedProfitEur: prep.opportunity?.optimalNetEur ?? 0,
          gasEur: prep.opportunity?.gasCostEur ?? 0,
        }),
      });
      const conf = await confRes.json();
      if (conf?.state) setState(conf.state);
      if (conf?.autoSigner) setAutoSigner(conf.autoSigner);
      notify(
        conf?.confirmed ? 'ok' : 'err',
        conf?.confirmed
          ? `Prestito Morpho confermato on-chain! Profitto registrato: +€${Number(conf.record?.netProfitEur ?? 0).toFixed(2)}.`
          : conf?.record?.note || `Esito transazione Flash Loan salvato nel registro.`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Esecuzione Flash Loan annullata o bloccata');
    } finally {
      setBusyAction(null);
    }
  };

  const executeAuthorizedJupiterSwap = async (params: {
    inputMint: string;
    outputMint: string;
    amountAtomic: string;
    symbol: string;
    side: 'BUY' | 'SELL';
    orderId?: string;
    slippageBps?: number;
    amountEur?: number;
  }) => {
    if (!state?.operationalWallet.connectedAddress) {
      setActiveTab('wallet');
      notify('err', 'Collega prima un wallet Phantom operativo per eseguire swap live.');
      return;
    }
    const key = params.orderId ?? params.outputMint;
    setBusyAction(key);
    try {
      const prepRes = await fetch('/api/jupiter/prepare-swap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inputMint: params.inputMint,
          outputMint: params.outputMint,
          amountAtomic: params.amountAtomic,
          userPublicKey: state.operationalWallet.connectedAddress,
          slippageBps: params.slippageBps ?? state.riskConfig.maxSlippageBps,
          orderId: params.orderId,
        }),
      });
      const prep = await prepRes.json();
      if (!prepRes.ok || !prep.ok) throw new Error(prep.error || 'Errore costruzione swap Jupiter');

      const sig = await signAndSendJupiterSwap(prep.swapTransaction);
      notify('ok', `Transazione inviata (${fmtAddr(sig)}). Verifica conferma on-chain in corso…`);

      const confRes = await fetch('/api/solana/confirm-tx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          signature: sig,
          orderId: params.orderId,
          side: params.side,
          tokenAddress: params.side === 'BUY' ? params.outputMint : params.inputMint,
          amountEur: params.amountEur,
        }),
      });
      const conf = await confRes.json();
      if (conf.state) setState(conf.state);
      if (conf.metrics) setMetrics(conf.metrics);
      notify(
        conf.confirmed ? 'ok' : 'err',
        conf.confirmed
          ? `Swap ${params.side} ${params.symbol} confermato on-chain!`
          : `Transazione inviata ma non ancora finalizzata. Controlla Solscan: ${fmtAddr(sig)}`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Swap annullato o fallito');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLiveSwapBuy = (evaluated: EvaluatedToken) => {
    const orderEur = Math.min(state?.riskConfig.maxSingleBuyEur ?? 5, evaluated.suggestedSizeEur || 5);
    const lamports = Math.round(
      (orderEur / Math.max(state?.riskConfig.solEurRate ?? 145, 1)) * 1e9
    );
    void executeAuthorizedJupiterSwap({
      inputMint: SOL_MINT,
      outputMint: evaluated.token.address,
      amountAtomic: String(Math.max(1000000, lamports)),
      symbol: evaluated.token.symbol,
      side: 'BUY',
      amountEur: orderEur,
    });
  };

  const handleAuthorizeLiveOrder = (order: PendingLiveOrder) => {
    void executeAuthorizedJupiterSwap({
      inputMint: order.side === 'BUY' ? SOL_MINT : order.tokenAddress,
      outputMint: order.side === 'BUY' ? order.tokenAddress : SOL_MINT,
      amountAtomic: order.side === 'SELL' ? (order.amountLamports ?? 'AUTO') : (order.amountLamports ?? '35000000'),
      symbol: order.symbol,
      side: order.side,
      orderId: order.id,
      slippageBps: order.slippageBps,
      amountEur: order.amountEur,
    });
  };

  const handleRunBacktest = async (params: {
    stopLossPct: number;
    tp1Pct: number;
    tp2Pct: number;
    tp3Pct: number;
    trailingStopDistancePct: number;
    slippageBps: number;
    feePct: number;
  }) => {
    setBusyAction('backtest');
    try {
      const res = await fetch('/api/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore backtest');
      setBacktestResult(data.result);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Errore backtest');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestGeminiToken = async (mint: string) => {
    setAiError(null);
    setBusyAction('gemini');
    try {
      const res = await fetch('/api/ai/analyze-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tokenAddress: mint }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore analisi Gemini');
      setState((prev) =>
        prev ? { ...prev, aiInsights: { ...prev.aiInsights, [mint]: data.insight } } : prev
      );
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Errore AI');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestLearningReport = async () => {
    setAiError(null);
    setBusyAction('gemini_learn');
    try {
      const res = await fetch('/api/ai/learning-report', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore report AI');
      setState((prev) => (prev ? { ...prev, learningReport: data.report } : prev));
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Errore AI');
    } finally {
      setBusyAction(null);
    }
  };

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];
  const navGroups = ['Operazioni', 'Intelligenza', 'Capitale', 'Sistema'];

  const selectTab = (id: TabId) => {
    setActiveTab(id);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-transparent text-[#F7F3E9] flex">
      {/* Desktop Left Sidebar — 15 Sections */}
      <aside className="hidden lg:flex flex-col w-64 shrink-0 border-r border-[#D4AF37]/18 bg-[#080604]/95 backdrop-blur-md sticky top-0 h-screen overflow-y-auto">
        <div className="h-16 px-5 flex items-center border-b border-[#D4AF37]/16">
          <button
            type="button"
            onClick={() => selectTab('overview')}
            className="inline-flex items-center gap-2.5 font-display text-base font-extrabold tracking-tight whitespace-nowrap"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 28 28"
              className="w-6 h-6 shrink-0"
              fill="none"
            >
              <defs>
                <linearGradient id="phGoldCrest" x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#FFF0B8" />
                  <stop offset="50%" stopColor="#D4AF37" />
                  <stop offset="100%" stopColor="#9E7312" />
                </linearGradient>
              </defs>
              <polygon points="14,2 25,8.5 25,19.5 14,26 3,19.5 3,8.5" stroke="url(#phGoldCrest)" strokeWidth="1.6" fill="rgba(212,175,55,0.12)" />
              <path d="M14 7.5L19.5 14L14 20.5L8.5 14L14 7.5Z" fill="url(#phGoldCrest)" />
            </svg>
            <span className="gold-text-metal">Phantom Hunter AI</span>
          </button>
        </div>

        <nav aria-label="Navigazione sezioni" className="flex-1 px-3 py-4 space-y-5">
          {navGroups.map((group) => (
            <div key={group} className="space-y-1">
              <p className="px-2.5 text-[10px] font-semibold tracking-[0.14em] text-[#9E8B60]">
                {group}
              </p>
              {NAV_ITEMS.filter((i) => i.group === group).map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectTab(item.id)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-gradient-to-r from-[#D4AF37]/20 via-[#D4AF37]/10 to-transparent text-[#F7DC84] border border-[#D4AF37]/38 shadow-[inset_0_1px_0_rgba(255,238,176,0.16)]'
                        : 'text-[#A89E8A] hover:text-[#F7F3E9] hover:bg-[#D4AF37]/[0.06] border border-transparent'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-[#D4AF37]/16 space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#A89E8A]">Motore H24</span>
            <span
              className={`font-mono font-semibold ${
                state?.emergencyStop ? 'text-[#F87171]' : 'text-[#E8C55A]'
              }`}
            >
              {state?.emergencyStop ? 'STOP' : 'ATTIVO'}
            </span>
          </div>
          <p className="text-[11px] text-[#7E735E] leading-snug">
            {state?.systemUptime?.totalWorkingMs
              ? `Tempo attivo: ${fmtDuration(state.systemUptime.totalWorkingMs)}`
              : 'Avvio in corso…'}
          </p>
        </div>
      </aside>

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#090704] border-r border-[#D4AF37]/25 h-full flex flex-col overflow-y-auto">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#D4AF37]/18">
              <span className="font-display text-sm font-extrabold gold-text-metal">
                Phantom Hunter AI
              </span>
              <button
                type="button"
                aria-label="Chiudi menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-[#A89E8A] hover:text-[#FFF0BE]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3 space-y-4">
              {navGroups.map((group) => (
                <div key={group} className="space-y-1">
                  <p className="px-2.5 text-[10px] font-semibold tracking-[0.14em] text-[#9E8B60]">
                    {group}
                  </p>
                  {NAV_ITEMS.filter((i) => i.group === group).map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => selectTab(item.id)}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2.5 rounded-lg text-xs font-medium ${
                          active
                            ? 'bg-gradient-to-r from-[#D4AF37]/20 to-transparent text-[#F7DC84] border border-[#D4AF37]/38'
                            : 'text-[#CFC6B4] hover:bg-[#D4AF37]/[0.06]'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Top Header */}
        <header className="sticky top-0 z-30 h-14 lg:h-16 bg-[#070503]/90 backdrop-blur-xl border-b border-[#D4AF37]/18 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Apri menu sezioni"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 text-[#F4D77B] hover:text-[#FFF0BE]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0 truncate text-xs sm:text-sm">
              <span className="text-[#9E8B60] hidden sm:inline">{currentNav.group} / </span>
              <span className="font-display font-bold text-[#F7F3E9]">{currentNav.label}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              state?.operationalWallet.connectedAddress
                ? selectTab('wallet')
                : void handleConnectPhantom('operational')
            }
            className="btn-gold-extreme px-4 py-2 rounded-lg text-xs font-bold whitespace-nowrap shrink-0"
          >
            {state?.operationalWallet.connectedAddress
              ? fmtAddr(state.operationalWallet.connectedAddress, 4, 4)
              : 'Connetti Phantom'}
          </button>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 w-full max-w-[1380px] mx-auto px-4 sm:px-6 py-5 pb-24 lg:pb-10 space-y-5">
          {loading || !state || !metrics ? (
            <div className="panel-surface rounded-xl p-10 text-center space-y-2">
              <p className="font-display text-sm font-semibold text-[#F2F4F7]">Avvio Phantom Hunter AI…</p>
              <p className="text-xs text-[#7B8494]">Inizializzazione scanner, 1.000 IA quantitative e registro di sicurezza.</p>
            </div>
          ) : (
            <>
              {/* Compact Workspace Toolbar */}
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5 pb-3 border-b border-[#D4AF37]/16">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleStartAllSystems()}
                    disabled={busyAction === 'start_all'}
                    className="btn-gold-extreme flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 sm:px-5 py-2 rounded-lg text-[11px] sm:text-xs font-extrabold tracking-tight disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                    <span className="truncate">
                      {busyAction === 'start_all'
                        ? 'Avvio autonomo…'
                        : 'START PHANTOM HUNTER — AUTONOMOUS MODE'}
                    </span>
                  </button>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2">
                  <div
                    className="inline-flex items-center p-0.5 rounded-lg bg-[#0D0A06] border border-[#D4AF37]/20"
                    role="group"
                    aria-label="Modalità operativa"
                  >
                    <button
                      type="button"
                      onClick={() => void handleSaveConfig({ mode: 'paper' })}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                        state.riskConfig.mode === 'paper'
                          ? 'bg-[#D4AF37]/16 text-[#10B981]'
                          : 'text-[#A89E8A] hover:text-[#F7F3E9]'
                      }`}
                    >
                      Paper
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveConfig({ mode: 'live_assisted' })}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                        state.riskConfig.mode === 'live_assisted'
                          ? 'bg-[#171C26] text-[#E8CA64]'
                          : 'text-[#9BA3B0] hover:text-[#F2F4F7]'
                      }`}
                    >
                      Live
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleEmergencyStop(!state.emergencyStop)}
                    disabled={busyAction === 'emergency'}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      state.emergencyStop
                        ? 'bg-[#10B981] text-[#052016] hover:bg-[#34D399]'
                        : 'bg-[#EF4444]/15 border border-[#EF4444]/40 text-[#F87171] hover:bg-[#EF4444] hover:text-white'
                    }`}
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    {state.emergencyStop ? 'Riattiva Bot' : 'Emergency Stop'}
                  </button>
                </div>
              </div>

              {state.emergencyStop && (
                <EmergencyBanner
                  reason={state.emergencyStopReason}
                  onRearm={() => void handleEmergencyStop(false)}
                  busy={busyAction === 'emergency'}
                />
              )}

              {state.ownerFlash?.scan?.status === 'GO' && state.ownerFlash.scan.opportunities[0] && (
                <div className="rounded-xl border border-[#10B981]/50 bg-[#10B981]/12 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs min-w-0">
                    <p className="font-semibold text-[#6EE7B7]">
                      PRESTITO MORPHO GO TROVATO (+{fmtEur(state.ownerFlash.scan.opportunities[0].optimalNetEur)}) · {state.ownerFlash.scan.opportunities[0].pairLabel}
                    </p>
                    <p className="text-[#D1D5DB] mt-0.5 truncate">
                      Prestito ottimale {state.ownerFlash.scan.opportunities[0].optimalSizeUsdg.toLocaleString('it-IT')} USDG (0% fee Morpho) pre-verificato.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleExecuteOwnerFlashLoan(state.ownerFlash?.scan?.opportunities[0]?.id)}
                    disabled={busyAction === 'owner_flash_exec'}
                    className="px-4 py-2 rounded-lg text-xs font-bold bg-[#10B981] text-[#052016] hover:bg-[#34D399] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {busyAction === 'owner_flash_exec' ? 'Simulazione…' : 'Firma Flash Loan GO'}
                  </button>
                </div>
              )}

              {toast && (
                <div
                  role="status"
                  className={`rounded-lg px-4 py-2.5 text-xs font-medium border ${
                    toast.kind === 'ok'
                      ? 'bg-[#10B981]/10 border-[#10B981]/30 text-[#6EE7B7]'
                      : 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#FCA5A5]'
                  }`}
                >
                  {toast.text}
                </div>
              )}

              {activeTab === 'overview' && (
                <OverviewView
                  state={state}
                  metrics={metrics}
                  autoSigner={autoSigner}
                  onManualSell={(id, f) => void handleManualSell(id, f)}
                  onOpenScanner={() => selectTab('scanner')}
                  onOpenOwner={() => selectTab('owner')}
                  onOpenWallet={() => selectTab('wallet')}
                  onStartAllSystems={() => void handleStartAllSystems()}
                  onAuthorizeLiveOrder={handleAuthorizeLiveOrder}
                  onStudyCouncil={() => void handleStudyCouncil()}
                  onInspectToken={(mint) => {
                    setSelectedAiMint(mint);
                    selectTab('ai');
                  }}
                  oneClickChecklist={oneClickChecklist}
                  busyAction={busyAction}
                />
              )}

              {activeTab === 'opportunities' && (
                <UltimateOpportunitiesView
                  onOpenOwner={() => selectTab('owner')}
                  onOpenScanner={() => selectTab('scanner')}
                />
              )}

              {activeTab === 'modules100' && (
                <ProfitModulesV3View
                  onOpenWallet={() => selectTab('wallet')}
                  onOpenOwner={() => selectTab('owner')}
                />
              )}

              {activeTab === 'scanner' && (
                <ScannerView
                  tokens={evaluatedTokens}
                  state={state}
                  onScanNow={() => void handleScanNow()}
                  onEnrichToken={(mint) => void handleEnrichToken(mint)}
                  onPaperBuy={(mint, amt) => void handlePaperBuy(mint, amt)}
                  onLiveSwapBuy={handleLiveSwapBuy}
                  onInspectAi={(mint) => {
                    setSelectedAiMint(mint);
                    selectTab('ai');
                  }}
                  scanning={scanning}
                  busyMint={busyAction}
                />
              )}

              {activeTab === 'owner' && (
                <OwnerDetailView
                  state={state}
                  autoSigner={autoSigner}
                  onConnectEvmPhantom={() => void handleConnectEvmPhantom()}
                  onVerifyOwnerState={(payload) => void handleVerifyOwnerState(payload)}
                  onDeployContract={(owner, minEur) => void handleDeployOwnerContract(owner, minEur)}
                  onAutoDeployContract={() => void handleAutoDeployOwnerContract()}
                  onScanRobinhood={() => void handleScanRobinhood()}
                  onExecuteFlashLoan={(oppId) => void handleExecuteOwnerFlashLoan(oppId)}
                  busyAction={busyAction}
                />
              )}

              {activeTab === 'autonomous' && (
                <AutonomousExecutionView
                  state={state}
                  autoSigner={autoSigner}
                  checklist={oneClickChecklist}
                  onStartAutonomous={() => void handleStartAllSystems()}
                  onEmergencyStop={(a) => void handleEmergencyStop(a)}
                  onAuthorizeLiveOrder={handleAuthorizeLiveOrder}
                  busyAction={busyAction}
                />
              )}

              {activeTab === 'ai' && (
                <AiView
                  tokens={evaluatedTokens}
                  selectedMint={selectedAiMint}
                  detailToken={aiTokenDetail}
                  loadingDetail={loadingAiDetail}
                  onSelectMint={setSelectedAiMint}
                  aiInsights={state.aiInsights}
                  aiCouncil={state.aiCouncil}
                  onStudyCouncil={() => void handleStudyCouncil()}
                  studyingCouncil={busyAction === 'council'}
                  geminiAvailable={geminiAvailable}
                  onRequestGemini={(mint) => void handleRequestGeminiToken(mint)}
                  geminiBusy={busyAction === 'gemini'}
                  geminiError={aiError}
                />
              )}

              {activeTab === 'strategists' && (
                <div className="space-y-5">
                  <AiCouncilSection
                    council={state.aiCouncil}
                    onStudyNow={() => void handleStudyCouncil()}
                    onInspectToken={(mint) => {
                      setSelectedAiMint(mint);
                      selectTab('ai');
                    }}
                    busy={busyAction === 'council'}
                  />
                  <LearningView
                    state={state}
                    metrics={metrics}
                    backtestResult={backtestResult}
                    onRunBacktest={(p) => void handleRunBacktest(p)}
                    onRequestLearningReport={() => void handleRequestLearningReport()}
                    geminiAvailable={geminiAvailable}
                    busyBacktest={busyAction === 'backtest'}
                    busyAi={busyAction === 'gemini_learn'}
                    aiError={aiError}
                  />
                </div>
              )}

              {activeTab === 'wallet' && (
                <WalletView
                  state={state}
                  autoSigner={autoSigner}
                  onConnectPhantom={(role) => void handleConnectPhantom(role)}
                  onWatchPublicAddress={(addr) => void handleWatchPublicAddress(addr)}
                  onSyncWallet={() => void handleSyncWallet()}
                  onDisconnectPhantom={() => void handleDisconnectPhantom()}
                  busy={busyAction === 'wallet'}
                  walletError={walletError}
                />
              )}

              {activeTab === 'pnl' && <PnLView state={state} metrics={metrics} />}

              {activeTab === 'history' && (
                <TradeHistoryView
                  state={state}
                  onManualSell={(id, f) => void handleManualSell(id, f)}
                  busyAction={busyAction}
                />
              )}

              {activeTab === 'audit' && <BlockchainAuditView />}

              {activeTab === 'security' && (
                <SecurityView
                  state={state}
                  onSaveConfig={(patch) => void handleSaveConfig(patch)}
                  onToggleEmergencyStop={(a) => void handleEmergencyStop(a)}
                  onResetPaper={() => void handleResetPaper()}
                  busy={busyAction !== null}
                />
              )}

              {activeTab === 'server' && <ServerMonitorView />}

              {activeTab === 'settings' && (
                <SettingsView
                  state={state}
                  onSaveConfig={(patch) => void handleSaveConfig(patch)}
                  onResetPaper={() => void handleResetPaper()}
                  busyAction={busyAction}
                />
              )}
            </>
          )}
        </main>

        {/* Quiet Desktop Footer */}
        <footer className="hidden lg:block border-t border-[#D4AF37]/14 py-4 px-6 text-center text-xs text-[#8C7F64]">
          Phantom Hunter AI · Nessuna promessa di guadagni garantiti · I test live su Solana e Robinhood Chain comportano rischio operativo.
        </footer>
      </div>

      {/* Compact Mobile Bottom Tab Bar (≤15% viewport height) */}
      <nav
        aria-label="Navigazione mobile rapida"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-[#080604]/96 backdrop-blur-xl border-t border-[#D4AF37]/25 pb-safe"
      >
        <div className="grid grid-cols-5">
          {MOBILE_TABS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`flex flex-col items-center justify-center py-2 gap-0.5 text-[10px] transition-colors ${
                  active ? 'text-[#F4D77B]' : 'text-[#8C7F64]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="truncate max-w-full px-0.5">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
