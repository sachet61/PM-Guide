import { AlertCircle, Check, Loader2 } from 'lucide-react';
import type { SaveState } from '../types/database';

interface SaveIndicatorProps {
  state: SaveState;
  className?: string;
}

export function SaveIndicator({ state, className = '' }: SaveIndicatorProps) {
  if (state === 'idle') return null;

  return (
    <span
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${
        state === 'saving'
          ? 'text-slate-600'
          : state === 'saved'
            ? 'text-emerald-700'
            : 'text-red-700'
      } ${className}`}
    >
      {state === 'saving' && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
      {state === 'saved' && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
      {state === 'error' && <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />}
      {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : 'Save failed'}
    </span>
  );
}
