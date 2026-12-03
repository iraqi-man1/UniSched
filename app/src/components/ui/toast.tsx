import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Info, X, XCircle } from "lucide-react";
import { cn } from "../../lib/utils";
import { errorText, useI18n } from "../../lib/i18n";

type Kind = "success" | "error" | "info";
interface Toast { id: number; kind: Kind; text: ReactNode; action?: { label: ReactNode; run: () => void }; out?: boolean }
interface Api {
  success: (text: ReactNode, action?: Toast["action"]) => void;
  error: (text: ReactNode) => void;
  info: (text: ReactNode, action?: Toast["action"]) => void;
  fail: (e: unknown) => void;
}
const Ctx = createContext<Api | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const { t, dir } = useI18n();
  const [list, setList] = useState<Toast[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => {
    setList((l) => l.map((x) => (x.id === id ? { ...x, out: true } : x)));
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), 200);
  }, []);
  const push = useCallback((kind: Kind, text: ReactNode, action?: Toast["action"]) => {
    const id = ++seq.current;
    setList((l) => [...l.slice(-4), { id, kind, text, action }]);
    setTimeout(() => dismiss(id), kind === "error" ? 7000 : action ? 6000 : 3500);
  }, [dismiss]);
  const api: Api = {
    success: (x, a) => push("success", x, a),
    error: (x) => push("error", x),
    info: (x, a) => push("info", x, a),
    fail: (e) => push("error", errorText(t, e)),
  };
  const icons = { success: <CheckCircle2 className="size-4 text-success" />, error: <XCircle className="size-4 text-danger" />, info: <Info className="size-4 text-accent" /> };
  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed bottom-4 z-[9500] grid w-[min(92vw,380px)] gap-2" style={{ insetInlineStart: 16 }}>
        {list.map((x) => (
          <div
            key={x.id} role="status"
            className={cn("pointer-events-auto flex items-center gap-3 rounded-lg border border-border bg-surface px-3.5 py-2.5 text-[13px] shadow-xl", x.out ? "u-toast-out" : "u-toast-in")}
            style={{ ["--out" as string]: dir === "rtl" ? "40px" : "-40px" }}
          >
            {icons[x.kind]}
            <span className="min-w-0 flex-1">{x.text}</span>
            {x.action && (
              <button className="u-press rounded-md px-2 py-1 text-[13px] font-semibold text-accent hover:bg-accent-soft" onClick={() => { x.action!.run(); dismiss(x.id); }}>
                {x.action.label}
              </button>
            )}
            <button aria-label={t("close")} className="grid size-6 place-items-center rounded text-muted hover:text-fg" onClick={() => dismiss(x.id)}>
              <X className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
export function useToast() {
  const c = useContext(Ctx);
  if (!c) throw new Error("ToastProvider missing");
  return c;
}
