"use client";

import { cn } from "@/lib/utils";
import {
  SENSITIVITY_TAG_OPTIONS,
  parseEntitySensitivityTags,
  serializeEntitySensitivityTags,
} from "@/lib/data-quality-assessment";

/** Badge tones matching the sensitivity badges on Data model cards. */
export function sensitivityTagTone(tag: string): string {
  const low = tag.toLowerCase();
  if (low === "pii") return "bg-violet-50 text-violet-700 border-violet-200";
  if (low === "financial") return "bg-sky-50 text-sky-700 border-sky-200";
  if (low === "restricted" || low === "regulated") return "bg-rose-50 text-rose-700 border-rose-200";
  return "bg-stone-100 text-stone-700 border-stone-200";
}

/**
 * Multi-select sensitivity toggle pills (PII, Financial, Confidential, Restricted, Health).
 * `value` is the stored properties.sensitivity string in any legacy form (lowercase single,
 * title-cased, or comma-separated multi-tag); `onChange` receives the canonical
 * comma-separated string, or "" when no tags are selected (= None).
 * Custom tags already on the entity are shown too, so editing never silently drops them.
 */
export function SensitivityTagPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: string | null | undefined;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const selected = parseEntitySensitivityTags({ sensitivity: value ?? null });
  const selectedKeys = new Set(selected.map((t) => t.toLowerCase()));
  const options: string[] = [...SENSITIVITY_TAG_OPTIONS];
  for (const tag of selected) {
    if (!options.some((o) => o.toLowerCase() === tag.toLowerCase())) options.push(tag);
  }

  const toggle = (tag: string) => {
    const key = tag.toLowerCase();
    const next = selectedKeys.has(key)
      ? selected.filter((t) => t.toLowerCase() !== key)
      : [...selected, tag];
    onChange(serializeEntitySensitivityTags(next));
  };

  return (
    <div data-testid="sensitivity-tag-picker">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Sensitivity">
        {options.map((tag) => {
          const on = selectedKeys.has(tag.toLowerCase());
          return (
            <button
              key={tag}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={disabled}
              onClick={() => toggle(tag)}
              data-testid={`sensitivity-pill-${tag.toLowerCase().replace(/\s+/g, "-")}`}
              data-active={on ? "true" : "false"}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                on
                  ? cn(sensitivityTagTone(tag), "ring-1 ring-current/20")
                  : "border-gray-200 bg-white text-gray-500 hover:border-gray-300 hover:bg-gray-50"
              )}
            >
              {on && <span aria-hidden="true">✓</span>}
              {tag}
            </button>
          );
        })}
      </div>
      <div className="mt-1.5 flex items-center gap-2 text-[11px] text-gray-400">
        {selected.length === 0 ? (
          <span data-testid="sensitivity-none">None — no sensitivity tags</span>
        ) : (
          !disabled && (
            <button
              type="button"
              onClick={() => onChange("")}
              data-testid="sensitivity-clear"
              className="text-gray-400 underline-offset-2 hover:text-gray-600 hover:underline"
            >
              Clear
            </button>
          )
        )}
      </div>
    </div>
  );
}
