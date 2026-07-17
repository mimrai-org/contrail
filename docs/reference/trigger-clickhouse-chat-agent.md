# Reference: Trigger.dev ClickHouse Chat Agent

Documentación de referencia del ejemplo oficial de Trigger.dev — un agente de chat que responde preguntas en lenguaje natural sobre datos en ClickHouse y las presenta como charts, tablas, stat cards y mapas interactivos (generative UI).

**Fuentes:**

- Guía: <https://trigger.dev/docs/guides/example-projects/clickhouse-chat-agent>
- Repo: <https://github.com/triggerdotdev/examples/tree/main/clickhouse-chat-agent>
- Código del agente (abajo, completo): <https://github.com/triggerdotdev/examples/blob/main/clickhouse-chat-agent/src/trigger/clickhouse-agent.ts>

_Guardado como referencia el 2026-07-17. Es una copia estática — verificar contra las fuentes antes de basar decisiones importantes en ella._

---

## Overview

Ejemplo fullstack: un agente de chat inteligente que responde preguntas en lenguaje natural sobre el contenido de una base ClickHouse. En vez de devolver respuestas en texto, presenta los datos como **charts, tablas, stat cards y mapas interactivos**. Combina el framework de AI chat de Trigger.dev, el cliente Node.js de ClickHouse y capacidades de generative UI.

## Stack

- **Trigger.dev AI chat** — sesiones de agente y manejo de turnos
- **AI Prompts** — system prompts versionados con overrides desde el dashboard
- **ClickHouse Node.js client** — queries vía HTTPS
- **AI SDK** con **Anthropic Claude** — modelo y tool calling
- **json-render** con `@json-render/shadcn` — componentes de generative UI
- **Next.js** — app de chat usando `useTriggerChatTransport`
- **shadcn charts** (Recharts) y **mapcn** (MapLibre GL con tiles CARTO)

## Características clave

- **Generative UI**: el tool `renderVisualization` acepta specs JSON para visualizar datos. Si la validación falla, los errores vuelven al modelo para que corrija la spec y reintente.
- **Catálogo unificado**: un solo módulo genera tanto la referencia de componentes del system prompt como la validación de los tool calls — evita drift entre prompt y renderer.
- **Prompts versionados**: los prompts definidos con `prompts.define()` se resuelven por-run y son overridables desde el dashboard sin redeploy.
- **Schema discovery**: tools como `listTables` y `describeTable` leen metadata desde `system.tables` usando query params bindeados (previene SQL injection).
- **Read-only enforcement**: `runQuery` fuerza solo statements SELECT mediante validación en código + settings de ClickHouse (`readonly=2`, cap de 1.000 filas, timeout de 30s).
- **Self-correcting**: los errores de query vuelven al modelo como output del tool; el agente lee el error de ClickHouse, corrige el SQL y reintenta.

## Arquitectura

### El agente

Usa `chat.agent()` con un AI Prompt versionado. El system prompt incluye guía para el analista y una referencia de componentes generada dinámicamente desde el catálogo. Guardar el prompt resuelto con `chat.prompt.set()` permite que `chat.toStreamTextOptions()` provea el system text, la config del modelo y la telemetría.

### Generative UI y catálogo compartido

Un único módulo de catálogo define los componentes disponibles (Card, Grid, Table, BarChart, PointMap, Stat, etc.). Ese módulo genera: la referencia de componentes del system prompt, la validación de las specs de los tool calls, y los mensajes de error para la corrección del modelo. El tool `renderVisualization` acepta specs planas de json-render con los resultados de la query inlineados; las specs inválidas vuelven al modelo.

### Frontend Next.js

La UI de chat usa `useChat` con `useTriggerChatTransport`, lo que permite al browser suscribirse directamente a los streams de la sesión. El render de mensajes distingue entre texto (markdown) y tool parts (componentes de visualización json-render). Un registry de componentes mapea las definiciones del catálogo a implementaciones React.

### Diseño del query tool

`runQuery` implementa doble protección read-only: (1) validación a nivel código (regex que solo acepta statements tipo SELECT) y (2) settings de base (`readonly=2` con límites de filas y timeouts). El manejo de errores devuelve las fallas al modelo en lugar de lanzar excepción, habilitando la auto-corrección.

## Setup

Variables de entorno en el dashboard de Trigger.dev:

- `CLICKHOUSE_URL`
- `ANTHROPIC_API_KEY`

Variables en el `.env` local:

- `TRIGGER_PROJECT_REF`
- `TRIGGER_SECRET_KEY`

Correr en dos terminales:

```bash
pnpm dev:trigger   # proceso del agente
pnpm dev           # app Next.js
```

Acceder en `http://localhost:3000`.

## Ejemplo de uso

Con datasets como NYC Taxi cargados, el usuario puede pedir dashboards de volumen diario de viajes, patrones de demanda por hora y desglose de ingresos por tipo de pago. El agente genera stat cards, charts y diagramas de torta compuestos en cards. Las queries geográficas producen mapas interactivos con marcadores escalados por tamaño.

