import { ArrowRight, BookOpen, Lock, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface AuthGateProps {
  onEnterLocalMode: () => void;
  onAuthenticated: () => void;
}

export function AuthGate({ onEnterLocalMode, onAuthenticated }: AuthGateProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSignIn = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setError(null);
    setSubmitting(true);
    try {
      const { error: authError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (authError) {
        setError(authError.message);
      } else {
        onAuthenticated();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6F8] flex flex-col justify-center items-center p-4 sm:p-6">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#0F172A] flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5 text-[#EA580C]" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              JCG PM Command
            </h1>
            <p className="text-xs text-slate-600">
              15 active sites · 4 engineers · Daily SOP logbook
            </p>
          </div>
        </div>

        <hr className="my-6 border-slate-200" />

        {isSupabaseConfigured ? (
          <form onSubmit={handleSignIn} className="space-y-4">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-800">
              <Lock className="w-4 h-4 text-[#C2410C]" aria-hidden="true" />
              <span>Sign in to sync your private logs</span>
            </div>

            <div>
              <label htmlFor="pm-email" className="block text-sm font-medium text-slate-700 mb-1.5">
                Email
              </label>
              <input
                id="pm-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="pm@example.com"
                className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
              />
            </div>

            <div>
              <label htmlFor="pm-password" className="block text-sm font-medium text-slate-700 mb-1.5">
                Password
              </label>
              <input
                id="pm-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full min-h-[44px] rounded-lg border border-slate-300 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EA580C]/30 focus:border-[#EA580C]"
              />
            </div>

            {error && (
              <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] rounded-lg bg-[#0F172A] text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60 transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>{submitting ? 'Signing in…' : 'Sign In'}</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onEnterLocalMode}
              className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Continue offline on this device
            </button>

            <p className="text-xs text-slate-500 leading-relaxed pt-1">
              No default password is built into this app. Create your login once in Supabase
              Dashboard under <span className="font-medium text-slate-700">Authentication → Users → Add User</span>.
            </p>
          </form>
        ) : (
          <div className="space-y-5">
            <div className="flex items-start gap-2.5 text-sm text-slate-700 leading-relaxed">
              <ShieldCheck className="w-5 h-5 text-[#C2410C] shrink-0 mt-0.5" aria-hidden="true" />
              <p>
                Cloud sync is not configured yet. Your logs, checklists, hold points, curing timers,
                and blockers will save directly to this device until you connect Supabase.
              </p>
            </div>

            <button
              type="button"
              onClick={onEnterLocalMode}
              className="w-full min-h-[48px] rounded-lg bg-[#EA580C] text-white text-sm font-semibold hover:bg-[#C2410C] transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>Open Daily Logbook</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>

            <p className="text-xs text-slate-500 leading-relaxed">
              To enable private cloud login &amp; multi-device sync, run{' '}
              <span className="font-mono text-slate-700">supabase/schema.sql</span> and set{' '}
              <span className="font-mono text-slate-700">VITE_SUPABASE_URL</span> and{' '}
              <span className="font-mono text-slate-700">VITE_SUPABASE_ANON_KEY</span>.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
