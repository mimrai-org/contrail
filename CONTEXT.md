# Contrail

Agente de chat geoespacial de tráfico aéreo: el usuario pregunta en lenguaje natural y la respuesta es un visual interactivo, no un muro de texto. La API de OpenSky es una foto sin memoria; Contrail es la memoria consultable. Contexto único compartido por todo el monorepo.

## Language

### Datos

**Flight**:
Un vuelo completo observado por la red OpenSky: aeronave, origen, destino y momentos de despegue y aterrizaje. La unidad del histórico profundo (2019-01 a 2021-06).
_Avoid_: trayecto, viaje, vuelo histórico

**State Vector**:
La posición y cinemática de una aeronave en un instante: coordenadas, altitud, velocidad, rumbo. La unidad de trayectorias, replays y radar.
_Avoid_: ping, punto, posición

**Live Poll**:
La captura periódica de los State Vectors actuales sobre la Bounding Box vía la API de OpenSky.
_Avoid_: scraping, sync

**Bounding Box**:
La región geográfica que Contrail captura y recuerda. EEUU continental (CONUS).
_Avoid_: región, área (cuando se refiere a la de captura)

**Ingestión**:
El proceso continuo que convierte la API amnésica de OpenSky en memoria consultable — la "máquina del tiempo".

### Agente

**Artifact**:
La respuesta visual tipada que el agente emite en lugar de texto: un valor discriminado por su tipo que el frontend sabe renderizar.
_Avoid_: componente, widget, chart (genérico)

**Routemap**:
Artifact de arcos origen→destino sobre un mapa; muestra la red de rutas.

**Arc**:
Una ruta agregada entre dos aeropuertos con su volumen de vuelos; el constituyente del Routemap.
_Avoid_: ruta (a secas), línea

**Livemap**:
Artifact de radar en vivo: State Vectors recientes como aeronaves posicionadas y orientadas por rumbo.

**Plane**:
El State Vector más reciente de una aeronave tal como lo presenta el Livemap.
_Avoid_: avión (en el contrato), aircraft

**Tool**:
Capacidad del agente que ejecuta consultas y produce un Artifact. El LLM elige el Tool, el Tool aporta los datos, el renderer dibuja.
_Avoid_: función, comando, action