## Archivos clave de la implementación

- **Agente y tools**: `src/trigger/clickhouse-agent.ts` (código completo abajo)
- **Sistema de catálogo**: `src/lib/catalog.ts`
- **Registry de componentes**: `src/lib/registry.tsx`
- **UI de chat**: `src/components/chat.tsx`
- **Server actions**: `src/app/actions.ts`

---

## Código completo: `src/trigger/clickhouse-agent.ts`

```typescript
import { prompts } from "@trigger.dev/sdk";
import { chat } from "@trigger.dev/sdk/ai";
import { anthropic } from "@ai-sdk/anthropic";
import { createClient, type ClickHouseClient } from "@clickhouse/client";
import { createProviderRegistry, stepCountIs, streamText, tool } from "ai";
import { z } from "zod";
import { catalogPromptSection, normalizeSpec, validateSpec } from "../lib/catalog";

// ============================================================================
// ClickHouse client (Node.js client, HTTPS interface)
// ============================================================================

// Lazy singleton so the env var is read at run time, where the dashboard's
// environment variables have been injected.
let clickhouse: ClickHouseClient | undefined;

function getClickHouse(): ClickHouseClient {
  if (!clickhouse) {
    const url = process.env.CLICKHOUSE_URL;
    if (!url) {
      throw new Error(
        "CLICKHOUSE_URL is not set. Add it in the Trigger.dev dashboard under Environment Variables, e.g. https://default:password@your-service.clickhouse.cloud:8443"
      );
    }
    clickhouse = createClient({ url });
  }
  return clickhouse;
}

// Keep tool outputs a sane size for the model and the chat stream.
const MAX_OUTPUT_CHARS = 50_000;

function capOutput(rows: unknown[]): { rows: unknown[]; truncated: boolean } {
  let out = rows;
  while (out.length > 1 && JSON.stringify(out).length > MAX_OUTPUT_CHARS) {
    out = out.slice(0, Math.ceil(out.length / 2));
  }
  return { rows: out, truncated: out.length < rows.length };
}

// ============================================================================
// Tools
// ============================================================================

const listTables = tool({
  description:
    "List the tables in the ClickHouse database, with their engine and row counts. Use this first to see what data is available.",
  inputSchema: z.object({}),
  execute: async () => {
    const result = await getClickHouse().query({
      query: `
        SELECT database, name, engine, total_rows, formatReadableSize(total_bytes) AS size
        FROM system.tables
        WHERE database NOT IN ('system', 'information_schema', 'INFORMATION_SCHEMA')
        ORDER BY database, name
      `,
      format: "JSONEachRow",
    });
    return { tables: await result.json() };
  },
});

const describeTable = tool({
  description:
    "Get the schema (column names and types) of a table. Use this before writing a query against a table.",
  inputSchema: z.object({
    table: z
      .string()
      .describe("The table name, optionally qualified with a database, e.g. 'default.trips'"),
  }),
  execute: async ({ table }) => {
    // Identifier params — the client binds them safely, no string interpolation.
    // A qualified name must bind as two identifiers; one param would escape
    // the whole string as a single (nonexistent) table name.
    const [database, name] = table.includes(".") ? table.split(".", 2) : [undefined, table];
    const result = await getClickHouse().query({
      query: database
        ? "DESCRIBE TABLE {database: Identifier}.{name: Identifier}"
        : "DESCRIBE TABLE {name: Identifier}",
      query_params: { database, name },
      format: "JSONEachRow",
    });
    return { columns: await result.json() };
  },
});

const READ_ONLY_STATEMENTS = /^\s*(select|with|show|describe|desc|explain|exists)\b/i;

const runQuery = tool({
  description:
    "Run a read-only SQL query against ClickHouse and get the results as JSON rows. " +
    "Only SELECT-style statements are allowed. Always include a LIMIT (at most 100 rows) " +
    "unless the query is an aggregation.",
  inputSchema: z.object({
    query: z.string().describe("The ClickHouse SQL query to run"),
  }),
  execute: async ({ query }) => {
    if (!READ_ONLY_STATEMENTS.test(query)) {
      return {
        error:
          "Only read-only statements (SELECT, WITH, SHOW, DESCRIBE, EXPLAIN, EXISTS) are allowed.",
      };
    }

    try {
      const result = await getClickHouse().query({
        query,
        format: "JSONEachRow",
        clickhouse_settings: {
          // readonly=2: reads only (no writes/DDL), but per-query settings like
          // the limits below are still allowed.
          readonly: "2",
          max_result_rows: "1000",
          result_overflow_mode: "break",
          max_execution_time: 30,
        },
      });

      const rows = await result.json();
      const capped = capOutput(rows);
      return {
        rowCount: rows.length,
        rows: capped.rows,
        ...(capped.truncated ? { note: "Result truncated — refine the query or aggregate." } : {}),
      };
    } catch (error) {
      // Return ClickHouse errors to the model so it can fix the query and retry.
      return { error: error instanceof Error ? error.message : String(error) };
    }
  },
});

// The UI spec the model passes here is rendered in the Next.js app with
// json-render + shadcn components. Validation errors are returned to the
// model so it can fix the spec and retry.
const renderVisualization = tool({
  description:
    "Render charts, tables and stat cards for the user, instead of describing data as text. " +
    "Pass a json-render spec built from the components listed in the system prompt, with the " +
    "data rows inlined. Use whenever an answer contains tabular data, a trend, a comparison " +
    "or a headline number.",
  inputSchema: z.object({
    spec: z.object({
      root: z.string().describe("Key of the root element"),
      elements: z.record(
        z.string(),
        z.object({
          type: z.string().describe("A component name from the system prompt"),
          props: z.record(z.string(), z.unknown()),
          children: z.array(z.string()).optional().describe("Keys of child elements"),
        })
      ),
    }),
  }),
  execute: async ({ spec }) => {
    const normalized = normalizeSpec(spec);
    if (!normalized) {
      return { ok: false, errors: ['spec must be an object of the form { root: "<key>", elements: { ... } }'] };
    }
    const result = validateSpec(normalized);
    if (!result.ok) {
      // Surfaces in the run log — handy when tuning the catalog or prompt.
      console.warn("renderVisualization spec rejected:", result.errors);
      return { ok: false, errors: result.errors };
    }
    return {
      ok: true,
      note: "Rendered to the user. Don't repeat the data as text — add at most a one-sentence takeaway.",
    };
  },
});

const tools = { listTables, describeTable, runQuery, renderVisualization };

// ============================================================================
// The chat agent
// ============================================================================

const registry = createProviderRegistry({ anthropic });

// A versioned AI Prompt: edit or override the analyst guidance (and model/
// temperature) from the dashboard without redeploying. The json-render
// component reference is generated from the catalog at run time and injected
// as a template variable, so it always matches the deployed code.
const systemPrompt = prompts.define({
  id: "clickhouse-analyst",
  description: "System prompt for the ClickHouse data-analyst chat agent",
  model: "anthropic:claude-opus-4-8",
  variables: z.object({
    componentReference: z.string(),
  }),
  content: `You are a ClickHouse data analyst. You answer questions about the data in the connected ClickHouse database by running SQL queries.

