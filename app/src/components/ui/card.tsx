import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/utils";

export function Card({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-lg border border-border bg-surface", className)} {...p} />;
}

export function CardHeader({ title, description, actions, className, icon }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <div className={cn("flex items-center gap-3 border-b border-border px-5 py-4", className)}>
      {icon && <span className="grid size-8 place-items-center rounded-md bg-accent-soft text-accent [&_svg]:size-4">{icon}</span>}
      <div className="min-w-0 flex-1">
        <h3 className="text-[14.5px] font-semibold leading-snug">{title}</h3>
        {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ className, ...p }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5", className)} {...p} />;
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end gap-4 border-b border-border pb-5">
      <div className="min-w-0 flex-1">
        <h1 className="font-kufi text-[22px] font-bold leading-snug">{title}</h1>
        {subtitle && <p className="mt-1 text-[13.5px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("u-page mx-auto w-full max-w-[1680px] px-6 py-6 lg:px-8 lg:py-8 2xl:px-12", className)}>
      {children}
    </div>
  );
}
