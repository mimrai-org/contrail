La idea tiene muchísimo potencial visual, pero hay un riesgo importante: Trigger.dev ya publica como ejemplo oficial un “ClickHouse chat agent” que responde con charts, tables y maps usando Generative UI. Si hacen esencialmente eso con OpenSky, técnicamente cumplirán, pero será difícil diferenciarse. [Trigger.dev lo presenta explícitamente así](https://trigger.dev/docs/llms.txt).

Para ganar, yo convertiría el concepto en algo más específico:

# SkyLens — AI Airspace Investigator

No sería “un chatbot para consultar vuelos”, sino un agente investigador capaz de detectar, explicar y reconstruir comportamientos inusuales en el espacio aéreo.

La diferencia clave:

> El agente no solamente responde preguntas: construye una investigación interactiva que el usuario puede explorar, manipular y continuar.

## La experiencia ganadora

El usuario comienza con algo amplio:

> “Show me unusual flight behavior over Florida yesterday.”

En vez de devolver texto y un mapa genérico, SkyLens crea un workspace compuesto:

- Mapa con rutas anómalas resaltadas.
- Timeline reproducible.
- Tarjetas con los incidentes detectados.
- Ranking de anomalías.
- Comparación contra el comportamiento normal.
- Explicación breve del agente.
- Evidencia y métricas utilizadas.
- Acciones contextuales: `Replay`, `Compare`, `Investigate`, `Watch area`.

El usuario selecciona una aeronave directamente en el mapa y pregunta:

> “Why is this one unusual?”

La selección visual se convierte automáticamente en contexto del agente. No hay que escribir el callsign ni volver a describir el área.

Este flujo bidireccional sería uno de los diferenciadores más fuertes:

```mermaid
flowchart TD
    A["Pregunta o selección visual"] --> B["Agente planifica investigación"]
    B --> C["ClickHouse ejecuta análisis"]
    C --> D["UI generativa"]
    D --> E["Usuario explora mapa o timeline"]
    E --> B
```

## El “wow moment” de la demo

Yo prepararía este guion:

1. Preguntan: “What was the strangest flight over Florida yesterday?”

2. El agente muestra un heatmap general y hace zoom automáticamente.

3. Aparece una ruta destacada con un score de anomalía.

4. Se pulsa `Replay`.

5. El avión se mueve por el mapa y la timeline marca:

   - Descenso anormal.
   - Cambio brusco de dirección.
   - Holding pattern.
   - Pérdida temporal de señal.
   - Desvío respecto a vuelos similares.

6. El agente explica:

   > “This flight ranked in the top 0.4% for route deviation among comparable aircraft in this region.”

7. Se pulsa `Compare with normal traffic`.

8. El mapa superpone:

   - Ruta analizada.
   - Corredor típico.
   - Densidad histórica.
   - Punto donde comenzó la desviación.

Eso cuenta una historia. No parece un dashboard al que le añadieron chat.

## Modos visuales

El agente debería poder seleccionar y combinar componentes de un catálogo controlado:

| Componente          | Propósito                                    |
| ------------------- | -------------------------------------------- |
| Live/replay map     | Reproducir movimientos                       |
| H3 heatmap          | Mostrar densidad geográfica                  |
| Route overlay       | Comparar trayectoria real vs. habitual       |
| Altitude profile    | Altitud a través del tiempo                  |
| Timeline            | Navegar temporalmente                        |
| Anomaly cards       | Priorizar eventos interesantes               |
| Comparison panel    | Comparar aeronaves, zonas o periodos         |
| KPI strip           | Resumen de escala y severidad                |
| Evidence table      | Mostrar datos que respaldan la conclusión    |
| Investigation graph | Relacionar aeronave, región, evento y patrón |

Lo importante es que el agente decida qué interfaz necesita. No debe mostrar todos los widgets siempre.

## Investigaciones interesantes

Además de consultas normales, prepararía herramientas especializadas:

### 1. Route anomaly detection

Detectar:

- Giros bruscos.
- Desviaciones de corredores habituales.
- Cambios atípicos de altitud.
- Velocidad anormal.
- Holding patterns.
- Posibles retornos al aeropuerto.
- Trayectorias fragmentadas.
- Desapariciones y reapariciones de señal.

### 2. Region intelligence

El usuario dibuja un polígono sobre el mapa:

> “What normally happens inside this area?”

El agente genera:

- Tráfico por hora.
- Altitudes frecuentes.
- Principales trayectorias.
- Tipos de aeronave.
- Días atípicos.
- Comparación con otra zona.

### 3. Natural-language comparison

> “Compare traffic around Tampa and Miami during the same hours.”

La respuesta debe producir dos mapas sincronizados y gráficos comparativos, no varios párrafos.

### 4. Search by visual behavior

> “Find other flights that behaved like this one.”

ClickHouse busca trayectorias con patrones similares y las superpone en el mapa.

### 5. Airspace time machine

Un control tipo video:

- Play/pause.
- Velocidad `1×`, `10×`, `60×`.
- Scrubbing temporal.
- Eventos señalados sobre la timeline.
- Cámara siguiendo una aeronave.
- Tráfico circundante entrando y saliendo.

Esta probablemente sea la funcionalidad más memorable visualmente.

## Cómo demostrar realmente ClickHouse

No escondan ClickHouse detrás del agente. Hagan visible por qué resulta esencial:

- Miles o millones de posiciones analizadas.
- Consultas geoespaciales por bounding box o polígono.
- Agregaciones H3 para los heatmaps.
- Window functions para aceleración, rumbo y cambios de altitud.
- Materialized views para resoluciones de mapa diferentes.
- Comparación contra baselines históricos.
- Consultas progresivas: resultado aproximado inmediato y refinamiento posterior.

Una pequeña indicación en la UI puede mostrar:

> 38.2M positions scanned · 184 ms · ClickHouse

Eso convierte la velocidad en parte de la experiencia.

## Papel real de Trigger.dev

Trigger.dev no debería limitarse a ejecutar una consulta SQL. Úsenlo para la investigación durable:

1. El agente interpreta la intención.
2. Define un plan de investigación.
3. Ejecuta consultas en paralelo.
4. Calcula patrones o anomalías.
5. Evalúa si necesita profundizar.
6. Genera la especificación de UI.
7. Transmite cada resultado a medida que está disponible.

Trigger.dev ofrece tareas durables, retries, queues, observabilidad y streaming, por lo que pueden mostrar una investigación que continúa incluso si se refresca la página. [Documentación de agentes](https://trigger.dev/docs/guides/ai-agents/overview), [patrones con OpenAI Agents SDK](https://trigger.dev/docs/guides/example-projects/openai-agents-sdk-typescript-playground).

En la UI se podría ver el progreso:

- Understanding mission
- Scanning 38M positions
- Detecting candidate anomalies
- Comparing historical patterns
- Building investigation

Esto hace visible que existe un agente trabajando, no una única llamada al LLM.

## Arquitectura conceptual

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

No permitiría al modelo generar SQL completamente libre y renderizar componentes arbitrarios. Le daría herramientas semánticas:

- `searchFlights`
- `aggregateAirspace`
- `detectRouteAnomalies`
- `compareRegions`
- `getFlightTimeline`
- `findSimilarTrajectories`
- `explainAnomaly`

Y una gramática de UI validada con Zod/JSON Schema.

## Alcance recomendado para la hackathon

### Imprescindible

- Mapa Mapbox.
- Chat durable.
- Selección mapa → contexto del agente.
- Heatmap H3.
- Replay temporal.
- Vista de una trayectoria.
- Un detector de anomalías convincente.
- Comparación contra baseline.
- UI generada desde un catálogo de componentes.
- Queries y métricas respaldadas por ClickHouse.

### Si queda tiempo

- Dibujar regiones sobre el mapa.
- Dos mapas sincronizados.
- Investigación compartible mediante URL.
- “Find similar flights”.
- Informe final visual.
- Explicación audible estilo control aéreo.

### Evitar inicialmente

- Intentar cubrir todo el mundo en tiempo real.
- Predicción real de accidentes.
- Afirmar causas que el dataset no puede demostrar.
- Muchos agentes especializados sin una utilidad visible.
- Depender de la API live durante la presentación.

OpenSky ofrece datos live e históricos, pero tiene límites y condiciones de uso; para una demo robusta conviene importar previamente un dataset científico o una ventana histórica en ClickHouse. Además, OpenSky aclara que no proporciona información comercial como horarios, retrasos, cancelaciones o pasajeros. [Datos de OpenSky](https://opensky-network.org/data), [FAQ y limitaciones](https://opensky-network.org/about/faq), [condiciones de uso](https://opensky-network.org/about/terms-of-use).

Mi apuesta concreta sería:

> SkyLens: an agentic airspace investigation canvas that turns billions of aircraft positions into interactive, evidence-backed stories.

Eso es bastante más competitivo que “chat with flight data”, mantiene un alcance realizable y permite que ClickHouse, Trigger.dev y la UI avanzada sean protagonistas reales.
