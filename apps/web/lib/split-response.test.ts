import { describe, expect, test } from "bun:test";

import { splitResponse } from "./split-response";

describe("splitResponse", () => {
  test("prose with no fence yields no lang", () => {
    // The case that matters most: under inlineMode this is the common reply,
    // and lang-core would otherwise try to parse it as openui-lang.
    const r = splitResponse("The dataset covers 2019-01 through 2021-06.");
    expect(r.lang).toBeNull();
    expect(r.text).toBe("The dataset covers 2019-01 through 2021-06.");
  });

  test("extracts a tagged block and keeps the surrounding prose", () => {
    const r = splitResponse(
      'Here is the traffic:\n\n```openui-lang\nroot = Table("t", "top-routes", 10)\n```\n\nBusiest corridor is KLAX.',
    );
    expect(r.lang).toBe('root = Table("t", "top-routes", 10)');
    expect(r.text).toContain("Here is the traffic:");
    expect(r.text).toContain("Busiest corridor is KLAX.");
  });

  test("treats an untagged fence as lang", () => {
    const r = splitResponse("```\nroot = StatStrip([])\n```");
    expect(r.lang).toBe("root = StatStrip([])");
  });

  test("leaves a non-lang fence as prose", () => {
    const r = splitResponse('```json\n{"a":1}\n```');
    expect(r.lang).toBeNull();
    expect(r.text).toContain('{"a":1}');
  });

  test("streams an unterminated block as lang", () => {
    // Mid-stream the closing fence has not arrived; the partial program must
    // still reach the renderer so the UI reveals progressively.
    const r = splitResponse(
      "Building it:\n\n```openui-lang\nroot = Stack([a])\na = TextContent(",
    );
    expect(r.lang).toContain("root = Stack([a])");
    expect(r.text).toBe("Building it:");
  });

  test("joins multiple blocks", () => {
    const r = splitResponse(
      "```openui-lang\nroot = Stack([a])\n```\nmid\n```openui-lang\na = TextContent(\"x\")\n```",
    );
    expect(r.lang).toBe('root = Stack([a])\na = TextContent("x")');
    expect(r.text).toBe("mid");
  });

  test("empty input is inert", () => {
    const r = splitResponse("");
    expect(r).toEqual({ text: "", lang: null });
  });
});
