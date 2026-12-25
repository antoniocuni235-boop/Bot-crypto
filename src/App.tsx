import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Brain,
  LayoutDashboard,
  Radar,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  BacktestResult,
  EvaluatedToken,
  PendingLiveOrder,
  PersistedSystemState,
  RiskConfig,
} from './engine/types';
import { OverviewView, PortfolioMetrics, EmergencyBanner } from './components/OverviewView';
import { ScannerView } from './components/ScannerView';
import { AiView } from './components/AiView';
import { WalletView } from './components/WalletView';
import { LearningView } from './components/LearningView';
import { SecurityView } from './components/SecurityView';
import {
  connectPhantomWallet,
  disconnectPhantomWallet,
  getPhantomProvider,
  signAndSendJupiterSwap,
} from './utils/phantom';
import { fmtAddr, fmtEur } from './utils/format';

type TabId = 'overview' | 'scanner' | 'ai' | 'wallet' | 'learning' | 'security';

const SOL_MINT = 'So11111111111111111111111111111111111111112';

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Panoramica', icon: LayoutDashboard },
  { id: 'scanner', label: 'Scanner', icon: Radar },
  { id: 'ai', label: 'AI 100', icon: Brain },
  { id: 'wallet', label: 'Portafoglio', icon: Wallet },
  { id: 'learning', label: 'Apprendimento', icon: Activity },
  { id: 'security', label: 'Sicurezza', icon: Shield },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [state, setState] = useState<PersistedSystemState | null>(null);
  const [metrics, setMetrics] = useState<PortfolioMetrics | null>(null);
  const [evaluatedTokens, setEvaluatedTokens] = useState<EvaluatedToken[]>([]);
  const [geminiAvailable, setGeminiAvailable] = useState(false);

  const [selectedAiMint, setSelectedAiMint] = useState<string | null>(null);
  const [aiTokenDetail, setAiTokenDetail] = useState<EvaluatedToken | null>(null);
  const [loadingAiDetail, setLoadingAiDetail] = useState(false);
  const [backtestResult, setBacktestResult] = useState<BacktestResult | null>(null);

  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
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

  const handleActivateSafeMode = async () => {
    setBusyAction('safe_mode');
    try {
      const res = await fetch('/api/control/activate-safe-mode', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Impossibile attivare Avvio Sicuro AI');
      setState(data.state);
      setMetrics(data.metrics);
      notify(
        'ok',
        `Profilo Sicuro AI attivato: 6 agenti IA, scanner 24/7 e taglia max €${data.state.riskConfig.maxSingleBuyEur.toFixed(2)}/ordine.`
      );
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Errore attivazione Sicuro AI');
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
          ? `5 IA quantitative aggiornate (${data.geminiWarning}).`
          : `Tutte le IA (${data.aiCouncil?.activeAgentsCount ?? 6} agenti) hanno completato lo studio su mercato e storico.`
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

  return (
    <div className="min-h-screen bg-[#07080A] text-[#F2F4F7] flex flex-col">
      {/* Clean 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#07080A]/92 backdrop-blur-md border-b border-white/[0.08]">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          {/* Zone 1: Single-line Wordmark */}
          <button
            onClick={() => setActiveTab('overview')}
            className="font-display text-base sm:text-lg font-bold tracking-tight text-[#F2F4F7] whitespace-nowrap shrink-0 focus:outline-none"
          >
            Phantom <span className="text-[#E8CA64]">Hunter AI</span>
          </button>

          {/* Zone 2: Concise single-line nav links (desktop) */}
          <nav aria-label="Navigazione principale" className="hidden md:flex items-center gap-6 text-sm font-medium">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                  activeTab === item.id
                    ? 'border-[#D4AF37] text-[#F2F4F7]'
                    : 'border-transparent text-[#9BA3B0] hover:text-[#F2F4F7]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <button
            onClick={() =>
              state?.operationalWallet.connectedAddress
                ? setActiveTab('wallet')
                : void handleConnectPhantom('operational')
            }
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors whitespace-nowrap shrink-0"
          >
            {state?.operationalWallet.connectedAddress
              ? fmtAddr(state.operationalWallet.connectedAddress, 4, 4)
              : 'Connetti Phantom'}
          </button>
        </div>
      </header>

      {/* Main Content Viewport */}
      <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 py-5 pb-24 md:pb-10 space-y-5">
        {loading || !state || !metrics ? (
          <div className="panel-surface rounded-xl p-10 text-center space-y-2">
            <p className="font-display text-sm font-semibold text-[#F2F4F7]">Avvio Phantom Hunter AI…</p>
            <p className="text-xs text-[#7B8494]">Inizializzazione motore scanner, analizzatori e registro di sicurezza.</p>
          </div>
        ) : (
          <>
            {/* Workspace Control Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.07]">
              <div className="flex flex-wrap items-center gap-2">
                {/* Mode segmented switch */}
                <div className="inline-flex items-center p-1 rounded-lg bg-[#0D1015] border border-white/[0.08]" role="group" aria-label="Modalità operativa">
                  <button
                    onClick={() => void handleSaveConfig({ mode: 'paper' })}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                      state.riskConfig.mode === 'paper'
                        ? 'bg-[#1A202B] text-[#10B981]'
                        : 'text-[#9BA3B0] hover:text-[#F2F4F7]'
                    }`}
                  >
                    Paper Trading
                  </button>
                  <button
                    onClick={() => void handleSaveConfig({ mode: 'live_assisted' })}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                      state.riskConfig.mode === 'live_assisted'
                        ? 'bg-[#1A202B] text-[#E8CA64]'
                        : 'text-[#9BA3B0] hover:text-[#F2F4F7]'
                    }`}
                  >
                    Live Assistito
                  </button>
                </div>

                <button
                  onClick={() => void handleSaveConfig({ autoTradingEnabled: !state.riskConfig.autoTradingEnabled })}
                  disabled={state.emergencyStop}
                  className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap disabled:opacity-40 ${
                    state.riskConfig.autoTradingEnabled && !state.emergencyStop
                      ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]'
                      : 'border-white/[0.12] bg-[#0D1015] text-[#9BA3B0] hover:text-[#F2F4F7]'
                  }`}
                >
                  Auto-Buy: {state.riskConfig.autoTradingEnabled && !state.emergencyStop ? 'Attivo' : 'Pausa'}
                </button>

                <button
                  onClick={() => void handleActivateSafeMode()}
                  disabled={busyAction === 'safe_mode'}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-[#D4AF37]/45 bg-[#D4AF37]/12 text-[#E8CA64] hover:bg-[#D4AF37] hover:text-[#07080A] transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {busyAction === 'safe_mode' ? 'Attivazione…' : 'Avvia Sicuro AI'}
                </button>
              </div>

              <button
                onClick={() => void handleEmergencyStop(!state.emergencyStop)}
                disabled={busyAction === 'emergency'}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  state.emergencyStop
                    ? 'bg-[#10B981] text-[#052016] hover:bg-[#34D399]'
                    : 'bg-[#EF4444]/15 border border-[#EF4444]/40 text-[#F87171] hover:bg-[#EF4444] hover:text-white'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                {state.emergencyStop ? 'Riattiva Bot' : 'Emergency Stop'}
              </button>
            </div>

            {state.emergencyStop && (
              <EmergencyBanner
                reason={state.emergencyStopReason}
                onRearm={() => void handleEmergencyStop(false)}
                busy={busyAction === 'emergency'}
              />
            )}

            {(() => {
              const awaiting = state.pendingLiveOrders.filter((o) => o.status === 'AWAITING_SIGNATURE');
              if (awaiting.length === 0) return null;
              const nextOrder = awaiting.find((o) => o.side === 'SELL') ?? awaiting[0];
              return (
                <div className="rounded-xl border border-[#D4AF37]/45 bg-[#D4AF37]/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs min-w-0">
                    <p className="font-semibold text-[#E8CA64]">
                      {nextOrder.side === 'SELL' ? 'Uscita / Take Profit pronto per firma Phantom' : 'Opportunità Live pronta per firma Phantom'}: {nextOrder.symbol} ({fmtEur(nextOrder.amountEur)})
                    </p>
                    <p className="text-[#D1D5DB] mt-0.5 truncate">{nextOrder.reason}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAuthorizeLiveOrder(nextOrder)}
                    disabled={busyAction === nextOrder.id}
                    className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {busyAction === nextOrder.id ? 'Preparazione…' : nextOrder.side === 'SELL' ? 'Chiudi in Phantom' : 'Firma in Phantom'}
                  </button>
                </div>
              );
            })()}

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
                onManualSell={(id, f) => void handleManualSell(id, f)}
                onOpenScanner={() => setActiveTab('scanner')}
                onAuthorizeLiveOrder={handleAuthorizeLiveOrder}
                onStudyCouncil={() => void handleStudyCouncil()}
                onInspectToken={(mint) => {
                  setSelectedAiMint(mint);
                  setActiveTab('ai');
                }}
                busyAction={busyAction}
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
                  setActiveTab('ai');
                }}
                scanning={scanning}
                busyMint={busyAction}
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

            {activeTab === 'wallet' && (
              <WalletView
                state={state}
                onConnectPhantom={(role) => void handleConnectPhantom(role)}
                onWatchPublicAddress={(addr) => void handleWatchPublicAddress(addr)}
                onSyncWallet={() => void handleSyncWallet()}
                onDisconnectPhantom={() => void handleDisconnectPhantom()}
                busy={busyAction === 'wallet'}
                walletError={walletError}
              />
            )}

            {activeTab === 'learning' && (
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
            )}

            {activeTab === 'security' && (
              <SecurityView
                state={state}
                onSaveConfig={(patch) => void handleSaveConfig(patch)}
                onToggleEmergencyStop={(a) => void handleEmergencyStop(a)}
                onResetPaper={() => void handleResetPaper()}
                busy={busyAction !== null}
              />
            )}
          </>
        )}
      </main>

      {/* Quiet Desktop Footer */}
      <footer className="hidden md:block border-t border-white/[0.06] py-4 px-6 text-center text-xs text-[#6B7280]">
        Phantom Hunter AI · Nessuna promessa di guadagni garantiti · I test live su Solana comportano rischio di perdita del capitale.
      </footer>

      {/* Responsive Android Bottom Tab Bar */}
      <nav
        aria-label="Navigazione mobile"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-[#0A0C10]/95 backdrop-blur-md border-t border-white/[0.1] pb-safe"
      >
        <div className="grid grid-cols-6">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center py-2 gap-0.5 text-[10px] transition-colors ${
                  active ? 'text-[#E8CA64]' : 'text-[#7B8494]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="truncate max-w-full px-0.5">
                  {item.id === 'learning' ? 'Analisi' : item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
