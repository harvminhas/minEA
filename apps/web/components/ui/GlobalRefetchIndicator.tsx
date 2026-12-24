"use client";

import { useEffect, useState } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { DiagramSavingBar } from "@/components/shared/DiagramSavingBar";

/** Only saves that take longer than this show the indicator. */
const SHOW_DELAY_MS = 800;

interface Props {
  /** Distance from viewport top (e.g. 48px below TopNav). */
  topClassName?: string;
}

/**
 * Ultra-subtle top bar shown only while a save (mutation) has been running for
 * more than 800ms. Background query refetches never show it.
 */
export function GlobalRefetchIndicator({ topClassName = "top-12" }: Props) {
  const mutating = useIsMutating() > 0;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!mutating) {
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [mutating]);

  if (!visible) return null;

  return (
    <div
      className={"pointer-events-none fixed left-0 right-0 z-[60] " + topClassName}
      data-testid="global-slow-save-indicator"
    >
      <DiagramSavingBar active compact label="Saving" />
    </div>
  );
}
