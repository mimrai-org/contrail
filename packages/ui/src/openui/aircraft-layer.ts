/**
 * The three.js custom layer that draws the Aircraft Marker as a real mesh.
 *
 * This is the **only** file in the repo that imports three, and it is only ever
 * reached through a dynamic `import()` taken when cinematic mode engages
 * (ADR-0010). The default Trajectory view is a flat 2D map, and it must not pay
 * for a renderer it never runs.
 *
 * ## The transform
 *
 * Mapbox hands `render(gl, matrix)` the projection matrix for *Mercator* space:
 * +x east, +y **south**, +z up, with one unit spanning the world. The geometry
 * in `aircraft-geometry.ts` is authored in metres as +x starboard, +y north,
 * +z up. So the model matrix is
 *
 *     T(mercator position) · S(s, -s, s) · Rz(-bearing) · Rx(flightPath) · Ry(bank)
 *
 * where `s` is metres-per-mercator-unit at this latitude. The `-s` on y is the
 * north/south flip, and it is also why no extra axis-swap rotation is needed:
 * unlike the Mapbox GLTF examples, which rotate by 90° to fix a Y-up model, a
 * Z-up model drops straight in.
 *
 * Yaw is `-bearing` because a bearing runs clockwise from north while a
 * rotation about +Z runs counter-clockwise from +X; the y-flip then puts it
 * back. Pitch and roll are applied in the body frame *before* yaw (Z-X-Y), so a
 * banked climb composes the way an aircraft actually flies.
 *
 * ## Depth
 *
 * The layer draws depth-tested against Mapbox's own buffer, so an aircraft
 * behind a ridge or a tower is occluded (ADR-0010). Without that the true-scale
 * terrain and true-height buildings buy nothing.
 */

import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  Camera,
  DirectionalLight,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Scene,
  Vector3,
  WebGLRenderer,
} from "three";

import { aircraftMesh } from "@repo/ui/openui/aircraft-geometry";
import type { AircraftAttitude } from "@repo/ui/openui/aircraft-attitude";
import type { KinematicClass } from "@repo/ui/openui/kinematic-class";

const TO_RAD = Math.PI / 180;

/** Where the aircraft is and how it is oriented, this frame. */
export interface AircraftPose {
  lon: number;
  lat: number;
  /** Metres above sea level — the same datum the elevated ribbon uses. */
  alt: number;
  attitude: AircraftAttitude;
}

/**
 * The Mercator conversion, injected rather than imported.
 *
 * `MercatorCoordinate` lives in `mapbox-gl`, and taking it as an argument keeps
 * this module's only hard dependency the one it cannot avoid (three). The
 * caller already imports it for the chase camera.
 */
export interface MercatorProjector {
  (lngLat: [number, number], altitude: number): {
    x: number;
    y: number;
    z: number;
    meterInMercatorCoordinateUnits(): number;
  };
}

/**
 * The minimum a Mapbox custom layer must expose. Declared structurally so this
 * file needs no `mapbox-gl` types — `CustomLayerInterface` is satisfied by
 * shape, and the component adds it with `map.addLayer`.
 */
export interface CustomLayerLike {
  id: string;
  type: "custom";
  renderingMode: "3d";
  onAdd(map: unknown, gl: WebGLRenderingContext | WebGL2RenderingContext): void;
  onRemove(): void;
  render(gl: WebGLRenderingContext | WebGL2RenderingContext, matrix: number[]): void;
}

export interface AircraftLayerHandle {
  /** Hand this to `map.addLayer`. */
  layer: CustomLayerLike;
  /** Swap the mesh. Called once per track, never per frame — see ADR-0010. */
  setKinematicClass(kinematicClass: KinematicClass): void;
  /** Move the aircraft. Called every frame the marker moves. */
  setPose(pose: AircraftPose | null): void;
  /**
   * Resolves the first time the layer has actually *completed* a frame.
   *
   * The sprite fallback is retired on this and nothing earlier. A resolved
   * dynamic import is not evidence of rendering: a lost context or a failed
   * shader link resolves the import perfectly well and still draws nothing,
   * which during replay is indistinguishable from playback being broken. This
   * is `addPlaneImage`'s "on fact rather than on hope" contract, one layer up.
   */
  firstRender: Promise<void>;
}

