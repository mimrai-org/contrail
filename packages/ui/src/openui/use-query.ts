"use client";

import { useEffect, useState } from "react";

export interface QueryState<T> {
  rows: T[] | null;
  error: string | null;
  loading: boolean;
  /**
   * A truthful explanation of an empty-but-successful result — e.g. an
   * absolute interval that falls outside recorded coverage. Distinct from
   * `error`: the query ran, there was simply nothing there.
   */
  notice: string | null;
}

/**
 * Fetches the render payload for an OpenUI component.
 *
 * The agent never emits rows — it emits the *parameters* of a query (bbox,
 * time window, limit). The component resolves those parameters against the
 * app's read API here, on the client. That is what keeps a 5,000-plane
 * Livemap from having to be typed out token by token by the model.
 *
 * `params` is serialised into the key, so a component re-fetches when the
 * agent emits a new set of parameters and not otherwise.
 */
export function useQuery<T>(
  path: string,
  params: Record<string, unknown>,
): QueryState<T> {
  const key = JSON.stringify(params);
  const [state, setState] = useState<QueryState<T>>({
    rows: null,
    error: null,
    loading: true,
    notice: null,
  });

  useEffect(() => {
    const controller = new AbortController();
    setState({ rows: null, error: null, loading: true, notice: null });

    fetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: key,
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(await res.text());
        return (await res.json()) as { rows: T[]; notice?: string | null };
      })
      .then((body) =>
        setState({
          rows: body.rows,
          error: null,
          loading: false,
          notice: body.notice ?? null,
        }),
      )
      .catch((error: unknown) => {
        // An aborted fetch is a re-render, not a failure — leave the state alone
        // so the component keeps showing the previous rows until the new ones land.
        if (controller.signal.aborted) return;
        setState({
          rows: null,
          error: error instanceof Error ? error.message : String(error),
          loading: false,
          notice: null,
        });
      });

    return () => controller.abort();
  }, [path, key]);

  return state;
}
