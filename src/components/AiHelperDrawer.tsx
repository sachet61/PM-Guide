import {
  CheckCircle2,
  Inbox,
  Loader2,
  MessageSquare,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  AI_MAX_HISTORY_ITEM_LEN,
  AI_MAX_HISTORY_TURNS,
  AI_MAX_MESSAGE_LEN,
  AI_MAX_SNAPSHOT_BYTES,
  buildAiWorkspaceSnapshot,
  sanitizeAiActions,
  type AiChatAction,
  type AiChatResponse,
  type AiChatTurn,
} from '../lib/ai-actions';
import { formatDateShort } from '../lib/domain-utils';
import { supabase } from '../lib/supabase';
import { extractManagedContextBlock } from '../lib/whatsapp-context';
import type { WorkspaceData } from '../types/database';
import { WhatsappInboxPanel } from './WhatsappInboxPanel';

const CLIENT_FETCH_TIMEOUT_MS = 58_000;

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  actions?: AiChatAction[];
  selectedActionIds?: Record<string, boolean>;
  appliedCount?: number;
  applyError?: string | null;
  applying?: boolean;
}

interface AiHelperDrawerProps {
  logDate: string;
  useSupabase: boolean;
  workspace: WorkspaceData;
  onApplyActions: (
    actions: AiChatAction[],
    options?: { targetDate?: string }
  ) => Promise<void>;
  onSaveSummary?: (
    targetDate: string,
    payload: {
      general_log: string;
      ceo_simon_sync_notes: string;
      tomorrow_priorities: string;
    }
  ) => Promise<void>;
}

const QUICK_PROMPTS = [
  "What's incomplete today?",
  'Summarize latest ERP reports, missing DSRs & low stock',
  'Which sites had concrete pours or column work recently?',
  'Summarize today for Simon / WhatsApp',
];

function getActionCategoryLabel(type: AiChatAction['type']): string {
  switch (type) {
    case 'toggle_routine':
      return 'Routine';
    case 'toggle_site_check':
      return 'Site Check';
    case 'set_site_focus':
      return 'Focus';
    case 'append_site_note':
      return 'Site Note';
    case 'update_daily_summary':
      return 'Daily Log';
    case 'create_blocker':
      return 'New Blocker';
    case 'resolve_blocker':
      return 'Resolve';
    case 'create_curing_timer':
      return 'Timer';
  }
}

