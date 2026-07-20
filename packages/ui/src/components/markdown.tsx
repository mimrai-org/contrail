"use client"

import * as React from "react"
import { Streamdown } from "streamdown"

import { cn } from "@repo/ui/lib/utils"

/**
 * Streamdown over react-markdown: the agent's prose arrives token by token, so
 * blocks are unterminated for most of their lifetime. Streamdown's `remend`
 * pass closes them while they stream, which is what stops a half-written
 * `**bold` from flashing as literal asterisks before the closing pair lands.
 */
type MarkdownProps = React.ComponentProps<typeof Streamdown>

/**
 * Streamdown ships a link-click confirmation modal, on by default. Contrail's
 * links are few and agent-authored, so the interstitial is friction without a
 * threat to justify it. Sanitisation is a separate default and stays on.
 */
const LINK_SAFETY = { enabled: false } as const

function Markdown({ className, ...props }: MarkdownProps) {
  return (
    <Streamdown
      linkSafety={LINK_SAFETY}
      className={cn("min-w-0", className)}
      {...props}
    />
  )
}

/**
 * ADR-0006 makes the OpenUI library the agent's visual grammar: structured
 * answers are drawn as cards, not typeset as prose. Headings and tables are the
 * two constructs that let a model rebuild a card in markdown instead, so inside
 * a card's own text body they are refused — leaving emphasis, links, code and
 * short lists, which support a visual rather than compete with it.
 *
 * `unwrapDisallowed` keeps the text and drops only the wrapper, so a stray
 * heading degrades to a plain line instead of vanishing mid-answer.
 */
const CARD_DISALLOWED = [
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
]

function CardMarkdown({ className, ...props }: MarkdownProps) {
  return (
    <Markdown
      disallowedElements={CARD_DISALLOWED}
      unwrapDisallowed
      className={className}
      {...props}
    />
  )
}

export { Markdown, CardMarkdown }
