# Dimensión temporal por tablas derivadas y replay interpolado (FlightSwarm)

La época COVID es el activo narrativo del dataset histórico (2019-01→2021-06:
red intacta, colapso de marzo 2020, recuperación parcial), pero `flights` (66M
filas, estática tras el seed) la tiene aplanada y escanearla en request-time
cuesta ~7 s. Decidimos: materializar la dimensión temporal en cuatro tablas
derivadas reconstruidas tras cada seed con el mismo patrón staging +
`EXCHANGE TABLES` que ya usaba `route_stats` (STD-04) — `route_stats_monthly`
(ruta × mes), `flight_counts_daily` (día), `airline_stats_monthly` (prefijo de
callsign × mes) y `flight_tracks` (copia slim ordenada por día: offsets
t0/t1 + coordenadas Float32). Con `flight_tracks`, leer un día completo pasa de
~7 s a ~0,1–1,2 s.

Para el replay visual (FlightSwarm, estilo EUROCONTROL): el dataset no tiene
posiciones en ruta, así que cada vuelo se **interpola origen→destino** entre
firstseen y lastseen. La honestidad va en tres capas: el caption lo declara, el
prompt prohíbe presentarlo como tracks de radar, y lo real (qué vuelos, cuándo,
entre qué aeropuertos, cuántos en el aire) sale tal cual de ClickHouse. El
render es un canvas 2D propio sobre react-map-gl: typed arrays, un solo
requestAnimationFrame para ambos paneles, camino rápido (mercator estático:
endpoints proyectados una vez, lerp en píxeles) y camino directo (globo o
gesto: se proyectan por frame solo los vuelos activos, ~10% del día, con
culling del hemisferio oculto).

## Considered Options

- **Vistas materializadas incrementales**: sin valor aquí — `flights` es
  estática tras el seed; una MV solo amortiza con inserciones continuas (las
  MVs viven en el lado live: `states_latest`, `traffic_density`). Descartado.
- **Escaneo directo de `flights` + caché HTTP**: el primer hit sigue costando
  ~7 s, inaceptable en una demo en vivo; la caché no arregla el caso frío.
  Descartado.
- **deck.gl (ScatterplotLayer/TripsLayer)**: resuelve el render del enjambre,
  pero añade un segundo sistema de render sobre react-map-gl y una dependencia
  pesada en plena ventana; el canvas propio son ~200 líneas con control total
  del look (blending aditivo, estelas). Descartado.
- **GeoJSON `setData` por frame**: re-tiling y GC de decenas de miles de
  features a 60 fps no llega. Descartado.
- **Usar trayectorias reales**: `states` solo existe desde que corre la
  Ingestion live (ADR-0004); el histórico no trae posiciones en ruta.
  Imposible, de ahí la interpolación rotulada.
- **CustomLayerInterface WebGL dentro del mapa**: candidato futuro si el
  camino directo (globo: ~9K proyecciones/frame/panel en horas pico) se queda
  corto en hardware modesto. En el radar, no en la ruta crítica.
