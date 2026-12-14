import * as THREE from 'three';
import {
  latLngToUnitVector,
  unitVectorToLatLng,
} from '../../../shared/places';
import {
  ATMOSPHERE_FRAGMENT_SHADER,
  ATMOSPHERE_VERTEX_SHADER,
  CLOUDS_FRAGMENT_SHADER,
  CLOUDS_VERTEX_SHADER,
  EARTH_FRAGMENT_SHADER,
  EARTH_VERTEX_SHADER,
} from './earthShaders';
import {
  collectBrowserGlobeCapabilities,
  resolveGlobeQualityProfile,
  type EffectiveQualityTier,
  type GlobeDeviceClass,
  type GlobeQualityProfile,
  type GlobeTextureTier,
  type RegionalPatchPolicy,
  type RenderQualityPreference,
} from './globeQuality';
import { renderQualityEngine } from '../../quality/renderQuality';
import {
  isConstrainedNetwork,
  isRouteTransitioning,
  recordNetworkThroughput,
  subscribeNetworkRecovery,
} from '../../net/loadScheduler';

export interface GlobeCameraPose {
  lat: number;
  lng: number;
  distance: number;
}

export interface GlobeAnchorInput {
  id: string;
  lat: number;
  lng: number;
}

export interface ProjectedAnchor {
  id: string;
  x: number;
  y: number;
  visible: boolean;
  /** 0..1 smooth fade as marker approaches the planetary limb */
  alpha: number;
  /** Depth order hint (higher = closer to camera) */
  facing: number;
}

export interface GlobeEngineDiagnostics {
  tier: GlobeTextureTier;
  effectiveQualityTier: EffectiveQualityTier;
  deviceClass: GlobeDeviceClass;
  regionalPatchPolicy: RegionalPatchPolicy;
  regionalPatchLoaded: boolean;
  loadedDay8kTiles: number;
  loadedRegionalTiles: number;
  maxTextureSize: number;
  dpr: number;
  anisotropy: number;
  shaderDither: boolean;
  estimatedBaseGpuMb: number;
  textureBudgetMb: number;
  rendererInfo: string;
}

export interface EarthGlobeEngineOptions {
  container: HTMLElement;
  initialPose: GlobeCameraPose;
  reducedMotion: boolean;
  qualityPreference?: RenderQualityPreference;
  lightingMode?: 'cinematic' | 'daynight';
  cloudsEnabled?: boolean;
  onCameraChange?: (pose: GlobeCameraPose, isUserInteracting: boolean) => void;
  onProjectAnchors?: (projected: Map<string, ProjectedAnchor>) => void;
  onReady?: (diag: GlobeEngineDiagnostics) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
  onError?: (reason: string) => void;
  onClickBlankSurface?: () => void;
  onDoubleClickSurface?: (lat: number, lng: number) => void;
}

const TEXTURE_CACHE_VERSION = 'v=092e';
const withTexVersion = (url: string): string =>
  url.includes('?') ? `${url}&${TEXTURE_CACHE_VERSION}` : `${url}?${TEXTURE_CACHE_VERSION}`;

// Session-level record of public static Earth textures already warmed into browser HTTP cache
// so returning to `/places` skips the 1K step and streams cached 2K + front 8K/21K tiles immediately.
const warmedEarthUrls = new Set<string>();

// Calibrated max effective zoom distance (1.44): keeps 21K-equivalent East Asia HD patch
// razor-sharp while preventing over-magnification into blurry pixels anywhere on the globe.
const MIN_DISTANCE = 1.44;
const MAX_DISTANCE = 4.25;
const MAX_ABS_LAT = 82;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// East Asia 1:1 native 21K-equivalent patch geographic bounds: lng 95E..145E, lat 10N..50N
const EAST_ASIA_BOUNDS = new THREE.Vector4(
  (95 + 180) / 360,
  (10 + 90) / 180,
  (145 + 180) / 360,
  (50 + 90) / 180,
);

interface SpatialTileSpec {
  key: string;
  atlas: 'day8k' | 'regional';
  row: number;
  col: number;
  /** Index inside tile mask array: day8k 0..7 (row*4+col), regional 0..3 (row*2+col) */
  maskIndex: number;
  url: string;
  dstX: number;
  dstY: number;
  centerDir: THREE.Vector3;
}

function buildDay8kTileSpecs(): SpatialTileSpec[] {
  const out: SpatialTileSpec[] = [];
  for (let row = 0; row < 2; row++) {
    const centerLat = row === 0 ? 35 : -35;
    // row 0 = North (+90..0) -> WebGL dstY = 2048; row 1 = South (0..-90) -> dstY = 0
    const dstY = row === 0 ? 2048 : 0;
    for (let col = 0; col < 4; col++) {
      const centerLng = -135 + col * 90;
      const [vx, vy, vz] = latLngToUnitVector(centerLat, centerLng);
      out.push({
        key: `day8k-r${row}-c${col}`,
        atlas: 'day8k',
        row,
        col,
        maskIndex: row * 4 + col,
        url: withTexVersion(`/textures/earth/tiles/day-8k-r${row}-c${col}.webp`),
        dstX: col * 2048,
        dstY,
        centerDir: new THREE.Vector3(vx, vy, vz).normalize(),
      });
    }
  }
  return out;
}

function buildRegionalEastAsiaTileSpecs(): SpatialTileSpec[] {
  const out: SpatialTileSpec[] = [];
  // East Asia bounds: lng 95..145 (split at 120), lat 10..50 (split at 30)
  for (let row = 0; row < 2; row++) {
    const centerLat = row === 0 ? 40 : 20;
    // row 0 = North (30N..50N) -> WebGL dstY = 1200; row 1 = South (10N..30N) -> dstY = 0
    const dstY = row === 0 ? 1200 : 0;
    for (let col = 0; col < 2; col++) {
      const centerLng = col === 0 ? 107.5 : 132.5;
      const [vx, vy, vz] = latLngToUnitVector(centerLat, centerLng);
      out.push({
        key: `ea-r${row}-c${col}`,
        atlas: 'regional',
        row,
        col,
        maskIndex: row * 2 + col,
        url: withTexVersion(`/textures/earth/tiles/east-asia-r${row}-c${col}.webp`),
        dstX: col * 1500,
        dstY,
        centerDir: new THREE.Vector3(vx, vy, vz).normalize(),
      });
    }
  }
  return out;
}

const DAY_8K_TILES = buildDay8kTileSpecs();
const REGIONAL_EA_TILES = buildRegionalEastAsiaTileSpecs();

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function slerpUnitVectors(
  from: THREE.Vector3,
  to: THREE.Vector3,
  t: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const dot = clamp(from.dot(to), -1, 1);
  if (dot > 0.99995) {
    return out.copy(from).lerp(to, t).normalize();
  }
  if (dot < -0.99995) {
    const ortho = new THREE.Vector3(0, 1, 0).cross(from);
    if (ortho.lengthSq() < 1e-4) ortho.set(1, 0, 0).cross(from);
    ortho.normalize();
    const angle = Math.PI * t;
    return out
      .copy(from)
      .multiplyScalar(Math.cos(angle))
      .addScaledVector(ortho, Math.sin(angle))
      .normalize();
  }
  const omega = Math.acos(dot);
  const sinOmega = Math.sin(omega);
  const w0 = Math.sin((1 - t) * omega) / sinOmega;
  const w1 = Math.sin(t * omega) / sinOmega;
  return out
    .set(
      from.x * w0 + to.x * w1,
      from.y * w0 + to.y * w1,
      from.z * w0 + to.z * w1,
    )
    .normalize();
}

let cachedWebGLAvailable: boolean | null = null;

export function isWebGLAvailable(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (cachedWebGLAvailable === true) return true;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false });
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_lose_context');
    ext?.loseContext();
    canvas.width = 0;
    canvas.height = 0;
    cachedWebGLAvailable = true;
    return true;
  } catch {
    return false;
  }
}

interface FlightState {
  startDir: THREE.Vector3;
  targetDir: THREE.Vector3;
  startDist: number;
  targetDist: number;
  startTime: number;
  durationMs: number;
  arcLift: number;
}

type TextureSlot = 'day' | 'surface' | 'night' | 'clouds';

interface DecodedStrip {
  bitmap: ImageBitmap;
  dstY: number;
}

type DecodedTexturePayload =
  | { kind: 'single'; source: ImageBitmap | HTMLImageElement; isBitmap: boolean }
  | { kind: 'banded'; width: number; height: number; strips: DecodedStrip[] };

type PendingTextureUpload =
  | {
      kind: 'slot';
      gen: number;
      slot: TextureSlot;
      priority: number;
      url: string;
      isColor: boolean;
      clampEdges: boolean;
      payload: DecodedTexturePayload;
      bandDstTex?: THREE.DataTexture;
      bandIndex?: number;
    }
  | {
      kind: 'tile';
      gen: number;
      tile: SpatialTileSpec;
      priority: number;
      payload: DecodedTexturePayload;
    };

function disposeDecodedPayload(payload: DecodedTexturePayload) {
  if (payload.kind === 'single') {
    if (payload.isBitmap && 'close' in payload.source && typeof payload.source.close === 'function') {
      try {
        payload.source.close();
      } catch {
        // Ignore already-closed bitmap
      }
    }
    return;
  }
  for (const s of payload.strips) {
    try {
      s.bitmap.close();
    } catch {
      // Ignore already-closed bitmap
    }
  }
  payload.strips.length = 0;
}

