import { useEffect, useState } from "react";

/** Global tooltip layer: any [title] becomes [data-tip] and shows our own bubble. */
export function TooltipLayer() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: Element | null = null;
    const over = (e: MouseEvent) => {
      let el = (e.target as Element | null)?.closest?.("[title],[data-tip]") ?? null;
      if (el && el.hasAttribute("title")) {
        const v = el.getAttribute("title");
        el.removeAttribute("title");
        if (v) el.setAttribute("data-tip", v);
      }
      if (el && !el.getAttribute("data-tip")) el = null;
      if (el === current) return;
      current = el;
      clearTimeout(timer);
      setTip(null);
      if (!el) return;
      timer = setTimeout(() => {
        if (!el!.isConnected) return;
        const r = el!.getBoundingClientRect();
        const below = r.top < 48;
        setTip({ text: el!.getAttribute("data-tip") || "", x: r.left + r.width / 2, y: below ? r.bottom + 6 : r.top - 6, below });
      }, 380);
    };
    const hide = () => { clearTimeout(timer); current = null; setTip(null); };
    document.addEventListener("mouseover", over);
    document.addEventListener("mousedown", hide);
    document.addEventListener("scroll", hide, true);
    document.addEventListener("keydown", hide);
    return () => {
      document.removeEventListener("mouseover", over);
      document.removeEventListener("mousedown", hide);
      document.removeEventListener("scroll", hide, true);
      document.removeEventListener("keydown", hide);
    };
  }, []);
  if (!tip) return null;
  return (
    <div className="u-tip" style={{ left: Math.max(8, Math.min(innerWidth - 8, tip.x)), top: tip.y, transform: `translate(-50%, ${tip.below ? "0" : "-100%"})` }}>
      {tip.text}
    </div>
  );
}
