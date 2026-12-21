"use client";

import { AskAdd } from "@/components/add/AddCards";
import type { AddReceipt } from "@/lib/setup/add-cards";
import type { AddKind } from "@/lib/setup/add-plan";
import { SetupFlow } from "@/components/mvp/setup-flow";

/**
 * Add entry point. Setup shows its wizard; every other add box shows the preview cards (AskAdd).
 * The page decides the type: each Technology page adds only its own.
 */
export function AddFlow({
  origin,
  inline = false,
  kind = "app",
  initialText,
  onSaved,
  onClose,
  submitSignal,
  onPendingApps,
  limitAction,
  onNothingToAdd,
  reviewActions,
  onCardsShown,
}: {
  origin: "setup" | "ask" | "model" | "views";
  inline?: boolean;
  kind?: AddKind;
  initialText?: string;
  compact?: boolean;
  cards?: boolean;
  onSaved?: (receipt: AddReceipt) => void;
  onClose?: () => void;
  submitSignal?: number;
  onPendingApps?: (count: number) => void;
  /** What the person presses once a list over the plan's limit is short enough (Next in setup, Add elsewhere). */
  limitAction?: "Next" | "Add";
  /** Next / Add pressed when every line is already in the map (setup moves on). */
  onNothingToAdd?: (receipt: AddReceipt) => void;
  reviewActions?: "model" | "setup" | null;
  onCardsShown?: (shown: boolean) => void;
}) {
  if (origin === "setup") return <SetupFlow inline={inline} />;
  const cardKind = kind === "platform" || kind === "server" || kind === "location" || kind === "data_store" ? kind : "app";
  return (
    <AskAdd initialText={initialText ?? ""}
      kind={cardKind}
      onSaved={onSaved}
      onClose={onClose}
      submitSignal={submitSignal}
      onPendingApps={onPendingApps}
      limitAction={limitAction}
      onNothingToAdd={onNothingToAdd}
      reviewActions={reviewActions}
      onCardsShown={onCardsShown}
    />
  );
}
