"use client";

import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface Props {
  active: boolean;
  label?: string;
  className?: string;
  /** Minimal 2px bar — no label pill (global slow-mutation indicator). */
  compact?: boolean;
  /**
   * Float the pill in the top-right corner of the nearest positioned ancestor
   * (default). Set false to render it inline, e.g. inside a flex header.
   */
  floating?: boolean;
}

/**
 * Quiet saving indicator for architecture diagram modals and previews.
 * Renders a small muted pill that floats over the content, so it never pushes
 * content down or flashes a bright banner across the full width.
 */
export function DiagramSavingBar({
  active,
  label = "Saving changes…",
  className,
  compact = false,
  floating = true,
}: Props) {
  if (!active) return null;

  if (compact) {
    return (
      <div
        className={cn("h-[2px] w-full flex-shrink-0 overflow-hidden bg-transparent opacity-70", className)}
        role="status"
        aria-live="polite"
        aria-label={label}
        data-testid="diagram-saving-bar-compact"
      >
        <div className="diagram-saving-bar-indeterminate h-full w-2/5 bg-indigo-300" />
      </div>
    );
  }

  const pill = (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      data-testid="diagram-saving-pill"
      className={cn(
        "pointer-events-none inline-flex items-center gap-1.5 rounded-full border border-gray-200/80 bg-white/95 px-2.5 py-1 text-[11px] font-medium text-gray-500 shadow-sm",
        !floating && className
      )}
    >
      <Loader2 size={11} className="animate-spin text-gray-400" aria-hidden />
      <span>{label}</span>
    </div>
  );

  if (!floating) return pill;

  return (
    <div className={cn("pointer-events-none absolute right-4 top-[4.5rem] z-40 flex justify-end", className)}>{pill}</div>
  );
}
