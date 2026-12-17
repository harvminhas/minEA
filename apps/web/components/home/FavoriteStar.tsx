"use client";

import { Star } from "lucide-react";
import { MAX_HOME_FAVORITES } from "@/lib/home-favorites";

/** Star toggle on a View / Report card. Never opens the card it sits on. */
export function FavoriteStar({
  pinned,
  onToggle,
  disabled = false,
  className = "",
  size = 15,
}: {
  pinned: boolean;
  onToggle: () => void;
  disabled?: boolean;
  className?: string;
  size?: number;
}) {
  const blocked = disabled && !pinned;
  return (
    <button
      type="button"
      data-testid="favorite-star"
      data-pinned={pinned ? "true" : "false"}
      aria-pressed={pinned}
      aria-label={pinned ? "Remove from favorites" : "Pin to home"}
      title={pinned ? "Pinned to home" : blocked ? "Up to " + MAX_HOME_FAVORITES + " favorites. Unpin one first." : "Pin to home"}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!blocked) onToggle();
      }}
      className={
        "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition " +
        (pinned ? "text-[#5b4ce6] hover:bg-[#f4f3ff]" : blocked ? "cursor-not-allowed text-[#d0d4de]" : "text-[#a6acbb] hover:bg-[#f4f5f8] hover:text-[#5b4ce6]") +
        " " +
        className
      }
    >
      <Star size={size} strokeWidth={1.8} fill={pinned ? "currentColor" : "none"} />
    </button>
  );
}

export function FavoriteHint({ text }: { text: string }) {
  return (
    <span className="flex items-center gap-1.5 text-[12px] text-[#8b90a0]">
      <Star size={12} strokeWidth={1.8} className="text-[#5b4ce6]" fill="currentColor" /> {text}
    </span>
  );
}
