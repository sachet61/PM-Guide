import { X } from 'lucide-react';
import { useEffect } from 'react';
import { JCG_SPECS } from '../lib/jcg-standards';

interface JcgSpecsDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function JcgSpecsDrawer({ open, onClose }: JcgSpecsDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="jcg-specs-title"
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/60"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white h-full flex flex-col border-l border-slate-200 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 shrink-0">
          <div>
            <h2 id="jcg-specs-title" className="text-xl font-bold text-slate-900">
              JCG Specs Reference
            </h2>
            <p className="text-xs text-slate-600">
              Approved field standards · ratios · materials · curing timers
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close JCG Specs"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-6 space-y-8">
          <section>
            <h3 className="text-base font-bold text-slate-900 mb-3">
              01. Concrete &amp; Mortar Ratios
            </h3>
            <div className="overflow-hidden border border-slate-200 rounded-xl">
              <table className="w-full text-sm text-left">
                <tbody className="divide-y divide-slate-200">
                  {JCG_SPECS.ratios.map((row) => (
                    <tr key={row.item} className="bg-white">
                      <td className="px-4 py-3 text-slate-800 font-medium">{row.item}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#C2410C] whitespace-nowrap">
                        {row.ratio}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h3 className="text-base font-bold text-slate-900 mb-3">
              02. Approved Standard Materials
            </h3>
            <dl className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
              {JCG_SPECS.materials.map((m) => (
                <div key={m.category} className="px-4 py-3.5">
                  <dt className="text-sm font-semibold text-slate-900">{m.category}</dt>
                  <dd className="mt-1 text-sm text-slate-700 leading-relaxed">{m.spec}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section>
            <h3 className="text-base font-bold text-slate-900 mb-3">
              03. Curing &amp; De-shuttering Timers
            </h3>
            <dl className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
              {JCG_SPECS.timers.map((t) => (
                <div key={t.element} className="px-4 py-3.5">
                  <dt className="text-sm font-semibold text-slate-900">{t.element}</dt>
                  <dd className="mt-1 text-sm text-slate-700 leading-relaxed">{t.detail}</dd>
                </div>
              ))}
            </dl>
          </section>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 shrink-0 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[44px] rounded-lg bg-[#0F172A] text-white text-sm font-semibold hover:bg-slate-800 cursor-pointer"
          >
            Close Reference
          </button>
        </div>
      </div>
    </div>
  );
}
