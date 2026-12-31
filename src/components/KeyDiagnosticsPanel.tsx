import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

interface KeySlotMeta {
  slotIndex: number;
  source: string;
  maskedKey: string;
}

interface KeyProbeResult {
  slotIndex: number;
  source?: string;
  maskedKey?: string;
  ok: boolean;
  status: number | null;
  reason: string;
  latencyMs: number;
  coolingUntil: string | null;
}

interface KeyEvent {
  at: string;
  label: string;
  model?: string;
  slotIndex: number;
  outcome: 'ok' | 'promoted' | 'error';
  status: number | null;
  reason: string;
  durationMs?: number;
}

interface DiagnosticsPayload {
  keyPoolSize: number;
  model: string;
  slots?: KeySlotMeta[];
  workingCount?: number;
  modelOverloaded?: boolean;
  summary?: {
    ok: number;
    overloaded503: number;
    quota429: number;
    authErrors: number;
  };
  results?: KeyProbeResult[];
  dbState: {
    source: 'db' | 'fallback';
    activeIndex: number;
    lastRotatedAt: string | null;
    cooldowns: Record<string, string>;
  };
  memoryState: {
    lastWorkingSlotIndex: number | null;
    cooldowns: Record<string, string>;
  };
  recentEvents: KeyEvent[];
  error?: string;
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function KeyDiagnosticsPanel() {
  const [loading, setLoading] = useState(false);
  const [probing, setProbing] = useState(false);
  const [data, setData] = useState<DiagnosticsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/ai/key-diagnostics', {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      const json = (await resp.json().catch(() => ({}))) as DiagnosticsPayload;
      if (!resp.ok) {
        throw new Error(json.error || 'Could not load key diagnostics.');
      }
      setData((prev) => ({
        ...json,
        results: prev?.results,
        workingCount: prev?.workingCount,
        modelOverloaded: prev?.modelOverloaded,
        summary: prev?.summary,
      }));
    } catch (err) {
      setError(
        err instanceof Error && err.name === 'AbortError'
          ? 'Status check timed out.'
          : err instanceof Error
            ? err.message
            : 'Unable to load key diagnostics.'
      );
    } finally {
      window.clearTimeout(timer);
      setLoading(false);
    }
  }, []);

  const runProbe = async () => {
    if (probing) return;
    setProbing(true);
    setError(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 25_000);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/ai/key-diagnostics', {
        method: 'POST',
        headers,
        signal: controller.signal,
      });
      const json = (await resp.json().catch(() => ({}))) as DiagnosticsPayload;
      if (!resp.ok) {
        throw new Error(json.error || 'Key test failed.');
      }
      setData(json);
    } catch (err) {
      setError(
        err instanceof Error && err.name === 'AbortError'
          ? 'Live key probe timed out.'
          : err instanceof Error
            ? err.message
            : 'Unable to test Gemini keys.'
      );
    } finally {
      window.clearTimeout(timer);
      setProbing(false);
    }
  };

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-[#EA580C] shrink-0" aria-hidden="true" />
            <span>API Key Pool & Diagnostics</span>
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
            Shows each slot&apos;s env var source and masked ending (last 4 chars only).
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={loading || probing}
            onClick={() => void fetchStatus()}
            className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            disabled={probing || loading}
            onClick={() => void runProbe()}
            className="min-h-[34px] px-2.5 rounded-lg bg-[#0F172A] text-white text-[11px] font-semibold hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
          >
            {probing ? (
              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
            ) : (
              <Activity className="w-3 h-3 text-[#FB923C]" aria-hidden="true" />
            )}
            <span>{probing ? 'Testing…' : 'Test All Keys'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-2.5 py-2 text-[11px] text-red-800">
          {error}
        </div>
      )}

      {data && (
        <>
          <div className="grid grid-cols-3 gap-2 text-[11px]">
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
              <span className="block text-slate-500">Keys Loaded</span>
              <span className="font-mono font-bold text-slate-900 text-sm tabular-nums">
                {data.keyPoolSize}
              </span>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-2">
              <span className="block text-slate-500">Active Slot</span>
              <span className="font-mono font-bold text-slate-900 text-sm tabular-nums">
                #{data.dbState.activeIndex}
              </span>
            </div>
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 min-w-0">
              <span className="block text-slate-500">DB Rotation</span>
              <span
                className={`font-semibold text-xs ${
                  data.dbState.source === 'db' ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {data.dbState.source === 'db' ? 'Persisted' : 'Fallback'}
              </span>
            </div>
          </div>

          <p className="text-[11px] text-slate-500 leading-snug">
            Model: <span className="font-mono text-slate-700">{data.model}</span>
            {data.dbState.lastRotatedAt
              ? ` · Last DB update: ${formatShortTime(data.dbState.lastRotatedAt)}`
              : ''}
            {data.dbState.source === 'fallback'
              ? ' — run supabase/migrations/20261230_app_settings.sql if missing.'
              : ''}
          </p>

          {data.modelOverloaded && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Multiple keys returned <strong>503 unavailable</strong> at once — this usually means the selected Gemini model is temporarily overloaded on Google&apos;s side. Try switching the model above.
              </span>
            </div>
          )}

          {data.results && data.results.length > 0 ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-700">Live Probe Results</span>
                <span className="font-mono tabular-nums text-slate-600">
                  {data.workingCount ?? 0} / {data.results.length} working
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                {data.results.map((r) => {
                  const slotMeta = data.slots?.find((s) => s.slotIndex === r.slotIndex);
                  const source = r.source ?? slotMeta?.source;
                  const maskedKey = r.maskedKey ?? slotMeta?.maskedKey;
                  return (
                    <div
                      key={r.slotIndex}
                      className="px-2.5 py-2 text-[11px] flex items-center justify-between gap-2 bg-white"
                    >
                      <div className="min-w-0 shrink-0">
                        <span className="font-mono font-semibold text-slate-900">
                          Slot {r.slotIndex}
                        </span>
                        {(source || maskedKey) && (
                          <span className="block font-mono text-[10px] text-slate-500">
                            {source}
                            {maskedKey ? ` · ${maskedKey}` : ''}
                          </span>
                        )}
                      </div>
                      <span
                        className={`truncate font-medium ${
                          r.ok
                            ? 'text-emerald-700'
                            : r.status === 503
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {r.ok ? (
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                            OK
                          </span>
                        ) : (
                          r.reason
                        )}
                      </span>
                      <span className="font-mono tabular-nums text-slate-400 shrink-0">
                        {r.latencyMs}ms
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : data.slots && data.slots.length > 0 ? (
            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold text-slate-700">
                Loaded Slot Mapping
              </span>
              <div className="rounded-lg border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                {data.slots.map((s) => (
                  <div
                    key={s.slotIndex}
                    className="px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2 bg-white"
                  >
                    <span className="font-mono font-semibold text-slate-900 shrink-0">
                      Slot {s.slotIndex}
                    </span>
                    <span className="font-mono text-[10px] text-slate-600 truncate">
                      {s.source}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 shrink-0">
                      {s.maskedKey}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {data.recentEvents.length > 0 && (
            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold text-slate-700">
                Recent Rotation & Error Log (this server instance)
              </span>
              <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 divide-y divide-slate-200/70">
                {data.recentEvents.map((ev, idx) => (
                  <div
                    key={`${ev.at}-${ev.slotIndex}-${idx}`}
                    className="px-2.5 py-1.5 text-[10px] font-mono leading-snug space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 truncate">
                        {formatShortTime(ev.at)} · {ev.label}
                        {ev.model ? ` (${ev.model})` : ''} · slot {ev.slotIndex}
                      </span>
                      <span
                        className={
                          ev.outcome === 'ok'
                            ? 'text-emerald-700 font-semibold'
                            : ev.outcome === 'promoted'
                              ? 'text-[#EA580C] font-semibold'
                              : 'text-red-700 font-semibold'
                        }
                      >
                        {ev.outcome.toUpperCase()}
                        {typeof ev.durationMs === 'number' ? ` ${ev.durationMs}ms` : ''}
                      </span>
                    </div>
                    <p className="text-slate-700 truncate">{ev.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="text-[10px] text-slate-500 leading-snug">
            Full cross-instance history is in <strong>Vercel Dashboard → Project → Logs</strong> — filter by <code className="font-mono bg-slate-100 px-1 rounded">[gemini-keys]</code>.
          </p>
        </>
      )}
    </section>
  );
}
