import { useEffect, useState } from "react";
import { Minus, Square, X, Copy } from "lucide-react";
import { cn, isTauri } from "../../lib/utils";

async function win() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

/** Minimise / maximise / close, always on the right edge, close outermost. */
export function WindowControls({ className }: { className?: string }) {
  const [max, setMax] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    let un: (() => void) | undefined;
    win().then(async (w) => {
      setMax(await w.isMaximized());
      un = await w.onResized(async () => setMax(await w.isMaximized()));
    });
    return () => un?.();
  }, []);
  if (!isTauri()) return null;
  const btn = "grid h-full w-[46px] place-items-center text-sidebar-fg transition-colors hover:bg-white/10 [&_svg]:size-4";
  return (
    <div dir="ltr" className={cn("flex h-full self-stretch", className)}>
      <button aria-label="Minimise" className={btn} onClick={() => win().then((w) => w.minimize())}><Minus strokeWidth={1.5} /></button>
      <button aria-label="Maximise" className={btn} onClick={() => win().then((w) => w.toggleMaximize())}>
        {max ? <Copy strokeWidth={1.5} className="!size-3.5 -scale-x-100" /> : <Square strokeWidth={1.5} className="!size-3.5" />}
      </button>
      <button aria-label="Close" className={cn(btn, "hover:!bg-[#c42b1c] hover:text-white")} onClick={() => win().then((w) => w.close())}><X strokeWidth={1.5} /></button>
    </div>
  );
}

export const dragProps = isTauri() ? { "data-tauri-drag-region": true } : {};

/** Slim 32 px title bar, used when the navigation is not on top. */
export function SlimTitleBar({ version }: { version: string }) {
  if (!isTauri()) return null;
  return (
    <div {...dragProps} dir="ltr" className="select-none-chrome flex h-8 shrink-0 items-center bg-sidebar ps-3 text-sidebar-fg">
      <img src="/icon.svg" alt="" className="pointer-events-none size-4" />
      <span className="pointer-events-none ms-2 font-kufi text-[12.5px] font-bold text-sidebar-strong">UniSched</span>
      <span className="pointer-events-none ms-2 text-[11px] text-sidebar-muted">v{version}</span>
      <div {...dragProps} className="h-full flex-1" />
      <WindowControls />
    </div>
  );
}
