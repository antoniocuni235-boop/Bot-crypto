import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Server, ShieldCheck } from 'lucide-react';
import { IntegrationHealthItem, ServerWatchdogStatus } from '../engine/types';
import { fmtAgo, fmtDuration } from '../utils/format';

export function ServerMonitorView() {
  const [watchdog, setWatchdog] = useState<ServerWatchdogStatus | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationHealthItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [probing, setProbing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMonitor = useCallback(async (force = false) => {
    if (force) setProbing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetch(force ? '/api/server/probe' : '/api/server/monitor', {
        method: force ? 'POST' : 'GET',
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Errore lettura monitor server');
      setWatchdog(data.watchdog ?? null);
      setIntegrations(data.integrations ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore connessione monitor');
    } finally {
      setLoading(false);
      setProbing(false);
    }
  }, []);

  useEffect(() => {
    void loadMonitor(false);
    const id = setInterval(() => void loadMonitor(false), 30_000);
    return () => clearInterval(id);
  }, [loadMonitor]);

  const connectedCount = integrations.filter((i) => i.status === 'CONNECTED').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-4">
        <div>
          <p className="text-xs text-[#E8CA64] font-medium">Stato processi reali & verifica connessioni</p>
          <h1 className="font-display text-2xl font-bold text-[#F2F4F7] mt-0.5">
            Server Monitor & Integrazioni
          </h1>
          <p className="text-xs text-[#9BA3B0] mt-1">
            Nessun servizio viene dichiarato collegato senza una risposta reale dall&apos;endpoint corrispondente.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadMonitor(true)}
          disabled={probing}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-[#D4AF37] text-[#07080A] hover:bg-[#E8CA64] transition-colors disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
          {probing ? 'Verifica endpoint…' : 'Verifica tutte le integrazioni'}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 p-4 text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      {/* Watchdog & Persistent Process Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
        <div className="panel-surface rounded-xl p-4">
          <p className="text-[11px] text-[#9BA3B0]">Stato Infrastruttura</p>
          <p className="font-mono text-base font-bold text-[#10B981] mt-1">
            {watchdog?.environmentMode === 'EMERGENCY_STOP'
              ? 'EMERGENCY STOP'
              : watchdog?.environmentMode === '24/7_ACTIVE'
              ? 'ATTIVO 24/7'
              : 'IN PAUSA'}
          </p>
          <p className="text-[11px] text-[#7B8494] mt-1">
            {watchdog ? `Uptime processo ${fmtDuration(watchdog.uptimeSec * 1000)}` : 'Caricamento…'}
          </p>
        </div>

        <div className="panel-surface rounded-xl p-4">
          <p className="text-[11px] text-[#9BA3B0]">Ore totali di lavoro</p>
          <p className="font-mono text-base font-bold text-[#E8CA64] mt-1">
            {watchdog ? fmtDuration(watchdog.totalWorkingMs) : '—'}
          </p>
          <p className="text-[11px] text-[#7B8494] mt-1">
            {watchdog ? `${watchdog.scanCycles} cicli scanner completati` : '—'}
          </p>
        </div>

        <div className="panel-surface rounded-xl p-4">
          <p className="text-[11px] text-[#9BA3B0]">Integrazioni verificate</p>
          <p className="font-mono text-base font-bold text-[#F2F4F7] mt-1">
            {connectedCount} / {integrations.length || 10}
          </p>
          <p className="text-[11px] text-[#7B8494] mt-1">
            Probe reali con timeout 6s
          </p>
        </div>

        <div className="panel-surface rounded-xl p-4">
          <p className="text-[11px] text-[#9BA3B0]">Watchdog & Memoria</p>
          <p className="font-mono text-base font-bold text-[#F2F4F7] mt-1">
            {watchdog ? `${watchdog.memoryRssMb} MB` : '—'}
          </p>
          <p className="text-[11px] text-[#7B8494] mt-1">
            {watchdog ? `Riavvii: ${watchdog.watchdogRestarts} · ${watchdog.nodeVersion}` : '—'}
          </p>
        </div>
      </div>

      {/* Background Workers Status */}
      {watchdog && (
        <section className="panel-surface rounded-xl p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
          <div>
            <p className="font-semibold text-[#F2F4F7] inline-flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-[#E8CA64]" />
              Scanner Solana (25s)
            </p>
            <p className={`font-mono mt-1 ${watchdog.scannerActive ? 'text-[#10B981]' : 'text-[#F59E0B]'}`}>
              {watchdog.scannerActive ? 'ATTIVO' : 'IN PAUSA'} · ultimo {fmtAgo(watchdog.lastScanAt)}
            </p>
          </div>
          <div>
            <p className="font-semibold text-[#F2F4F7] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#E8CA64]" />
              Monitor Stop / TP (10s)
            </p>
            <p className={`font-mono mt-1 ${watchdog.positionMonitorActive ? 'text-[#10B981]' : 'text-[#F87171]'}`}>
              {watchdog.positionMonitorActive ? 'ATTIVO' : 'FERMO'} · tick {fmtAgo(watchdog.lastPositionTickAt)}
            </p>
          </div>
          <div>
            <p className="font-semibold text-[#F2F4F7] inline-flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 text-[#E8CA64]" />
              Keep-Alive Heartbeat (4m)
            </p>
            <p className="font-mono text-[#10B981] mt-1">
              ATTIVO · ping {fmtAgo(watchdog.lastHeartbeatAt)}
            </p>
          </div>
        </section>
      )}

      {/* Integration Probe Table */}
      <section className="panel-surface rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
          <h2 className="font-display text-sm font-bold text-[#F2F4F7]">
            Verifica Diretta Blockchain, DEX, Explorer & Servizi AI
          </h2>
          <span className="text-[11px] text-[#7B8494]">
            {loading ? 'Controllo…' : 'Aggiornato in tempo reale'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs min-w-[700px]">
            <thead className="bg-[#080A0E] border-b border-white/[0.07] text-[#7B8494]">
              <tr>
                <th className="py-2.5 px-4">Servizio</th>
                <th className="py-2.5 px-3">Categoria</th>
                <th className="py-2.5 px-3">Dettaglio verificato</th>
                <th className="py-2.5 px-3 text-right">Latenza</th>
                <th className="py-2.5 px-4 text-right">Stato</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {integrations.map((item) => (
                <tr key={item.id} className="hover:bg-white/[0.015]">
                  <td className="py-2.5 px-4">
                    <p className="font-semibold text-[#F2F4F7]">{item.name}</p>
                    <p className="font-mono text-[10px] text-[#7B8494] truncate max-w-[260px]">
                      {item.endpoint}
                    </p>
                  </td>
                  <td className="py-2.5 px-3 text-[#9BA3B0] font-mono text-[11px]">{item.category}</td>
                  <td className="py-2.5 px-3 text-[#C7CDD8]">
                    {item.verifiedDetail}
                    {item.error && <span className="block text-[10px] text-[#F87171] mt-0.5">{item.error}</span>}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#C7CDD8]">
                    {item.latencyMs != null ? `${item.latencyMs} ms` : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-[11px] font-semibold">
                    <span
                      className={
                        item.status === 'CONNECTED'
                          ? 'text-[#10B981]'
                          : item.status === 'DEGRADED'
                          ? 'text-[#E8CA64]'
                          : item.status === 'UNCONFIGURED'
                          ? 'text-[#9BA3B0]'
                          : 'text-[#F87171]'
                      }
                    >
                      {item.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
