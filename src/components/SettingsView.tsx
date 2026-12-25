import { useState } from 'react';
import { RotateCcw, Save, Shield } from 'lucide-react';
import { PersistedSystemState, RiskConfig } from '../engine/types';

interface SettingsViewProps {
  state: PersistedSystemState;
  onSaveConfig: (patch: Partial<RiskConfig>) => void;
  onResetPaper: () => void;
  busyAction: string | null;
}

export function SettingsView({
  state,
  onSaveConfig,
  onResetPaper,
  busyAction,
}: SettingsViewProps) {
  const cfg = state.riskConfig;
  const [maxBuy, setMaxBuy] = useState(String(cfg.maxSingleBuyEur));
  const [maxPos, setMaxPos] = useState(String(cfg.maxOpenPositions));
  const [stopLoss, setStopLoss] = useState(String(cfg.stopLossPct));
  const [slippageBps, setSlippageBps] = useState(String(cfg.maxSlippageBps));
  const [minLiq, setMinLiq] = useState(String(cfg.minLiquidityUsd));
  const [gasReserve, setGasReserve] = useState(String(cfg.solGasReserve));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveConfig({
      maxSingleBuyEur: Math.max(1, Number(maxBuy) || cfg.maxSingleBuyEur),
      maxOpenPositions: Math.min(20, Math.max(1, Math.round(Number(maxPos) || cfg.maxOpenPositions))),
      stopLossPct: Math.min(35, Math.max(3, Number(stopLoss) || cfg.stopLossPct)),
      maxSlippageBps: Math.min(300, Math.max(25, Math.round(Number(slippageBps) || cfg.maxSlippageBps))),
      minLiquidityUsd: Math.max(10000, Math.round(Number(minLiq) || cfg.minLiquidityUsd)),
      solGasReserve: Math.max(0.02, Number(gasReserve) || cfg.solGasReserve),
    });
  };

  return (
    <div className="space-y-5">
      <div className="border-b border-white/[0.07] pb-4">
        <p className="text-xs text-[#E8CA64] font-medium">Parametri operativi & limiti rigidi</p>
        <h1 className="font-display text-2xl font-bold text-[#F2F4F7] mt-0.5">
          Settings
        </h1>
        <p className="text-xs text-[#9BA3B0] mt-1">
          Nessun modello IA può modificare autonomamente queste soglie di sicurezza.
        </p>
      </div>

      <form onSubmit={submit} className="panel-surface rounded-xl p-5 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          <label className="space-y-1.5">
            <span className="text-[#9BA3B0]">Modalità operativa</span>
            <select
              value={cfg.mode}
              onChange={(e) => onSaveConfig({ mode: e.target.value as RiskConfig['mode'] })}
              className="w-full bg-[#080A0E] border border-white/[0.12] rounded-lg px-3 py-2 text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
            >
              <option value="paper">Paper Trading (test sicuro)</option>
              <option value="live_assisted">Live Assistito / Automatico</option>
            </select>
          </label>

          <label className="space-y-1.5">
            <span className="text-[#9BA3B0]">Max singolo acquisto (EUR)</span>
            <input
              type="number"
              step="0.5"
              min="1"
              value={maxBuy}
              onChange={(e) => setMaxBuy(e.target.value)}
              className="w-full bg-[#080A0E] border border-white/[0.12] rounded-lg px-3 py-2 font-mono text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
            />
          </label>

          <label className="space-y-1.5">
            <span className="text-[#9BA3B0]">Posizioni massime (1–20)</span>
            <input
              type="number"
              min="1"
              max="20"
              value={maxPos}
              onChange={(e) => setMaxPos(e.target.value)}
              className="w-full bg-[#080A0E] border border-white/[0.12] rounded-lg px-3 py-2 font-mono text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
            />
          </label>

          <label className="space-y-1.5">
            <span className="text-[#9BA3B0]">Stop Loss automatico (%)</span>
            <input
              type="number"
              min="3"
              max="35"
              value={stopLoss}
              onChange={(e) => setStopLoss(e.target.value)}
              className="w-full bg-[#080A0E] border border-white/[0.12] rounded-lg px-3 py-2 font-mono text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
            />
          </label>

          <label className="space-y-1.5">
            <span className="text-[#9BA3B0]">Slippage massimo (bps)</span>
            <input
              type="number"
              min="25"
              max="300"
              value={slippageBps}
              onChange={(e) => setSlippageBps(e.target.value)}
              className="w-full bg-[#080A0E] border border-white/[0.12] rounded-lg px-3 py-2 font-mono text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
            />
          </label>

          <label className="space-y-1.5">
            <span className="text-[#9BA3B0]">Liquidità minima pool (USD)</span>
            <input
              type="number"
              min="10000"
              step="1000"
              value={minLiq}
              onChange={(e) => setMinLiq(e.target.value)}
              className="w-full bg-[#080A0E] border border-white/[0.12] rounded-lg px-3 py-2 font-mono text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
            />
          </label>

          <label className="space-y-1.5">
            <span className="text-[#9BA3B0]">Riserva gas Solana (SOL)</span>
            <input
              type="number"
              min="0.02"
              step="0.01"
              value={gasReserve}
              onChange={(e) => setGasReserve(e.target.value)}
              className="w-full bg-[#080A0E] border border-white/[0.12] rounded-lg px-3 py-2 font-mono text-[#F2F4F7] focus:outline-none focus:border-[#D4AF37]"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-white/[0.07]">
          <button
            type="submit"
            disabled={busyAction === 'config'}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            Salva parametri
          </button>

          <button
            type="button"
            onClick={onResetPaper}
            disabled={busyAction === 'reset'}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold border border-white/[0.15] text-[#C7CDD8] hover:border-[#EF4444]/60 hover:text-[#FCA5A5] transition-colors disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset solo portafoglio Paper
          </button>
        </div>
      </form>

      <section className="panel-surface rounded-xl p-5 flex items-start gap-3 text-xs text-[#9BA3B0]">
        <Shield className="w-4 h-4 text-[#E8CA64] shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-semibold text-[#F2F4F7]">Sicurezza chiavi & trasparenza</p>
          <p>
            Le chiavi private non vengono mai inserite nel sito né salvate su disco o GitHub. Per firma autonoma server H24 usa solo <span className="font-mono text-[#E8CA64]">SOLANA_BOT_PRIVATE_KEY</span> e <span className="font-mono text-[#E8CA64]">EVM_BOT_PRIVATE_KEY</span> nei Secrets protetti dell&apos;ambiente server.
          </p>
        </div>
      </section>
    </div>
  );
}
