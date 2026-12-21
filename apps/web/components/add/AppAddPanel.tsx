"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { AddFlow } from "@/components/add/AddFlow";
import type { AddReceipt } from "@/lib/setup/add-cards";
import { useModelCatalog } from "@/lib/use-model-catalog";
import { useTenancy } from "@/lib/tenancy";
import { takeAddDraft } from "@/lib/add-draft";
import { APP_OR_PLATFORM_BODY, typeGuidance } from "@/lib/setup/type-guidance";
import { ADD_BOX_COPY, appendChipName, canSubmitAdd, isSubmitKey, namesInBox, quickAddSuggestions, textHasName, type AddBoxKind } from "@/lib/setup/quick-add";
import { splitAddList } from "@/lib/setup/add-intent";
import { useAddScreen } from "@/components/add/add-screen-context";

/**
 * THE add-apps experience: labelled box, Add apps button, quick-add chips that append to the text,
 * Ctrl+Enter, and the preview cards ("Where does it live?" chips, x to drop). Model > Applications
 * and the Ask page both render this one component so they can't drift.
 */
export function AppAddPanel({
  origin,
  kind = "app",
  initialText = "",
  pulse = 0,
  onSaved,
  onClose,
  onFullDetails,
  boxId = "model-add-box",
  submitSignal = 0,
  onTextChange,
  onPendingApps,
  onNothingToAdd,
  onReviewChange,
}: {
  origin: "model" | "ask" | "setup";
  /** The page's own type. Each page adds only this type: no type picker. */
  kind?: AddBoxKind;
  /** Prefill (Ask: the names parsed from the question). */
  initialText?: string;
  /** Bump to focus and briefly highlight the box (the page's "+ Add" button). */
  pulse?: number;
  onSaved?: (receipt: AddReceipt) => void;
  onClose: () => void;
  /** "Add one with full details": opens the full form (hidden when not given). */
  onFullDetails?: () => void;
  boxId?: string;
  /** Bump to save from outside (the setup wizard's Next): same path as the Add apps button. */
  submitSignal?: number;
  /** The box text as the person types (the wizard keeps it for its later steps). */
  onTextChange?: (text: string) => void;
  /** New apps the cards would still save (what fits on the plan): the setup pill counts these. */
  onPendingApps?: (count: number) => void;
  /** Next pressed when every line is already in the map: nothing to save, so the wizard just moves on. */
  onNothingToAdd?: (receipt: AddReceipt) => void;
  /** Setup: the review cards are showing (the wizard repeats its Next above them). */
  onReviewChange?: (shown: boolean) => void;
}) {
  const catalog = useModelCatalog();
  const screen = useAddScreen();
  const [addText, setAddText] = useState(initialText);
  // Review cards on screen: the box folds into a "Your list ... Edit list" strip and the top
  // "Add apps" button goes, so the review has one primary action.
  const [cardsShown, setCardsShown] = useState(false);
  const [editingList, setEditingList] = useState(false);
  const [saved, setSaved] = useState(false);
  const [submit, setSubmit] = useState(0);
  const [highlight, setHighlight] = useState(false);
  const [whatOpen, setWhatOpen] = useState(false);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const copy = ADD_BOX_COPY[kind];
  // Applications keep every name an app. A name that looks like a platform gets a small note instead.
  const platformLike = useMemo(() => {
    if (kind !== "app") return [];
    return splitAddList(addText).filter((name) => {
      const guidance = typeGuidance(name);
      return (guidance.mode === "suggest" && guidance.kind === "platform") || guidance.mode === "both";
    });
  }, [kind, addText]);
  const nameCount = namesInBox(addText);

  // A new prefill (e.g. a new question on Ask) replaces the box text.
  const lastInitial = useRef(initialText);
  useEffect(() => {
    if (lastInitial.current === initialText) return;
    lastInitial.current = initialText;
    setAddText(initialText);
    setSaved(false);
  }, [initialText]);

  // Back from Plan & billing (Upgrade to Starter on the cards): the list comes back, once.
  const { orgSlug, workspaceSlug } = useTenancy();
  const [restored, setRestored] = useState(0);
  useEffect(() => {
    // Ask's box holds the names from its question; the draft returns to Model > Applications.
    if (!orgSlug || !workspaceSlug || origin === "ask" || kind !== "app") return;
    const draft = takeAddDraft(orgSlug, workspaceSlug);
    if (!draft) return;
    setAddText(draft.text);
    setSaved(false);
    setRestored(draft.count);
  }, [orgSlug, workspaceSlug, origin]);

  useEffect(() => {
    onReviewChange?.(cardsShown && kind === "app");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardsShown, kind]);
  const review = cardsShown && kind === "app" && (origin === "setup" || (origin === "model" && screen.onApplicationsPage));
  const folded = review && !editingList;
  useEffect(() => {
    if (!cardsShown) setEditingList(false);
  }, [cardsShown]);
  useEffect(() => {
    if ((origin !== "setup" && origin !== "model") || !screen.onApplicationsPage) return;
    screen.setFocus(cardsShown);
    return () => screen.setFocus(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardsShown, origin, screen.onApplicationsPage]);
  const listNames = useMemo(() => splitAddList(addText), [addText]);

  const appNames = useMemo(() => (catalog.data?.objects ?? []).map((object) => object.name), [catalog.data?.objects]);
  const suggestions = useMemo(
    () => (kind === "app" || kind === "platform" || kind === "server" ? quickAddSuggestions(kind, appNames, 5) : []).filter((name) => !textHasName(addText, name)),
    [appNames, addText, kind],
  );
  const submitAdd = () => {
    if (!canSubmitAdd(addText, saved)) return;
    setSaved(false);
    setSubmit((n) => n + 1);
  };

  useEffect(() => {
    if (!pulse) return;
    boxRef.current?.focus({ preventScroll: true });
    boxRef.current?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    setHighlight(true);
    const timer = window.setTimeout(() => setHighlight(false), 1600);
    return () => window.clearTimeout(timer);
  }, [pulse]);

  const close = () => {
    setSaved(false);
    onClose();
  };
  useEffect(() => {
    onTextChange?.(addText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addText]);
  const outerSubmit = useRef(submitSignal);
  useEffect(() => {
    if (outerSubmit.current === submitSignal) return;
    outerSubmit.current = submitSignal;
    setSaved(false);
    setSubmit((n) => n + 1);
  }, [submitSignal]);


  return (
    <div
      className="mb-4"
      data-testid="app-add-panel"
      data-origin={origin}
      data-kind={kind}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || saved) return;
        event.preventDefault();
        close();
      }}
    >
      {folded ? (
        <div data-testid="add-list-strip" className="mb-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-[#e6e8ee] bg-[#fafafb] px-3 py-2 text-[12px] text-[#6b7289]">
          <span className="font-medium text-[#4b5163]">Your list:</span>
          {listNames.map((name) => (
            <span key={name} className="rounded-full border border-[#e6e8ee] bg-white px-2 py-0.5 text-[#3c4254]">{name}</span>
          ))}
          <button
            type="button"
            data-testid="edit-list"
            onClick={() => {
              setEditingList(true);
              window.setTimeout(() => boxRef.current?.focus(), 0);
            }}
            className="ml-auto font-medium text-[#3f35b5] hover:underline"
          >
            ✎ Edit list
          </button>
        </div>
      ) : (
      <>
      <label htmlFor={boxId} className="mb-1.5 block text-[13px] font-semibold text-[#1c2230]">
        {copy.label}
      </label>
      <div className="mb-2 flex items-start gap-2">
        <textarea
          id={boxId}
          ref={boxRef}
          data-testid="model-add-box"
          data-highlight={highlight ? "on" : "off"}
          value={addText}
          onChange={(event) => {
            setAddText(event.target.value);
            setSaved(false);
          }}
          onKeyDown={(event) => {
            if (!isSubmitKey(event)) return;
            event.preventDefault();
            submitAdd();
          }}
          rows={2}
          placeholder={copy.placeholder}
          onPaste={(event) => {
            // A pasted list (lines or spreadsheet cells) lands one name per line, so every name is kept.
            const pasted = event.clipboardData.getData("text");
            if (!/[\r\n\t]/.test(pasted)) return;
            event.preventDefault();
            const names = pasted.split(/[\r\n\t]+/).map((part) => part.trim()).filter(Boolean);
            const el = event.currentTarget;
            const before = addText.slice(0, el.selectionStart ?? addText.length);
            const after = addText.slice(el.selectionEnd ?? addText.length);
            const joined = [before.replace(/[\s,]+$/, ""), names.join("\n"), after.replace(/^[\s,]+/, "")].filter(Boolean).join("\n");
            setAddText(joined);
            setSaved(false);
          }}
          className={cn(
            "min-w-0 flex-1 rounded-xl border-2 border-[#c9c3f7] bg-white px-3 py-2 text-[14px] shadow-sm outline-none transition-shadow duration-300 focus:border-[#5b4ce6]",
            highlight && "animate-pulse ring-4 ring-[#5b4ce6]/40"
          )}
        />
        {!review && (
        <button
          type="button"
          data-testid="model-add-submit"
          disabled={!canSubmitAdd(addText, saved)}
          onClick={submitAdd}
          title="Ctrl+Enter"
          className="shrink-0 rounded-xl bg-[#5b4ce6] px-4 py-2 text-[14px] font-semibold text-white disabled:cursor-not-allowed disabled:bg-[#c9c3f7]"
        >
          {copy.button}
        </button>
        )}
        {review && (
          <button type="button" data-testid="edit-list-done" onClick={() => setEditingList(false)} className="shrink-0 rounded-xl border border-[#e6e8ee] px-3 py-2 text-[13px] font-medium text-[#3f35b5]">
            Done
          </button>
        )}
      </div>
      {nameCount > 1 && !saved && (
        <p data-testid="add-list-detected" className="mb-2 text-[12px] text-[#4a43c9]">
          {nameCount} {copy.noun[1]} detected. Press <kbd className="rounded border border-[#d5d8e0] bg-white px-1 text-[10.5px]">Ctrl+Enter</kbd> to add all {nameCount}
        </p>
      )}
      {platformLike.length > 0 && (
        <p data-testid="add-platform-note" className="mb-2 text-[12px] text-[#6b7289]">
          {platformLike.length === 1 ? `${platformLike[0]} looks like a platform. It will be added as an app here.` : `${platformLike.join(", ")} look like platforms. They will be added as apps here.`}{" "}
          Platforms go on Platforms &amp; cloud.
        </p>
      )}
      {restored > 0 && (
        <p data-testid="add-restored" className="mb-2 text-[12px] text-[#4b5163]">
          Your list is back: the {restored} {restored === 1 ? "item" : "items"} not added last time.
        </p>
      )}
      {!review && (
      <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[12px] text-[#6b7289]">
        {suggestions.length > 0 && <span>Quick add:</span>}
        {suggestions.map((name) => (
          <button
            key={name}
            type="button"
            data-testid="quick-add-chip"
            onClick={() => {
              // A chip types its name into the box; nothing saves until Add apps.
              setAddText((text) => appendChipName(text, name));
              setSaved(false);
              boxRef.current?.focus();
            }}
            className="rounded-full border border-[#e6e8ee] px-2.5 py-0.5 text-[12px] text-[#3f35b5] hover:border-[#5b4ce6] hover:bg-[#f4f2ff]"
          >
            + {name}
          </button>
        ))}
        <span className="ml-auto text-[#8b90a0]">Ctrl+Enter to add{onFullDetails ? " ·" : ""}</span>
        {onFullDetails && (
          <button type="button" data-testid="add-full-details" className="font-medium text-[#3f35b5]" onClick={onFullDetails}>
            Add one with full details
          </button>
        )}
      </div>
      )}
      </>
      )}
      {!review && kind === "app" && (
        <div className="mb-1 text-[12px] leading-5">
          <button
            type="button"
            data-testid="what-counts-toggle"
            aria-expanded={whatOpen}
            aria-controls={`${boxId}-what-counts`}
            onClick={() => setWhatOpen((open) => !open)}
            className="font-medium text-[#5b4ce6] hover:underline"
          >
            <span aria-hidden>{whatOpen ? "▾" : "▸"}</span> What counts as an app?
          </button>
          {whatOpen && (
            <p id={`${boxId}-what-counts`} className="mt-1 rounded-lg bg-[#fafafb] px-3 py-2 text-[#6b7289]">
              {APP_OR_PLATFORM_BODY}
            </p>
          )}
        </div>
      )}
      <AddFlow
        // The setup wizard shows the same cards as Model > Applications.
        origin={origin === "setup" ? "model" : origin}
        kind={kind}
        cards
        compact
        initialText={addText}
        submitSignal={submit}
        onPendingApps={onPendingApps}
        limitAction={origin === "setup" ? "Next" : "Add"}
        onNothingToAdd={onNothingToAdd}
        reviewActions={review ? (origin === "setup" ? "setup" : "model") : null}
        onCardsShown={setCardsShown}
        onSaved={(receipt) => {
          setSaved(true);
          onSaved?.(receipt);
        }}
        onClose={close}
      />
    </div>
  );
}
