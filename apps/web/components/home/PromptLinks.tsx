"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, CornerDownRight } from "lucide-react";

/** Three quiet prompt links under the composer; the rest live in a "More" dropdown. */
export function PromptLinks({ prompts, onPick, shown = 3 }: { prompts: string[]; onPick: (prompt: string) => void; shown?: number }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const first = prompts.slice(0, shown);
  const rest = prompts.slice(shown);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!prompts.length) return null;
  return (
    <div className="mt-4 flex max-w-[880px] flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[13px]" data-testid="ask-prompts">
      {first.map((prompt, index) => (
        <button key={index + "-" + prompt} type="button" onClick={() => onPick(prompt)} className="group flex items-center gap-1.5 rounded-md text-slate-500 outline-none transition hover:text-[#5b4ce6] focus-visible:text-[#5b4ce6] focus-visible:ring-2 focus-visible:ring-[#5b4ce6]/25">
          <CornerDownRight size={13} className="text-slate-300 transition group-hover:text-[#5b4ce6]" />
          {prompt}
        </button>
      ))}
      {rest.length > 0 && (
        <div className="relative" ref={box}>
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className={"flex items-center gap-1 rounded-md outline-none transition hover:text-slate-700 focus-visible:ring-2 focus-visible:ring-[#5b4ce6]/25 " + (open ? "text-slate-700" : "text-slate-400")}
          >
            More <ChevronDown size={13} className={"transition " + (open ? "rotate-180" : "")} />
          </button>
          {open && (
            <div role="menu" data-testid="ask-more-prompts" className="absolute left-1/2 top-full z-30 mt-2 w-[320px] -translate-x-1/2 rounded-xl border border-slate-900/[0.07] bg-white p-1.5 text-left shadow-[0_16px_40px_-12px_rgba(15,23,42,0.22)]">
              {rest.map((prompt, index) => (
                <button
                  key={index + "-" + prompt}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onPick(prompt);
                  }}
                  className="group flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left text-[13px] text-slate-600 transition hover:bg-slate-50 hover:text-[#5b4ce6]"
                >
                  <CornerDownRight size={13} className="mt-[3px] shrink-0 text-slate-300 group-hover:text-[#5b4ce6]" />
                  {prompt}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
