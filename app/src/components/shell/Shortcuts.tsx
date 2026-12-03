import { useI18n, type Key } from "../../lib/i18n";
import { Dialog } from "../ui/dialog";
import { Kbd } from "../ui/controls";

const ROWS: [string[], Key][] = [
  [["Ctrl", "K"], "kb.search"],
  [["Ctrl", "N"], "kb.new"],
  [["?"], "kb.shortcuts"],
  [["F11"], "kb.focus"],
  [["Esc"], "kb.close"],
  [["Alt", "←"], "kb.back"],
  [["Ctrl", "Z"], "kb.undo"],
  [["Ctrl", "+ / − / 0"], "kb.zoom"],
];

export function Shortcuts({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onClose={onClose} title={t("shortcuts")}>
      <div className="grid gap-1">
        {ROWS.map(([keys, label]) => (
          <div key={label} className="flex items-center justify-between rounded-md px-2 py-2 odd:bg-surface-2">
            <span className="text-[13px]">{t(label)}</span>
            <span className="flex gap-1">{keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</span>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
