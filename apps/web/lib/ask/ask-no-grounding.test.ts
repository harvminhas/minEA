import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { aiFallbackNote } from "../../components/mvp/AskScreen.tsx";

const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

describe("Ask without grounding checks", () => {
  it("shows the AI disclaimer under AI answer cards", () => {
    const screen = src("components/mvp/AskScreen.tsx");
    assert.match(screen, /AI-generated from your workspace data\. Double-check anything important\./);
    assert.match(screen, /answer\.fromAi && !thinking/);
    assert.match(screen, /fromAi=\{Boolean\(answer\.fromAi\) && !fallbackLean\}/);
    assert.match(src("lib/ask/deterministic.ts"), /fromAi: true,/);
  });
  it("uses plain fallback copy", () => {
    assert.equal(aiFallbackNote("not_json", false)?.title, "Couldn't get an AI answer.");
    assert.doesNotMatch(src("components/mvp/AskScreen.tsx"), /didn't pass the check/);
  });
});
