"use client";

import { ArrowUp, Plus } from "lucide-react";
import { ASK_BAR_ID } from "@/components/nav/ask-shortcut";

/** The elevated Ask composer on the home page. Enter submits; "+ Add record" starts add-anywhere. */
export function AskComposer({
  draft,
  onDraft,
  onSubmit,
  onAdd,
  placeholder = "Ask anything about your systems, spend, or risk…",
}: {
  draft: string;
  onDraft: (value: string) => void;
  onSubmit: (value: string) => void;
  /** Present when add-anywhere is on. */
  onAdd?: () => void;
  placeholder?: string;
}) {
  const empty = !draft.trim();
  return (
    <form
      data-testid="ask-composer"
      className="w-full max-w-[720px] rounded-2xl border border-slate-900/[0.07] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04),0_12px_32px_-12px_rgba(15,23,42,0.14)] transition focus-within:border-[#c9c3fb] focus-within:shadow-[0_0_0_4px_rgba(91,76,230,0.08),0_12px_32px_-12px_rgba(15,23,42,0.16)]"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(draft);
      }}
    >
      <input
        id={ASK_BAR_ID}
        value={draft}
        onChange={(event) => onDraft(event.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        className="block h-[52px] w-full rounded-t-2xl bg-transparent px-5 pt-2 text-[15.5px] text-slate-900 outline-none placeholder:text-slate-400"
      />
      <div className="flex h-[50px] items-center justify-between px-3 pb-1">
        {onAdd ? (
          <button type="button" onClick={onAdd} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] text-slate-500 transition hover:bg-slate-50 hover:text-slate-800">
            <Plus size={14} /> Add record
          </button>
        ) : (
          <span />
        )}
        <button
          type="submit"
          aria-label="Ask"
          title="Ask (Enter)"
          className={"flex h-9 w-9 items-center justify-center rounded-xl text-white shadow-sm transition " + (empty ? "bg-[#5b4ce6]/55" : "bg-[#5b4ce6] hover:bg-[#4c3ed6]")}
        >
          <ArrowUp size={17} strokeWidth={2.2} />
        </button>
      </div>
    </form>
  );
}
