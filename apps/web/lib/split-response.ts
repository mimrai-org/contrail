const FENCE = "```";
const LANG_TAGS = ["openui-lang", "openui"];

export interface SplitResponse {
  /** Prose outside the fences, joined. Rendered as chat text. */
  text: string;
  /** openui-lang source from inside the fences, or null when there is none. */
  lang: string | null;
}

/**
 * Separates an inline-mode reply into prose and openui-lang.
 *
 * We cannot hand the raw assistant text to <Renderer>: lang-core's internal
 * fence stripping falls back to "return the input as-is if no fences found",
 * so a prose-only answer would be parsed as though it were openui-lang. Under
 * inlineMode most answers ARE prose-only, so that fallback is the common path,
 * not the edge case. Splitting here means Renderer is only ever mounted when
 * there is genuinely something to render.
 *
 * An unterminated fence is treated as lang through end of input, which is what
 * makes progressive rendering work while the block is still streaming in.
 */
export function splitResponse(input: string): SplitResponse {
  const prose: string[] = [];
  const blocks: string[] = [];

  let i = 0;
  while (i < input.length) {
    const open = input.indexOf(FENCE, i);
    if (open === -1) {
      prose.push(input.slice(i));
      break;
    }

    prose.push(input.slice(i, open));

    // Consume the info string on the opening fence line.
    const infoEnd = input.indexOf("\n", open + FENCE.length);
    const info = input
      .slice(open + FENCE.length, infoEnd === -1 ? undefined : infoEnd)
      .trim();

    // A fence tagged as something else (```json) is prose, not UI.
    const isLang = info === "" || LANG_TAGS.includes(info);

    if (infoEnd === -1) {
      // Opening fence with no newline yet — the block is still streaming.
      break;
    }

    const close = input.indexOf(FENCE, infoEnd + 1);
    const body = input.slice(infoEnd + 1, close === -1 ? undefined : close);

    if (isLang) {
      // Trim per block: the body carries the newline that precedes the closing
      // fence, which would otherwise become a blank line between joined blocks.
      blocks.push(body.trim());
    } else {
      prose.push(`${FENCE}${info}\n${body}${close === -1 ? "" : FENCE}`);
    }

    if (close === -1) break;
    i = close + FENCE.length;
  }

  return {
    text: prose.join("").trim(),
    lang: blocks.length > 0 ? blocks.join("\n").trim() : null,
  };
}
