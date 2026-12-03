import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "../../lib/utils";
import { useI18n } from "../../lib/i18n";
import { Button } from "./button";
import { Checkbox } from "./controls";

/** Styled native <dialog>: Esc and backdrop close, focus is trapped by the browser. */
export function Dialog({ open, onClose, title, description, children, footer, className, wide }: {
  open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children?: ReactNode; footer?: ReactNode; className?: string; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useI18n();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref} className="u-dlg" onCancel={(e) => { e.preventDefault(); onClose(); }}
      onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}
    >
      {open && (
        <div className={cn("u-dialog flex max-h-[86vh] flex-col rounded-xl border border-border bg-surface shadow-2xl", wide ? "w-[min(94vw,880px)]" : "w-[min(92vw,520px)]", className)}>
          <div className="flex items-start gap-3 border-b border-border px-5 py-4">
            <div className="min-w-0 flex-1">
              <h2 className="text-[15px] font-semibold">{title}</h2>
              {description && <p className="mt-1 text-[13px] text-muted">{description}</p>}
            </div>
            <button type="button" aria-label={t("close")} onClick={onClose} className="u-press -m-1 grid size-8 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg">
              <X className="size-4" />
            </button>
          </div>
          {children && <div className="min-h-0 flex-1 overflow-auto px-5 py-4">{children}</div>}
          {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

interface ConfirmOpts { title: ReactNode; body?: ReactNode; confirm?: ReactNode; danger?: boolean; extra?: { label: ReactNode } }
type ConfirmFn = (o: ConfirmOpts) => Promise<false | { extra: boolean }>;
const ConfirmCtx = createContext<ConfirmFn>(async () => false);

/** Replaces window.confirm(). Resolves to false, or { extra } with an optional checkbox. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const [state, setState] = useState<(ConfirmOpts & { resolve: (v: false | { extra: boolean }) => void }) | null>(null);
  const [extra, setExtra] = useState(false);
  const confirm = useCallback<ConfirmFn>((o) => new Promise((resolve) => { setExtra(false); setState({ ...o, resolve }); }), []);
  const done = (v: false | { extra: boolean }) => { state?.resolve(v); setState(null); };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <Dialog
        open={!!state} onClose={() => done(false)} title={state?.title}
        footer={<>
          <Button onClick={() => done(false)}>{t("cancel")}</Button>
          <Button autoFocus variant={state?.danger ? "danger" : "primary"} onClick={() => done({ extra })}>{state?.confirm ?? t("done")}</Button>
        </>}
      >
        {(state?.body || state?.extra) && (
          <div className="grid gap-3 text-[13.5px] text-muted">
            {state?.body}
            {state?.extra && <Checkbox checked={extra} onChange={setExtra} label={<span className="text-fg">{state.extra.label}</span>} />}
          </div>
        )}
      </Dialog>
    </ConfirmCtx.Provider>
  );
}
export const useConfirm = () => useContext(ConfirmCtx);