export const AIRCRAFT_LAYER_ID = "contrail-aircraft-mesh";

/** Metres of the mesh's own size; used to keep the light rig proportionate. */
function buildGeometry(kinematicClass: KinematicClass): BufferGeometry {
  const { positions, normals } = aircraftMesh(kinematicClass);
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  return geometry;
}

export function createAircraftLayer(
  projector: MercatorProjector,
  initialClass: KinematicClass,
): AircraftLayerHandle {
  const scene = new Scene();
  const camera = new Camera();

  /**
   * Baked lighting, deliberately not matched to the basemap.
   *
   * `dark-v11` has no meaningful light of its own to borrow, and chasing a sun
   * position for a style that does not model one is a rabbit hole. A stable key
   * light is also what keeps the silhouette legible as the aircraft rolls
   * through a banked turn — a light that moved with the camera would flatten
   * exactly the moment the bank exists to show.
   */
  const key = new DirectionalLight(0xffffff, 2.1);
  key.position.set(-0.5, 0.9, 1).normalize();
  const fill = new DirectionalLight(0x9fb6d4, 0.8);
  fill.position.set(0.7, -0.6, 0.35).normalize();
  scene.add(key, fill, new AmbientLight(0x8899aa, 1.1));

  const material = new MeshLambertMaterial({ color: 0xe8eef6 });
  let geometry = buildGeometry(initialClass);
  const mesh = new Mesh(geometry, material);
  // The model matrix is composed by hand into the camera's projection matrix
  // below, so three must not try to help.
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);

  let renderer: WebGLRenderer | null = null;
  let pose: AircraftPose | null = null;
  let resolveFirstRender: (() => void) | null = null;
  const firstRender = new Promise<void>((resolve) => {
    resolveFirstRender = resolve;
  });

  const layer: CustomLayerLike = {
    id: AIRCRAFT_LAYER_ID,
    type: "custom",
    renderingMode: "3d",

    onAdd(_map, gl) {
      renderer = new WebGLRenderer({
        // Share Mapbox's canvas and context so the mesh lands in the same depth
        // buffer as the terrain and the buildings.
        canvas: (gl.canvas as HTMLCanvasElement) ?? undefined,
        context: gl,
        antialias: true,
      });
      renderer.autoClear = false;
    },

    onRemove() {
      geometry.dispose();
      material.dispose();
      // The context belongs to Mapbox — dispose the renderer's own resources,
      // never the context itself, or the whole map goes with it.
      renderer?.dispose();
      renderer = null;
    },

    render(_gl, matrix) {
      if (!renderer || !pose) return;

      const origin = projector([pose.lon, pose.lat], pose.alt);
      const scale = origin.meterInMercatorCoordinateUnits();
      const { bearing, flightPath, bank } = pose.attitude;

      const model = new Matrix4()
        .makeTranslation(origin.x, origin.y, origin.z)
        .scale(new Vector3(scale, -scale, scale))
        .multiply(new Matrix4().makeRotationZ(-bearing * TO_RAD))
        .multiply(new Matrix4().makeRotationX(flightPath * TO_RAD))
        .multiply(new Matrix4().makeRotationY(bank * TO_RAD));

      camera.projectionMatrix = new Matrix4().fromArray(matrix).multiply(model);

      // Mapbox and three each assume they own the GL state machine.
      renderer.resetState();
      renderer.render(scene, camera);

      if (resolveFirstRender) {
        resolveFirstRender();
        resolveFirstRender = null;
      }
    },
  };

  return {
    layer,
    setKinematicClass(kinematicClass) {
      const next = buildGeometry(kinematicClass);
      const previous = geometry;
      geometry = next;
      mesh.geometry = next;
      previous.dispose();
    },
    setPose(next) {
      pose = next;
    },
    firstRender,
  };
}
