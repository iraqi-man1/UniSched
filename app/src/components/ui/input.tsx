import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";
import { cn } from "../../lib/utils";

const base =
  "w-full rounded-md border border-border-strong/80 bg-surface px-3 text-sm text-fg placeholder:text-muted/70 transition-[border-color,box-shadow] duration-150 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/40 disabled:opacity-50 aria-[invalid=true]:border-danger";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...p },
  ref,
) {
  return <input ref={ref} className={cn(base, "h-9", className)} spellCheck={false} autoComplete="off" {...p} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className, ...p },
  ref,
) {
  return <textarea ref={ref} className={cn(base, "min-h-20 py-2 leading-relaxed", className)} spellCheck={false} {...p} />;
});

export function Field({
  label, hint, error, children, className, htmlFor, aside,
}: { label?: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode | ((id: string) => ReactNode); className?: string; htmlFor?: string; aside?: ReactNode }) {
  const auto = useId();
  const id = htmlFor ?? auto;
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      {label && (
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={id} className="text-[13px] font-medium text-fg">{label}</label>
          {aside}
        </div>
      )}
      {typeof children === "function" ? children(id) : children}
      {error ? <p className="text-xs text-danger">{error}</p> : hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}