export function AiHelperDrawer({
  logDate,
  useSupabase,
  workspace,
  onApplyActions,
  onSaveSummary,
}: AiHelperDrawerProps) {
  const isOnline = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'chat' | 'inbox'>('chat');
  const [inboxCount, setInboxCount] = useState(0);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  useEffect(() => {
    if (open && drawerTab === 'chat') {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, open, drawerTab]);

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim().slice(0, AI_MAX_MESSAGE_LEN);
    if (!text || sending) return;
    if (!isOnline) {
      setError('You are offline. Reconnect to chat with AI Helper.');
      return;
    }

    setError(null);
    setLastFailedPrompt(null);

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
    };
    const historyTurns: AiChatTurn[] = messages
      .slice(-AI_MAX_HISTORY_TURNS)
      .map((m) => ({
        role: m.role,
        text: m.text.slice(0, AI_MAX_HISTORY_ITEM_LEN),
      }));
    const activeSummary = workspace.dailySummaries.find((s) => s.log_date === logDate);
    const waRecap = [
      extractManagedContextBlock(activeSummary?.general_log),
      extractManagedContextBlock(activeSummary?.tomorrow_priorities),
    ]
      .filter(Boolean)
      .join('\n');
    const snapshot = buildAiWorkspaceSnapshot(workspace, logDate, waRecap);
    const snapshotJson = JSON.stringify(snapshot);
    if (new TextEncoder().encode(snapshotJson).byteLength > AI_MAX_SNAPSHOT_BYTES) {
      setError('Workspace snapshot exceeded size limit. Please shorten today\'s notes and retry.');
      return;
    }

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    const controller = new AbortController();
    activeAbortRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), CLIENT_FETCH_TIMEOUT_MS);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (supabase) {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData.session?.access_token;
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      }

      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message: text,
          history: historyTurns,
          snapshot,
        }),
        signal: controller.signal,
      });

      const data = (await res.json().catch(() => ({}))) as Partial<AiChatResponse> & {
        error?: string;
      };

      if (!res.ok) {
        if (res.status === 429) {
          const retryAfter = res.headers.get('Retry-After');
          throw new Error(
            data.error ||
              `Too many requests. Please wait ${retryAfter || 'a moment'} before retrying.`
          );
        }
        throw new Error(data.error || 'AI Helper could not respond right now.');
      }

      const validActions = sanitizeAiActions(data.actions ?? [], snapshot);
      const selectedActionIds: Record<string, boolean> = {};
      for (const act of validActions) {
        selectedActionIds[act.id] = true;
      }

      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text:
          typeof data.reply === 'string' && data.reply.trim()
            ? data.reply.trim()
            : 'Here are the suggested updates.',
        actions: validActions,
        selectedActionIds,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Connection timed out on a weak signal. Tap Retry to send again.'
          : err instanceof Error
            ? err.message
            : 'Unable to reach AI Helper right now.';
      setError(msg);
      setLastFailedPrompt(text);
    } finally {
      window.clearTimeout(timeoutId);
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(input);
    }
  };

  const handleToggleActionSelection = (messageId: string, actionId: string) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || m.appliedCount !== undefined) return m;
        return {
          ...m,
          selectedActionIds: {
            ...(m.selectedActionIds ?? {}),
            [actionId]: !(m.selectedActionIds?.[actionId] ?? true),
          },
        };
      })
    );
  };

  const handleApplyMessageActions = async (messageId: string) => {
    const target = messages.find((m) => m.id === messageId);
    if (!target || !target.actions || target.applying || target.appliedCount !== undefined) {
      return;
    }
    const chosen = target.actions.filter(
      (a) => target.selectedActionIds?.[a.id] ?? true
    );
    if (chosen.length === 0) return;

    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, applying: true, applyError: null } : m
      )
    );

    try {
      await onApplyActions(chosen);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, applying: false, appliedCount: chosen.length, applyError: null }
            : m
        )
      );
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                applying: false,
                applyError:
                  err instanceof Error
                    ? err.message
                    : 'Could not apply updates. Please try again.',
              }
            : m
        )
      );
    }
  };

  const handleClear = () => {
    setMessages([]);
    setError(null);
    setLastFailedPrompt(null);
    textareaRef.current?.focus();
  };

  return (
    <>
      {/* Floating Trigger Button (sits cleanly above mobile bottom tab bar) */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open AI Helper"
          className="fixed bottom-[76px] right-4 lg:bottom-6 lg:right-6 z-40 min-h-[48px] px-4 rounded-2xl bg-[#0F172A] text-white border border-slate-700 shadow-lg hover:bg-slate-800 active:scale-[0.98] transition-all inline-flex items-center gap-2 text-sm font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EA580C]"
        >
          <Sparkles className="w-4 h-4 text-[#FB923C]" aria-hidden="true" />
          <span>AI Helper</span>
          {inboxCount > 0 && (
            <span className="ml-0.5 px-1.5 py-0.5 rounded-md bg-[#EA580C] text-white text-[11px] font-bold leading-none tabular-nums">
              {inboxCount}
            </span>
          )}
        </button>
      )}

      {/* Slide-over Drawer (Desktop) / Bottom Sheet (Mobile) */}
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-helper-title"
          className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end bg-slate-950/55"
          onClick={() => setOpen(false)}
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
                  <Sparkles className="w-4 h-4 text-[#FB923C]" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="ai-helper-title"
                    className="font-display text-lg font-bold text-slate-900 leading-tight"
                  >
                    AI Helper
                  </h2>
                  <p className="text-xs text-slate-500 tabular-nums truncate">
                    {formatDateShort(logDate)} · {workspace.sites.length} sites
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {drawerTab === 'chat' && messages.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClear}
                    aria-label="Clear chat"
                    title="Clear chat"
                    className="min-w-[40px] min-h-[40px] rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close AI Helper"
                  className="min-w-[44px] min-h-[44px] -mr-2 rounded-lg text-slate-600 hover:bg-slate-100 inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Mode Tabs */}
            <div
              role="tablist"
              aria-label="AI Helper mode"
              className="grid grid-cols-2 border-b border-slate-200 bg-white shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === 'chat'}
                onClick={() => setDrawerTab('chat')}
                className={`min-h-[44px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                  drawerTab === 'chat'
                    ? 'border-[#EA580C] text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Chat</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === 'inbox'}
                onClick={() => setDrawerTab('inbox')}
                className={`min-h-[44px] px-3 text-xs font-semibold inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                  drawerTab === 'inbox'
                    ? 'border-[#EA580C] text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Inbox className="w-3.5 h-3.5" aria-hidden="true" />
                <span>WA Inbox</span>
                {inboxCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-[#EA580C] text-white text-[10px] font-bold leading-none tabular-nums">
                    {inboxCount}
                  </span>
                )}
              </button>
            </div>

            {drawerTab === 'inbox' ? (
              <div className="flex-1 overflow-y-auto px-4 py-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] bg-[#F4F6F8]">
                <WhatsappInboxPanel
                  logDate={logDate}
                  useSupabase={useSupabase}
                  workspace={workspace}
                  onApplyActions={onApplyActions}
                  onSaveSummary={onSaveSummary}
                  onPendingCountChange={setInboxCount}
                />
              </div>
            ) : (
              <>
            {/* Conversation Stream */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 bg-[#F4F6F8]">
              {messages.length === 0 ? (
                <div className="space-y-4">
                  <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-1.5">
                    <p className="text-sm font-semibold text-slate-900">
                      Update logs &amp; plan today in plain English
                    </p>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Ask about today&apos;s workspace, the latest ERP snapshot, past DSRs,
                      engineer routes, stock levels, or WhatsApp history. Proposed edits
                      always ask for your tap before saving.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 px-1">
                      Quick Prompts
                    </p>
                    <div className="grid grid-cols-1 gap-2">
                      {QUICK_PROMPTS.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          disabled={sending || !isOnline}
                          onClick={() => void sendMessage(prompt)}
                          className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-left text-xs font-medium text-slate-800 hover:border-[#EA580C] hover:text-slate-900 disabled:opacity-50 transition-colors cursor-pointer"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const hasActions = Boolean(msg.actions && msg.actions.length > 0);
                  const selectedCount =
                    msg.actions?.filter((a) => msg.selectedActionIds?.[a.id] ?? true)
                      .length ?? 0;

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col gap-2 ${
                        isUser ? 'items-end' : 'items-start'
                      }`}
                    >
                      <div
                        className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                          isUser
                            ? 'bg-[#0F172A] text-white'
                            : 'bg-white border border-slate-200 text-slate-900'
                        }`}
                      >
                        {msg.text}
                      </div>

                      {!isUser && hasActions && msg.actions && (
                        <div className="w-full max-w-[96%] bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                          <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900">
                              Proposed Actions ({msg.actions.length})
                            </span>
                            {msg.appliedCount !== undefined && (
                              <span className="text-xs font-semibold text-emerald-700 inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                                Applied {msg.appliedCount}
                              </span>
                            )}
                          </div>

                          <div className="divide-y divide-slate-100">
                            {msg.actions.map((action) => {
                              const checked = msg.selectedActionIds?.[action.id] ?? true;
                              const locked = msg.appliedCount !== undefined || Boolean(msg.applying);
                              return (
                                <label
                                  key={action.id}
                                  className={`flex items-start gap-3 px-3.5 py-3 min-h-[48px] transition-colors ${
                                    locked
                                      ? 'opacity-80 cursor-default'
                                      : 'hover:bg-slate-50 cursor-pointer'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={locked}
                                    onChange={() =>
                                      handleToggleActionSelection(msg.id, action.id)
                                    }
                                    className="mt-0.5 w-4 h-4 rounded accent-[#EA580C] shrink-0 cursor-pointer"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="text-[11px] font-semibold uppercase tracking-wide text-[#C2410C]">
                                        {getActionCategoryLabel(action.type)}
                                      </span>
                                      <span className="text-xs font-semibold text-slate-900">
                                        {action.label}
                                      </span>
                                    </div>
                                    <p className="text-xs text-slate-600 mt-0.5 leading-snug break-words">
                                      {action.detail}
                                    </p>
                                  </div>
                                </label>
                              );
                            })}
                          </div>

                          {msg.applyError && (
                            <p
                              role="alert"
                              className="px-3.5 py-2 text-xs text-red-700 bg-red-50 border-t border-red-100"
                            >
                              {msg.applyError}
                            </p>
                          )}

                          {msg.appliedCount === undefined && (
                            <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-200">
                              <button
                                type="button"
                                disabled={selectedCount === 0 || Boolean(msg.applying)}
                                onClick={() => void handleApplyMessageActions(msg.id)}
                                className="w-full min-h-[44px] rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                              >
                                {msg.applying ? (
                                  <>
                                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                                    <span>Applying…</span>
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                                    <span>
                                      Apply {selectedCount}{' '}
                                      {selectedCount === 1 ? 'Action' : 'Actions'}
                                    </span>
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {sending && (
                <div className="flex items-start">
                  <div className="bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 text-xs text-slate-600 inline-flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#EA580C]" aria-hidden="true" />
                    <span>Thinking…</span>
                  </div>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="bg-red-50 border border-red-200 rounded-2xl p-3 text-xs text-red-800 space-y-2"
                >
                  <p>{error}</p>
                  {lastFailedPrompt && (
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void sendMessage(lastFailedPrompt)}
                      className="min-h-[36px] px-3 rounded-lg bg-white border border-red-200 text-red-800 font-semibold hover:bg-red-100 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              )}

              <div ref={listEndRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={handleSubmit}
              className="px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-slate-200 bg-white shrink-0 space-y-2"
            >
              {!isOnline && (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                  Offline — reconnect to send messages to AI Helper.
                </p>
              )}
              <div className="flex items-end gap-2">
                <textarea
                  ref={textareaRef}
                  rows={1}
                  value={input}
                  maxLength={AI_MAX_MESSAGE_LEN}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask or tell me what to mark or add today…"
                  aria-label="Message AI Helper"
                  className="flex-1 min-h-[44px] max-h-28 resize-none rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
                />
                <button
                  type="submit"
                  disabled={!input.trim() || sending || !isOnline}
                  aria-label="Send message"
                  className="min-w-[44px] min-h-[44px] rounded-xl bg-[#EA580C] text-white hover:bg-[#C2410C] disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed transition-colors inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </form>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
