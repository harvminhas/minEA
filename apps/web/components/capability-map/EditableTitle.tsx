"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * A record title you click to rename in place: Enter or clicking away saves, Esc cancels.
 * Editing state is the component's own unless the parent controls it with `editing`
 * (so a ⋮ menu's Rename can open it). Without `canEdit` it is plain text.
 * Only one EditableTitle per record may be controlled at a time: two edit boxes for the same
 * record fight for focus and the first one's blur closes both.
 */
export function EditableTitle({
  value,
  canEdit,
  onSave,
  heading,
  tag,
  className,
  testId,
  ariaLabel = "Name",
  editing: editingProp,
  onEditingChange,
}: {
  value: string;
  canEdit: boolean;
  onSave?: (name: string) => void | Promise<void>;
  heading?: boolean;
  /** Element used when not editable. Defaults to h2 for headings and h3 otherwise. */
  tag?: "h1" | "h2" | "h3";
  /** Text size and weight classes; defaults to the capability page sizes. */
  className?: string;
  testId?: string;
  ariaLabel?: string;
  editing?: boolean;
  onEditingChange?: (editing: boolean) => void;
}) {
  const [internalEditing, setInternalEditing] = useState(false);
  const editing = editingProp ?? internalEditing;
  const setEditing = (next: boolean) => {
    setInternalEditing(next);
    onEditingChange?.(next);
  };
  const [draft, setDraft] = useState(value);
  const settled = useRef(false);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (editing) settled.current = false;
  }, [editing]);

  const commit = async () => {
    if (settled.current) return;
    settled.current = true;
    const next = draft.trim();
    setEditing(false);
    if (!next || next === value) {
      setDraft(value);
      return;
    }
    await onSave?.(next);
  };

  const textClass =
    className ??
    (heading
      ? "text-[22px] font-semibold tracking-[-0.02em] text-[#1c2230]"
      : "text-[14.5px] font-semibold text-[#1c2230]");

  if (editing) {
    return (
      <input
        autoFocus
        aria-label={ariaLabel}
        data-testid={testId ? `${testId}-input` : undefined}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        onClick={(event) => event.stopPropagation()}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void commit();
          }
          if (event.key === "Escape") {
            event.preventDefault();
            settled.current = true;
            setDraft(value);
            setEditing(false);
          }
        }}
        className={cn(
          "min-w-[240px] max-w-full rounded-md border-2 border-[#4f46e5] bg-white px-1.5 outline-none shadow-[0_0_0_3px_rgba(79,70,229,0.15)]",
          textClass
        )}
      />
    );
  }

  const base = cn("m-0", textClass);

  if (!canEdit) {
    const Tag = tag ?? (heading ? "h2" : "h3");
    return (
      <Tag className={base} data-testid={testId}>
        {value}
      </Tag>
    );
  }

  return (
    <button
      type="button"
      data-testid={testId}
      className={cn(base, "cursor-text rounded bg-transparent text-left hover:ring-1 hover:ring-[#e6e8ee]")}
      onClick={() => setEditing(true)}
    >
      {value}
    </button>
  );
}
