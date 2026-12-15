"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { overLimitCopy, roomHintText, type LimitState } from "@/lib/object-limit";

/** "50 left on Free" / "Free is full (50 of 50)" next to the cards' title. */
export function RoomHint({ limit }: { limit: LimitState }) {
  const tone = limit.over
    ? "border-[#f5d0a9] bg-[#fff7ed] text-[#9a3412]"
    : limit.room <= 10
      ? "border-[#e6e8ee] bg-[#fafafb] text-[#4b5163]"
      : "border-[#e6e8ee] bg-white text-[#6b7289]";
  return (
    <span data-testid="room-hint" className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] font-medium ${tone}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />
      {roomHintText(limit)}
    </span>
  );
}

/**
 * Shown on the cards when the list is bigger than the room left on the plan, and when the server
 * refuses a save with 403 limit_exceeded. Nothing has been saved: the person shortens the list and
 * presses Next / Add again. `attempt` counts presses of Next / Add / Add apps / Ctrl+Enter made while
 * over: each one brings this message into view and highlights it briefly.
 */
export function LimitPanel({
  limit,
  action,
  attempt = 0,
  onLeave,
}: {
  limit: LimitState;
  /** What the person presses once the list fits: Next in setup, Add elsewhere. */
  action: "Next" | "Add";
  attempt?: number;
  /** Just before following an upgrade link: keep the list for the way back. */
  onLeave: () => void;
}) {
  const copy = overLimitCopy(limit, action);
  const ref = useRef<HTMLDivElement>(null);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!attempt) return;
    ref.current?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    setFlash(true);
    const timer = window.setTimeout(() => setFlash(false), 1600);
    return () => window.clearTimeout(timer);
  }, [attempt]);
  return (
    <div
      ref={ref}
      data-testid="limit-panel"
      data-offer={limit.offer}
      data-highlight={flash ? "on" : "off"}
      role="alert"
      className={`mt-3 rounded-2xl border border-[#f5c2bb] bg-[#fff5f3] p-4 transition-shadow ${flash ? "ring-4 ring-[#f5c2bb]" : ""}`}
    >
      <div className="flex items-start gap-3">
        <div aria-hidden="true" className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-[15px] font-bold text-[#b42318] shadow-sm">!</div>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-[#1c2230]">{copy.title}</p>
          <p className="mt-0.5 text-[13px] text-[#4b5163]">
            {copy.body}
            {copy.link && (
              <>
                {" "}
                <Link href={copy.link.href} onClick={onLeave} data-testid="limit-upgrade" className="font-semibold text-[#3f35b5] underline-offset-2 hover:underline">{copy.link.label}</Link>
                {copy.after || "."}
              </>
            )}
            {copy.note && <> {copy.note}</>}
          </p>
        </div>
      </div>
    </div>
  );
}
