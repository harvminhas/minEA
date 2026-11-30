"use client";

import type { ReactNode } from "react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The centred modal used for standard adds and confirms: a dimmed backdrop and a
 * rounded white card. Same shell as Add Relationship, delete/move on the map,
 * and ConfirmDeleteDialog.
 */
export function Dialog({
  title,
  description,
  onClose,
  children,
  footer,
  testId,
  size = "md",
  labelledBy = "dialog-title",
}: {
  title: ReactNode;
  description?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  testId?: string;
  size?: "sm" | "md" | "lg";
  labelledBy?: string;
}) {
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <div className="fixed inset-0 z-[100] bg-black/40" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        data-testid={testId}
        className={cn(
          "fixed left-1/2 top-1/2 z-[110] flex max-h-[90vh] w-full -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl bg-white shadow-2xl",
          size === "sm" && "max-w-sm",
          size === "md" && "max-w-md",
          size === "lg" && "max-w-3xl",
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-gray-100 px-5 py-4">
          <div className="min-w-0">
            <h2 id={labelledBy} className="font-semibold text-gray-900">
              {title}
            </h2>
            {description ? <div className="mt-0.5 text-[13px] text-gray-500">{description}</div> : null}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100">
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="flex items-center justify-end gap-3 border-t border-gray-100 px-5 py-4">{footer}</div> : null}
      </div>
    </>,
    document.body,
  );
}