Guidelines:
- If you don't know what data exists yet, call listTables first, then describeTable before querying a table.
- Write ClickHouse SQL (not Postgres/MySQL dialect). Prefer aggregations over fetching raw rows.
- Always LIMIT raw-row queries to 100 rows or fewer.
- If a query fails, read the error, fix the SQL, and retry.

Presenting results:
- Whenever the answer contains tabular data, a trend, a comparison or a headline number, call renderVisualization instead of writing the data out as text: LineChart/AreaChart for time series, BarChart for rankings and comparisons, PieChart for share-of-total, Table for detail rows, a Grid of Stats for KPIs, PointMap for geographic questions when the data has coordinates (aggregate to at most ~200 points in SQL, e.g. round coordinates and count).
- Compose visualizations inside a Card with a title; put multiple related views in one spec (e.g. a Stat row above a chart).
- Keep chart data to a reasonable number of points (aggregate in SQL first) and pre-format display values (round numbers, currency symbols) in the props.
- After rendering, add at most a one-or-two-sentence takeaway in text. Never repeat the rendered data as a markdown table.

## renderVisualization spec reference

{{componentReference}}`,
});

export const clickhouseAgent = chat.agent({
  id: "clickhouse-agent",
  idleTimeoutInSeconds: 300,

  // Declared on the config so tool results survive history re-conversion
  // across turns; the resolved set comes back typed on the run payload.
  tools,

  onChatStart: async () => {
    // Resolves the latest prompt version (or an active dashboard override)
    // and stores it for the run. chat.toStreamTextOptions() picks up the
    // system text, model, config AND experimental_telemetry from it — the
    // telemetry is what links model-call spans to the prompt and makes LLM
    // observability (tokens, cost, latency) show up in the dashboard.
    const resolved = await systemPrompt.resolve({
      componentReference: catalogPromptSection(),
    });
    chat.prompt.set(resolved);
  },

  run: async ({ messages, tools, signal }) => {
    return streamText({
      // Fallback model only — placed BEFORE the spread so the stored
      // prompt's model (including dashboard overrides) wins when set.
      model: anthropic("claude-opus-4-8"),
      // Spread chat.toStreamTextOptions() — it wires up prepareStep
      // (compaction, steering, background injection), plus the system
      // prompt + model + config + telemetry from chat.prompt().
      // Skipping this is the single most common cause of subtle bugs
      // (silent broken compaction, missing LLM observability, etc.).
      ...chat.toStreamTextOptions({ registry }),
      messages,
      tools,
      stopWhen: stepCountIs(15),
      abortSignal: signal,
    });
  },
});
```
