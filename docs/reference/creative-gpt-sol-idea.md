The idea has enormous visual potential, but there is a significant risk: Trigger.dev already publishes an official example of a “ClickHouse chat agent” that responds with charts, tables and maps using Generative UI. If you do essentially that with OpenSky, you will technically comply, but it will be hard to differentiate. [Trigger.dev explicitly presents it this way](https://trigger.dev/docs/llms.txt).

To win, I would turn the concept into something more specific:

# SkyLens — AI Airspace Investigator

It would not be “a chatbot for querying Flights,” but an investigator agent capable of detecting, explaining and reconstructing unusual behavior in the airspace.

The key difference:

> The agent does not just answer questions: it builds an interactive investigation that the user can explore, manipulate and continue.

## The winning experience

The user starts with something broad:

> “Show me unusual flight behavior over Florida yesterday.”

Instead of returning text and a generic map, SkyLens creates a composite workspace:

- Map with anomalous routes highlighted.
- Replayable timeline.
- Cards with the detected incidents.
- Anomaly ranking.
- Comparison against normal behavior.
- Brief explanation from the agent.
- Evidence and metrics used.
- Contextual actions: `Replay`, `Compare`, `Investigate`, `Watch area`.

The user selects an aircraft directly on the map and asks:

> “Why is this one unusual?”

The visual selection automatically becomes agent context. There is no need to type the callsign or describe the area again.

This bidirectional flow would be one of the strongest differentiators:

```mermaid
flowchart TD
    A["Question or visual selection"] --> B["Agent plans investigation"]
    B --> C["ClickHouse runs analysis"]
    C --> D["Generative UI"]
    D --> E["User explores map or timeline"]
    E --> B
```

## The demo's “wow moment”

I would prepare this script:

1. They ask: “What was the strangest flight over Florida yesterday?”

2. The agent shows an overall heatmap and zooms in automatically.

3. A highlighted route appears with an anomaly score.

4. `Replay` is pressed.

5. The aircraft moves across the map and the timeline marks:

   - Abnormal descent.
   - Sudden change of direction.
   - Holding pattern.
   - Temporary signal loss.
   - Deviation relative to similar Flights.

6. The agent explains:

   > “This flight ranked in the top 0.4% for route deviation among comparable aircraft in this region.”

7. `Compare with normal traffic` is pressed.

8. The map overlays:

   - The analyzed route.
   - The typical corridor.
   - Historical density.
   - The point where the deviation began.

That tells a story. It does not look like a dashboard with chat added on.

## Visual modes

The agent should be able to select and combine Components from a controlled catalog:

| Component           | Purpose                                    |
| ------------------- | ------------------------------------------ |
| Live/replay map     | Replay movements                           |
| H3 heatmap          | Show geographic density                    |
| Route overlay       | Compare actual vs. usual trajectory        |
| Altitude profile    | Altitude over time                         |
| Timeline            | Navigate through time                      |
| Anomaly cards       | Prioritize interesting events              |
| Comparison panel    | Compare aircraft, zones or periods         |
| KPI strip           | Summary of scale and severity              |
| Evidence table      | Show the data backing the conclusion       |
| Investigation graph | Relate aircraft, region, event and pattern |

What matters is that the agent decides which interface it needs. It should not always show every widget.

## Interesting investigations

Beyond normal queries, I would prepare specialized Tools:

### 1. Route anomaly detection

Detect:

- Sharp turns.
- Deviations from usual corridors.
- Atypical altitude changes.
- Abnormal speed.
- Holding patterns.
- Possible returns to the airport.
- Fragmented trajectories.
- Signal disappearances and reappearances.

### 2. Region intelligence

The user draws a polygon on the map:

> “What normally happens inside this area?”

The agent generates:

- Traffic by hour.
- Frequent altitudes.
- Main trajectories.
- Aircraft types.
- Atypical days.
- Comparison with another zone.

### 3. Natural-language comparison

> “Compare traffic around Tampa and Miami during the same hours.”

The response should produce two synchronized maps and comparative charts, not several paragraphs.

### 4. Search by visual behavior

> “Find other flights that behaved like this one.”

ClickHouse searches for trajectories with similar patterns and overlays them on the map.

### 5. Airspace time machine

A video-style control:

- Play/pause.
- Speed `1×`, `10×`, `60×`.
- Temporal scrubbing.
- Events marked on the timeline.
- Camera following an aircraft.
- Surrounding traffic entering and leaving.

This is probably the most visually memorable feature.

## How to truly showcase ClickHouse

Do not hide ClickHouse behind the agent. Make it visible why it is essential:

- Thousands or millions of positions analyzed.
- Geospatial queries by Bounding Box or polygon.
- H3 aggregations for the heatmaps.
- Window functions for acceleration, heading and altitude changes.
- Materialized views for different map resolutions.
- Comparison against historical baselines.
- Progressive queries: immediate approximate result and later refinement.

A small indicator in the UI can show:

> 38.2M positions scanned · 184 ms · ClickHouse

That turns speed into part of the experience.

## Trigger.dev's real role

Trigger.dev should not be limited to running a SQL query. Use it for the durable investigation:

1. The agent interprets the intent.
2. It defines an investigation plan.
3. It runs queries in parallel.
4. It computes patterns or anomalies.
5. It evaluates whether it needs to dig deeper.
6. It generates the UI specification.
7. It streams each result as it becomes available.

Trigger.dev offers durable tasks, retries, queues, observability and streaming, so you can show an investigation that continues even if the page is refreshed. [Agent documentation](https://trigger.dev/docs/guides/ai-agents/overview), [patterns with the OpenAI Agents SDK](https://trigger.dev/docs/guides/example-projects/openai-agents-sdk-typescript-playground).

The UI could show the progress:

- Understanding mission
- Scanning 38M positions
- Detecting candidate anomalies
- Comparing historical patterns
- Building investigation

This makes it visible that there is an agent at work, not a single LLM call.

## Conceptual architecture

```mermaid
flowchart TD
    A["OpenSky dataset"] --> B["ClickHouse raw positions"]
    B --> C["Materialized geo/time views"]
    D["Map or natural language"] --> E["Trigger.dev agent"]
    E --> F["Safe analytical tools"]
    F --> B
    F --> C
    E --> G["Generative UI specification"]
    G --> H["Mapbox investigation workspace"]
    H --> E
```

I would not allow the model to generate completely free-form SQL and render arbitrary Components. I would give it semantic Tools:

- `searchFlights`
- `aggregateAirspace`
- `detectRouteAnomalies`
- `compareRegions`
- `getFlightTimeline`
- `findSimilarTrajectories`
- `explainAnomaly`

And a UI grammar validated with Zod/JSON Schema.

## Recommended scope for the hackathon

### Must-have

- Mapbox map.
- Durable chat.
- Map selection → agent context.
- H3 heatmap.
- Temporal replay.
- View of a single trajectory.
- One convincing anomaly detector.
- Comparison against a baseline.
- UI generated from a Component catalog.
- Queries and metrics backed by ClickHouse.

### If time allows

- Drawing regions on the map.
- Two synchronized maps.
- Investigation shareable via URL.
- “Find similar flights”.
- A visual final report.
- An audible air-traffic-control-style explanation.

### Avoid initially

- Trying to cover the whole world in real time.
- Actual accident prediction.
- Claiming causes the dataset cannot prove.
- Many specialized agents without a visible utility.
- Depending on the live API during the presentation.

OpenSky offers live and historical data, but it has limits and terms of use; for a robust demo it is best to pre-import a scientific dataset or a historical window into ClickHouse. Additionally, OpenSky clarifies that it does not provide commercial information such as schedules, delays, cancellations or passengers. [OpenSky data](https://opensky-network.org/data), [FAQ and limitations](https://opensky-network.org/about/faq), [terms of use](https://opensky-network.org/about/terms-of-use).

My concrete bet would be:

> SkyLens: an agentic airspace investigation canvas that turns billions of aircraft positions into interactive, evidence-backed stories.

That is considerably more competitive than “chat with flight data”, keeps the scope achievable, and lets ClickHouse, Trigger.dev and the advanced UI be the real protagonists.
