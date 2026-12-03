import { useState } from "react";
import { Copy, RotateCcw, ServerCrash } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { restartEngine } from "../../lib/engine";
import { Button } from "../ui/button";

export function EngineError({ detail, onBack }: { detail?: string; onBack: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <div className="u-page grid h-full place-items-center p-8">
      <div className="grid max-w-md justify-items-center gap-3 text-center">
        <span className="u-pop grid size-16 place-items-center rounded-2xl bg-danger-soft text-danger"><ServerCrash className="size-8" strokeWidth={1.6} /></span>
        <h1 className="font-kufi text-xl font-bold">{t("engine.title")}</h1>
        <p className="text-[13.5px] text-muted">{t("engine.body")}</p>
        <div className="mt-2 flex gap-2">
          <Button variant="primary" loading={busy} onClick={async () => {
            setBusy(true);
            try { await restartEngine(); onBack(); } catch { /* still down */ } finally { setBusy(false); }
          }}><RotateCcw />{t("engine.restart")}</Button>
          <Button onClick={() => { navigator.clipboard?.writeText(detail || ""); setCopied(true); }}><Copy />{copied ? t("copied") : t("engine.copy")}</Button>
        </div>
        {detail && <pre dir="ltr" className="mt-2 max-h-40 w-full overflow-auto rounded-md bg-surface-2 p-3 text-start text-[11px] text-muted">{detail}</pre>}
      </div>
    </div>
  );
}
