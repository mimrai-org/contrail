import { describe, expect, test } from "bun:test";

import spec from "@repo/ui/openui-spec";

import { componentReference } from "../src/prompt";

describe("componentReference", () => {
  test("does not license the model to invent data", () => {
    // @openuidev/lang-core ships this rule hardcoded. If an upgrade renames or
    // removes it, componentReference() throws and this test reports it — the
    // failure mode we want is a red build, not a quietly hallucinating analyst.
    expect(componentReference()).not.toContain("realistic/plausible");
  });

  test("states the no-invented-data rule explicitly", () => {
    expect(componentReference()).toContain("Never invent data");
  });

  test("does not demand the entire response be openui-lang", () => {
    // The stock preamble contradicts inline mode; we replace it.
    expect(componentReference()).not.toContain("ENTIRE response must be");
  });

  test("documents every component in the library", () => {
    // Read the names from the spec rather than hardcoding them, so adding a
    // component to @repo/ui cannot silently leave it undocumented here.
    const prompt = componentReference();
    const names = Object.keys(
      (spec as { components: Record<string, unknown> }).components,
    );
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(prompt).toContain(name);
    }
  });

  test("tells the model rows are fetched, not typed", () => {
    expect(componentReference()).toContain("fetch the rows themselves");
  });
});
