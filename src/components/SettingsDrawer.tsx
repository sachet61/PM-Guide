import {
  CheckCircle2,
  Loader2,
  Plus,
  RotateCcw,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_APP_SETTINGS,
  MAX_WA_CONTACTS,
  SETTINGS_LOCAL_KEY,
  sanitizeAppSettings,
  type AllowedAiModel,
  type AppSettings,
} from '../lib/app-settings';
import { supabase } from '../lib/supabase';
import {
  WA_CONTACT_ROLES,
  type WhatsappContactRole,
} from '../lib/whatsapp-context';
import { KeyDiagnosticsPanel } from './KeyDiagnosticsPanel';

interface SettingsDrawerProps {
  open: boolean;
  useSupabase: boolean;
  onClose: () => void;
}

const INTERVAL_PRESETS = [5, 10, 15, 30, 60];

function readLocalSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_LOCAL_KEY);
    if (!raw) return DEFAULT_APP_SETTINGS;
    return sanitizeAppSettings(JSON.parse(raw), DEFAULT_APP_SETTINGS);
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

function writeLocalSettings(settings: AppSettings) {
  try {
    window.localStorage.setItem(SETTINGS_LOCAL_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

interface ToggleRowProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

function ToggleRow({ id, label, description, checked, onChange }: ToggleRowProps) {
  return (
    <div className="flex items-start justify-between gap-3 py-3">
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer select-none">
        <span className="block text-sm font-medium text-slate-900 leading-snug">
          {label}
        </span>
        <span className="block text-xs text-slate-500 mt-0.5 leading-snug">
          {description}
        </span>
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative shrink-0 w-11 h-6 rounded-full transition-colors cursor-pointer mt-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EA580C] ${
          checked ? 'bg-[#EA580C]' : 'bg-slate-300'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsDrawer({ open, useSupabase, onClose }: SettingsDrawerProps) {
  const [settings, setSettings] = useState<AppSettings>(() =>
    typeof window !== 'undefined' ? readLocalSettings() : DEFAULT_APP_SETTINGS
  );
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [syncedToServer, setSyncedToServer] = useState(false);
  const [newContactName, setNewContactName] = useState('');
  const [newContactRole, setNewContactRole] = useState<WhatsappContactRole>('Engineer');

  const loadSettings = useCallback(async () => {
    setStatusMessage(null);
    setErrorMessage(null);

    if (!useSupabase || !supabase) {
      setSettings(readLocalSettings());
      setSyncedToServer(false);
      return;
    }

    setLoading(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch('/api/ai/settings', { headers });
      const data = (await res.json().catch(() => ({}))) as {
        settings?: unknown;
        persisted?: boolean;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not load server settings.');
      }
      const clean = sanitizeAppSettings(data.settings, DEFAULT_APP_SETTINGS);
      setSettings(clean);
      setSyncedToServer(Boolean(data.persisted));
      writeLocalSettings(clean);
    } catch (err) {
      setSettings(readLocalSettings());
      setSyncedToServer(false);
      setErrorMessage(
        err instanceof Error ? err.message : 'Showing locally cached settings.'
      );
    } finally {
      setLoading(false);
    }
  }, [useSupabase]);

  useEffect(() => {
    if (!open) return;
    void loadSettings();
  }, [open, loadSettings]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setStatusMessage(null);
    setErrorMessage(null);
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async () => {
    const clean = sanitizeAppSettings(settings, DEFAULT_APP_SETTINGS);
    setSettings(clean);
    writeLocalSettings(clean);
    setStatusMessage(null);
    setErrorMessage(null);

    if (!useSupabase || !supabase) {
      setSyncedToServer(false);
      setStatusMessage('Saved locally. Sign in with Supabase to apply settings on the server.');
      return;
    }

    setSaving(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch('/api/ai/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify(clean),
      });
      const data = (await res.json().catch(() => ({}))) as {
        settings?: unknown;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not save settings to server.');
      }
      const saved = sanitizeAppSettings(data.settings, clean);
      setSettings(saved);
      writeLocalSettings(saved);
      setSyncedToServer(true);
      setStatusMessage('Saved ✓ Applied to server endpoints.');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to save server settings right now.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setSettings({
      ...DEFAULT_APP_SETTINGS,
      whatsappContacts: DEFAULT_APP_SETTINGS.whatsappContacts.map((c) => ({ ...c })),
    });
    setStatusMessage('Reset to defaults — tap Save Settings to apply.');
    setErrorMessage(null);
  };

  const handleAddContact = () => {
    const clean = newContactName.trim().slice(0, 60);
    if (!clean) return;
    const key = clean.toLowerCase();
    if (settings.whatsappContacts.length >= MAX_WA_CONTACTS) {
      setErrorMessage(`Maximum ${MAX_WA_CONTACTS} contact rules reached.`);
      return;
    }
    if (settings.whatsappContacts.some((c) => c.matchName.toLowerCase() === key)) {
      setErrorMessage(`"${clean}" is already in your WhatsApp Contacts & Roles list.`);
      return;
    }
    setSettings((prev) => ({
      ...prev,
      whatsappContacts: [
        ...prev.whatsappContacts,
        {
          id: `wa-${key.replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-4)}`,
          matchName: clean,
          displayName: clean,
          role: newContactRole,
        },
      ],
    }));
    setNewContactName('');
    setStatusMessage('Added — tap Save Settings to apply to server.');
    setErrorMessage(null);
  };

  const handleUpdateContactRole = (id: string, role: WhatsappContactRole) => {
    setStatusMessage(null);
    setSettings((prev) => ({
      ...prev,
      whatsappContacts: prev.whatsappContacts.map((c) =>
        c.id === id ? { ...c, role } : c
      ),
    }));
  };

  const handleRemoveContact = (id: string) => {
    setStatusMessage(null);
    setSettings((prev) => ({
      ...prev,
      whatsappContacts: prev.whatsappContacts.filter((c) => c.id !== id),
    }));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-drawer-title"
      className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end bg-slate-950/55"
      onClick={onClose}
    >
      <div
        className="w-full sm:w-[440px] sm:max-w-[92vw] h-[88dvh] sm:h-full bg-white rounded-t-3xl sm:rounded-none sm:border-l border-slate-200 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Drag Handle */}
        <div className="sm:hidden pt-3 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1.5 rounded-full bg-slate-300" aria-hidden="true" />
        </div>

        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 bg-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#0F172A] flex items-center justify-center shrink-0">
              <Settings className="w-4 h-4 text-[#FB923C]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="settings-drawer-title"
                className="font-display text-lg font-bold text-slate-900 leading-tight"
              >
                Settings
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {syncedToServer ? 'Synced with server' : useSupabase ? 'Supabase mode' : 'Local preview'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-lg text-slate-600 hover:bg-slate-100 inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 bg-[#F4F6F8]">
          {loading ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-center text-xs text-slate-500 inline-flex items-center justify-center gap-2 w-full">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>Loading settings…</span>
            </div>
          ) : (
            <>
              {!useSupabase && (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-xs text-amber-900 leading-relaxed">
                  You&apos;re in local mode. Changes save on this device only until you sign
                  in with Supabase to apply them to Vercel API endpoints.
                </div>
              )}

              {/* Section 1: Rate Limits & Model */}
              <section className="bg-white border border-slate-200 rounded-2xl px-4 py-3 divide-y divide-slate-100">
                <p className="pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Rate Limits &amp; AI Model
                </p>

                <div>
                  <ToggleRow
                    id="toggle-cooldown"
                    label="WhatsApp Batch Cooldown"
                    description="Enforce a wait window between batch Gemini calls so rapid timers cannot drain quota."
                    checked={settings.cooldownEnabled}
                    onChange={(v) => update('cooldownEnabled', v)}
                  />
                  {settings.cooldownEnabled && (
                    <div className="pb-3 space-y-2">
                      <div className="flex items-center justify-between text-xs text-slate-600">
                        <span>Minimum interval (minutes)</span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {settings.batchIntervalMinutes} min
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {INTERVAL_PRESETS.map((mins) => (
                          <button
                            key={mins}
                            type="button"
                            onClick={() => update('batchIntervalMinutes', mins)}
                            className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                              settings.batchIntervalMinutes === mins
                                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                            }`}
                          >
                            {mins}m
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <ToggleRow
                    id="toggle-chat-ratelimit"
                    label="AI Chat Rate Limit"
                    description="Limit manual AI Chat requests per minute to prevent accidental bursts."
                    checked={settings.chatRateLimitEnabled}
                    onChange={(v) => update('chatRateLimitEnabled', v)}
                  />
                  {settings.chatRateLimitEnabled && (
                    <div className="pb-3 flex items-center justify-between gap-3">
                      <label htmlFor="chat-rate-max" className="text-xs text-slate-600">
                        Max requests / minute (5–60)
                      </label>
                      <input
                        id="chat-rate-max"
                        type="number"
                        min={5}
                        max={60}
                        value={settings.chatRateLimitMax}
                        onChange={(e) =>
                          update(
                            'chatRateLimitMax',
                            Math.min(60, Math.max(5, Number(e.target.value) || 12))
                          )
                        }
                        className="w-20 min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-sm font-mono text-right text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
                      />
                    </div>
                  )}
                </div>

                <div className="py-3 space-y-1.5">
                  <label htmlFor="ai-model-select" className="block text-sm font-medium text-slate-900">
                    Gemini Model
                  </label>
                  <select
                    id="ai-model-select"
                    value={settings.model}
                    onChange={(e) => update('model', e.target.value as AllowedAiModel)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
                  >
                    <option value="gemini-3.5-flash-lite">
                      Gemini 3.5 Flash Lite (Lowest cost · Free)
                    </option>
                    <option value="gemini-flash-lite-latest">
                      Gemini Flash-Lite Latest (Auto Lite · Free)
                    </option>
                    <option value="gemini-flash-latest">
                      Gemini Flash Latest (Auto Flash · Free)
                    </option>
                    <option value="gemini-helium">
                      Gemini Helium (Balanced reasoning · Free)
                    </option>
                    <option value="gemini-4-hydrogen">
                      Gemini Hydrogen (Deepest free tier · Free)
                    </option>
                  </select>
                </div>
              </section>

              {/* Section 2: WhatsApp Automation */}
              <section className="bg-white border border-slate-200 rounded-2xl px-4 py-3 divide-y divide-slate-100">
                <p className="pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  WhatsApp Automation
                </p>

                <ToggleRow
                  id="toggle-ingest"
                  label="Accept MacroDroid Messages"
                  description="Pause to temporarily ignore incoming notifications without throwing errors in MacroDroid."
                  checked={settings.ingestEnabled}
                  onChange={(v) => update('ingestEnabled', v)}
                />

                <ToggleRow
                  id="toggle-noise-filter"
                  label="Filter Noise & Placeholders"
                  description="Skip collapsed summaries ('3 new messages') and unexpanded tokens like {not_text}."
                  checked={settings.filterNoiseEnabled}
                  onChange={(v) => update('filterNoiseEnabled', v)}
                />

                <ToggleRow
                  id="toggle-full-context"
                  label="Read Full Stored History (36h)"
                  description="Give each batch prior stored messages and yesterday's summary for complete context."
                  checked={settings.useFullContextEnabled}
                  onChange={(v) => update('useFullContextEnabled', v)}
                />

                <ToggleRow
                  id="toggle-auto-summary"
                  label="Generate Draft Daily & Next-Day Brief"
                  description="Save a reviewable draft in WA Inbox after each batch. Never overwrites your Daily Log until you tap Accept."
                  checked={settings.autoDailySummaryEnabled}
                  onChange={(v) => update('autoDailySummaryEnabled', v)}
                />

                <ToggleRow
                  id="toggle-auto-archive"
                  label="Auto-Archive Info-Only Messages"
                  description="Move 0-action non-urgent messages directly to Reviewed/Daily Context so WA Inbox only highlights actionable items."
                  checked={settings.autoArchiveInfoOnly}
                  onChange={(v) => update('autoArchiveInfoOnly', v)}
                />

                <ToggleRow
                  id="toggle-include-self"
                  label="Include My WhatsApp (What I Said)"
                  description="Let AI read messages from Me (PM) (Sachet) and your second WhatsApp so it knows what you already approved, ordered, or promised."
                  checked={settings.includeSelfMessages}
                  onChange={(v) => update('includeSelfMessages', v)}
                />

                <div className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <label htmlFor="max-batch-size" className="block text-sm font-medium text-slate-900">
                      Max Messages per Batch
                    </label>
                    <span className="block text-xs text-slate-500">
                      Target max per run (5–50); auto-chunks 10 (Lite) or 6 (Flash/Helium/Hydrogen)
                    </span>
                  </div>
                  <input
                    id="max-batch-size"
                    type="number"
                    min={5}
                    max={50}
                    value={settings.maxBatchSize}
                    onChange={(e) =>
                      update(
                        'maxBatchSize',
                        Math.min(50, Math.max(5, Number(e.target.value) || 30))
                      )
                    }
                    className="w-20 min-h-[40px] rounded-lg border border-slate-300 px-2.5 text-sm font-mono text-right text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
                  />
                </div>
              </section>

              {/* Section 3: WhatsApp Contacts & Roles */}
              <section className="bg-white border border-slate-200 rounded-2xl px-4 py-3 space-y-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    WhatsApp Contacts &amp; Roles
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                    Applies to WhatsApp messages only. Names set to{' '}
                    <strong className="text-[#C2410C]">Me (PM)</strong> (such as{' '}
                    <span className="font-mono text-slate-700">sachet</span>) are treated as
                    you automatically.
                  </p>
                </div>

                <div className="border-t border-slate-100">
                  <ToggleRow
                    id="toggle-only-allowed"
                    label="Only Allow Listed Names"
                    description="Ignore all other WhatsApp chats so personal messages are never stored or read by AI."
                    checked={settings.onlyAllowedContacts}
                    onChange={(v) => update('onlyAllowedContacts', v)}
                  />
                </div>

                <div className="space-y-2 border-t border-slate-100 pt-2">
                  {settings.whatsappContacts.map((contact) => (
                    <div
                      key={contact.id}
                      className="flex items-center gap-2 min-w-0"
                    >
                      <span className="flex-1 min-w-0 truncate text-xs font-medium text-slate-900">
                        {contact.matchName}
                        {contact.role === 'Me (PM)' && (
                          <span className="ml-1.5 text-[11px] font-semibold text-[#C2410C]">
                            (You)
                          </span>
                        )}
                      </span>
                      <select
                        aria-label={`Role for ${contact.matchName}`}
                        value={contact.role}
                        onChange={(e) =>
                          handleUpdateContactRole(
                            contact.id,
                            e.target.value as WhatsappContactRole
                          )
                        }
                        className="w-[142px] shrink-0 min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
                      >
                        {WA_CONTACT_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {role}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleRemoveContact(contact.id)}
                        aria-label={`Remove ${contact.matchName}`}
                        className="min-w-[38px] min-h-[38px] rounded-lg border border-slate-200 text-slate-500 hover:bg-red-50 hover:text-red-700 hover:border-red-200 inline-flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}

                  {settings.whatsappContacts.length === 0 && (
                    <p className="text-xs text-slate-500 py-1">
                      No WhatsApp contact rules yet. Add a name like &ldquo;sachet&rdquo; below.
                    </p>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-100">
                  <input
                    type="text"
                    value={newContactName}
                    onChange={(e) => setNewContactName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddContact();
                      }
                    }}
                    placeholder="Name or group (e.g. Sushil)"
                    aria-label="WhatsApp contact name to match"
                    className="flex-1 min-w-0 min-h-[40px] rounded-lg border border-slate-300 px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
                  />
                  <div className="flex gap-2">
                    <select
                      aria-label="Role for new WhatsApp contact"
                      value={newContactRole}
                      onChange={(e) =>
                        setNewContactRole(e.target.value as WhatsappContactRole)
                      }
                      className="flex-1 sm:w-[136px] min-h-[40px] rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
                    >
                      {WA_CONTACT_ROLES.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleAddContact}
                      disabled={!newContactName.trim()}
                      className="min-h-[40px] px-3 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Add</span>
                    </button>
                  </div>
                </div>
              </section>

              <KeyDiagnosticsPanel />

              {statusMessage && (
                <div className="flex items-start gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2.5 text-xs text-emerald-900">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" aria-hidden="true" />
                  <span>{statusMessage}</span>
                </div>
              )}

              {errorMessage && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2.5 text-xs text-red-800">
                  {errorMessage}
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-slate-200 bg-white shrink-0 flex items-center gap-2">
          <button
            type="button"
            disabled={saving || loading}
            onClick={handleReset}
            className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Defaults</span>
          </button>
          <button
            type="button"
            disabled={saving || loading}
            onClick={() => void handleSave()}
            className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#0F172A] text-white text-sm font-semibold hover:bg-slate-800 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Saving…</span>
              </>
            ) : (
              <span>Save Settings</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