async function decodeTextureOffThread(
  url: string,
  signal: AbortSignal,
  fetchPriority?: 'high' | 'low',
): Promise<DecodedTexturePayload> {
  const startedAt = performance.now();
  const init: RequestInit & { priority?: string } = { signal };
  if (fetchPriority) init.priority = fetchPriority;
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} loading ${url}`);
  }
  const blob = await response.blob();
  recordNetworkThroughput(blob.size, performance.now() - startedAt);
  warmedEarthUrls.add(url);
  if (signal.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  if (typeof createImageBitmap === 'function') {
    try {
      const rawBitmap = await createImageBitmap(blob, {
        imageOrientation: 'none',
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'default',
      });
      if (signal.aborted) {
        rawBitmap.close();
        throw new DOMException('Aborted', 'AbortError');
      }

      if (rawBitmap.width > 4096 && rawBitmap.height >= 2048) {
        const BANDS = 4;
        const width = rawBitmap.width;
        const height = rawBitmap.height;
        const bandH = Math.floor(height / BANDS);
        const strips: DecodedStrip[] = [];
        try {
          for (let i = 0; i < BANDS; i++) {
            const sy = i * bandH;
            const sh = i === BANDS - 1 ? height - sy : bandH;
            const stripBmp = await createImageBitmap(rawBitmap, 0, sy, width, sh, {
              imageOrientation: 'flipY',
              premultiplyAlpha: 'none',
              colorSpaceConversion: 'default',
            });
            if (signal.aborted) {
              stripBmp.close();
              throw new DOMException('Aborted', 'AbortError');
            }
            const dstY = height - (sy + sh);
            strips.push({ bitmap: stripBmp, dstY });
          }
        } catch (err) {
          for (const s of strips) s.bitmap.close();
          rawBitmap.close();
          throw err;
        }
        rawBitmap.close();
        return { kind: 'banded', width, height, strips };
      }

      const flipped = await createImageBitmap(rawBitmap, {
        imageOrientation: 'flipY',
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'default',
      });
      rawBitmap.close();
      if (signal.aborted) {
        flipped.close();
        throw new DOMException('Aborted', 'AbortError');
      }
      return { kind: 'single', source: flipped, isBitmap: true };
    } catch (err) {
      if (signal.aborted) throw err;
    }
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = objectUrl;
    if (typeof img.decode === 'function') {
      await img.decode();
    } else {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error(`Image load failed: ${url}`));
      });
    }
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    return { kind: 'single', source: img, isBitmap: false };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Self-contained Three.js Photorealistic 3D Earth Engine (Phase 09.2-E Spatial Tile LOD).
 *
 * Architecture (CesiumJS-inspired Viewport-First Spatial Streaming):
 * - Wave 0 (~51 KB): `earth-day-1k.webp` (skipped on warm re-entry) paints real continents immediately.
 * - Wave 1 (Parallel bounded concurrency): `day-2k`, `surface-2k`, `clouds-2k`, `night-2k` land together
 *   in ~1-2s so topography, ocean glint, atmospheric clouds, and city lights appear rapidly.
 * - Wave 2 (Viewport-First Spatial Tiles):
 *   - 21K East Asia (`3000x2400` 2x2 tiles, 78–655 KB each) streams FIRST whenever East Asia is visible!
 *   - 8K Global (`8192x4096` 4x2 tiles, 194–623 KB each) streams front-hemisphere tiles FIRST (saving >55%
 *     initial HD bytes and cutting peak decode RAM from 134 MB to 16 MB per tile!), dynamically re-prioritizing
 *     whenever the user rotates or zooms the globe!
 * - Wave 3 (Secondary refinement): `surface-4k`, `clouds-4k`, `night-8k` (promoted earlier in `daynight` mode),
 *   and remaining back-side 8K tiles (on-demand on constrained networks, idle background on fast networks).
 */
export class EarthGlobeEngine {
  private readonly container: HTMLElement;
  private readonly opts: EarthGlobeEngineOptions;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly earthMesh: THREE.Mesh;
  private readonly cloudMesh: THREE.Mesh;
  private readonly atmoMesh: THREE.Mesh;
  private readonly earthMat: THREE.ShaderMaterial;
  private readonly cloudMat: THREE.ShaderMaterial;
  private readonly atmoMat: THREE.ShaderMaterial;
  private readonly dummyTex: THREE.DataTexture;
  private readonly dummyBlack: THREE.DataTexture;
  private readonly slotTextures = new Map<
    TextureSlot,
    { tex: THREE.Texture; bitmap?: ImageBitmap }
  >();
  private readonly slotUrls = new Map<TextureSlot, string>();

  // Spatial Tile Atlases (allocated lazily when first tile for that atlas uploads)
  private dayHdAtlas: THREE.DataTexture | null = null;
  private regionalAtlas: THREE.DataTexture | null = null;
  private readonly day8kTileLoaded = new Array<boolean>(8).fill(false);
  private readonly day8kTileFade = new Array<number>(8).fill(0);
  private readonly regionalTileLoaded = new Array<boolean>(4).fill(false);
  private readonly regionalTileFade = new Array<number>(4).fill(0);
  private readonly pendingDay8kReveals: number[] = [];
  private readonly pendingRegionalReveals: number[] = [];
  private readonly requestedTiles = new Set<string>();
  private readonly inFlightTiles = new Set<string>();
  private wave1CompleteGen = 0;
  private secondaryRefinementGen = 0;

  private qualityPreference: RenderQualityPreference;
  private profile: GlobeQualityProfile;
  private tier: GlobeTextureTier;
  private readonly maxTextureSize: number;
  private readonly rendererInfo: string;

  private loadGeneration = 0;
  private abortController: AbortController | null = null;
  private decodeWorker: Worker | null = null;
  private nextWorkerReqId = 1;
  private readonly workerPending = new Map<
    number,
    { resolve: (p: DecodedTexturePayload) => void; reject: (err: Error) => void }
  >();
  private readonly uploadQueue: PendingTextureUpload[] = [];
  private uploadTimerId: number | null = null;
  private uploadRafId: number | null = null;
  private uploadScheduled = false;
  private settleDprTimerId: number | null = null;

  private width = 1;
  private height = 1;
  private dpr = 1;
  private activeDpr = 1;
  private isInteractiveDpr = false;
  private disposed = false;
  private contextLost = false;
  private hidden = false;
  private dirty = true;
  private rafId: number | null = null;
  private lastFrameMs = 0;

  private camDir = new THREE.Vector3();
  private camDist = 3.25;
  private targetDist = 3.25;
  private velLat = 0;
  private velLng = 0;
  private flight: FlightState | null = null;
  private texReady = 0;
  private surfaceReady = 0;
  private dayLoaded = false;
  private surfaceLoaded = false;
  private texLoadedCount = 0;
  private unsubRecovery: (() => void) | null = null;
  private needsRecoveryRetry = false;
  private regionalLoaded = false;
  private regionalFade = 0;
  private lightingMode: 'cinematic' | 'daynight' = 'cinematic';
  private cloudsEnabled = true;
  private cloudFade = 1;
  private reducedMotion = false;

  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _proj = new THREE.Vector3();
  private readonly _raycaster = new THREE.Raycaster();
  private readonly _ndc = new THREE.Vector2();
  private readonly _up = new THREE.Vector3(0, 1, 0);

  private anchors: GlobeAnchorInput[] = [];
  private readonly projectedMap = new Map<string, ProjectedAnchor>();

  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private isDragging = false;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private pointerMovedDist = 0;
  private lastDragX = 0;
  private lastDragY = 0;
  private lastDragTime = 0;
  private lastPinchDist = 0;
  private resizeObserver: ResizeObserver | null = null;

  constructor(opts: EarthGlobeEngineOptions) {
    this.container = opts.container;
    this.opts = opts;
    this.reducedMotion = opts.reducedMotion;
    this.qualityPreference = opts.qualityPreference ?? renderQualityEngine.getSnapshot().preference;
    this.lightingMode = opts.lightingMode ?? 'cinematic';
    this.cloudsEnabled = opts.cloudsEnabled ?? true;
    this.cloudFade = this.cloudsEnabled ? 1 : 0;

    const preProfile = resolveGlobeQualityProfile(
      collectBrowserGlobeCapabilities(8192),
      this.qualityPreference,
    );

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: preProfile.powerPreference,
      stencil: false,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const canvas = this.renderer.domElement;
    canvas.className = 'places-globe__canvas';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    this.container.appendChild(canvas);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.08, 40);

    const gl = this.renderer.getContext();
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    renderQualityEngine.reportGpuMaxTextureSize(this.maxTextureSize);
    this.profile = resolveGlobeQualityProfile(
      collectBrowserGlobeCapabilities(this.maxTextureSize),
      this.qualityPreference,
    );
    this.tier = this.profile.tier;
    this.dpr = this.profile.dpr;
    this.activeDpr = this.dpr;
    this.renderer.setPixelRatio(this.activeDpr);

    const segW = this.profile.sphereSegments.width;
    const segH = this.profile.sphereSegments.height;
    const earthGeo = new THREE.SphereGeometry(1, segW, segH);

    this.dummyTex = new THREE.DataTexture(new Uint8Array([14, 28, 54, 255]), 1, 1);
    this.dummyTex.needsUpdate = true;
    this.dummyBlack = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.dummyBlack.needsUpdate = true;

    const sunDirUniform = new THREE.Vector3(0.6, 0.35, 0.72).normalize();
    const ambientTintUniform = new THREE.Color(0.32, 0.62, 0.98);
    const surfTexel = new THREE.Vector2(
      this.profile.surfaceTexel.x,
      this.profile.surfaceTexel.y,
    );

    this.earthMat = new THREE.ShaderMaterial({
      vertexShader: EARTH_VERTEX_SHADER,
      fragmentShader: EARTH_FRAGMENT_SHADER,
      uniforms: {
        uDayMap: { value: this.dummyTex },
        uDayHdMap: { value: this.dummyTex },
        uDayTileMask0: { value: new THREE.Vector4(0, 0, 0, 0) },
        uDayTileMask1: { value: new THREE.Vector4(0, 0, 0, 0) },
        uDayHdReady: { value: 0.0 },
        uNightMap: { value: this.dummyBlack },
        uSurfaceMap: { value: this.dummyTex },
        uCloudMap: { value: this.dummyBlack },
        uRegionalMap: { value: this.dummyTex },
        uRegionalBounds: { value: EAST_ASIA_BOUNDS },
        uRegionalTileMask: { value: new THREE.Vector4(0, 0, 0, 0) },
        uRegionalReady: { value: 0.0 },
        uCloudOpacity: { value: 0.0 },
        uCloudOffsetU: { value: 0.0 },
        uSunDir: { value: sunDirUniform },
        uAmbientTint: { value: ambientTintUniform },
        uTexReady: { value: 0.0 },
        uSurfaceReady: { value: 0.0 },
        uNightBoost: { value: 1.75 },
        uSurfTexel: { value: surfTexel },
        uDitherStrength: { value: this.profile.shaderDither ? 1.0 : 0.0 },
        uOpticalRefinement: { value: this.profile.opticalRefinement ? 1.0 : 0.0 },
      },
    });

    this.earthMesh = new THREE.Mesh(earthGeo, this.earthMat);
    this.scene.add(this.earthMesh);

    const cloudGeo = new THREE.SphereGeometry(1.0075, segW, segH);
    this.cloudMat = new THREE.ShaderMaterial({
      vertexShader: CLOUDS_VERTEX_SHADER,
      fragmentShader: CLOUDS_FRAGMENT_SHADER,
      uniforms: {
        uCloudMap: { value: this.dummyBlack },
        uSunDir: { value: sunDirUniform },
        uCloudOpacity: { value: 0.0 },
        uCloudOffsetU: { value: 0.0 },
        uOpticalRefinement: { value: this.profile.opticalRefinement ? 1.0 : 0.0 },
      },
      transparent: true,
      depthWrite: false,
    });
    this.cloudMesh = new THREE.Mesh(cloudGeo, this.cloudMat);
    this.scene.add(this.cloudMesh);

    const atmoGeo = new THREE.SphereGeometry(1.072, 96, 64);
    this.atmoMat = new THREE.ShaderMaterial({
      vertexShader: ATMOSPHERE_VERTEX_SHADER,
      fragmentShader: ATMOSPHERE_FRAGMENT_SHADER,
      uniforms: {
        uSunDir: { value: sunDirUniform },
        uAmbientTint: { value: ambientTintUniform },
        uDitherStrength: { value: this.profile.shaderDither ? 1.0 : 0.0 },
      },
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.atmoMesh = new THREE.Mesh(atmoGeo, this.atmoMat);
    this.scene.add(this.atmoMesh);

    let rendererInfo = 'WebGL';
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        rendererInfo = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || 'WebGL');
      }
    } catch {}
    this.rendererInfo = rendererInfo;

    this.setPoseImmediate(opts.initialPose);
    this.resize();
    this.bindEvents();
    this.unsubRecovery = subscribeNetworkRecovery(() => {
      if (this.disposed || this.contextLost) return;
      if (this.needsRecoveryRetry || !this.dayLoaded || this.texLoadedCount < 3) {
        this.needsRecoveryRetry = false;
        this.startProgressiveTexturePipeline();
      } else {
        this.scheduleVisibleSpatialTiles();
      }
    });
    this.startProgressiveTexturePipeline();

    this.emitDiagnostics();
    this.requestRender();
  }

  private emitDiagnostics() {
    const aniso = Math.min(this.profile.anisotropyCap, this.renderer.capabilities.getMaxAnisotropy());
    const loadedDay8kTiles = this.day8kTileLoaded.filter(Boolean).length;
    const loadedRegionalTiles = this.regionalTileLoaded.filter(Boolean).length;
    const diag: GlobeEngineDiagnostics = {
      tier: this.tier,
      effectiveQualityTier: this.profile.effectiveQualityTier,
      deviceClass: this.profile.deviceClass,
      regionalPatchPolicy: this.profile.regionalPatch.policy,
      regionalPatchLoaded: this.regionalLoaded,
      loadedDay8kTiles,
      loadedRegionalTiles,
      maxTextureSize: this.maxTextureSize,
      dpr: this.dpr,
      anisotropy: aniso,
      shaderDither: this.profile.shaderDither,
      estimatedBaseGpuMb: this.profile.estimatedBaseGpuMb,
      textureBudgetMb: this.profile.textureBudgetMb,
      rendererInfo: this.rendererInfo,
    };
    this.renderer.domElement.dataset.globeTier = this.tier;
    this.renderer.domElement.dataset.globe8kTiles = String(loadedDay8kTiles);
    this.renderer.domElement.dataset.globeRegionalTiles = String(loadedRegionalTiles);
    this.opts.onReady?.(diag);
  }

  private configureTexture(tex: THREE.Texture, isColor: boolean, clampEdges = false) {
    const maxAniso = Math.min(
      this.profile.anisotropyCap,
      this.renderer.capabilities.getMaxAnisotropy(),
    );
    tex.wrapS = clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = maxAniso;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
  }

  private cancelPendingUploads() {
    if (this.uploadTimerId !== null) {
      window.clearTimeout(this.uploadTimerId);
      this.uploadTimerId = null;
    }
    if (this.uploadRafId !== null) {
      cancelAnimationFrame(this.uploadRafId);
      this.uploadRafId = null;
    }
    this.uploadScheduled = false;
    while (this.uploadQueue.length > 0) {
      const item = this.uploadQueue.pop()!;
      disposeDecodedPayload(item.payload);
      if (item.kind === 'slot') {
        item.bandDstTex?.dispose();
      }
    }
  }

  private disposeSpatialAtlases() {
    if (this.dayHdAtlas) {
      this.dayHdAtlas.dispose();
      this.dayHdAtlas = null;
    }
    if (this.regionalAtlas) {
      this.regionalAtlas.dispose();
      this.regionalAtlas = null;
    }
    this.day8kTileLoaded.fill(false);
    this.day8kTileFade.fill(0);
    this.regionalTileLoaded.fill(false);
    this.regionalTileFade.fill(0);
    this.pendingDay8kReveals.length = 0;
    this.pendingRegionalReveals.length = 0;
    this.requestedTiles.clear();
    this.inFlightTiles.clear();
    this.regionalLoaded = false;
    this.regionalFade = 0;
    this.earthMat.uniforms.uDayHdMap.value = this.dummyTex;
    this.earthMat.uniforms.uDayHdReady.value = 0.0;
    (this.earthMat.uniforms.uDayTileMask0.value as THREE.Vector4).set(0, 0, 0, 0);
    (this.earthMat.uniforms.uDayTileMask1.value as THREE.Vector4).set(0, 0, 0, 0);
    this.earthMat.uniforms.uRegionalMap.value = this.dummyTex;
    this.earthMat.uniforms.uRegionalReady.value = 0.0;
    (this.earthMat.uniforms.uRegionalTileMask.value as THREE.Vector4).set(0, 0, 0, 0);
  }

  private disposeUploadedTextures() {
    for (const entry of this.slotTextures.values()) {
      entry.tex.dispose();
      if (entry.bitmap) {
        try {
          entry.bitmap.close();
        } catch {
          // Ignore already-closed bitmap
        }
      }
    }
    this.slotTextures.clear();
    this.slotUrls.clear();
    this.disposeSpatialAtlases();
  }

  private disposeSlotTexture(slot: TextureSlot) {
    const prev = this.slotTextures.get(slot);
    if (!prev) return;
    prev.tex.dispose();
    if (prev.bitmap) {
      try {
        prev.bitmap.close();
      } catch {
        // Ignore already-closed bitmap
      }
    }
    this.slotTextures.delete(slot);
    this.slotUrls.delete(slot);
  }

  private ensureDay8kAtlas(): THREE.DataTexture {
    if (!this.dayHdAtlas) {
      const dst = new THREE.DataTexture(
        null,
        8192,
        4096,
        THREE.RGBAFormat,
        THREE.UnsignedByteType,
      );
      dst.flipY = false;
      dst.generateMipmaps = true;
      dst.mipmapsAutoUpdate = true;
      dst.source.dataReady = false;
      this.configureTexture(dst, true, false);
      this.renderer.initTexture(dst);
      this.dayHdAtlas = dst;
      this.earthMat.uniforms.uDayHdMap.value = dst;
    }
    return this.dayHdAtlas;
  }

  private ensureRegionalAtlas(): THREE.DataTexture {
    if (!this.regionalAtlas) {
      const dst = new THREE.DataTexture(
        null,
        3000,
        2400,
        THREE.RGBAFormat,
        THREE.UnsignedByteType,
      );
      dst.flipY = false;
      dst.generateMipmaps = true;
      dst.mipmapsAutoUpdate = true;
      dst.source.dataReady = false;
      this.configureTexture(dst, true, true);
      this.renderer.initTexture(dst);
      this.regionalAtlas = dst;
      this.earthMat.uniforms.uRegionalMap.value = dst;
    }
    return this.regionalAtlas;
  }

  private startProgressiveTexturePipeline() {
    this.loadGeneration += 1;
    const gen = this.loadGeneration;
    this.abortController?.abort();
    this.abortController = new AbortController();
    const { signal } = this.abortController;
    this.inFlightTiles.clear();
    void this.runStagedPipeline(gen, signal);
  }

  private async waitUntilRouteIdle(signal: AbortSignal, settleMs = 0) {
    if (settleMs > 0) {
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const id = window.setTimeout(resolve, settleMs);
        signal.addEventListener(
          'abort',
          () => {
            window.clearTimeout(id);
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true },
        );
      });
    }
    while (!signal.aborted && isRouteTransitioning()) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 140));
    }
  }

  private async runWithConcurrency<T>(
    items: T[],
    concurrency: number,
    worker: (item: T) => Promise<void>,
    isStale: () => boolean,
  ): Promise<void> {
    let cursor = 0;
    const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length && !isStale()) {
        const current = items[cursor++];
        await worker(current);
      }
    });
    await Promise.all(runners);
  }

  private async runStagedPipeline(gen: number, signal: AbortSignal) {
    const isStale = () =>
      this.disposed || this.contextLost || signal.aborted || gen !== this.loadGeneration;

    try {
      const day2kUrl = withTexVersion('/textures/earth/earth-day-2k.webp');
      const day1kUrl = withTexVersion('/textures/earth/earth-day-1k.webp');

      // Wave 0: Instant ~51 KB 1K day map on cold entry (skipped on warm re-entry when 2K is already cached)
      if (!this.dayLoaded && !warmedEarthUrls.has(day2kUrl)) {
        await this.fetchAndQueueSlot(gen, signal, 'day', 0, day1kUrl, true, false, false, 'high');
        if (isStale()) return;
      }

      // Wave 1: Parallel compact 2K core (day + surface + clouds + night) -> full alive globe in ~1-2s!
      const coreTasks: Array<{
        slot: TextureSlot;
        priority: number;
        url: string;
        isColor: boolean;
      }> = [
        { slot: 'day', priority: 0, url: day2kUrl, isColor: true },
        { slot: 'surface', priority: 1, url: withTexVersion('/textures/earth/earth-surface-2k.webp'), isColor: false },
      ];
      if (this.cloudsEnabled) {
        coreTasks.push({
          slot: 'clouds',
          priority: 1,
          url: withTexVersion('/textures/earth/earth-clouds-2k.webp'),
          isColor: false,
        });
      }
      coreTasks.push({
        slot: 'night',
        priority: 1,
        url: withTexVersion('/textures/earth/earth-night-2k.webp'),
        isColor: true,
      });

      const filteredCore = coreTasks.filter((t) => {
        const cur = this.slotUrls.get(t.slot);
        return !(cur === t.url || (cur && (cur.includes('-4k.') || cur.includes('-8k.'))));
      });

      await this.runWithConcurrency(
        filteredCore,
        3,
        async (t) => {
          if (isStale()) return;
          await this.fetchAndQueueSlot(gen, signal, t.slot, t.priority, t.url, t.isColor, false, false, 'high');
        },
        isStale,
      );

      if (isStale()) return;
      this.wave1CompleteGen = gen;

      // Wave 2: Viewport-First Spatial HD Upgrade (NO artificial 450ms sleep!)
      // - 4K tier (tablets / balanced): upgrades global day to 4K cleanly
      // - 8K tier (desktop high/ultra): streams visible 21K East Asia tiles + visible front-hemisphere 8K tiles FIRST!
      await this.waitUntilRouteIdle(signal, 0);
      if (isStale()) return;

      if (this.tier === '4k') {
        const day4kUrl = withTexVersion(this.profile.assets.day.url);
        if (this.slotUrls.get('day') !== day4kUrl) {
          await this.fetchAndQueueSlot(gen, signal, 'day', 1, day4kUrl, true, false, false, 'high');
        }
        if (isStale()) return;
      }

      // Immediately launch viewport-first 21K East Asia + front-hemisphere 8K tiles!
      await this.streamVisibleSpatialTiles(gen, signal, false);
      if (isStale()) return;

      // Wave 3: Secondary detail refinement (4K surface -> 4K clouds -> 8K night -> back-hemisphere 8K tiles)
      await this.runSecondaryRefinementPass(gen, signal);
    } catch (err) {
      if (signal.aborted || this.disposed || gen !== this.loadGeneration) return;
      this.needsRecoveryRetry = true;
      if (!this.dayLoaded) {
        this.opts.onError?.(`地球纹理加载暂受网络波动影响 (${String(err)})`);
      }
    }
  }

  private isNearEastAsiaCamera(): boolean {
    if (!this.profile.regionalPatch.allowed) return false;
    if (this.camDist > this.profile.regionalPatch.maxTriggerDistance) return false;
    const { lat, lng } = unitVectorToLatLng(this.camDir.x, this.camDir.y, this.camDir.z);
    return lat >= -12 && lat <= 68 && lng >= 72 && lng <= 165;
  }

  private collectPrioritizedVisibleTiles(includeBackHemisphere: boolean): SpatialTileSpec[] {
    const candidates: Array<{ tile: SpatialTileSpec; score: number }> = [];

    // 1. East Asia 21K tiles get TOP priority whenever East Asia is in camera view!
    if (this.isNearEastAsiaCamera()) {
      for (const tile of REGIONAL_EA_TILES) {
        if (this.regionalTileLoaded[tile.maskIndex] || this.inFlightTiles.has(tile.key)) continue;
        const facing = tile.centerDir.dot(this.camDir);
        if (facing > -0.15) {
          // Boost regional 21K tiles above global 8K tiles so user's visible region sharpens in ~3-5s
          candidates.push({ tile, score: 10 + facing });
        }
      }
    }

    // 2. Global 8K 4x2 tiles (strictly on 8K tier)
    if (this.tier === '8k') {
      for (const tile of DAY_8K_TILES) {
        if (this.day8kTileLoaded[tile.maskIndex] || this.inFlightTiles.has(tile.key)) continue;
        const facing = tile.centerDir.dot(this.camDir);
        if (facing > -0.25) {
          candidates.push({ tile, score: 5 + facing });
        } else if (includeBackHemisphere) {
          candidates.push({ tile, score: facing });
        }
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    return candidates.map((c) => c.tile);
  }

  private async streamVisibleSpatialTiles(
    gen: number,
    signal: AbortSignal,
    includeBackHemisphere: boolean,
  ): Promise<void> {
    const isStale = () =>
      this.disposed || this.contextLost || signal.aborted || gen !== this.loadGeneration;
    const tiles = this.collectPrioritizedVisibleTiles(includeBackHemisphere);
    if (tiles.length === 0) return;

    const concurrency = isConstrainedNetwork() ? 2 : 3;
    await this.runWithConcurrency(
      tiles,
      concurrency,
      async (tile) => {
        if (isStale()) return;
        await this.waitUntilRouteIdle(signal, 0);
        if (isStale()) return;
        if (this.inFlightTiles.has(tile.key)) return;
        this.inFlightTiles.add(tile.key);
        this.requestedTiles.add(tile.key);
        try {
          await this.fetchAndQueueTile(
            gen,
            signal,
            tile,
            tile.atlas === 'regional' ? 2 : 3,
          );
        } finally {
          this.inFlightTiles.delete(tile.key);
        }
      },
      isStale,
    );
  }

  /**
   * Called dynamically on camera pan/rotate/zoom/flight so rotating to Europe, Americas,
   * or zooming into East Asia immediately streams the newly visible 8K / 21K tiles.
   */
  private scheduleVisibleSpatialTiles() {
    if (this.disposed || this.contextLost) return;
    if (this.wave1CompleteGen !== this.loadGeneration) return;
    if (!this.abortController || this.abortController.signal.aborted) return;
    const pending = this.collectPrioritizedVisibleTiles(false);
    if (pending.length === 0) return;
    void this.streamVisibleSpatialTiles(this.loadGeneration, this.abortController.signal, false);
  }

  private async runSecondaryRefinementPass(gen: number, signal: AbortSignal) {
    const isStale = () =>
      this.disposed || this.contextLost || signal.aborted || gen !== this.loadGeneration;
    if (isStale() || this.secondaryRefinementGen === gen) return;
    this.secondaryRefinementGen = gen;

    const { surface, night, clouds } = this.profile.assets;
    const tasks: Array<{ slot: TextureSlot; priority: number; url: string; isColor: boolean }> = [];

    const surfUrl = withTexVersion(surface.url);
    if (this.slotUrls.get('surface') !== surfUrl) {
      tasks.push({ slot: 'surface', priority: 3, url: surfUrl, isColor: false });
    }

    // In `daynight` mode, promote high-res night city lights ahead of 4K clouds
    const nightUrl = withTexVersion(night.url);
    const cloudsUrl = withTexVersion(clouds.url);
    if (this.lightingMode === 'daynight') {
      if (this.slotUrls.get('night') !== nightUrl) {
        tasks.push({ slot: 'night', priority: 4, url: nightUrl, isColor: true });
      }
      if (this.cloudsEnabled && this.slotUrls.get('clouds') !== cloudsUrl) {
        tasks.push({ slot: 'clouds', priority: 5, url: cloudsUrl, isColor: false });
      }
    } else {
      if (this.cloudsEnabled && this.slotUrls.get('clouds') !== cloudsUrl) {
        tasks.push({ slot: 'clouds', priority: 4, url: cloudsUrl, isColor: false });
      }
      if (this.slotUrls.get('night') !== nightUrl) {
        tasks.push({ slot: 'night', priority: 5, url: nightUrl, isColor: true });
      }
    }

    await this.runWithConcurrency(
      tasks,
      2,
      async (task) => {
        if (isStale()) return;
        await this.waitUntilRouteIdle(signal, 80);
        if (isStale()) return;
        await this.fetchAndQueueSlot(gen, signal, task.slot, task.priority, task.url, task.isColor, false, false, 'low');
      },
      isStale,
    );

    if (isStale()) return;

    // On normal/fast links, quietly warm remaining back-hemisphere 8K tiles during idle so full-globe
    // rotation is instant; on constrained links, keep back-hemisphere strictly on-demand to save bandwidth.
    if (this.tier === '8k' && !isConstrainedNetwork()) {
      await this.waitUntilRouteIdle(signal, 350);
      if (!isStale()) {
        await this.streamVisibleSpatialTiles(gen, signal, true);
      }
    }
  }

  private getOrCreateDecodeWorker(): Worker | null {
    if (this.disposed || typeof Worker === 'undefined' || typeof createImageBitmap !== 'function') {
      return null;
    }
    if (this.decodeWorker) return this.decodeWorker;
    try {
      const worker = new Worker(new URL('./textureDecodeWorker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (
        event: MessageEvent<
          | { id: number; ok: true; kind: 'single'; bitmap: ImageBitmap }
          | { id: number; ok: true; kind: 'banded'; width: number; height: number; strips: DecodedStrip[] }
          | { id: number; ok: false; error: string }
        >,
      ) => {
        const data = event.data;
        const entry = this.workerPending.get(data.id);
        this.workerPending.delete(data.id);
        if (!entry) {
          if (data.ok) {
            if (data.kind === 'single') data.bitmap.close();
            else for (const s of data.strips) s.bitmap.close();
          }
          return;
        }
        if (!data.ok) {
          entry.reject(new Error(data.error));
          return;
        }
        if (data.kind === 'single') {
          entry.resolve({ kind: 'single', source: data.bitmap, isBitmap: true });
        } else {
          entry.resolve({
            kind: 'banded',
            width: data.width,
            height: data.height,
            strips: data.strips,
          });
        }
      };
      worker.onerror = () => {
        this.terminateDecodeWorker();
      };
      this.decodeWorker = worker;
      return worker;
    } catch {
      return null;
    }
  }

  private terminateDecodeWorker() {
    if (this.decodeWorker) {
      this.decodeWorker.terminate();
      this.decodeWorker = null;
    }
    for (const entry of this.workerPending.values()) {
      entry.reject(new DOMException('Aborted', 'AbortError'));
    }
    this.workerPending.clear();
  }

  private async decodeViaWorkerOrFallback(
    url: string,
    signal: AbortSignal,
    fetchPriority?: 'high' | 'low',
  ): Promise<DecodedTexturePayload> {
    const worker = this.getOrCreateDecodeWorker();
    if (!worker) {
      return decodeTextureOffThread(url, signal, fetchPriority);
    }

    const startedAt = performance.now();
    const init: RequestInit & { priority?: string } = { signal };
    if (fetchPriority) init.priority = fetchPriority;
    const response = await fetch(url, init);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} loading ${url}`);
    }
    const mimeType = response.headers.get('content-type') || 'image/webp';
    const buffer = await response.arrayBuffer();
    recordNetworkThroughput(buffer.byteLength, performance.now() - startedAt);
    warmedEarthUrls.add(url);
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const reqId = this.nextWorkerReqId++;
    return new Promise<DecodedTexturePayload>((resolve, reject) => {
      if (signal.aborted || !this.decodeWorker) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const onAbort = () => {
        if (this.workerPending.delete(reqId)) {
          reject(new DOMException('Aborted', 'AbortError'));
        }
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.workerPending.set(reqId, {
        resolve: (payload) => {
          signal.removeEventListener('abort', onAbort);
          resolve(payload);
        },
        reject: (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      });
      this.decodeWorker.postMessage(
        {
          id: reqId,
          buffer,
          mimeType,
          bandThresholdWidth: 4096,
          bandCount: 4,
        },
        [buffer],
      );
    });
  }

  private async fetchAndQueueSlot(
    gen: number,
    signal: AbortSignal,
    slot: TextureSlot,
    priority: number,
    url: string,
    isColor: boolean,
    clampEdges: boolean,
    isFatal: boolean,
    fetchPriority?: 'high' | 'low',
  ): Promise<void> {
    const backoff = [500, 1500, 3500];
    let lastErr: unknown;
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      if (signal.aborted || this.disposed || this.contextLost || gen !== this.loadGeneration) {
        return;
      }
      try {
        const payload = await this.decodeViaWorkerOrFallback(url, signal, fetchPriority);
        if (this.disposed || this.contextLost || gen !== this.loadGeneration) {
          disposeDecodedPayload(payload);
          return;
        }
        this.uploadQueue.push({
          kind: 'slot',
          gen,
          slot,
          priority,
          url,
          isColor,
          clampEdges,
          payload,
        });
        this.uploadQueue.sort((a, b) => a.priority - b.priority);
        this.scheduleNextUpload();
        return;
      } catch (err) {
        lastErr = err;
        if (signal.aborted || this.disposed || gen !== this.loadGeneration) return;
        if (attempt < 2) {
          await new Promise<void>((res, rej) => {
            const id = window.setTimeout(res, backoff[attempt]);
            signal.addEventListener(
              'abort',
              () => {
                window.clearTimeout(id);
                rej(new DOMException('Aborted', 'AbortError'));
              },
              { once: true },
            );
          }).catch(() => {});
        }
      }
    }
    this.needsRecoveryRetry = true;
    if (isFatal) {
      this.opts.onError?.(`地球纹理加载失败: ${url} (${String(lastErr)})`);
    }
  }

  private async fetchAndQueueTile(
    gen: number,
    signal: AbortSignal,
    tile: SpatialTileSpec,
    priority: number,
  ): Promise<void> {
    const backoff = [500, 1500, 3500];
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      if (signal.aborted || this.disposed || this.contextLost || gen !== this.loadGeneration) {
        return;
      }
      try {
        const payload = await this.decodeViaWorkerOrFallback(
          tile.url,
          signal,
          priority <= 1 ? 'high' : undefined,
        );
        if (this.disposed || this.contextLost || gen !== this.loadGeneration) {
          disposeDecodedPayload(payload);
          return;
        }
        this.uploadQueue.push({
          kind: 'tile',
          gen,
          tile,
          priority,
          payload,
        });
        this.uploadQueue.sort((a, b) => a.priority - b.priority);
        this.scheduleNextUpload();
        return;
      } catch {
        if (signal.aborted || this.disposed || gen !== this.loadGeneration) return;
        if (attempt < 2) {
          await new Promise<void>((res, rej) => {
            const id = window.setTimeout(res, backoff[attempt]);
            signal.addEventListener(
              'abort',
              () => {
                window.clearTimeout(id);
                rej(new DOMException('Aborted', 'AbortError'));
              },
              { once: true },
            );
          }).catch(() => {});
        }
      }
    }
    this.needsRecoveryRetry = true;
  }

  private scheduleNextUpload() {
    if (this.uploadScheduled || this.disposed || this.contextLost || this.uploadQueue.length === 0) {
      return;
    }
    this.uploadScheduled = true;
    this.uploadTimerId = window.setTimeout(() => {
      this.uploadTimerId = null;
      if (this.disposed || this.contextLost) {
        this.uploadScheduled = false;
        return;
      }
      this.uploadRafId = requestAnimationFrame(() => {
        this.uploadRafId = null;
        this.uploadScheduled = false;
        this.processSingleTextureUpload();
      });
    }, 12);
  }

  private finalizeUploadedTexture(
    slot: TextureSlot,
    tex: THREE.Texture,
    url: string,
    bitmap?: ImageBitmap,
  ) {
    const hadPreviousSlot = this.slotTextures.has(slot);
    this.disposeSlotTexture(slot);
    this.slotTextures.set(slot, { tex, bitmap });
    this.slotUrls.set(slot, url);

    if (slot === 'day') {
      this.earthMat.uniforms.uDayMap.value = tex;
      this.dayLoaded = true;
      if (!hadPreviousSlot) this.texLoadedCount += 1;
      this.requestRender();
    } else if (slot === 'surface') {
      this.earthMat.uniforms.uSurfaceMap.value = tex;
      this.surfaceLoaded = true;
      const surfUniform = this.earthMat.uniforms.uSurfTexel.value as THREE.Vector2;
      if (url.includes('-4k.')) {
        surfUniform.set(1 / 4096, 1 / 2048);
      } else {
        surfUniform.set(1 / 2048, 1 / 1024);
      }
      if (!hadPreviousSlot) this.texLoadedCount += 1;
      this.requestRender();
    } else if (slot === 'night') {
      this.earthMat.uniforms.uNightMap.value = tex;
      if (!hadPreviousSlot) this.texLoadedCount += 1;
      this.requestRender();
    } else if (slot === 'clouds') {
      this.cloudMat.uniforms.uCloudMap.value = tex;
      this.earthMat.uniforms.uCloudMap.value = tex;
      this.requestRender();
    }
  }

  private uploadSpatialTile(tile: SpatialTileSpec, payload: DecodedTexturePayload) {
    if (payload.kind !== 'single') {
      disposeDecodedPayload(payload);
      return;
    }
    const atlas =
      tile.atlas === 'day8k' ? this.ensureDay8kAtlas() : this.ensureRegionalAtlas();

    const srcTex = new THREE.Texture(payload.source);
    srcTex.flipY = !payload.isBitmap;
    srcTex.colorSpace = THREE.SRGBColorSpace;

    // Defer mipmap generation if another tile for the same atlas is already queued right behind this one,
    // and defer revealing the tile mask until mipmaps are generated so zero black-mip frame can ever render.
    const hasQueuedSibling = this.uploadQueue.some(
      (q) => q.kind === 'tile' && q.tile.atlas === tile.atlas,
    );
    atlas.mipmapsAutoUpdate = !hasQueuedSibling;

    this.renderer.copyTextureToTexture(
      srcTex,
      atlas,
      null,
      new THREE.Vector2(tile.dstX, tile.dstY),
    );
    srcTex.dispose();
    disposeDecodedPayload(payload);

    if (tile.atlas === 'day8k') {
      this.pendingDay8kReveals.push(tile.maskIndex);
      if (!hasQueuedSibling) {
        while (this.pendingDay8kReveals.length > 0) {
          const idx = this.pendingDay8kReveals.pop()!;
          this.day8kTileLoaded[idx] = true;
          if (this.reducedMotion) this.day8kTileFade[idx] = 1;
        }
        if (this.reducedMotion) this.syncTileMaskUniforms();
        this.earthMat.uniforms.uDayHdReady.value = 1.0;
        this.emitDiagnostics();
        this.requestRender();
      }
    } else {
      this.pendingRegionalReveals.push(tile.maskIndex);
      if (!hasQueuedSibling) {
        while (this.pendingRegionalReveals.length > 0) {
          const idx = this.pendingRegionalReveals.pop()!;
          this.regionalTileLoaded[idx] = true;
          if (this.reducedMotion) this.regionalTileFade[idx] = 1;
        }
        this.regionalLoaded = true;
        if (this.reducedMotion) {
          this.regionalFade = 1;
          this.earthMat.uniforms.uRegionalReady.value = 1.0;
          this.syncTileMaskUniforms();
        }
        this.emitDiagnostics();
        this.requestRender();
      }
    }
  }

  private syncTileMaskUniforms() {
    (this.earthMat.uniforms.uDayTileMask0.value as THREE.Vector4).set(
      this.day8kTileFade[0],
      this.day8kTileFade[1],
      this.day8kTileFade[2],
      this.day8kTileFade[3],
    );
    (this.earthMat.uniforms.uDayTileMask1.value as THREE.Vector4).set(
      this.day8kTileFade[4],
      this.day8kTileFade[5],
      this.day8kTileFade[6],
      this.day8kTileFade[7],
    );
    (this.earthMat.uniforms.uRegionalTileMask.value as THREE.Vector4).set(
      this.regionalTileFade[0],
      this.regionalTileFade[1],
      this.regionalTileFade[2],
      this.regionalTileFade[3],
    );
  }

  private processSingleTextureUpload() {
    if (this.disposed || this.contextLost) return;
    const item = this.uploadQueue[0];
    if (!item) return;

    if (item.gen !== this.loadGeneration) {
      this.uploadQueue.shift();
      disposeDecodedPayload(item.payload);
      if (item.kind === 'slot') item.bandDstTex?.dispose();
      if (this.uploadQueue.length > 0) this.scheduleNextUpload();
      return;
    }

    if (item.kind === 'tile') {
      this.uploadQueue.shift();
      this.uploadSpatialTile(item.tile, item.payload);
      if (this.uploadQueue.length > 0) this.scheduleNextUpload();
      return;
    }

    if (item.payload.kind === 'banded') {
      if (!item.bandDstTex) {
        const dst = new THREE.DataTexture(
          null,
          item.payload.width,
          item.payload.height,
          THREE.RGBAFormat,
          THREE.UnsignedByteType,
        );
        dst.flipY = false;
        dst.generateMipmaps = true;
        dst.mipmapsAutoUpdate = false;
        dst.source.dataReady = false;
        this.configureTexture(dst, item.isColor, item.clampEdges);
        this.renderer.initTexture(dst);
        item.bandDstTex = dst;
        item.bandIndex = 0;
      }

      const idx = item.bandIndex ?? 0;
      const strip = item.payload.strips[idx];
      if (strip) {
        const isLastBand = idx === item.payload.strips.length - 1;
        if (isLastBand) {
          item.bandDstTex.mipmapsAutoUpdate = true;
        }
        const srcTex = new THREE.Texture(strip.bitmap);
        srcTex.flipY = false;
        srcTex.colorSpace = item.isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        this.renderer.copyTextureToTexture(
          srcTex,
          item.bandDstTex,
          null,
          new THREE.Vector2(0, strip.dstY),
        );
        srcTex.dispose();
        strip.bitmap.close();
        item.bandIndex = idx + 1;

        if (!isLastBand) {
          this.scheduleNextUpload();
          return;
        }
      }

      this.uploadQueue.shift();
      item.payload.strips.length = 0;
      this.finalizeUploadedTexture(item.slot, item.bandDstTex, item.url);
      if (this.uploadQueue.length > 0) {
        this.scheduleNextUpload();
      }
      return;
    }

    this.uploadQueue.shift();
    const tex = new THREE.Texture(item.payload.source);
    let ownedBitmap: ImageBitmap | undefined;
    if (item.payload.isBitmap) {
      tex.flipY = false;
      ownedBitmap = item.payload.source as ImageBitmap;
    }
    this.configureTexture(tex, item.isColor, item.clampEdges);

    this.renderer.initTexture(tex);
    this.finalizeUploadedTexture(item.slot, tex, item.url, ownedBitmap);

    if (this.uploadQueue.length > 0) {
      this.scheduleNextUpload();
    }
  }

  private bindEvents() {
    const el = this.renderer.domElement;

    el.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('dblclick', this.onDoubleClick);
    el.addEventListener('webglcontextlost', this.onContextLost, false);
    el.addEventListener('webglcontextrestored', this.onContextRestored, false);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    } else {
      window.addEventListener('resize', this.resize);
    }
  }

  public setAnchors(anchors: GlobeAnchorInput[]) {
    this.anchors = anchors;
    this.requestRender();
  }

  public setLightingMode(mode: 'cinematic' | 'daynight') {
    if (this.lightingMode === mode) return;
    this.lightingMode = mode;
    this.syncCameraTransform();
    // If switching to real day/night mode and 8K/4K night isn't loaded yet, fetch it promptly
    if (mode === 'daynight' && this.abortController && !this.abortController.signal.aborted) {
      const targetNight = withTexVersion(this.profile.assets.night.url);
      if (this.slotUrls.get('night') !== targetNight) {
        void this.fetchAndQueueSlot(
          this.loadGeneration,
          this.abortController.signal,
          'night',
          2,
          targetNight,
          true,
          false,
          false,
          'high',
        );
      }
    }
    this.requestRender();
  }

  public setCloudsEnabled(enabled: boolean) {
    if (this.cloudsEnabled === enabled) return;
    this.cloudsEnabled = enabled;
    if (this.reducedMotion) {
      this.cloudFade = enabled ? 1 : 0;
    }
    if (enabled && !this.slotUrls.has('clouds') && this.abortController && !this.abortController.signal.aborted) {
      void this.fetchAndQueueSlot(
        this.loadGeneration,
        this.abortController.signal,
        'clouds',
        3,
        withTexVersion(this.profile.assets.clouds.url),
        false,
        false,
        false,
      );
    }
    this.requestRender();
  }

  public setAmbientTint(rgb: [number, number, number]) {
    const c = this.earthMat.uniforms.uAmbientTint.value as THREE.Color;
    c.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
    this.requestRender();
  }

  public setReducedMotion(reduced: boolean) {
    this.reducedMotion = reduced;
    if (reduced && this.isInteractiveDpr) {
      this.restoreSettledDprImmediate();
    }
  }

  public setQualityPreference(pref: RenderQualityPreference) {
    if (this.disposed) return;
    this.qualityPreference = pref;
    const prevProfile = this.profile;
    const nextProfile = resolveGlobeQualityProfile(
      collectBrowserGlobeCapabilities(this.maxTextureSize),
      pref,
    );
    this.profile = nextProfile;
    this.tier = nextProfile.tier;
    this.dpr = nextProfile.dpr;

    this.earthMat.uniforms.uDitherStrength.value = nextProfile.shaderDither ? 1.0 : 0.0;
    this.earthMat.uniforms.uOpticalRefinement.value = nextProfile.opticalRefinement ? 1.0 : 0.0;
    this.cloudMat.uniforms.uOpticalRefinement.value = nextProfile.opticalRefinement ? 1.0 : 0.0;
    this.atmoMat.uniforms.uDitherStrength.value = nextProfile.shaderDither ? 1.0 : 0.0;
    const surfUniform = this.earthMat.uniforms.uSurfTexel.value as THREE.Vector2;
    surfUniform.set(nextProfile.surfaceTexel.x, nextProfile.surfaceTexel.y);

    this.cancelSettleDprTimer();
    this.isInteractiveDpr = false;
    if (this.activeDpr !== this.dpr) {
      this.activeDpr = this.dpr;
      this.renderer.setPixelRatio(this.activeDpr);
      this.renderer.setSize(this.width, this.height, false);
    }

    const maxAniso = Math.min(
      nextProfile.anisotropyCap,
      this.renderer.capabilities.getMaxAnisotropy(),
    );
    for (const entry of this.slotTextures.values()) {
      if (entry.tex.anisotropy !== maxAniso) {
        entry.tex.anisotropy = maxAniso;
        entry.tex.needsUpdate = true;
      }
    }
    if (this.dayHdAtlas && this.dayHdAtlas.anisotropy !== maxAniso) {
      this.dayHdAtlas.anisotropy = maxAniso;
      this.dayHdAtlas.needsUpdate = true;
    }
    if (this.regionalAtlas && this.regionalAtlas.anisotropy !== maxAniso) {
      this.regionalAtlas.anisotropy = maxAniso;
      this.regionalAtlas.needsUpdate = true;
    }

    if (
      prevProfile.sphereSegments.width !== nextProfile.sphereSegments.width ||
      prevProfile.sphereSegments.height !== nextProfile.sphereSegments.height
    ) {
      const { width: segW, height: segH } = nextProfile.sphereSegments;
      const oldEarthGeo = this.earthMesh.geometry;
      const oldCloudGeo = this.cloudMesh.geometry;
      this.earthMesh.geometry = new THREE.SphereGeometry(1, segW, segH);
      this.cloudMesh.geometry = new THREE.SphereGeometry(1.0075, segW, segH);
      oldEarthGeo.dispose();
      oldCloudGeo.dispose();
    }

    // Handle 8K atlas teardown when stepping down to 2K/4K (Eco/Balanced)
    if (nextProfile.tier !== '8k' && this.dayHdAtlas) {
      this.dayHdAtlas.dispose();
      this.dayHdAtlas = null;
      this.day8kTileLoaded.fill(false);
      this.day8kTileFade.fill(0);
      this.earthMat.uniforms.uDayHdMap.value = this.dummyTex;
      this.earthMat.uniforms.uDayHdReady.value = 0.0;
      (this.earthMat.uniforms.uDayTileMask0.value as THREE.Vector4).set(0, 0, 0, 0);
      (this.earthMat.uniforms.uDayTileMask1.value as THREE.Vector4).set(0, 0, 0, 0);
    }

    // Handle regional 21K patch policy changes cleanly
    if (!nextProfile.regionalPatch.allowed) {
      if (this.regionalAtlas || this.regionalLoaded) {
        this.regionalAtlas?.dispose();
        this.regionalAtlas = null;
        this.regionalTileLoaded.fill(false);
        this.regionalTileFade.fill(0);
        this.regionalLoaded = false;
        this.regionalFade = 0;
        this.earthMat.uniforms.uRegionalReady.value = 0.0;
        this.earthMat.uniforms.uRegionalMap.value = this.dummyTex;
        (this.earthMat.uniforms.uRegionalTileMask.value as THREE.Vector4).set(0, 0, 0, 0);
      }
    }

    if (prevProfile.tier !== nextProfile.tier && !this.contextLost) {
      this.cancelPendingUploads();
      this.startProgressiveTexturePipeline();
    } else if (nextProfile.regionalPatch.allowed && !this.contextLost) {
      this.scheduleVisibleSpatialTiles();
    }

    this.emitDiagnostics();
    this.requestRender();
  }

  private cancelSettleDprTimer() {
    if (this.settleDprTimerId !== null) {
      window.clearTimeout(this.settleDprTimerId);
      this.settleDprTimerId = null;
    }
  }

  private enterInteractiveDpr() {
    if (this.reducedMotion || this.profile.interactiveDprScale >= 0.99) return;
    if (this.dpr <= 1.25) return;
    this.cancelSettleDprTimer();
    const target = Math.max(1, +(this.dpr * this.profile.interactiveDprScale).toFixed(2));
    if (Math.abs(this.dpr - target) < 0.08) return;
    if (!this.isInteractiveDpr || Math.abs(this.activeDpr - target) >= 0.05) {
      this.isInteractiveDpr = true;
      this.activeDpr = target;
      this.renderer.setPixelRatio(this.activeDpr);
      this.renderer.setSize(this.width, this.height, false);
    }
  }

  private scheduleSettledDprRestore() {
    if (!this.isInteractiveDpr || this.disposed || this.contextLost) return;
    if (this.settleDprTimerId !== null) return;
    this.settleDprTimerId = window.setTimeout(() => {
      this.settleDprTimerId = null;
      this.restoreSettledDprImmediate();
    }, 120);
  }

  private restoreSettledDprImmediate() {
    this.cancelSettleDprTimer();
    if (this.disposed || this.contextLost) return;
    this.isInteractiveDpr = false;
    if (this.activeDpr !== this.dpr) {
      this.activeDpr = this.dpr;
      this.renderer.setPixelRatio(this.activeDpr);
      this.renderer.setSize(this.width, this.height, false);
      this.requestRender();
    }
  }

  public getPose(): GlobeCameraPose {
    const { lat, lng } = unitVectorToLatLng(this.camDir.x, this.camDir.y, this.camDir.z);
    return {
      lat: +lat.toFixed(4),
      lng: +lng.toFixed(4),
      distance: +this.camDist.toFixed(4),
    };
  }

  public setPoseImmediate(pose: GlobeCameraPose) {
    this.flight = null;
    this.velLat = 0;
    this.velLng = 0;
    const clampedLat = clamp(pose.lat, -MAX_ABS_LAT, MAX_ABS_LAT);
    const [vx, vy, vz] = latLngToUnitVector(clampedLat, pose.lng);
    this.camDir.set(vx, vy, vz).normalize();
    this.camDist = clamp(pose.distance, MIN_DISTANCE, MAX_DISTANCE);
    this.targetDist = this.camDist;
    this.syncCameraTransform();
    this.scheduleVisibleSpatialTiles();
    this.requestRender();
  }

  public flyTo(target: GlobeCameraPose, durationMs?: number) {
    const clampedLat = clamp(target.lat, -MAX_ABS_LAT, MAX_ABS_LAT);
    const clampedDist = clamp(target.distance, MIN_DISTANCE, MAX_DISTANCE);

    if (this.reducedMotion) {
      this.setPoseImmediate({ lat: clampedLat, lng: target.lng, distance: clampedDist });
      this.opts.onCameraChange?.(this.getPose(), false);
      return;
    }

    const [tx, ty, tz] = latLngToUnitVector(clampedLat, target.lng);
    const targetDir = new THREE.Vector3(tx, ty, tz).normalize();
    const startDir = this.camDir.clone().normalize();
    const angularRad = Math.acos(clamp(startDir.dot(targetDir), -1, 1));
    const distDelta = Math.abs(clampedDist - this.camDist);

    if (angularRad < 0.0008 && distDelta < 0.004) {
      this.setPoseImmediate({ lat: clampedLat, lng: target.lng, distance: clampedDist });
      this.opts.onCameraChange?.(this.getPose(), false);
      return;
    }

    const computedDuration =
      durationMs ??
      Math.round(clamp(620 + angularRad * 460 + distDelta * 260, 620, 1450));

    const arcLift = angularRad > 0.12 ? Math.min(0.45, angularRad * 0.28) : 0;

    this.velLat = 0;
    this.velLng = 0;
    this.targetDist = clampedDist;
    this.flight = {
      startDir,
      targetDir,
      startDist: this.camDist,
      targetDist: clampedDist,
      startTime: performance.now(),
      durationMs: computedDuration,
      arcLift,
    };

    this.requestRender();
  }

  public zoomByFactor(factor: number) {
    this.flight = null;
    this.targetDist = clamp(this.targetDist * factor, MIN_DISTANCE, MAX_DISTANCE);
    if (this.reducedMotion) {
      this.camDist = this.targetDist;
      this.syncCameraTransform();
      this.scheduleVisibleSpatialTiles();
      this.opts.onCameraChange?.(this.getPose(), true);
    }
    this.requestRender();
  }

  public cancelFlight() {
    this.flight = null;
  }

  public resize = () => {
    if (this.disposed) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.camera.aspect = w / h;
    const yOffset = Math.round(h * 0.055);
    this.camera.setViewOffset(w, h, 0, yOffset, w, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.requestRender();
  };

  private onVisibilityChange = () => {
    this.hidden = document.visibilityState === 'hidden';
    if (!this.hidden && this.dirty) {
      this.requestRender();
    } else if (this.hidden && this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  };

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.loadGeneration += 1;
    this.abortController?.abort();
    this.cancelPendingUploads();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.opts.onContextLost?.();
  };

  private onContextRestored = () => {
    if (this.disposed) return;
    this.contextLost = false;
    this.texLoadedCount = 0;
    this.texReady = 0;
    this.surfaceReady = 0;
    this.dayLoaded = false;
    this.surfaceLoaded = false;
    this.wave1CompleteGen = 0;
    this.secondaryRefinementGen = 0;
    this.disposeUploadedTextures();
    this.dummyTex.needsUpdate = true;
    this.dummyBlack.needsUpdate = true;
    this.earthMat.uniforms.uDayMap.value = this.dummyTex;
    this.earthMat.uniforms.uNightMap.value = this.dummyBlack;
    this.earthMat.uniforms.uSurfaceMap.value = this.dummyTex;
    this.earthMat.uniforms.uCloudMap.value = this.dummyBlack;
    this.earthMat.uniforms.uTexReady.value = 0.0;
    this.earthMat.uniforms.uSurfaceReady.value = 0.0;
    this.cloudMat.uniforms.uCloudMap.value = this.dummyBlack;
    this.startProgressiveTexturePipeline();
    this.emitDiagnostics();
    this.opts.onContextRestored?.();
    this.requestRender();
  };

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.flight = null;
    this.velLat = 0;
    this.velLng = 0;

    if (this.activePointers.size === 1) {
      this.isDragging = true;
      this.pointerDownX = e.clientX;
      this.pointerDownY = e.clientY;
      this.pointerMovedDist = 0;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      this.lastDragTime = performance.now();
      this.renderer.domElement.classList.add('is-dragging');
    } else if (this.activePointers.size === 2) {
      this.isDragging = false;
      this.pointerMovedDist = 999;
      const pts = [...this.activePointers.values()];
      this.lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.activePointers.has(e.pointerId)) return;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activePointers.size === 2) {
      const pts = [...this.activePointers.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (this.lastPinchDist > 8 && dist > 8) {
        const ratio = this.lastPinchDist / dist;
        this.targetDist = clamp(this.targetDist * ratio, MIN_DISTANCE, MAX_DISTANCE);
        this.camDist = this.targetDist;
        this.syncCameraTransform();
        this.scheduleVisibleSpatialTiles();
        this.opts.onCameraChange?.(this.getPose(), true);
        this.requestRender();
      }
      this.lastPinchDist = dist;
      return;
    }

    if (!this.isDragging) return;
    const now = performance.now();
    const dx = e.clientX - this.lastDragX;
    const dy = e.clientY - this.lastDragY;
    const dt = Math.max(0.008, (now - this.lastDragTime) / 1000);

    this.pointerMovedDist = Math.max(
      this.pointerMovedDist,
      Math.hypot(e.clientX - this.pointerDownX, e.clientY - this.pointerDownY),
    );
    this.lastDragX = e.clientX;
    this.lastDragY = e.clientY;
    this.lastDragTime = now;

    const altitudeFactor = clamp((this.camDist - 1.0) / 2.2, 0.14, 1.35);
    const degPerPx = (145 / Math.max(360, Math.min(this.width, this.height))) * altitudeFactor;

    const dLng = -dx * degPerPx;
    const dLat = dy * degPerPx;

    this.applyLatLngDelta(dLat, dLng);

    if (!this.reducedMotion) {
      this.velLat = clamp(dLat / dt, -140, 140);
      this.velLng = clamp(dLng / dt, -220, 220);
    }

    this.opts.onCameraChange?.(this.getPose(), true);
    this.requestRender();
  };

  private onPointerUp = (e: PointerEvent) => {
    if (!this.activePointers.has(e.pointerId)) return;
    const wasTap = this.activePointers.size === 1 && this.pointerMovedDist < 6;
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size === 0) {
      this.isDragging = false;
      this.renderer.domElement.classList.remove('is-dragging');
      if (wasTap) {
        this.opts.onClickBlankSurface?.();
      } else {
        this.scheduleVisibleSpatialTiles();
        if (Math.hypot(this.velLat, this.velLng) > 0.5) {
          this.requestRender();
        }
      }
    } else if (this.activePointers.size === 1) {
      const [pt] = [...this.activePointers.values()];
      this.isDragging = true;
      this.lastDragX = pt.x;
      this.lastDragY = pt.y;
      this.lastDragTime = performance.now();
    }
  };

  private onWheel = (e: WheelEvent) => {
    if (e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    this.flight = null;
    const normDelta = clamp(e.deltaY, -180, 180) / 180;
    const zoomFactor = Math.exp(normDelta * 0.22);
    this.targetDist = clamp(this.targetDist * zoomFactor, MIN_DISTANCE, MAX_DISTANCE);
    if (this.reducedMotion) {
      this.camDist = this.targetDist;
      this.syncCameraTransform();
      this.scheduleVisibleSpatialTiles();
      this.opts.onCameraChange?.(this.getPose(), true);
    }
    this.requestRender();
  };

  private onDoubleClick = (e: MouseEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this._ndc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -(((e.clientY - rect.top) / rect.height) * 2 - 1),
    );
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const hits = this._raycaster.intersectObject(this.earthMesh, false);
    if (hits.length > 0) {
      const p = hits[0].point;
      const { lat, lng } = unitVectorToLatLng(p.x, p.y, p.z);
      this.opts.onDoubleClickSurface?.(lat, lng);
    }
  };

  private applyLatLngDelta(dLat: number, dLng: number) {
    const cur = unitVectorToLatLng(this.camDir.x, this.camDir.y, this.camDir.z);
    const nextLat = clamp(cur.lat + dLat, -MAX_ABS_LAT, MAX_ABS_LAT);
    let nextLng = cur.lng + dLng;
    while (nextLng > 180) nextLng -= 360;
    while (nextLng < -180) nextLng += 360;
    const [vx, vy, vz] = latLngToUnitVector(nextLat, nextLng);
    this.camDir.set(vx, vy, vz).normalize();
    this.syncCameraTransform();
    this.scheduleVisibleSpatialTiles();
  }

  private syncCameraTransform() {
    this.camera.position.copy(this.camDir).multiplyScalar(this.camDist);
    this.camera.up.copy(this._up);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();

    const sunUniform = this.earthMat.uniforms.uSunDir.value as THREE.Vector3;
    if (this.lightingMode === 'daynight') {
      const now = new Date();
      const utcHours = now.getUTCHours() + now.getUTCMinutes() / 60;
      const sunLng = (12 - utcHours) * 15;
      const dayOfYear = Math.floor(
        (now.getTime() - new Date(Date.UTC(now.getUTCFullYear(), 0, 0)).getTime()) / 86400000,
      );
      const sunLat = 23.44 * Math.sin(((2 * Math.PI) / 365) * (dayOfYear - 81));
      const [sx, sy, sz] = latLngToUnitVector(sunLat, sunLng);
      sunUniform.set(sx, sy, sz).normalize();
      this.earthMat.uniforms.uNightBoost.value = 2.05;
    } else {
      const right = this._v1.crossVectors(this._up, this.camDir).normalize();
      const up = this._v2.crossVectors(this.camDir, right).normalize();
      sunUniform
        .copy(this.camDir)
        .multiplyScalar(0.84)
        .addScaledVector(right, -0.40)
        .addScaledVector(up, 0.36)
        .normalize();
      this.earthMat.uniforms.uNightBoost.value = 1.75;
    }

    const altitudeCloudScale = clamp((this.camDist - 1.56) / 1.15, 0.14, 1.0);
    const effectiveCloudOpacity = 0.56 * altitudeCloudScale * this.cloudFade;
    this.cloudMat.uniforms.uCloudOpacity.value = effectiveCloudOpacity;
    this.earthMat.uniforms.uCloudOpacity.value = effectiveCloudOpacity;
    this.cloudMesh.visible = effectiveCloudOpacity > 0.005;
  }

  private projectAllAnchors() {
    if (!this.opts.onProjectAnchors) return;
    this.projectedMap.clear();

    const horizonCos = 1 / Math.max(1.01, this.camDist);
    const halfW = this.width * 0.5;
    const halfH = this.height * 0.5;

    for (const anchor of this.anchors) {
      const [vx, vy, vz] = latLngToUnitVector(anchor.lat, anchor.lng);
      this._v1.set(vx, vy, vz);
      const facing = this._v1.dot(this.camDir);

      const alpha = clamp((facing - (horizonCos - 0.02)) / 0.1, 0, 1);
      const visible = alpha > 0.02;

      if (!visible) {
        this.projectedMap.set(anchor.id, {
          id: anchor.id,
          x: -9999,
          y: -9999,
          visible: false,
          alpha: 0,
          facing,
        });
        continue;
      }

      this._proj.copy(this._v1).multiplyScalar(1.003).project(this.camera);
      const x = (this._proj.x + 1) * halfW;
      const y = (1 - this._proj.y) * halfH;
      const inBounds = x >= -64 && x <= this.width + 64 && y >= -64 && y <= this.height + 64;

      this.projectedMap.set(anchor.id, {
        id: anchor.id,
        x,
        y,
        visible: inBounds,
        alpha: inBounds ? alpha : 0,
        facing,
      });
    }

    this.opts.onProjectAnchors(this.projectedMap);
  }

  public requestRender() {
    if (this.disposed || this.contextLost) return;
    this.dirty = true;
    if (this.hidden || this.rafId !== null) return;
    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.rafId = null;
    if (this.disposed || this.contextLost || this.hidden) return;

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameMs) / 1000));
    this.lastFrameMs = now;
    let keepRunning = false;

    if (this.dayLoaded && this.texReady < 1) {
      this.texReady = this.reducedMotion ? 1 : Math.min(1, this.texReady + dt * 4.2);
      this.earthMat.uniforms.uTexReady.value = this.texReady;
      if (this.texReady < 1) keepRunning = true;
    }

    if (this.surfaceLoaded && this.surfaceReady < 1) {
      this.surfaceReady = this.reducedMotion ? 1 : Math.min(1, this.surfaceReady + dt * 3.2);
      this.earthMat.uniforms.uSurfaceReady.value = this.surfaceReady;
      if (this.surfaceReady < 1) keepRunning = true;
    }

    // Smooth per-tile fade-in for 8K global tiles and 21K East Asia tiles (zero visual pop)
    let tileMaskDirty = false;
    for (let i = 0; i < 8; i++) {
      if (this.day8kTileLoaded[i] && this.day8kTileFade[i] < 1) {
        this.day8kTileFade[i] = this.reducedMotion ? 1 : Math.min(1, this.day8kTileFade[i] + dt * 3.8);
        tileMaskDirty = true;
        if (this.day8kTileFade[i] < 1) keepRunning = true;
      }
    }
    for (let i = 0; i < 4; i++) {
      if (this.regionalTileLoaded[i] && this.regionalTileFade[i] < 1) {
        this.regionalTileFade[i] = this.reducedMotion ? 1 : Math.min(1, this.regionalTileFade[i] + dt * 3.6);
        tileMaskDirty = true;
        if (this.regionalTileFade[i] < 1) keepRunning = true;
      }
    }
    if (tileMaskDirty) {
      this.syncTileMaskUniforms();
    }

    if (this.regionalLoaded && this.regionalFade < 1) {
      this.regionalFade = this.reducedMotion ? 1 : Math.min(1, this.regionalFade + dt * 3.6);
      this.earthMat.uniforms.uRegionalReady.value = this.regionalFade;
      if (this.regionalFade < 1) keepRunning = true;
    }

    const targetCloud = this.cloudsEnabled ? 1 : 0;
    if (Math.abs(this.cloudFade - targetCloud) > 0.005) {
      const step = dt * 3.2;
      this.cloudFade =
        targetCloud > this.cloudFade
          ? Math.min(1, this.cloudFade + step)
          : Math.max(0, this.cloudFade - step);
      keepRunning = true;
    } else if (this.cloudFade !== targetCloud) {
      this.cloudFade = targetCloud;
    }

    if (this.flight) {
      const f = this.flight;
      const rawT = clamp((now - f.startTime) / f.durationMs, 0, 1);
      const eased = easeInOutCubic(rawT);

      slerpUnitVectors(f.startDir, f.targetDir, eased, this.camDir);
      const lift = f.arcLift * Math.sin(Math.PI * rawT);
      this.camDist = clamp(
        f.startDist + (f.targetDist - f.startDist) * eased + lift,
        MIN_DISTANCE,
        MAX_DISTANCE,
      );
      this.targetDist = this.camDist;
      this.syncCameraTransform();
      this.scheduleVisibleSpatialTiles();
      this.opts.onCameraChange?.(this.getPose(), false);

      if (rawT >= 1) {
        this.flight = null;
        this.camDist = f.targetDist;
        this.targetDist = f.targetDist;
        this.syncCameraTransform();
        this.scheduleVisibleSpatialTiles();
        this.opts.onCameraChange?.(this.getPose(), false);
      } else {
        keepRunning = true;
      }
    } else {
      const distErr = this.targetDist - this.camDist;
      if (Math.abs(distErr) > 0.0008) {
        const alpha = 1 - Math.exp(-11 * dt);
        this.camDist += distErr * alpha;
        this.syncCameraTransform();
        this.scheduleVisibleSpatialTiles();
        this.opts.onCameraChange?.(this.getPose(), true);
        keepRunning = true;
      } else if (distErr !== 0) {
        this.camDist = this.targetDist;
        this.syncCameraTransform();
        this.scheduleVisibleSpatialTiles();
      } else {
        this.syncCameraTransform();
      }

      if (!this.isDragging && (Math.abs(this.velLat) > 0.08 || Math.abs(this.velLng) > 0.08)) {
        this.applyLatLngDelta(this.velLat * dt, this.velLng * dt);
        const decay = Math.exp(-5.8 * dt);
        this.velLat *= decay;
        this.velLng *= decay;
        this.opts.onCameraChange?.(this.getPose(), true);
        keepRunning = true;
      } else if (!this.isDragging) {
        this.velLat = 0;
        this.velLng = 0;
      }
    }

    const isMotionActive =
      this.isDragging ||
      Boolean(this.flight) ||
      Math.abs(this.targetDist - this.camDist) > 0.002 ||
      Math.hypot(this.velLat, this.velLng) > 0.25;

    if (isMotionActive) {
      this.enterInteractiveDpr();
    }

    this.renderer.render(this.scene, this.camera);
    this.projectAllAnchors();
    this.dirty = keepRunning;

    if (keepRunning) {
      this.rafId = requestAnimationFrame(this.tick);
    } else if (!this.isDragging && this.isInteractiveDpr) {
      this.scheduleSettledDprRestore();
    }
  };

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubRecovery?.();
    this.unsubRecovery = null;
    this.loadGeneration += 1;
    this.abortController?.abort();
    this.abortController = null;
    this.terminateDecodeWorker();
    this.cancelPendingUploads();
    this.cancelSettleDprTimer();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    el.removeEventListener('wheel', this.onWheel);
    el.removeEventListener('dblclick', this.onDoubleClick);
    el.removeEventListener('webglcontextlost', this.onContextLost);
    el.removeEventListener('webglcontextrestored', this.onContextRestored);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);

    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    } else {
      window.removeEventListener('resize', this.resize);
    }

    this.earthMesh.geometry.dispose();
    this.cloudMesh.geometry.dispose();
    this.atmoMesh.geometry.dispose();
    this.earthMat.dispose();
    this.cloudMat.dispose();
    this.atmoMat.dispose();
    this.disposeUploadedTextures();
    this.dummyTex.dispose();
    this.dummyBlack.dispose();
    this.renderer.renderLists?.dispose();
    this.renderer.dispose();
    try {
      this.renderer.forceContextLoss();
    } catch {
      // Ignore if context was already lost by GPU reset
    }
    el.width = 0;
    el.height = 0;

    if (el.parentNode === this.container) {
      this.container.removeChild(el);
    }
  }
}

export function angularStepForScale(from: GlobeCameraPose, to: GlobeCameraPose): number {
  const [x1, y1, z1] = latLngToUnitVector(from.lat, from.lng);
  const [x2, y2, z2] = latLngToUnitVector(to.lat, to.lng);
  return Math.acos(clamp(x1 * x2 + y1 * y2 + z1 * z2, -1, 1)) * RAD2DEG;
}

export { DEG2RAD, RAD2DEG };
