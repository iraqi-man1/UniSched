import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { I18nProvider } from "./lib/i18n";
import { PrefsProvider } from "./lib/prefs";
import { ToastProvider } from "./components/ui/toast";
import { ConfirmProvider } from "./components/ui/dialog";
import { ContextMenuProvider } from "./components/ui/contextmenu";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nProvider>
      <PrefsProvider>
        <ToastProvider>
          <ConfirmProvider>
            <ContextMenuProvider>
              <App />
            </ContextMenuProvider>
          </ConfirmProvider>
        </ToastProvider>
      </PrefsProvider>
    </I18nProvider>
  </StrictMode>,
);

// splash: at least 1.5 s, then fade out once the first render and fonts are ready
const started = (window as unknown as { __splashAt?: number }).__splashAt ?? Date.now();
Promise.all([document.fonts?.ready, new Promise((r) => requestAnimationFrame(() => r(null)))]).then(() => {
  setTimeout(() => {
    const s = document.getElementById("splash");
    if (!s) return;
    s.classList.add("out");
    setTimeout(() => s.remove(), 420);
  }, Math.max(0, 1500 - (Date.now() - started)));
});
