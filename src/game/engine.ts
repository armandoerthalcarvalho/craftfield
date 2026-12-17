import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { VoxelAudio } from './audio';
import { BLOCKS, BlockId, CRAFTING_RECIPES, DEFAULT_HOTBAR, WorldPreset } from './blocks';
import {
  canEatFood,
  canPlaceBlockInCell,
  overlapsPlayerBox,
  resolveSecondaryActionKind,
  shouldTriggerFreeCursorTap,
} from './interactions';
import {
  BlockParticlePool,
  DroppedItemManager,
  FirstPersonViewmodel,
  MeadowFireflies,
  MobActor,
  MobHitInfo,
  PrimedTntManager,
  ProjectileManager,
  VoxelClouds,
  WildlifeManager,
} from './entities';
import { buildChunkGeometry } from './mesher';
import {
  clearSavedWorld,
  createFreshWorldState,
  createStarterInventory,
  GameMode,
  loadSavedWorld,
  normalizeWorldSeed,
  SavedWorldState,
  saveWorldState,
} from './storage';
import { createVoxelTextures, VoxelTextureBundle } from './textures';
import {
  MAX_WORLD_X,
  MAX_WORLD_Z,
  MIN_WORLD_X,
  MIN_WORLD_Z,
  RaycastHit,
  VoxelWorld,
  WATER_LEVEL,
  WORLD_HEIGHT,
} from './world';

export type ScreenMode = 'title' | 'playing' | 'paused' | 'inventory' | 'gameover';

export interface HudSnapshot {
  screen: ScreenMode;
  mode: GameMode;
  preset: WorldPreset;
  pointerLocked: boolean;
  flying: boolean;
  sneaking: boolean;
  underwater: boolean;
  photoMode: boolean;
  showMinimap: boolean;
  health: number;
  maxHealth: number;
  hunger: number;
  maxHunger: number;
  oxygen: number;
  maxOxygen: number;
  xp: number;
  level: number;
  xpProgress: number; // 0..1 within current level
  damageFlash: number;
  coords: [number, number, number];
  yaw: number;
  headingLabel: string;
  biome: string;
  timeLabel: string;
  timeOfDay: number;
  hotbar: BlockId[];
  selectedSlot: number;
  inventory: Record<number, number>;
  targetBlockName: string | null;
  targetMobName: string | null;
  targetMobHostile: boolean;
  targetMobHp: number;
  targetMobMaxHp: number;
  targetIsTnt: boolean;
  miningProgress: number;
  muted: boolean;
  blocksPlaced: number;
  blocksMined: number;
  seed: number;
  toastText: string | null;
  deathCause: string | null;
  webglLost: boolean;
}

const PLAYER_RADIUS = 0.29;
const PLAYER_HEIGHT = 1.76;
const EYE_HEIGHT = 1.54;
const GRAVITY = 28.0;
const JUMP_SPEED = 9.05;
const WALK_SPEED = 4.95;
const SPRINT_SPEED = 7.45;
const SNEAK_SPEED = 2.4;
const FLY_SPEED = 11.8;

// Module-scope scratch objects (zero per-frame GC)
const _skyColor = new THREE.Color();
const _sunColor = new THREE.Color();
const _hemiSky = new THREE.Color();
const _hemiGround = new THREE.Color();
const _cloudTint = new THREE.Color();
const _daySky = new THREE.Color('#8bc4f2');
const _sunsetSky = new THREE.Color('#e69560');
const _nightSky = new THREE.Color('#121a2d');
const _daySun = new THREE.Color('#fff5dd');
const _sunsetSun = new THREE.Color('#ffa860');
const _moonSun = new THREE.Color('#8ba8e0');
const _underwaterSky = new THREE.Color('#1a5276');
const _hemiSkyDay = new THREE.Color('#a6d8ff');
const _hemiGroundDay = new THREE.Color('#5c634b');
const _cloudDay = new THREE.Color('#ffffff');
const _cloudSunset = new THREE.Color('#ffd0a6');
const _lookDir = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

export function releaseWebGLSync(
  gl: Pick<WebGL2RenderingContext, 'deleteSync' | 'isContextLost'>,
  sync: WebGLSync | null,
): null {
  if (sync && !gl.isContextLost()) {
    gl.deleteSync(sync);
  }
  return null;
}

function detectSoftwareGl(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

interface ChunkMeshEntry {
  solid: THREE.Mesh | null;
  foliage: THREE.Mesh | null;
  water: THREE.Mesh | null;
  glass: THREE.Mesh | null;
}

interface UndoEntry {
  x: number;
  y: number;
  z: number;
  prevBlock: BlockId;
}

export class CraftfieldEngine {
  private container: HTMLDivElement;
  private onHudUpdate: (snapshot: HudSnapshot) => void;

  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private fog: THREE.Fog;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private lanternLights: THREE.PointLight[] = [];
  private handheldLight: THREE.PointLight;
  private sunMesh: THREE.Mesh;
  private moonMesh: THREE.Mesh;
  private starPoints: THREE.Points;

  private textures: VoxelTextureBundle;
  private solidMaterial: THREE.MeshStandardMaterial;
  private foliageMaterial: THREE.MeshStandardMaterial;
  private waterMaterial: THREE.MeshStandardMaterial;
  private glassMaterial: THREE.MeshStandardMaterial;

  private chunkGroup = new THREE.Group();
  private chunkMeshes: Map<string, ChunkMeshEntry> = new Map();

  private world!: VoxelWorld;
  private wildlife!: WildlifeManager;
  private fireflies!: MeadowFireflies;
  private viewmodel: FirstPersonViewmodel;
  private droppedItems: DroppedItemManager;
  private particles: BlockParticlePool;
  private clouds: VoxelClouds;
  private tntManager: PrimedTntManager;
  private projectiles: ProjectileManager;
  public readonly audio = new VoxelAudio();

  // Selection outline + mining crack overlay
  private highlightBox: THREE.LineSegments;
  private crackMesh: THREE.Mesh;
  private crackMaterial: THREE.MeshBasicMaterial;
  private currentTarget: RaycastHit | null = null;
  private currentMobTarget: MobHitInfo | null = null;

  // Player & game state
  private screen: ScreenMode = 'title';
  private mode: GameMode = 'survival';
  private preset: WorldPreset = 'valley';
  private seed: number;
  private timeOfDay = 0.3;
  private autoCycleTime = true;
  private pos = new THREE.Vector3(5.5, 24, 13.5);
  private vel = new THREE.Vector3(0, 0, 0);
  private yaw = -0.45;
  private pitch = -0.15;
  private eyeOffsetSmooth = 0;
  private onGround = false;
  private flying = false;
  private sneaking = false;
  private underwater = false;
  private wasInWater = false;
  private photoMode = false;
  private showMinimap = true;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private jumpCooldown = 0;
  private lastSpaceTap = 0;
  private fallStartY = 0;
  private wasFalling = false;
  private health = 20;
  private maxHealth = 20;
  private hunger = 20;
  private maxHunger = 20;
  private exhaustion = 0;
  private starveTimer = 0;
  private oxygen = 10;
  private maxOxygen = 10;
  private oxygenDrainAccum = 0;
  private regenTimer = 0;
  private damageFlash = 0;
  private shakeIntensity = 0;
  private hitstopTimer = 0;
  private stepAccum = 0;
  private chimneySmokeTimer = 0;
  private growthTimer = 0;
  private waterFlowTimer = 0;
  private waterSoundCooldown = 0;
  private respawnCheckTimer = 0;
  private xp = 0;
  private blocksPlaced = 0;
  private blocksMined = 0;
  private toastText: string | null = null;
  private toastTimer = 0;
  private deathCause: string | null = null;
  private webglLost = false;
  private undoStack: UndoEntry[] = [];

  // Inventory & Hotbar
  private hotbar: BlockId[] = [...DEFAULT_HOTBAR];
  private selectedSlot = 1;
  private inventory: Record<number, number> = createStarterInventory();

  // Mining, combat & click disambiguation
  private isMiningHeld = false;
  private miningKey = '';
  private miningProgress = 0;
  private mineTickAccum = 0;
  private creativeBreakCooldown = 0;
  private attackCooldown = 0;
  private bowCooldown = 0;
  private playerHurtCooldown = 0;
  private placeCooldown = 0;
  private lastPointerLockAcquiredAt = -Infinity;

  // Input state
  private heldKeys = new Set<string>();
  private pointerLocked = false;
  private isDraggingLook = false;
  private dragButton = -1;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragMovedPx = 0;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Loop & timers
  private frameId = 0;
  private lastTime = 0;
  private elapsed = 0;
  private titleAngle = 0.65;
  private hudSyncTimer = 0;
  private saveTimer = 0;
  private lightSyncTimer = 0;
  private pendingSync: WebGLSync | null = null;
  private disposed = false;

  // Bound event listeners
  private onResizeBound: () => void;
  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onMouseMoveBound: (e: MouseEvent) => void;
  private onMouseDownBound: (e: MouseEvent) => void;
  private onMouseUpBound: (e: MouseEvent) => void;
  private onWheelBound: (e: WheelEvent) => void;
  private onContextMenuBound: (e: MouseEvent) => void;
  private onPointerLockChangeBound: () => void;
  private onBlurBound: () => void;
  private onContextLostBound: (e: Event) => void;
  private onContextRestoredBound: () => void;

  constructor(container: HTMLDivElement, onHudUpdate: (snapshot: HudSnapshot) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;

    // 1. Renderer with Software WebGL guard
    this.isSoftwareGl = detectSoftwareGl();
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(
      container.clientWidth || window.innerWidth,
      container.clientHeight || window.innerHeight,
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // 2. Scene, Camera, RoomEnvironment, Horizon Fog
    this.scene = new THREE.Scene();
    this.scene.background = _daySky.clone();
    this.fog = new THREE.Fog(_daySky.getHex(), 48, 118);
    this.scene.fog = this.fog;

    const aspect =
      (container.clientWidth || window.innerWidth) /
      (container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(72, aspect, 0.08, 220);
    this.scene.add(this.camera);

    this.rebuildEnvironment();

    // 3. Warm Key Sun + Cool Sky/Ground Fill + Pooled Dynamic Lantern PointLights
    this.sunLight = new THREE.DirectionalLight(0xfff4dc, 2.25);
    this.sunLight.position.set(45, 70, 35);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    const shadowBound = 36;
    this.sunLight.shadow.camera.left = -shadowBound;
    this.sunLight.shadow.camera.right = shadowBound;
    this.sunLight.shadow.camera.top = shadowBound;
    this.sunLight.shadow.camera.bottom = -shadowBound;
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 165;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0x9bd2ff, 0x4f5a44, 0.85);
    this.scene.add(this.hemiLight);

    // Dynamic warm lantern light pool (up to 4 nearest glowing lanterns illuminate surroundings!)
    for (let i = 0; i < 4; i++) {
      const pl = new THREE.PointLight(0xffc366, 0, 14, 1.7);
      pl.visible = false;
      this.scene.add(pl);
      this.lanternLights.push(pl);
    }
    this.handheldLight = new THREE.PointLight(0xffcb78, 0, 11, 1.7);
    this.handheldLight.visible = false;
    this.scene.add(this.handheldLight);

    // 4. Celestial Bodies: Voxel Sun, Moon, Starfield
    const sunGeo = new THREE.BoxGeometry(10, 10, 10);
    const sunMat = new THREE.MeshBasicMaterial({ color: 0xfff3be, fog: false });
    this.sunMesh = new THREE.Mesh(sunGeo, sunMat);
    this.scene.add(this.sunMesh);

    const moonGeo = new THREE.BoxGeometry(7.5, 7.5, 7.5);
    const moonMat = new THREE.MeshBasicMaterial({ color: 0xdce7ff, fog: false });
    this.moonMesh = new THREE.Mesh(moonGeo, moonMat);
    this.scene.add(this.moonMesh);

    const starCount = 260;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.15 + Math.random() * 0.85);
      const r = 145;
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xeaf2ff,
      size: 1.5,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
    });
    this.starPoints = new THREE.Points(starGeo, starMat);
    this.scene.add(this.starPoints);

    // 5. Procedural PBR Textures & Specialized Chunk Materials
    this.textures = createVoxelTextures(this.renderer.capabilities.getMaxAnisotropy());
    this.solidMaterial = new THREE.MeshStandardMaterial({
      map: this.textures.albedoAtlas,
      roughnessMap: this.textures.roughnessAtlas,
      emissiveMap: this.textures.emissiveAtlas,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 1.3,
      vertexColors: true,
      roughness: 1.0,
      metalness: 0.05,
      alphaTest: 0.5,
    });
    this.foliageMaterial = new THREE.MeshStandardMaterial({
      map: this.textures.albedoAtlas,
      roughnessMap: this.textures.roughnessAtlas,
      emissiveMap: this.textures.emissiveAtlas,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 1.4,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    });
    this.waterMaterial = new THREE.MeshStandardMaterial({
      map: this.textures.albedoAtlas,
      roughnessMap: this.textures.roughnessAtlas,
      vertexColors: true,
      roughness: 0.16,
      metalness: 0.12,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.glassMaterial = new THREE.MeshStandardMaterial({
      map: this.textures.albedoAtlas,
      roughnessMap: this.textures.roughnessAtlas,
      vertexColors: true,
      roughness: 0.12,
      metalness: 0.1,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.FrontSide,
    });

    this.scene.add(this.chunkGroup);

    // 6. Targeted Block Outline & Mining Crack Overlay
    const boxTempGeo = new THREE.BoxGeometry(1.006, 1.006, 1.006);
    const boxEdgeGeo = new THREE.EdgesGeometry(boxTempGeo);
    boxTempGeo.dispose();
    const boxEdgeMat = new THREE.LineBasicMaterial({
      color: 0x11161d,
      transparent: true,
      opacity: 0.88,
    });
    this.highlightBox = new THREE.LineSegments(boxEdgeGeo, boxEdgeMat);
    this.highlightBox.visible = false;
    this.scene.add(this.highlightBox);

    const crackGeo = new THREE.BoxGeometry(1.012, 1.012, 1.012);
    this.crackMaterial = new THREE.MeshBasicMaterial({
      map: this.textures.crackTextures[0],
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.crackMesh = new THREE.Mesh(crackGeo, this.crackMaterial);
    this.crackMesh.visible = false;
    this.scene.add(this.crackMesh);

    // 7. Viewmodel, Dropped Items, Particles, Clouds, Primed TNT
    this.viewmodel = new FirstPersonViewmodel(
      this.textures.albedoAtlas,
      this.textures.roughnessAtlas,
      this.textures.itemTextures,
    );
    this.camera.add(this.viewmodel.group);
    this.viewmodel.group.visible = false;

    this.droppedItems = new DroppedItemManager(
      this.textures.albedoAtlas,
      this.textures.itemTextures,
    );
    this.scene.add(this.droppedItems.group);

    this.particles = new BlockParticlePool();
    this.scene.add(this.particles.mesh);

    this.clouds = new VoxelClouds();
    this.scene.add(this.clouds.mesh);

    this.tntManager = new PrimedTntManager();
    this.scene.add(this.tntManager.group);

    this.projectiles = new ProjectileManager();
    this.scene.add(this.projectiles.group);

    // 8. Load saved world or create default valley (Survival default so mining, drops, hunger & combat shine immediately!)
    const saved = loadSavedWorld();
    const initialState = saved ?? createFreshWorldState(482913, 'survival', 'valley');
    this.seed = initialState.seed;
    this.preset = initialState.preset ?? 'valley';
    this.loadWorldFromState(initialState);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // 9. Events
    this.onResizeBound = this.handleResize.bind(this);
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onMouseMoveBound = this.handleMouseMove.bind(this);
    this.onMouseDownBound = this.handleMouseDown.bind(this);
    this.onMouseUpBound = this.handleMouseUp.bind(this);
    this.onWheelBound = this.handleWheel.bind(this);
    this.onContextMenuBound = (e: MouseEvent) => e.preventDefault();
    this.onPointerLockChangeBound = this.handlePointerLockChange.bind(this);
    this.onBlurBound = this.handleWindowBlur.bind(this);
    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      this.webglLost = true;
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      this.pendingSync = releaseWebGLSync(gl, this.pendingSync);
      this.emitHud();
    };
    this.onContextRestoredBound = () => {
      this.webglLost = false;
      this.rebuildEnvironment();
      this.emitHud();
    };

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    window.addEventListener('blur', this.onBlurBound);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);

    const dom = this.renderer.domElement;
    dom.addEventListener('mousedown', this.onMouseDownBound);
    dom.addEventListener('wheel', this.onWheelBound, { passive: true });
    dom.addEventListener('contextmenu', this.onContextMenuBound);
    dom.addEventListener('webglcontextlost', this.onContextLostBound);
    dom.addEventListener('webglcontextrestored', this.onContextRestoredBound);

    this.updateAtmosphere(0);
    this.syncDynamicLights();
    this.emitHud();

    this.lastTime = performance.now();
    this.tick();
  }

  public getBlockIcons(): Record<number, string> {
    return this.textures.blockIcons;
  }

  /** Renders a crisp top-down terrain radar centered on the player */
  public renderMinimap(canvas: HTMLCanvasElement) {
    if (!this.world) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const radiusBlocks = 26;
    const px = Math.floor(this.pos.x);
    const pz = Math.floor(this.pos.z);
    const cellW = w / (radiusBlocks * 2 + 1);
    const cellH = h / (radiusBlocks * 2 + 1);

    ctx.fillStyle = '#121820';
    ctx.fillRect(0, 0, w, h);

    for (let dz = -radiusBlocks; dz <= radiusBlocks; dz++) {
      for (let dx = -radiusBlocks; dx <= radiusBlocks; dx++) {
        const wx = px + dx;
        const wz = pz + dz;
        if (wx < MIN_WORLD_X || wx > MAX_WORLD_X || wz < MIN_WORLD_Z || wz > MAX_WORLD_Z) continue;
        ctx.fillStyle = this.world.getTopColorForMinimap(wx, wz);
        ctx.fillRect(
          Math.floor((dx + radiusBlocks) * cellW),
          Math.floor((dz + radiusBlocks) * cellH),
          Math.ceil(cellW),
          Math.ceil(cellH),
        );
      }
    }

    // Home marker if in range
    const homeDx = Math.round(4 - px);
    const homeDz = Math.round(2 - pz);
    if (Math.abs(homeDx) <= radiusBlocks && Math.abs(homeDz) <= radiusBlocks) {
      const hx = (homeDx + radiusBlocks + 0.5) * cellW;
      const hy = (homeDz + radiusBlocks + 0.5) * cellH;
      ctx.fillStyle = '#f5c758';
      ctx.fillRect(hx - 2.5, hy - 2.5, 5, 5);
    }

    // Wildlife & Hostile Mob radar dots
    if (this.wildlife) {
      for (const dot of this.wildlife.getRadarDots()) {
        const mdx = dot.x - px;
        const mdz = dot.z - pz;
        if (Math.abs(mdx) > radiusBlocks || Math.abs(mdz) > radiusBlocks) continue;
        const mx = (mdx + radiusBlocks + 0.5) * cellW;
        const my = (mdz + radiusBlocks + 0.5) * cellH;
        ctx.fillStyle = '#10141a';
        ctx.fillRect(mx - 2.2, my - 2.2, 4.4, 4.4);
        ctx.fillStyle = dot.hostile ? '#ef4444' : '#f7f3e3';
        ctx.fillRect(mx - 1.5, my - 1.5, 3, 3);
      }
    }

    // Player heading chevron at center
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(-this.yaw);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#10141a';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -6.5);
    ctx.lineTo(4.5, 5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-4.5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private pushToast(text: string) {
    this.toastText = text;
    this.toastTimer = 2.6;
    this.emitHud();
  }

  private getLevelInfo() {
    const level = Math.floor(Math.sqrt(this.xp / 10));
    const currThreshold = level * level * 10;
    const nextThreshold = (level + 1) * (level + 1) * 10;
    const progress = Math.max(0, Math.min(1, (this.xp - currThreshold) / Math.max(1, nextThreshold - currThreshold)));
    return { level, progress };
  }

  private addXp(amount: number) {
    if (amount <= 0) return;
    const prevLevel = this.getLevelInfo().level;
    this.xp += amount;
    const nextLevel = this.getLevelInfo().level;
    if (nextLevel > prevLevel) {
      this.audio.playLevelUp();
      this.pushToast(`Level ${nextLevel} reached!`);
    } else if (amount >= 3) {
      this.audio.playXpDing();
    }
  }

  private loadWorldFromState(state: SavedWorldState) {
    for (const entry of this.chunkMeshes.values()) {
      for (const m of [entry.solid, entry.foliage, entry.water, entry.glass]) {
        if (m) {
          this.chunkGroup.remove(m);
          m.geometry.dispose();
        }
      }
    }
    this.chunkMeshes.clear();
    this.tntManager.clear();
    this.projectiles.clear();
    this.droppedItems.clear();
    this.undoStack = [];
    this.deathCause = null;

    if (this.wildlife) {
      this.scene.remove(this.wildlife.group);
      this.wildlife.dispose();
    }
    if (this.fireflies) {
      this.scene.remove(this.fireflies.points);
      this.fireflies.dispose();
    }

    this.seed = state.seed;
    this.preset = state.preset ?? 'valley';
    this.mode = state.mode;
    this.timeOfDay = state.timeOfDay ?? 0.3;
    this.hotbar = state.hotbar?.length === 9 ? [...state.hotbar] : [...DEFAULT_HOTBAR];
    this.selectedSlot = Math.max(0, Math.min(8, state.selectedSlot ?? 1));
    this.inventory = { ...(state.inventory ?? {}) };
    this.xp = state.xp ?? 0;
    this.blocksPlaced = state.blocksPlaced ?? 0;
    this.blocksMined = state.blocksMined ?? 0;

    this.world = new VoxelWorld(this.seed, this.preset, state.edits, state.waterSpread);

    for (const [cx, cz] of this.world.getAllChunkCoords()) {
      this.rebuildChunk(cx, cz);
    }

    this.wildlife = new WildlifeManager(this.world);
    this.scene.add(this.wildlife.group);

    this.fireflies = new MeadowFireflies(this.world);
    this.scene.add(this.fireflies.points);

    if (
      state.playerPos &&
      this.world.inBounds(state.playerPos[0], state.playerPos[1], state.playerPos[2])
    ) {
      this.pos.set(state.playerPos[0], state.playerPos[1], state.playerPos[2]);
    } else {
      this.pos.set(...this.getSafeSpawnPosition());
    }
    if (this.collidesAt(this.pos.x, this.pos.y, this.pos.z)) {
      const safeY = this.world.getSurfaceHeight(this.pos.x, this.pos.z) + 1.0;
      this.pos.y = Math.max(safeY, WATER_LEVEL + 2);
    }
    this.vel.set(0, 0, 0);
    this.yaw = state.playerYaw ?? -0.45;
    this.pitch = state.playerPitch ?? -0.15;
    const savedHp = typeof state.health === 'number' ? state.health : this.maxHealth;
    this.health = savedHp <= 0 ? this.maxHealth : Math.min(this.maxHealth, savedHp);
    this.hunger =
      typeof state.hunger === 'number'
        ? Math.max(0, Math.min(this.maxHunger, state.hunger))
        : this.maxHunger;
    this.exhaustion = 0;
    this.starveTimer = 0;
    this.oxygen = this.maxOxygen;
    this.playerHurtCooldown = 0;
    this.flying = false;
    this.wasInWater = false;
    this.wasFalling = false;
    this.waterFlowTimer = 0;
    this.viewmodel.setHeldItem(this.hotbar[this.selectedSlot]);
  }

  private hasItem(id: BlockId): boolean {
    if (id === BlockId.Air) return false;
    return this.mode === 'creative' || (this.inventory[id] ?? 0) > 0;
  }

  private getSafeSpawnPosition(): [number, number, number] {
    const [sx, sy, sz] = this.world.spawnPoint;
    if (!this.collidesAt(sx, sy, sz)) {
      return [sx, sy, sz];
    }
    for (let dy = 1; dy <= 16; dy++) {
      if (!this.collidesAt(sx, sy + dy, sz)) {
        return [sx, sy + dy, sz];
      }
    }
    const surfaceY = Math.max(this.world.getSurfaceHeight(sx, sz) + 1.0, WATER_LEVEL + 2);
    return [sx, surfaceY, sz];
  }

  private rebuildChunk(cx: number, cz: number) {
    const key = VoxelWorld.chunkKey(cx, cz);
    const existing = this.chunkMeshes.get(key);
    if (existing) {
      for (const m of [existing.solid, existing.foliage, existing.water, existing.glass]) {
        if (m) {
          this.chunkGroup.remove(m);
          m.geometry.dispose();
        }
      }
    }

    const geos = buildChunkGeometry(this.world, cx, cz);
    const entry: ChunkMeshEntry = { solid: null, foliage: null, water: null, glass: null };

    if (geos.solid) {
      const m = new THREE.Mesh(geos.solid, this.solidMaterial);
      m.castShadow = !this.isSoftwareGl;
      m.receiveShadow = !this.isSoftwareGl;
      this.chunkGroup.add(m);
      entry.solid = m;
    }
    if (geos.foliage) {
      const m = new THREE.Mesh(geos.foliage, this.foliageMaterial);
      m.receiveShadow = !this.isSoftwareGl;
      this.chunkGroup.add(m);
      entry.foliage = m;
    }
    if (geos.water) {
      const m = new THREE.Mesh(geos.water, this.waterMaterial);
      m.receiveShadow = !this.isSoftwareGl;
      m.renderOrder = 2;
      this.chunkGroup.add(m);
      entry.water = m;
    }
    if (geos.glass) {
      const m = new THREE.Mesh(geos.glass, this.glassMaterial);
      m.receiveShadow = !this.isSoftwareGl;
      m.renderOrder = 3;
      this.chunkGroup.add(m);
      entry.glass = m;
    }

    this.chunkMeshes.set(key, entry);
  }

  public startGame(mode?: GameMode) {
    if (mode) this.mode = mode;
    this.audio.unlock();
    this.screen = 'playing';
    this.viewmodel.group.visible = true;
    if (this.health <= 0) this.health = this.maxHealth;
    this.hunger = Math.max(0, Math.min(this.maxHunger, this.hunger));
    this.oxygen = this.maxOxygen;
    this.deathCause = null;
    this.requestPointerLockSafe();
    this.emitHud();
  }

  public resumeGame() {
    this.audio.unlock();
    this.screen = 'playing';
    this.viewmodel.group.visible = true;
    this.requestPointerLockSafe();
    this.emitHud();
  }

  public pauseGame() {
    if (this.screen === 'playing' || this.screen === 'inventory') {
      this.screen = 'paused';
      this.isMiningHeld = false;
      this.heldKeys.clear();
      this.exitPointerLockSafe();
      this.persistNow();
      this.emitHud();
    }
  }

  public toggleInventory() {
    if (this.screen === 'playing') {
      this.screen = 'inventory';
      this.isMiningHeld = false;
      this.heldKeys.clear();
      this.exitPointerLockSafe();
      this.emitHud();
    } else if (this.screen === 'inventory') {
      this.resumeGame();
    }
  }

  public respawnPlayer() {
    this.pos.set(...this.getSafeSpawnPosition());
    this.vel.set(0, 0, 0);
    this.health = this.maxHealth;
    this.hunger = this.maxHunger;
    this.exhaustion = 0;
    this.starveTimer = 0;
    this.oxygen = this.maxOxygen;
    this.damageFlash = 0;
    this.deathCause = null;
    this.playerHurtCooldown = 1.0;
    this.flying = false;
    this.wasInWater = false;
    this.underwater = false;
    this.wasFalling = false;
    this.waterFlowTimer = 0;
    this.tntManager.clear();
    this.projectiles.clear();
    this.screen = 'playing';
    this.viewmodel.group.visible = true;
    this.persistNow();
    this.requestPointerLockSafe();
    this.emitHud();
  }

  public teleportHome() {
    this.pos.set(...this.getSafeSpawnPosition());
    this.vel.set(0, 0, 0);
    this.wasInWater = false;
    this.wasFalling = false;
    this.pushToast('Returned to Homestead');
    this.emitHud();
  }

  public setMode(mode: GameMode) {
    this.mode = mode;
    if (mode === 'survival') this.flying = false;
    this.persistNow();
    this.emitHud();
  }

  public setTimePreset(preset: 'dawn' | 'noon' | 'sunset' | 'night') {
    const map = { dawn: 0.24, noon: 0.48, sunset: 0.74, night: 0.02 };
    this.timeOfDay = map[preset];
    this.updateAtmosphere(0);
    this.persistNow();
    this.emitHud();
  }

  private rebuildEnvironment() {
    this.scene.environment?.dispose();
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.scene.environment = pmremGenerator.fromScene(roomEnv, 0.04).texture;
    this.scene.environmentIntensity = 0.42;
    roomEnv.dispose();
    pmremGenerator.dispose();
  }

  public setMuted(muted: boolean) {
    this.audio.setMuted(muted);
    this.emitHud();
  }

  public toggleMinimap() {
    this.showMinimap = !this.showMinimap;
    this.emitHud();
  }

  public togglePhotoMode() {
    this.photoMode = !this.photoMode;
    this.viewmodel.group.visible = !this.photoMode && this.screen === 'playing';
    this.emitHud();
  }

  public selectHotbarSlot(index: number) {
    this.selectedSlot = ((index % 9) + 9) % 9;
    this.viewmodel.setHeldItem(this.hotbar[this.selectedSlot]);
    this.emitHud();
  }

  public assignHotbarBlock(slotIndex: number, blockId: BlockId) {
    if (slotIndex < 0 || slotIndex > 8) return;
    if (this.mode === 'survival' && !this.hasItem(blockId)) {
      this.pushToast(`Craft or gather ${BLOCKS[blockId]?.name ?? 'item'} first`);
      return;
    }
    this.hotbar[slotIndex] = blockId;
    if (slotIndex === this.selectedSlot) {
      this.viewmodel.setHeldItem(blockId);
    }
    this.persistNow();
    this.emitHud();
  }

  public craftRecipe(recipeId: string): boolean {
    const recipe = CRAFTING_RECIPES.find((r) => r.id === recipeId);
    if (!recipe) return false;
    if (this.mode === 'survival') {
      for (const ing of recipe.ingredients) {
        if ((this.inventory[ing.block] ?? 0) < ing.count) return false;
      }
      for (const ing of recipe.ingredients) {
        this.inventory[ing.block] = (this.inventory[ing.block] ?? 0) - ing.count;
      }
    }
    this.inventory[recipe.output] = (this.inventory[recipe.output] ?? 0) + recipe.outputCount;

    // Prefer an empty hotbar slot instead of overwriting the player's currently held weapon/tool
    if (!this.hotbar.includes(recipe.output)) {
      let targetIdx = this.hotbar.findIndex((id) => {
        const d = BLOCKS[id];
        return !d?.isTool && (this.inventory[id] ?? 0) <= 0;
      });
      if (targetIdx === -1) {
        targetIdx = this.hotbar.findIndex((id) => (this.inventory[id] ?? 0) <= 0);
      }
      if (targetIdx !== -1) {
        this.hotbar[targetIdx] = recipe.output;
        if (targetIdx === this.selectedSlot) {
          this.viewmodel.setHeldItem(recipe.output);
        }
      }
    }

    this.addXp(recipe.xpReward);
    this.audio.playCraft();
    this.pushToast(`Crafted ${recipe.outputCount}× ${recipe.name}`);
    this.persistNow();
    this.emitHud();
    return true;
  }

  public generateNewWorld(preset: WorldPreset = this.preset, customSeed?: number, autoPlay = true) {
    clearSavedWorld();
    const chosenSeed =
      normalizeWorldSeed(customSeed) ?? Math.floor(Math.random() * 899999 + 100000);
    const fresh = createFreshWorldState(chosenSeed, this.mode, preset);
    this.loadWorldFromState(fresh);
    this.persistNow();
    if (autoPlay) {
      this.resumeGame();
    } else {
      this.emitHud();
    }
  }

  public returnToTitle() {
    this.persistNow();
    this.exitPointerLockSafe();
    this.screen = 'title';
    this.photoMode = false;
    this.damageFlash = 0;
    this.underwater = false;
    this.wasInWater = false;
    this.tntManager.clear();
    this.projectiles.clear();
    this.viewmodel.group.visible = false;
    this.highlightBox.visible = false;
    this.crackMesh.visible = false;
    this.heldKeys.clear();
    this.isMiningHeld = false;
    this.emitHud();
  }

  public requestPointerLockSafe() {
    try {
      const dom = this.renderer.domElement;
      if (document.pointerLockElement !== dom && dom.requestPointerLock) {
        const res = dom.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      }
    } catch {
      // Graceful drag-to-look fallback remains active
    }
  }

  private exitPointerLockSafe() {
    try {
      if (document.pointerLockElement) document.exitPointerLock();
    } catch {
      // Ignore
    }
  }

  private persistNow() {
    saveWorldState({
      version: 4,
      seed: this.seed,
      preset: this.preset,
      mode: this.mode,
      timeOfDay: this.timeOfDay,
      playerPos: [this.pos.x, this.pos.y, this.pos.z],
      playerYaw: this.yaw,
      playerPitch: this.pitch,
      health: this.health,
      hunger: this.hunger,
      hotbar: [...this.hotbar],
      selectedSlot: this.selectedSlot,
      inventory: { ...this.inventory },
      xp: this.xp,
      blocksPlaced: this.blocksPlaced,
      blocksMined: this.blocksMined,
      edits: { ...this.world.edits },
      waterSpread: this.world.getWaterSpreadState(),
    });
  }

  private handleResize() {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
  }

  private handlePointerLockChange() {
    const locked = document.pointerLockElement === this.renderer.domElement;
    const wasLocked = this.pointerLocked;
    this.pointerLocked = locked;
    if (!wasLocked && locked) {
      this.lastPointerLockAcquiredAt = performance.now();
    }
    if (wasLocked && !locked && this.screen === 'playing') {
      this.pauseGame();
    } else {
      this.emitHud();
    }
  }

  private handleWindowBlur() {
    this.heldKeys.clear();
    this.isMiningHeld = false;
    this.isDraggingLook = false;
  }

  private undoLastEdit() {
    if (this.mode !== 'creative' || this.undoStack.length === 0) return;
    const entry = this.undoStack.pop()!;
    if (BLOCKS[entry.prevBlock]?.solid && this.isBlockOverlappingPlayer(entry.x, entry.y, entry.z)) {
      this.undoStack.push(entry);
      this.pushToast('Step clear to undo');
      return;
    }
    const dirty = this.world.setBlock(entry.x, entry.y, entry.z, entry.prevBlock);
    for (const [cx, cz] of dirty) this.rebuildChunk(cx, cz);
    this.audio.playPlace('stone');
    this.pushToast('Undid last block edit');
    this.syncDynamicLights();
    this.emitHud();
  }

  private handleKeyDown(e: KeyboardEvent) {
    // Allow typing freely inside custom seed input on Title or Pause screens
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
      return;
    }

    if (this.screen === 'title') {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        this.startGame();
      }
      return;
    }

    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.screen === 'inventory' || this.screen === 'paused') {
        this.resumeGame();
      } else if (this.screen === 'playing') {
        this.pauseGame();
      }
      return;
    }

    if (e.code === 'KeyE' && (this.screen === 'playing' || this.screen === 'inventory')) {
      e.preventDefault();
      this.toggleInventory();
      return;
    }

    if (this.screen !== 'playing') return;

    if (e.code.startsWith('Digit')) {
      const n = Number(e.code.replace('Digit', ''));
      if (n >= 1 && n <= 9) this.selectHotbarSlot(n - 1);
    }

    if (e.code === 'Space') {
      e.preventDefault();
      if (!this.heldKeys.has('Space')) {
        this.jumpBufferTimer = 0.14;
        const now = performance.now();
        // Only toggle creative flight on double-tap when already airborne (never cancels a normal jump!)
        if (this.mode === 'creative' && !this.onGround && now - this.lastSpaceTap < 270) {
          this.flying = !this.flying;
          this.vel.y = 0;
          this.pushToast(this.flying ? 'Flight Enabled' : 'Flight Disabled');
        }
        this.lastSpaceTap = now;
      }
    }

    if (e.code === 'KeyV' && !e.repeat && this.mode === 'creative') {
      this.flying = !this.flying;
      this.vel.y = 0;
      this.pushToast(this.flying ? 'Flight Enabled' : 'Flight Disabled');
    }

    // F key NEVER ignites TNT (allowTntIgnite = false); only Right-Click or X ignites TNT!
    if (e.code === 'KeyF' && !e.repeat) {
      this.trySecondaryAction(false);
    }

    if (e.code === 'KeyX' && !e.repeat) {
      if (this.currentTarget?.block === BlockId.TNT) {
        this.igniteTnt(this.currentTarget.x, this.currentTarget.y, this.currentTarget.z);
      }
    }

    if (e.code === 'KeyZ' && !e.repeat && this.mode === 'creative') {
      this.undoLastEdit();
    }

    if (e.code === 'KeyH' && !e.repeat) {
      this.teleportHome();
    }

    if (e.code === 'KeyP' && !e.repeat) {
      this.togglePhotoMode();
    }

    if (e.code === 'Tab') {
      e.preventDefault();
      this.toggleMinimap();
    }

    if (e.code === 'KeyM' && !e.repeat) {
      this.setMuted(!this.audio.muted);
    }

    this.heldKeys.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent) {
    this.heldKeys.delete(e.code);
  }

  private handleMouseMove(e: MouseEvent) {
    if (this.screen !== 'playing') return;

    const sensitivity = 0.0022;
    if (this.pointerLocked) {
      this.yaw -= e.movementX * sensitivity;
      this.pitch -= e.movementY * sensitivity;
      this.pitch = Math.max(-Math.PI / 2 + 0.04, Math.min(Math.PI / 2 - 0.04, this.pitch));
    } else if (this.isDraggingLook) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.dragMovedPx += Math.hypot(dx, dy);
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.yaw -= dx * sensitivity * 1.45;
      this.pitch -= dy * sensitivity * 1.45;
      this.pitch = Math.max(-Math.PI / 2 + 0.04, Math.min(Math.PI / 2 - 0.04, this.pitch));
    }
  }

  private handleMouseDown(e: MouseEvent) {
    if (this.screen !== 'playing') return;
    this.audio.unlock();

    // Fixed Audit Bug #3: When pointer is unlocked, drag rotates camera safely and does NOT destroy blocks mid-drag!
    if (!this.pointerLocked) {
      this.isDraggingLook = true;
      this.dragButton = e.button;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      this.dragMovedPx = 0;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.requestPointerLockSafe();
      return;
    }

    if (e.button === 0) {
      if (e.shiftKey) {
        this.trySecondaryAction(true);
      } else if (this.tryAttackMob()) {
        // Attacked a targeted mob!
      } else {
        this.isMiningHeld = true;
        if (this.mode === 'creative') {
          this.tryInstantBreak();
        }
      }
    } else if (e.button === 2) {
      this.trySecondaryAction(true);
    } else if (e.button === 1 && this.currentTarget) {
      const picked = this.currentTarget.block;
      if (BLOCKS[picked]?.placeable && this.hasItem(picked)) {
        this.hotbar[this.selectedSlot] = picked;
        this.viewmodel.setHeldItem(picked);
        this.pushToast(`Picked ${BLOCKS[picked].name}`);
      }
    }
  }

  private handleMouseUp(e: MouseEvent) {
    // Free-cursor fallback tap (< 5px drag, and not right after lock acquisition)
    if (
      this.isDraggingLook &&
      this.screen === 'playing' &&
      shouldTriggerFreeCursorTap({
        pointerLocked: this.pointerLocked,
        startX: this.dragStartX,
        startY: this.dragStartY,
        endX: e.clientX,
        endY: e.clientY,
        movedPx: this.dragMovedPx,
        nowMs: performance.now(),
        lockAcquiredAtMs: this.lastPointerLockAcquiredAt,
      })
    ) {
      if (this.dragButton === 0) {
        if (!this.tryAttackMob()) {
          const targetDef = this.currentTarget ? BLOCKS[this.currentTarget.block] : null;
          if (this.mode === 'creative' || (targetDef && targetDef.hardness <= 0.2)) {
            this.tryInstantBreak();
          }
        }
      } else if (this.dragButton === 2) {
        this.trySecondaryAction(true);
      }
    }

    this.isMiningHeld = false;
    this.isDraggingLook = false;
    this.dragButton = -1;
    this.miningProgress = 0;
    this.crackMesh.visible = false;
  }

  private handleWheel(e: WheelEvent) {
    if (this.screen !== 'playing') return;
    if (Math.abs(e.deltaY) < 4) return;
    this.selectHotbarSlot(this.selectedSlot + (e.deltaY > 0 ? 1 : -1));
  }

  /** Collects a dropped item into inventory + auto-slots into an empty hotbar spot */
  private collectItem(itemId: BlockId, count: number) {
    if (itemId === BlockId.Air || count <= 0) return;
    this.inventory[itemId] = (this.inventory[itemId] ?? 0) + count;

    // Auto-place into an empty hotbar slot if not already on hotbar
    if (!this.hotbar.includes(itemId)) {
      const emptyIdx = this.hotbar.findIndex((id) => {
        const d = BLOCKS[id];
        return !d?.isTool && (this.inventory[id] ?? 0) <= 0;
      });
      if (emptyIdx !== -1) {
        this.hotbar[emptyIdx] = itemId;
        if (emptyIdx === this.selectedSlot) {
          this.viewmodel.setHeldItem(itemId);
        }
      }
    }

    this.audio.playPickup();
    const def = BLOCKS[itemId];
    if (def) {
      this.pushToast(`+${count} ${def.name}`);
    }
    this.emitHud();
  }

  /** Left-click mob combat: knockback, crimson damage flash, meat/wool/monster loot drops */
  private tryAttackMob(): boolean {
    if (!this.currentMobTarget || this.attackCooldown > 0) return false;
    const hit = this.currentMobTarget;
    const heldId = this.hotbar[this.selectedSlot];
    const heldDef = BLOCKS[heldId];
    const damage = this.hasItem(heldId) && heldDef?.attackDamage ? heldDef.attackDamage : 1;

    _euler.set(this.pitch, this.yaw, 0, 'YXZ');
    _lookDir.set(0, 0, -1).applyEuler(_euler).normalize();

    const result = this.wildlife.damageMob(hit.mob, damage, _lookDir.x, _lookDir.z);
    if (!result) return false;

    this.attackCooldown = 0.34;
    this.viewmodel.triggerSwing(false);
    this.audio.playMobHit(result.kind);
    this.particles.burst(result.x - 0.5, result.y - 0.35, result.z - 0.5, '#ef4444', 10, 1.15);
    this.shakeIntensity = Math.min(0.06, this.shakeIntensity + 0.03);
    this.hitstopTimer = 0.025;

    if (this.mode === 'survival') {
      this.exhaustion += 0.18;
    }

    if (result.killed) {
      this.particles.burst(result.x - 0.5, result.y - 0.2, result.z - 0.5, '#f5efe6', 16, 1.3);
      for (const dropId of result.drops) {
        this.droppedItems.spawn(dropId, result.x, result.y, result.z, 1);
      }
      this.addXp(result.xp || 3);
      this.currentMobTarget = null;
    }

    this.emitHud();
    return true;
  }

  private tryInstantBreak() {
    if (!this.currentTarget || this.creativeBreakCooldown > 0) return;
    const hit = this.currentTarget;
    const def = BLOCKS[hit.block];
    if (!def || def.unbreakable) return;

    this.breakBlockAt(hit.x, hit.y, hit.z, hit.block);
    this.creativeBreakCooldown = 0.2;
  }

  private spawnBlockDrops(x: number, y: number, z: number, blockId: BlockId) {
    const cx = x + 0.5;
    const cy = y + 0.45;
    const cz = z + 0.5;

    if (blockId === BlockId.Wheat2) {
      this.droppedItems.spawn(BlockId.Wheat, cx, cy, cz, 2);
      this.droppedItems.spawn(BlockId.WheatSeeds, cx, cy, cz, 2);
      return;
    }
    if (blockId === BlockId.Wheat0 || blockId === BlockId.Wheat1) {
      this.droppedItems.spawn(BlockId.WheatSeeds, cx, cy, cz, 1);
      return;
    }
    if (blockId === BlockId.TallGrass) {
      const hasZeroSeeds = (this.inventory[BlockId.WheatSeeds] ?? 0) === 0;
      if (hasZeroSeeds || Math.random() < 0.7) {
        this.droppedItems.spawn(BlockId.WheatSeeds, cx, cy, cz, 1);
      }
      return;
    }
    if (blockId === BlockId.OakLeaves) {
      const roll = Math.random();
      if (roll < 0.35) {
        this.droppedItems.spawn(BlockId.OakSapling, cx, cy, cz, 1);
      } else if (roll < 0.6) {
        this.droppedItems.spawn(BlockId.Apple, cx, cy, cz, 1);
      }
      return;
    }

    const def = BLOCKS[blockId];
    if (def && def.drops !== BlockId.Air) {
      this.droppedItems.spawn(def.drops, cx, cy, cz, 1);
    }
  }

  private breakBlockAt(x: number, y: number, z: number, blockId: BlockId) {
    const def = BLOCKS[blockId];
    if (this.mode === 'creative') {
      this.undoStack.push({ x, y, z, prevBlock: blockId });
      if (this.undoStack.length > 40) this.undoStack.shift();
    }

    const dirtySet = new Map<string, [number, number]>();
    for (const [cx, cz] of this.world.setBlock(x, y, z, BlockId.Air)) {
      dirtySet.set(`${cx},${cz}`, [cx, cz]);
    }

    // If a soil-dependent crop/plant sat directly on this block, uproot & drop it too!
    const aboveId = this.world.getBlock(x, y + 1, z);
    if (aboveId !== BlockId.Air && BLOCKS[aboveId]?.requiresSoil) {
      for (const [cx, cz] of this.world.setBlock(x, y + 1, z, BlockId.Air)) {
        dirtySet.set(`${cx},${cz}`, [cx, cz]);
      }
      this.spawnBlockDrops(x, y + 1, z, aboveId);
    }

    for (const [cx, cz] of dirtySet.values()) this.rebuildChunk(cx, cz);

    this.particles.burst(x, y, z, def.particleColor, 15);
    this.audio.playBreak(def.sound);
    this.viewmodel.triggerSwing(true);
    this.shakeIntensity = Math.min(0.055, this.shakeIntensity + 0.032);
    this.hitstopTimer = 0.022;
    this.blocksMined++;

    if (def.xpValue) {
      this.addXp(def.xpValue);
    }

    if (this.mode === 'survival') {
      this.exhaustion += 0.16;
    }

    // Always spawn physical 3D collectible drops when mining blocks!
    this.spawnBlockDrops(x, y, z, blockId);

    this.miningProgress = 0;
    this.crackMesh.visible = false;
    this.syncDynamicLights();
    this.emitHud();
  }

  /**
   * Right-click / F: eat food, fire bow, fertilize crops with Bone Meal, open Crafting Table / Furnace,
   * ignite TNT (ONLY when allowTntIgnite is true — F key NEVER blows up TNT!), till soil, plant seeds, or place blocks.
   */
  private trySecondaryAction(allowTntIgnite = true) {
    if (this.placeCooldown > 0) return;

    const heldId = this.hotbar[this.selectedSlot];
    const heldDef = BLOCKS[heldId];
    const action = resolveSecondaryActionKind({
      targetBlock: this.currentTarget ? this.currentTarget.block : null,
      heldDef,
      sneaking: this.sneaking,
      allowTntIgnite,
    });

    // 1. Right-clicking / F on Crafting Table or Stone Furnace opens the Workbench (unless sneaking)
    if (action === 'workbench') {
      this.toggleInventory();
      this.placeCooldown = 0.25;
      return;
    }

    // 2. Eating food restores Hunger & Health and clears starvation timer immediately!
    if (action === 'eat' && heldDef?.foodValue) {
      if (!this.hasItem(heldId)) {
        this.pushToast(`Out of ${heldDef.name}`);
        this.placeCooldown = 0.25;
        return;
      }
      if (
        !canEatFood({
          mode: this.mode,
          hunger: this.hunger,
          maxHunger: this.maxHunger,
          health: this.health,
          maxHealth: this.maxHealth,
          healValue: heldDef.healValue,
        })
      ) {
        this.pushToast('Already full!');
        this.placeCooldown = 0.35;
        return;
      }
      const prevHunger = this.hunger;
      this.hunger = Math.min(this.maxHunger, this.hunger + heldDef.foodValue);
      this.starveTimer = 0;
      this.exhaustion = 0;
      const healAmt = heldDef.healValue ?? 2;
      if (this.health < this.maxHealth) {
        this.health = Math.min(this.maxHealth, this.health + healAmt);
      }
      if (this.mode === 'survival') {
        this.inventory[heldId] = Math.max(0, (this.inventory[heldId] ?? 0) - 1);
        if (heldId === BlockId.RottenFlesh && Math.random() < 0.35) {
          this.exhaustion += 1.1;
        }
      }
      this.audio.playEat();
      this.viewmodel.triggerEat();
      _euler.set(this.pitch, this.yaw, 0, 'YXZ');
      _lookDir.set(0, 0, -1).applyEuler(_euler).normalize();
      this.particles.burst(
        this.pos.x + _lookDir.x * 0.7 - 0.5,
        this.pos.y + EYE_HEIGHT - 0.3,
        this.pos.z + _lookDir.z * 0.7 - 0.5,
        heldDef.particleColor,
        8,
        0.5,
      );
      const gained = this.hunger - prevHunger;
      this.pushToast(gained > 0 ? `Ate ${heldDef.name} (+${gained} Food)` : `Ate ${heldDef.name}`);
      this.placeCooldown = 0.4;
      this.emitHud();
      return;
    }

    // 3. Hunting Bow shoots physical 3D arrows!
    if (action === 'bow') {
      if (this.bowCooldown > 0) return;
      if (!this.hasItem(BlockId.Bow)) {
        this.pushToast('Craft a Hunting Bow first');
        this.placeCooldown = 0.25;
        return;
      }
      if (this.mode === 'survival' && (this.inventory[BlockId.Arrow] ?? 0) <= 0) {
        this.pushToast('Out of Arrows — craft more at Workbench');
        this.placeCooldown = 0.3;
        return;
      }
      _euler.set(this.pitch, this.yaw, 0, 'YXZ');
      _lookDir.set(0, 0, -1).applyEuler(_euler).normalize();
      const ox = this.pos.x + _lookDir.x * 0.65;
      const oy = this.pos.y + EYE_HEIGHT + this.eyeOffsetSmooth - 0.08 + _lookDir.y * 0.4;
      const oz = this.pos.z + _lookDir.z * 0.65;
      this.projectiles.spawnArrow(ox, oy, oz, _lookDir.x, _lookDir.y, _lookDir.z, 26, true, 6);
      if (this.mode === 'survival') {
        this.inventory[BlockId.Arrow] = Math.max(0, (this.inventory[BlockId.Arrow] ?? 0) - 1);
        this.exhaustion += 0.1;
      }
      this.audio.playBowShoot();
      this.viewmodel.triggerSwing(false);
      this.bowCooldown = 0.36;
      this.placeCooldown = 0.22;
      this.emitHud();
      return;
    }

    // 4. If not looking directly at a block, greet nearby passive wildlife
    if (action === 'greet' || !this.currentTarget) {
      const greeted = this.wildlife.interactNear(this.pos.x, this.pos.y, this.pos.z);
      if (greeted) {
        this.audio.playAnimalVoice(greeted.kind);
        this.particles.burst(greeted.x - 0.5, greeted.y - 0.5, greeted.z - 0.5, '#f26d7d', 6, 0.5);
        this.placeCooldown = 0.3;
      }
      return;
    }

    const hit = this.currentTarget;

    // 5. Bone Meal instantly matures Wheat or grows Oak Saplings into full trees!
    if (action === 'bone_meal') {
      if (!this.hasItem(BlockId.BoneMeal)) {
        this.pushToast('Out of Bone Meal');
        return;
      }
      if (hit.block === BlockId.Wheat0 || hit.block === BlockId.Wheat1) {
        const dirty = this.world.setBlock(hit.x, hit.y, hit.z, BlockId.Wheat2);
        for (const [cx, cz] of dirty) this.rebuildChunk(cx, cz);
        if (this.mode === 'survival') {
          this.inventory[BlockId.BoneMeal] = Math.max(0, (this.inventory[BlockId.BoneMeal] ?? 0) - 1);
        }
        this.particles.burst(hit.x, hit.y + 0.3, hit.z, '#52e068', 12, 0.7);
        this.audio.playBoneMeal();
        this.viewmodel.triggerSwing(false);
        this.placeCooldown = 0.22;
        this.pushToast('Wheat ripened!');
        this.emitHud();
        return;
      }
      if (hit.block === BlockId.OakSapling) {
        const dirty = this.world.growOakTree(hit.x, hit.y, hit.z, (bx, by, bz) =>
          this.isBlockOverlappingPlayer(bx, by, bz),
        );
        if (dirty.length === 0) {
          this.pushToast('Not enough room to grow Oak Tree');
          this.placeCooldown = 0.25;
          return;
        }
        for (const [cx, cz] of dirty) this.rebuildChunk(cx, cz);
        if (this.mode === 'survival') {
          this.inventory[BlockId.BoneMeal] = Math.max(0, (this.inventory[BlockId.BoneMeal] ?? 0) - 1);
        }
        this.particles.burst(hit.x, hit.y + 2, hit.z, '#52e068', 18, 1.2);
        this.audio.playBoneMeal();
        this.audio.playTreeGrow();
        this.viewmodel.triggerSwing(false);
        this.placeCooldown = 0.25;
        this.pushToast('Oak Tree grown!');
        this.emitHud();
        return;
      }
      this.pushToast('Use Bone Meal on Wheat or Oak Saplings');
      this.placeCooldown = 0.3;
      return;
    }

    // 6. Right-clicking TNT ignites it (ONLY when allowTntIgnite is true — F NEVER blows up TNT!)
    if (action === 'tnt') {
      if (allowTntIgnite) {
        this.igniteTnt(hit.x, hit.y, hit.z);
        this.placeCooldown = 0.25;
        return;
      }
      this.pushToast('F is safe — use Right-Click or X to ignite TNT');
      this.placeCooldown = 0.35;
      return;
    }

    // 7. Iron Hoe tills Grass / Dirt into moist Farmland!
    if (action === 'hoe' && heldDef) {
      if (!this.hasItem(heldId)) {
        this.pushToast(`Craft ${heldDef.name} first`);
        return;
      }
      if (hit.block === BlockId.Grass || hit.block === BlockId.Dirt) {
        const above = this.world.getBlock(hit.x, hit.y + 1, hit.z);
        if (above === BlockId.Air || above === BlockId.TallGrass) {
          const dirtySet = new Map<string, [number, number]>();
          if (above === BlockId.TallGrass) {
            for (const [cx, cz] of this.world.setBlock(hit.x, hit.y + 1, hit.z, BlockId.Air)) {
              dirtySet.set(`${cx},${cz}`, [cx, cz]);
            }
          }
          for (const [cx, cz] of this.world.setBlock(hit.x, hit.y, hit.z, BlockId.Farmland)) {
            dirtySet.set(`${cx},${cz}`, [cx, cz]);
          }
          for (const [cx, cz] of dirtySet.values()) this.rebuildChunk(cx, cz);
          this.particles.burst(hit.x, hit.y + 0.4, hit.z, '#5c3c24', 10, 0.7);
          this.audio.playTill();
          this.viewmodel.triggerSwing(false);
          this.placeCooldown = 0.2;
          this.emitHud();
          return;
        }
      }
      return;
    }

    // 8. Planting Wheat Seeds onto Farmland (or auto-tilling Grass/Dirt for effortless farming!)
    if (action === 'plant_seeds' && heldDef?.plantsBlock) {
      if (!this.hasItem(heldId)) {
        this.pushToast(`Out of ${heldDef.name}`);
        return;
      }
      if (
        hit.block === BlockId.Farmland ||
        hit.block === BlockId.Grass ||
        hit.block === BlockId.Dirt
      ) {
        const px = hit.x;
        const py = hit.y + 1;
        const pz = hit.z;
        const above = this.world.getBlock(px, py, pz);
        if (this.world.inBounds(px, py, pz) && (above === BlockId.Air || above === BlockId.TallGrass)) {
          const dirtySet = new Map<string, [number, number]>();
          if (hit.block !== BlockId.Farmland) {
            for (const [cx, cz] of this.world.setBlock(hit.x, hit.y, hit.z, BlockId.Farmland)) {
              dirtySet.set(`${cx},${cz}`, [cx, cz]);
            }
          }
          for (const [cx, cz] of this.world.setBlock(px, py, pz, heldDef.plantsBlock)) {
            dirtySet.set(`${cx},${cz}`, [cx, cz]);
          }
          for (const [cx, cz] of dirtySet.values()) this.rebuildChunk(cx, cz);

          if (this.mode === 'survival') {
            this.inventory[heldId] = Math.max(0, (this.inventory[heldId] ?? 0) - 1);
          }
          this.particles.burst(px, py, pz, '#7dc44b', 7, 0.55);
          this.audio.playPlant();
          this.viewmodel.triggerSwing(false);
          this.placeCooldown = 0.18;
          this.blocksPlaced++;
          this.emitHud();
          return;
        }
      } else {
        this.pushToast('Plant seeds on Farmland, Grass, or Dirt');
        this.placeCooldown = 0.35;
        return;
      }
    }

    // 9. Place held block or plant (Sapling, Poppy, Dandelion, Torch, TallGrass)
    const blockToPlace = heldId;
    const def = heldDef;
    if (!def || !def.placeable) return;

    if (!this.hasItem(blockToPlace)) {
      this.pushToast(`Out of ${def.name}`);
      return;
    }

    // Placing onto TallGrass replaces it directly instead of floating awkwardly beside it
    const replaceTallGrass = hit.block === BlockId.TallGrass && blockToPlace !== BlockId.TallGrass;
    if (!replaceTallGrass && hit.nx === 0 && hit.ny === 0 && hit.nz === 0) return;

    const px = replaceTallGrass ? hit.x : hit.x + hit.nx;
    const py = replaceTallGrass ? hit.y : hit.y + hit.ny;
    const pz = replaceTallGrass ? hit.z : hit.z + hit.nz;
    if (!this.world.inBounds(px, py, pz)) return;

    // Never overwrite existing solid blocks or place crossPlants underwater
    const existing = this.world.getBlock(px, py, pz);
    const cellCheck = canPlaceBlockInCell(existing, def);
    if (!cellCheck.ok) {
      if (cellCheck.reason === 'underwater') {
        this.pushToast('Cannot place underwater');
        this.placeCooldown = 0.25;
      }
      return;
    }

    // Enforce soil requirement for saplings & flowers
    if (def.requiresSoil) {
      const below = this.world.getBlock(px, py - 1, pz);
      if (below !== BlockId.Grass && below !== BlockId.Dirt && below !== BlockId.Farmland) {
        this.pushToast(`Plant ${def.name} on Grass, Dirt, or Farmland`);
        this.placeCooldown = 0.3;
        return;
      }
    }

    // Prevent placing solid block inside player's body
    if (def.solid && this.isBlockOverlappingPlayer(px, py, pz)) {
      return;
    }

    if (this.mode === 'creative') {
      this.undoStack.push({ x: px, y: py, z: pz, prevBlock: existing });
      if (this.undoStack.length > 40) this.undoStack.shift();
    }

    const dirtyChunks = this.world.setBlock(px, py, pz, blockToPlace);
    for (const [cx, cz] of dirtyChunks) this.rebuildChunk(cx, cz);

    if (this.mode === 'survival') {
      this.inventory[blockToPlace] = Math.max(0, (this.inventory[blockToPlace] ?? 0) - 1);
    }

    if (blockToPlace === BlockId.Water) {
      this.audio.playSplash();
      this.particles.burst(px, py, pz, '#60b6ff', 8, 0.7);
    } else if (def.requiresSoil) {
      this.audio.playPlant();
      this.particles.burst(px, py, pz, def.particleColor, 6, 0.5);
    } else {
      this.audio.playPlace(def.sound);
    }
    this.viewmodel.triggerSwing(false);
    this.placeCooldown = 0.16;
    this.blocksPlaced++;
    this.syncDynamicLights();
    this.emitHud();
  }

  private igniteTnt(x: number, y: number, z: number, fuse = 2.2) {
    if (this.world.getBlock(x, y, z) !== BlockId.TNT) return;
    if (!this.tntManager.spawn(x, y, z, fuse)) {
      this.pushToast('Too many active TNTs');
      return;
    }
    const dirtySet = new Map<string, [number, number]>();
    for (const [cx, cz] of this.world.setBlock(x, y, z, BlockId.Air)) {
      dirtySet.set(`${cx},${cz}`, [cx, cz]);
    }
    const above = this.world.getBlock(x, y + 1, z);
    if (above !== BlockId.Air && BLOCKS[above]?.requiresSoil) {
      for (const [cx, cz] of this.world.setBlock(x, y + 1, z, BlockId.Air)) {
        dirtySet.set(`${cx},${cz}`, [cx, cz]);
      }
      this.spawnBlockDrops(x, y + 1, z, above);
    }
    for (const [cx, cz] of dirtySet.values()) this.rebuildChunk(cx, cz);
    this.audio.playFuse();
    this.syncDynamicLights();
    this.pushToast('TNT Ignited — Stand Back!');
  }

  private detonateTnt(
    cx: number,
    cy: number,
    cz: number,
    cause = 'Blew up',
    radius = 3.5,
    playerMaxDmg = 11,
  ) {
    const rCeil = Math.ceil(radius);
    const dirtySet = new Set<string>();
    const dirtyCoords: [number, number][] = [];
    const chainTnts: [number, number, number][] = [];

    const ix0 = Math.floor(cx);
    const iy0 = Math.floor(cy);
    const iz0 = Math.floor(cz);

    const markDirty = (chunks: [number, number][]) => {
      for (const [ccx, ccz] of chunks) {
        const k = `${ccx},${ccz}`;
        if (!dirtySet.has(k)) {
          dirtySet.add(k);
          dirtyCoords.push([ccx, ccz]);
        }
      }
    };

    for (let dx = -rCeil; dx <= rCeil; dx++) {
      for (let dy = -rCeil; dy <= rCeil; dy++) {
        for (let dz = -rCeil; dz <= rCeil; dz++) {
          const dist = Math.hypot(dx, dy, dz);
          if (dist > radius + (Math.random() - 0.5) * 0.65) continue;
          const bx = ix0 + dx;
          const by = iy0 + dy;
          const bz = iz0 + dz;
          const b = this.world.getBlock(bx, by, bz);
          if (b === BlockId.Air || b === BlockId.Water || BLOCKS[b]?.blastResistant) continue;

          if (b === BlockId.TNT) {
            chainTnts.push([bx, by, bz]);
            continue;
          }

          markDirty(this.world.setBlock(bx, by, bz, BlockId.Air));
          if (Math.random() < 0.3) {
            this.spawnBlockDrops(bx, by, bz, b);
          }

          // Uproot floating soil-dependent crops/plants above blasted terrain
          const above = this.world.getBlock(bx, by + 1, bz);
          if (above !== BlockId.Air && BLOCKS[above]?.requiresSoil) {
            markDirty(this.world.setBlock(bx, by + 1, bz, BlockId.Air));
            this.spawnBlockDrops(bx, by + 1, bz, above);
          }
        }
      }
    }

    let spawnedChainCount = 0;
    for (const [tx, ty, tz] of chainTnts) {
      if (this.tntManager.spawn(tx, ty, tz, 0.55)) {
        markDirty(this.world.setBlock(tx, ty, tz, BlockId.Air));
        const above = this.world.getBlock(tx, ty + 1, tz);
        if (above !== BlockId.Air && BLOCKS[above]?.requiresSoil) {
          markDirty(this.world.setBlock(tx, ty + 1, tz, BlockId.Air));
          this.spawnBlockDrops(tx, ty + 1, tz, above);
        }
        spawnedChainCount++;
      }
    }
    for (const [ccx, ccz] of dirtyCoords) this.rebuildChunk(ccx, ccz);
    if (spawnedChainCount > 0) this.audio.playFuse();

    this.particles.burst(cx - 0.5, cy - 0.5, cz - 0.5, '#ff8e3c', 28, 2.3);
    this.particles.burst(cx - 0.5, cy - 0.5, cz - 0.5, '#7c828a', 26, 2.0);
    this.audio.playExplosion();
    this.hitstopTimer = 0.045;

    // Blast damage to nearby mobs (both passive & hostile)
    const mobResults = this.wildlife.damageInRadius(cx, cy, cz, radius + 2.4, 16);
    for (const mr of mobResults) {
      if (mr.killed) {
        for (const dropId of mr.drops) {
          this.droppedItems.spawn(dropId, mr.x, mr.y, mr.z, 1);
        }
        this.addXp(mr.xp || 3);
      }
    }

    const playerDist = Math.hypot(this.pos.x - cx, this.pos.y + 1 - cy, this.pos.z - cz);
    this.shakeIntensity = Math.min(0.32, Math.max(0.05, 1.25 / Math.max(1.4, playerDist)));

    const blastReach = radius + 3.0;
    if (this.mode === 'survival' && playerDist < blastReach) {
      const dmg = Math.max(2, Math.round(((blastReach - playerDist) / blastReach) * playerMaxDmg));
      const kx = (this.pos.x - cx) / Math.max(0.4, playerDist);
      const kz = (this.pos.z - cz) / Math.max(0.4, playerDist);
      this.vel.x += kx * 7.5;
      this.vel.z += kz * 7.5;
      this.vel.y = Math.max(this.vel.y, 5.2);
      this.applyDamage(dmg, cause);
    }

    this.syncDynamicLights();
    this.emitHud();
  }

  private isBlockOverlappingPlayer(bx: number, by: number, bz: number): boolean {
    return overlapsPlayerBox(
      bx,
      by,
      bz,
      this.pos.x,
      this.pos.y,
      this.pos.z,
      PLAYER_RADIUS,
      PLAYER_HEIGHT,
    );
  }

  private collidesAt(x: number, y: number, z: number): boolean {
    const minX = Math.floor(x - PLAYER_RADIUS);
    const maxX = Math.floor(x + PLAYER_RADIUS);
    const minY = Math.floor(y + 0.002);
    const maxY = Math.floor(y + PLAYER_HEIGHT - 0.02);
    const minZ = Math.floor(z - PLAYER_RADIUS);
    const maxZ = Math.floor(z + PLAYER_RADIUS);

    for (let bx = minX; bx <= maxX; bx++) {
      for (let by = minY; by <= maxY; by++) {
        for (let bz = minZ; bz <= maxZ; bz++) {
          const b = this.world.getBlock(bx, by, bz);
          if (BLOCKS[b]?.solid) return true;
        }
      }
    }
    return false;
  }

  private hasSolidGroundBelow(x: number, y: number, z: number): boolean {
    return this.collidesAt(x, y - 0.25, z);
  }

  private sampleWaterState(x: number, y: number, z: number): {
    inWater: boolean;
    underwater: boolean;
    surfaceY: number;
  } {
    const r = PLAYER_RADIUS * 0.72;
    const eyeY = y + EYE_HEIGHT + this.eyeOffsetSmooth;
    const sampleYLevels = [y + 0.06, y + 0.65, y + 1.2, eyeY];
    const offsets: [number, number][] = [
      [0, 0],
      [-r, -r],
      [r, -r],
      [-r, r],
      [r, r],
    ];

    let maxWaterSurfaceY = -Infinity;
    let bodyTouchesWater = false;
    let eyesTouchWater = false;

    for (const sy of sampleYLevels) {
      for (const [ox, oz] of offsets) {
        const bx = Math.floor(x + ox);
        const by = Math.floor(sy);
        const bz = Math.floor(z + oz);
        if (this.world.getBlock(bx, by, bz) === BlockId.Water) {
          let topY = by;
          while (
            topY + 1 < WORLD_HEIGHT &&
            this.world.getBlock(bx, topY + 1, bz) === BlockId.Water
          ) {
            topY++;
          }
          const surfaceY = topY + 0.88;
          if (surfaceY > maxWaterSurfaceY) {
            maxWaterSurfaceY = surfaceY;
          }
          if (y < surfaceY - 0.04) {
            bodyTouchesWater = true;
          }
          if (sy === eyeY && eyeY < surfaceY - 0.03) {
            eyesTouchWater = true;
          }
        }
      }
    }

    return {
      inWater: bodyTouchesWater,
      underwater: eyesTouchWater,
      surfaceY: maxWaterSurfaceY,
    };
  }

  private updatePlayerPhysics(dt: number) {
    const keyTurnSpeed = 2.05;
    if (this.heldKeys.has('ArrowLeft')) this.yaw += keyTurnSpeed * dt;
    if (this.heldKeys.has('ArrowRight')) this.yaw -= keyTurnSpeed * dt;
    if (this.heldKeys.has('ArrowUp'))
      this.pitch = Math.min(Math.PI / 2 - 0.04, this.pitch + keyTurnSpeed * 0.8 * dt);
    if (this.heldKeys.has('ArrowDown'))
      this.pitch = Math.max(-Math.PI / 2 + 0.04, this.pitch - keyTurnSpeed * 0.8 * dt);

    const forward = (this.heldKeys.has('KeyW') ? 1 : 0) - (this.heldKeys.has('KeyS') ? 1 : 0);
    const strafe = (this.heldKeys.has('KeyD') ? 1 : 0) - (this.heldKeys.has('KeyA') ? 1 : 0);
    this.sneaking = this.heldKeys.has('KeyC') && !this.flying;
    const canSprint = this.mode === 'creative' || this.hunger > 4;
    const sprinting =
      canSprint &&
      (this.heldKeys.has('ShiftLeft') || this.heldKeys.has('ShiftRight')) &&
      forward > 0 &&
      !this.flying &&
      !this.sneaking;

    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    let wishX = -sinY * forward + cosY * strafe;
    let wishZ = -cosY * forward - sinY * strafe;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 0) {
      wishX /= wishLen;
      wishZ /= wishLen;
    }

    const water = this.sampleWaterState(this.pos.x, this.pos.y, this.pos.z);
    const inWater = water.inWater && !this.flying;
    const prevInWater = this.wasInWater;
    this.wasInWater = inWater;
    this.underwater = water.underwater && !this.flying;

    // Cushion high falls on water entry + spawn splash particles & audio
    if (!prevInWater && inWater) {
      if (this.vel.y < -3.2) {
        this.audio.playSplash();
        this.particles.burst(this.pos.x - 0.5, water.surfaceY - 0.4, this.pos.z - 0.5, '#86d2ff', 14, 1.15);
      }
      if (this.vel.y < -4.0) {
        this.vel.y = Math.max(this.vel.y * 0.32, -3.6);
      }
      this.vel.x *= 0.72;
      this.vel.z *= 0.72;
      this.wasFalling = false;
    }

    // Explicit ground probe BEFORE jump handling (eliminates high-Hz framerate onGround flicker!)
    const groundedNow =
      !this.flying &&
      this.vel.y <= 0.05 &&
      this.collidesAt(this.pos.x, this.pos.y - 0.04, this.pos.z);
    if (groundedNow) {
      this.onGround = true;
      this.coyoteTimer = inWater ? 0 : 0.13;
    }

    const moveSpeed = this.flying
      ? FLY_SPEED
      : inWater
        ? this.sneaking
          ? WALK_SPEED * 0.52
          : sprinting
            ? WALK_SPEED * 0.92
            : WALK_SPEED * 0.68
        : this.sneaking
          ? SNEAK_SPEED
          : sprinting
            ? SPRINT_SPEED
            : WALK_SPEED;

    const accel = this.flying ? 15.0 : inWater ? 9.5 : this.onGround ? 15.0 : 7.2;
    const damp = 1 - Math.exp(-accel * dt);
    this.vel.x += (wishX * moveSpeed - this.vel.x) * damp;
    this.vel.z += (wishZ * moveSpeed - this.vel.z) * damp;

    if (this.jumpCooldown > 0) this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);

    // Vertical velocity: Flight / Buoyant Swimming + Diving / Land Jumping
    if (this.flying) {
      const up =
        (this.heldKeys.has('Space') ? 1 : 0) -
        (this.heldKeys.has('KeyC') || this.heldKeys.has('ShiftLeft') ? 1 : 0);
      this.vel.y += (up * FLY_SPEED * 0.85 - this.vel.y) * (1 - Math.exp(-10 * dt));
      this.wasFalling = false;
    } else if (inWater) {
      this.wasFalling = false;
      const depthBelowSurface = water.surfaceY - this.pos.y;
      if (this.heldKeys.has('Space')) {
        // Swim upward, and tread smoothly at the water surface instead of jittering in/out of the water voxel
        if (depthBelowSurface < 0.72) {
          const targetY = water.surfaceY - 0.55;
          const surfaceHoldVy = THREE.MathUtils.clamp((targetY - this.pos.y) * 6.5, -1.2, 4.4);
          this.vel.y = THREE.MathUtils.lerp(this.vel.y, surfaceHoldVy, 1 - Math.exp(-11 * dt));
        } else {
          this.vel.y = THREE.MathUtils.lerp(this.vel.y, 5.2, 1 - Math.exp(-10 * dt));
        }
        this.onGround = false;
      } else if (this.sneaking) {
        // Dive downward smoothly with C
        this.vel.y = THREE.MathUtils.lerp(this.vel.y, -4.6, 1 - Math.exp(-9 * dt));
      } else if (groundedNow) {
        this.vel.y = 0;
      } else {
        // Gentle sink / natural underwater drag
        this.vel.y = THREE.MathUtils.lerp(this.vel.y, -1.65, 1 - Math.exp(-5.5 * dt));
      }
    } else {
      if (!groundedNow) {
        this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
      }
      if (this.jumpBufferTimer > 0) {
        this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
      }

      const wantsJump = this.jumpBufferTimer > 0 || this.heldKeys.has('Space');
      if (wantsJump && this.coyoteTimer > 0 && this.jumpCooldown <= 0) {
        this.vel.y = JUMP_SPEED;
        this.onGround = false;
        this.coyoteTimer = 0;
        this.jumpBufferTimer = 0;
        this.jumpCooldown = 0.14;
        this.wasFalling = false;
        this.audio.playJump();
        if (this.mode === 'survival') {
          this.exhaustion += sprinting ? 0.32 : 0.18;
        }
      } else if (!groundedNow) {
        this.vel.y -= GRAVITY * dt;
        if (this.vel.y < -36) this.vel.y = -36;
      } else {
        this.vel.y = 0;
      }

      if (!this.onGround && this.vel.y < -1) {
        if (!this.wasFalling) {
          this.wasFalling = true;
          this.fallStartY = this.pos.y;
        } else {
          this.fallStartY = Math.max(this.fallStartY, this.pos.y);
        }
      }
    }

    // Resolve X axis (with Sneak edge-guard)
    const nextX = THREE.MathUtils.clamp(
      this.pos.x + this.vel.x * dt,
      MIN_WORLD_X + 1.5,
      MAX_WORLD_X - 0.5,
    );
    const blockedEdgeX =
      !inWater &&
      this.sneaking &&
      this.onGround &&
      !this.hasSolidGroundBelow(nextX, this.pos.y, this.pos.z);
    let collidedHoriz = false;
    if (!blockedEdgeX && !this.collidesAt(nextX, this.pos.y, this.pos.z)) {
      this.pos.x = nextX;
    } else {
      if (!blockedEdgeX && Math.abs(wishX) > 0.1) collidedHoriz = true;
      this.vel.x = 0;
    }

    // Resolve Z axis (with Sneak edge-guard)
    const nextZ = THREE.MathUtils.clamp(
      this.pos.z + this.vel.z * dt,
      MIN_WORLD_Z + 1.5,
      MAX_WORLD_Z - 0.5,
    );
    const blockedEdgeZ =
      !inWater &&
      this.sneaking &&
      this.onGround &&
      !this.hasSolidGroundBelow(this.pos.x, this.pos.y, nextZ);
    if (!blockedEdgeZ && !this.collidesAt(this.pos.x, this.pos.y, nextZ)) {
      this.pos.z = nextZ;
    } else {
      if (!blockedEdgeZ && Math.abs(wishZ) > 0.1) collidedHoriz = true;
      this.vel.z = 0;
    }

    // Shoreline auto-vault: pushing against a 1-block bank while swimming/holding Space hops cleanly onto land!
    if (
      (inWater || prevInWater) &&
      !this.flying &&
      collidedHoriz &&
      wishLen > 0.1 &&
      (this.heldKeys.has('Space') || water.surfaceY - this.pos.y < 1.1)
    ) {
      const probeX = THREE.MathUtils.clamp(
        this.pos.x + wishX * 0.35,
        MIN_WORLD_X + 1.5,
        MAX_WORLD_X - 0.5,
      );
      const probeZ = THREE.MathUtils.clamp(
        this.pos.z + wishZ * 0.35,
        MIN_WORLD_Z + 1.5,
        MAX_WORLD_Z - 0.5,
      );
      if (!this.collidesAt(probeX, this.pos.y + 1.05, probeZ)) {
        this.vel.y = Math.max(this.vel.y, 7.6);
      }
    }

    // Sub-stepped Y sweep with clean integer landing snap
    const totalDy = this.vel.y * dt;
    let landed = false;
    if (Math.abs(totalDy) > 1e-5) {
      const steps = Math.max(1, Math.ceil(Math.abs(totalDy) / 0.14));
      const stepDy = totalDy / steps;

      for (let s = 0; s < steps; s++) {
        // Allow Y sweep down to 0.0 so falling onto Bedrock at y=0 triggers collision and landing damage
        const candidateY = THREE.MathUtils.clamp(this.pos.y + stepDy, 0.0, WORLD_HEIGHT + 22);
        if (!this.collidesAt(this.pos.x, candidateY, this.pos.z)) {
          this.pos.y = candidateY;
        } else {
          if (stepDy < 0) {
            // Exact clean integer block-top snap
            this.pos.y = Math.floor(candidateY + 0.001) + 1.0;
            this.onGround = true;
            landed = true;
          }
          this.vel.y = 0;
          break;
        }
      }
    }

    if (!landed && this.vel.y <= 0.01 && !this.flying) {
      this.onGround = this.collidesAt(this.pos.x, this.pos.y - 0.04, this.pos.z);
    } else if (this.vel.y > 0.01) {
      this.onGround = false;
    }

    if (landed && this.wasFalling && this.mode === 'survival' && !inWater) {
      const dropDist = this.fallStartY - this.pos.y;
      if (dropDist > 3.8) {
        const dmg = Math.min(40, Math.floor((dropDist - 3.0) * 1.2));
        if (dmg > 0) this.applyDamage(dmg, 'Fell from a high place');
      }
    }
    if (landed) this.wasFalling = false;

    // Underwater oxygen bubbles & Survival Hunger (time-based drain + lethal starvation!)
    if (this.mode === 'survival') {
      if (this.underwater) {
        this.oxygenDrainAccum += dt;
        if (this.oxygenDrainAccum >= 1.5) {
          this.oxygenDrainAccum = 0;
          if (this.oxygen > 0) {
            this.oxygen--;
          } else {
            this.applyDamage(2, 'Drowned underwater');
          }
          this.emitHud();
        }
      } else if (this.oxygen < this.maxOxygen) {
        this.oxygenDrainAccum += dt;
        if (this.oxygenDrainAccum >= 0.35) {
          this.oxygenDrainAccum = 0;
          this.oxygen = Math.min(this.maxOxygen, this.oxygen + 1);
          this.emitHud();
        }
      }

      // Steady time-based hunger metabolism (drains over time even when idle, faster when moving/swimming/sprinting)
      const horizSpeedNow = Math.hypot(this.vel.x, this.vel.z);
      this.exhaustion += 0.12 * dt;
      if (horizSpeedNow > 0.5 && !this.flying) {
        this.exhaustion += (sprinting ? 0.3 : inWater ? 0.11 : 0.06) * dt;
      }

      if (this.exhaustion >= 1.8) {
        this.exhaustion -= 1.8;
        if (this.hunger > 0) {
          this.hunger = Math.max(0, this.hunger - 1);
          if (this.hunger === 4) {
            this.pushToast('Getting hungry — eat food to sprint!');
          } else if (this.hunger === 0) {
            this.pushToast('Starving to death! Eat food now!');
          }
          this.emitHud();
        }
      }

      // Natural health regen when well-fed (hunger >= 14)
      if (this.hunger >= 14 && this.health < this.maxHealth && this.health > 0 && !this.underwater) {
        this.regenTimer += dt;
        if (this.regenTimer >= 3.0) {
          this.regenTimer = 0;
          this.health = Math.min(this.maxHealth, this.health + 1);
          this.exhaustion += 0.55;
          this.emitHud();
        }
      } else {
        this.regenTimer = 0;
      }

      // LETHAL starvation damage when food bar runs out (hunger === 0 -> drains HP all the way to 0 = Death!)
      if (this.hunger === 0 && this.health > 0) {
        this.starveTimer += dt;
        if (this.starveTimer >= 2.2) {
          this.starveTimer = 0;
          this.applyDamage(2, 'Starved to death');
        }
      } else {
        this.starveTimer = 0;
      }
    }

    // Smooth sneak eye dip & sprint FOV kick
    const targetEyeOff = this.sneaking && !inWater ? -0.24 : 0;
    this.eyeOffsetSmooth += (targetEyeOff - this.eyeOffsetSmooth) * (1 - Math.exp(-14 * dt));

    const targetFov = this.underwater ? 66 : sprinting ? (inWater ? 74 : 78) : 72;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-10 * dt));
      this.camera.updateProjectionMatrix();
    }

    // Material-aware footsteps & water swimming strokes
    const horizSpeed = Math.hypot(this.vel.x, this.vel.z);
    if ((this.onGround || inWater) && horizSpeed > 0.7 && !this.flying) {
      this.stepAccum += horizSpeed * dt;
      if (this.stepAccum >= (inWater ? 2.35 : 2.15)) {
        this.stepAccum = 0;
        const under = this.world.getBlock(this.pos.x, this.pos.y - 0.2, this.pos.z);
        this.audio.playStep(inWater ? 'water' : BLOCKS[under]?.sound ?? 'grass');
      }
    }
  }

  private applyDamage(amount: number, cause = 'Died in the wild') {
    if (this.screen !== 'playing' || amount <= 0) return;
    this.health = Math.max(0, this.health - amount);
    this.damageFlash = 0.85;
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.14);
    this.audio.playHurt();
    if (this.health <= 0) {
      this.deathCause = cause;
      this.screen = 'gameover';
      this.isMiningHeld = false;
      this.heldKeys.clear();
      this.exitPointerLockSafe();
      this.persistNow();
    }
    this.emitHud();
  }

  /** Real-time growth tick for planted Wheat crops and Oak Saplings */
  private updateCropGrowth(dt: number) {
    this.growthTimer += dt;
    if (this.growthTimer < 2.2) return;
    this.growthTimer = 0;

    if (this.world.growableBlocks.size === 0) return;
    const entries = Array.from(this.world.growableBlocks.values());
    const dirtyMap = new Map<string, [number, number]>();

    for (const [gx, gy, gz] of entries) {
      const id = this.world.getBlock(gx, gy, gz);
      if (id === BlockId.Wheat0 || id === BlockId.Wheat1) {
        if (Math.random() < 0.22) {
          const next = id === BlockId.Wheat0 ? BlockId.Wheat1 : BlockId.Wheat2;
          for (const [cx, cz] of this.world.setBlock(gx, gy, gz, next)) {
            dirtyMap.set(`${cx},${cz}`, [cx, cz]);
          }
          this.particles.burst(gx, gy, gz, next === BlockId.Wheat2 ? '#f0ca4d' : '#7ac943', 4, 0.4);
        }
      } else if (id === BlockId.OakSapling) {
        if (Math.random() < 0.14) {
          const grownChunks = this.world.growOakTree(gx, gy, gz, (bx, by, bz) =>
            this.isBlockOverlappingPlayer(bx, by, bz),
          );
          if (grownChunks.length > 0) {
            for (const [cx, cz] of grownChunks) {
              dirtyMap.set(`${cx},${cz}`, [cx, cz]);
            }
            this.particles.burst(gx, gy + 2, gz, '#52a33a', 14, 1.1);
            if (Math.hypot(this.pos.x - gx, this.pos.z - gz) < 28) {
              this.audio.playTreeGrow();
            }
          }
        }
      }
    }

    for (const [cx, cz] of dirtyMap.values()) {
      this.rebuildChunk(cx, cz);
    }
  }

  /** Simulates water gravity (falling into open spaces) and lateral spreading */
  private updateWaterFlow(dt: number) {
    if (this.waterSoundCooldown > 0) {
      this.waterSoundCooldown = Math.max(0, this.waterSoundCooldown - dt);
    }
    this.waterFlowTimer += dt;
    if (this.waterFlowTimer < 0.13) return;
    this.waterFlowTimer = 0;

    const { dirtyChunks, flowedPoints } = this.world.stepWaterFlow(48);
    if (dirtyChunks.length === 0) return;

    for (const [cx, cz] of dirtyChunks) {
      this.rebuildChunk(cx, cz);
    }

    if (flowedPoints.length > 0) {
      let playedNearbySound = false;
      const sampleStep = Math.max(1, Math.floor(flowedPoints.length / 4));
      for (let i = 0; i < flowedPoints.length; i += sampleStep) {
        const [fx, fy, fz] = flowedPoints[i];
        const dist = Math.hypot(this.pos.x - (fx + 0.5), this.pos.y - fy, this.pos.z - (fz + 0.5));
        if (dist < 22) {
          this.particles.burst(fx, fy + 0.45, fz, '#60b6ff', 3, 0.35);
          if (!playedNearbySound && dist < 16 && this.waterSoundCooldown <= 0) {
            this.audio.playSplash();
            this.waterSoundCooldown = 0.65;
            playedNearbySound = true;
          }
        }
      }
    }
  }

  private updateTargetingAndMining(dt: number) {
    if (this.creativeBreakCooldown > 0) this.creativeBreakCooldown -= dt;
    if (this.attackCooldown > 0) this.attackCooldown -= dt;
    if (this.bowCooldown > 0) this.bowCooldown -= dt;
    if (this.playerHurtCooldown > 0) this.playerHurtCooldown -= dt;
    if (this.placeCooldown > 0) this.placeCooldown -= dt;

    _euler.set(this.pitch, this.yaw, 0, 'YXZ');
    _lookDir.set(0, 0, -1).applyEuler(_euler).normalize();

    const eyeX = this.pos.x;
    const eyeY = this.pos.y + EYE_HEIGHT + this.eyeOffsetSmooth;
    const eyeZ = this.pos.z;

    const hit = this.world.raycast(eyeX, eyeY, eyeZ, _lookDir.x, _lookDir.y, _lookDir.z, 6.2);
    const mobHit = this.wildlife.raycastMob(eyeX, eyeY, eyeZ, _lookDir.x, _lookDir.y, _lookDir.z, 4.8);

    if (mobHit && (!hit || mobHit.distance < hit.distance + 0.15)) {
      this.currentMobTarget = mobHit;
      this.currentTarget = null;
      this.highlightBox.visible = false;
    } else {
      this.currentMobTarget = null;
      this.currentTarget = hit;
      if (hit && !this.photoMode) {
        this.highlightBox.visible = true;
        this.highlightBox.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
      } else {
        this.highlightBox.visible = false;
      }
    }

    if (this.isMiningHeld && this.currentMobTarget && this.attackCooldown <= 0) {
      this.tryAttackMob();
      return;
    }

    if (this.isMiningHeld && this.currentTarget) {
      const target = this.currentTarget;
      const def = BLOCKS[target.block];
      if (!def || def.unbreakable) {
        this.miningProgress = 0;
        this.crackMesh.visible = false;
        return;
      }

      if (this.mode === 'creative') {
        if (this.creativeBreakCooldown <= 0) this.tryInstantBreak();
        return;
      }

      const key = `${target.x},${target.y},${target.z}`;
      if (key !== this.miningKey) {
        this.miningKey = key;
        this.miningProgress = 0;
        this.mineTickAccum = 0;
      }

      // Tool speed multiplier when matching preferred tool AND owned in Survival!
      const heldId = this.hotbar[this.selectedSlot];
      const heldDef = BLOCKS[heldId];
      const toolBoost =
        this.hasItem(heldId) && heldDef?.isTool && heldDef.toolKind && heldDef.toolKind === def.preferredTool
          ? heldDef.toolSpeed ?? 2.5
          : 1.0;

      this.miningProgress += (dt * toolBoost) / Math.max(0.08, def.hardness);
      this.mineTickAccum += dt;
      if (this.mineTickAccum >= 0.17) {
        this.mineTickAccum = 0;
        this.audio.playMineTick(def.sound);
        this.particles.burst(
          target.x + target.nx * 0.45,
          target.y + target.ny * 0.45,
          target.z + target.nz * 0.45,
          def.particleColor,
          3,
        );
      }

      const stage = Math.min(5, Math.floor(this.miningProgress * 6));
      this.crackMaterial.map = this.textures.crackTextures[stage];
      this.crackMaterial.needsUpdate = true;
      this.crackMesh.position.set(target.x + 0.5, target.y + 0.5, target.z + 0.5);
      this.crackMesh.visible = true;

      if (this.miningProgress >= 1.0) {
        this.breakBlockAt(target.x, target.y, target.z, target.block);
        this.miningKey = '';
      }
    } else {
      this.miningProgress = 0;
      this.crackMesh.visible = false;
    }
  }

  /** Assigns pooled warm PointLights to the 4 nearest Glow Lanterns + held Lantern light */
  private syncDynamicLights() {
    if (!this.world) return;
    const refX = this.screen === 'title' ? 4 : this.pos.x;
    const refY = this.screen === 'title' ? 23 : this.pos.y + 1;
    const refZ = this.screen === 'title' ? 2 : this.pos.z;

    const candidates: { x: number; y: number; z: number; dSq: number }[] = [];
    for (const [lx, ly, lz] of this.world.lightSources.values()) {
      const dx = lx - refX;
      const dy = ly - refY;
      const dz = lz - refZ;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < 34 * 34) {
        candidates.push({ x: lx, y: ly, z: lz, dSq });
      }
    }
    candidates.sort((a, b) => a.dSq - b.dSq);

    const flicker = 0.92 + Math.sin(this.elapsed * 7.5) * 0.08;
    for (let i = 0; i < this.lanternLights.length; i++) {
      const pl = this.lanternLights[i];
      if (i < candidates.length) {
        const c = candidates[i];
        pl.position.set(c.x, c.y + 0.15, c.z);
        pl.intensity = 5.5 * flicker;
        pl.visible = true;
      } else {
        pl.visible = false;
      }
    }

    const heldId = this.hotbar[this.selectedSlot];
    const holdingLight =
      this.screen === 'playing' &&
      this.hasItem(heldId) &&
      (heldId === BlockId.Lantern || heldId === BlockId.Torch || heldId === BlockId.JackOLantern);
    this.handheldLight.visible = holdingLight;
    if (holdingLight) {
      this.handheldLight.position.set(this.pos.x, this.pos.y + 1.4, this.pos.z);
      this.handheldLight.intensity = 4.2 * flicker;
    }
  }

  private updateAtmosphere(dt: number) {
    if (this.autoCycleTime && this.screen !== 'paused' && this.screen !== 'gameover') {
      this.timeOfDay = (this.timeOfDay + dt / 360) % 1;
    }

    const sunAngle = (this.timeOfDay - 0.25) * Math.PI * 2;
    const sunElev = Math.sin(sunAngle);
    const sunHoriz = Math.cos(sunAngle);

    const anchorX = this.screen === 'title' ? 4 : this.pos.x;
    const anchorZ = this.screen === 'title' ? 2 : this.pos.z;

    this.sunMesh.position.set(anchorX + sunHoriz * 118, 20 + sunElev * 118, anchorZ - 38);
    this.moonMesh.position.set(anchorX - sunHoriz * 118, 20 - sunElev * 118, anchorZ + 38);

    const dayFactor = THREE.MathUtils.smoothstep(sunElev, -0.15, 0.35);
    const sunsetFactor = Math.max(0, 1 - Math.abs(sunElev - 0.05) * 4.5);

    _skyColor.copy(_nightSky).lerp(_daySky, dayFactor).lerp(_sunsetSky, sunsetFactor * 0.72);
    if (this.underwater && this.screen === 'playing') {
      _skyColor.lerp(_underwaterSky, 0.75);
      this.fog.near = 4;
      this.fog.far = 26;
    } else {
      this.fog.near = 48;
      this.fog.far = 118;
    }

    (this.scene.background as THREE.Color).copy(_skyColor);
    this.fog.color.copy(_skyColor);

    if (sunElev >= -0.05) {
      this.sunLight.position.set(
        anchorX + sunHoriz * 68,
        Math.max(12, 22 + sunElev * 68),
        anchorZ - 26,
      );
      _sunColor.copy(_daySun).lerp(_sunsetSun, sunsetFactor * 0.85);
      this.sunLight.color.copy(_sunColor);
      this.sunLight.intensity = 0.5 + dayFactor * 1.95;
    } else {
      this.sunLight.position.set(
        anchorX - sunHoriz * 68,
        Math.max(14, 22 - sunElev * 68),
        anchorZ + 26,
      );
      this.sunLight.color.copy(_moonSun);
      this.sunLight.intensity = 0.55;
    }
    this.sunLight.target.position.set(anchorX, 20, anchorZ);

    _hemiSky.setHex(0x2d3f66).lerp(_hemiSkyDay, dayFactor);
    _hemiGround.setHex(0x1b2029).lerp(_hemiGroundDay, dayFactor);
    this.hemiLight.color.copy(_hemiSky);
    this.hemiLight.groundColor.copy(_hemiGround);
    this.hemiLight.intensity = 0.38 + dayFactor * 0.55;
    this.scene.environmentIntensity = 0.22 + dayFactor * 0.28;

    const nightFactor = Math.max(0, 1 - dayFactor * 1.5);
    (this.starPoints.material as THREE.PointsMaterial).opacity = nightFactor;
    this.starPoints.position.set(anchorX, 15, anchorZ);

    // Subtle animated water surface shimmer
    this.waterMaterial.roughness = 0.14 + Math.sin(this.elapsed * 2.2) * 0.04;
    this.waterMaterial.opacity = 0.84 + Math.sin(this.elapsed * 1.6) * 0.03;

    // Meadow fireflies at dusk & night
    this.fireflies?.update(this.elapsed, nightFactor + sunsetFactor * 0.45);

    // Cottage chimney rising smoke
    if (this.world?.chimneyTop) {
      this.chimneySmokeTimer += dt;
      if (this.chimneySmokeTimer >= 0.55) {
        this.chimneySmokeTimer = 0;
        const [sx, sy, sz] = this.world.chimneyTop;
        this.particles.spawnSmoke(sx, sy, sz, '#dadfe6');
      }
    }

    _cloudTint
      .setHex(0x3a4866)
      .lerp(_cloudDay, dayFactor)
      .lerp(_cloudSunset, sunsetFactor * 0.6);
    this.clouds.update(dt, _cloudTint);
  }

  private getHeadingLabel(): string {
    const deg = (((-this.yaw * 180) / Math.PI) % 360 + 360) % 360;
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return dirs[Math.round(deg / 45) % 8];
  }

  private getTimeLabel(): string {
    const t = this.timeOfDay;
    if (t >= 0.2 && t < 0.34) return 'Dawn';
    if (t >= 0.34 && t < 0.66) return 'Day';
    if (t >= 0.66 && t < 0.8) return 'Dusk';
    return 'Night';
  }

  private emitHud() {
    const lvl = this.getLevelInfo();
    this.onHudUpdate({
      screen: this.screen,
      mode: this.mode,
      preset: this.preset,
      pointerLocked: this.pointerLocked,
      flying: this.flying,
      sneaking: this.sneaking,
      underwater: this.underwater,
      photoMode: this.photoMode,
      showMinimap: this.showMinimap,
      health: this.health,
      maxHealth: this.maxHealth,
      hunger: this.hunger,
      maxHunger: this.maxHunger,
      oxygen: this.oxygen,
      maxOxygen: this.maxOxygen,
      xp: this.xp,
      level: lvl.level,
      xpProgress: lvl.progress,
      damageFlash: this.damageFlash,
      coords: [Math.floor(this.pos.x), Math.floor(this.pos.y), Math.floor(this.pos.z)],
      yaw: this.yaw,
      headingLabel: this.getHeadingLabel(),
      biome: this.world ? this.world.getBiomeAt(this.pos.x, this.pos.z) : 'Meadow Valley',
      timeLabel: this.getTimeLabel(),
      timeOfDay: this.timeOfDay,
      hotbar: [...this.hotbar],
      selectedSlot: this.selectedSlot,
      inventory: { ...this.inventory },
      targetBlockName: this.currentTarget ? BLOCKS[this.currentTarget.block]?.name ?? null : null,
      targetMobName: this.currentMobTarget ? this.currentMobTarget.label : null,
      targetMobHostile: this.currentMobTarget ? this.currentMobTarget.hostile : false,
      targetMobHp: this.currentMobTarget ? this.currentMobTarget.mob.hp : 0,
      targetMobMaxHp: this.currentMobTarget ? this.currentMobTarget.mob.maxHp : 0,
      targetIsTnt: this.currentTarget?.block === BlockId.TNT,
      miningProgress: this.miningProgress,
      muted: this.audio.muted,
      blocksPlaced: this.blocksPlaced,
      blocksMined: this.blocksMined,
      seed: this.seed,
      toastText: this.toastText,
      deathCause: this.deathCause,
      webglLost: this.webglLost,
    });
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (this.webglLost || gl.isContextLost() || typeof gl.fenceSync !== 'function') {
      this.pendingSync = releaseWebGLSync(gl, this.pendingSync);
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    this.pendingSync = releaseWebGLSync(gl, this.pendingSync);
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    this.pendingSync = sync;
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      if (this.webglLost || gl.isContextLost()) {
        this.pendingSync = releaseWebGLSync(gl, this.pendingSync);
        this.frameId = window.setTimeout(cb, 80);
        return;
      }
      const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        this.pendingSync = releaseWebGLSync(gl, this.pendingSync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = () => {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.elapsed += dt;

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastText = null;
      }
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
    } else {
      if (this.screen === 'title') {
        this.titleAngle += dt * 0.11;
        const radius = 24;
        const camX = 3.5 + Math.cos(this.titleAngle) * radius;
        const camZ = 4 + Math.sin(this.titleAngle) * radius;
        const camY = 30 + Math.sin(this.titleAngle * 1.4) * 2.0;
        this.camera.position.set(camX, camY, camZ);
        this.camera.lookAt(3.5, 22.8, 2.5);
        this.wildlife.update(dt, this.world, 4, 24, 2, false);
        this.particles.update(dt);
        this.updateAtmosphere(dt * 0.35);
      } else if (this.screen === 'playing') {
        this.updatePlayerPhysics(dt);
        this.updateTargetingAndMining(dt);
        this.updateCropGrowth(dt);
        this.updateWaterFlow(dt);
        const canHarmPlayer = this.mode === 'survival';
        this.wildlife.update(dt, this.world, this.pos.x, this.pos.y, this.pos.z, canHarmPlayer, {
          onPlayerMeleeHit: (damage, knockX, knockZ, mobName, mobKind) => {
            if (!canHarmPlayer || this.playerHurtCooldown > 0) return;
            this.playerHurtCooldown = 0.55;
            this.vel.x += knockX * 6.5;
            this.vel.z += knockZ * 6.5;
            this.vel.y = Math.max(this.vel.y, 4.2);
            this.audio.playMobHit(mobKind);
            this.applyDamage(damage, `Slain by a ${mobName}`);
          },
          onShootArrow: (ox, oy, oz, dx, dy, dz) => {
            this.projectiles.spawnArrow(ox, oy, oz, dx, dy, dz, 19, false, 3);
            this.audio.playBowShoot();
          },
          onCreeperHiss: () => {
            this.audio.playCreeperHiss();
            this.pushToast('Creeper hissing — run!');
          },
          onCreeperExplode: (ex, ey, ez) => {
            this.detonateTnt(ex, ey, ez, 'Blown up by a Creeper', 3.4, 14);
          },
        });
        this.projectiles.update(
          dt,
          this.world,
          this.wildlife,
          this.pos.x,
          this.pos.y,
          this.pos.z,
          canHarmPlayer,
          (damage, knockX, knockZ) => {
            if (!canHarmPlayer || this.playerHurtCooldown > 0) return;
            this.playerHurtCooldown = 0.45;
            const kLen = Math.hypot(knockX, knockZ) || 1;
            this.vel.x += (knockX / kLen) * 5.2;
            this.vel.z += (knockZ / kLen) * 5.2;
            this.audio.playArrowHit();
            this.applyDamage(damage, 'Shot by a Skeleton');
          },
          (mob: MobActor, damage, knockX, knockZ, hitX, hitY, hitZ) => {
            const res = this.wildlife.damageMob(mob, damage, knockX, knockZ);
            if (!res) return;
            this.audio.playArrowHit();
            this.audio.playMobHit(res.kind);
            this.particles.burst(hitX - 0.5, hitY - 0.5, hitZ - 0.5, '#ef4444', 10, 1.1);
            if (res.killed) {
              this.particles.burst(res.x - 0.5, res.y - 0.2, res.z - 0.5, '#f5efe6', 16, 1.3);
              for (const dropId of res.drops) {
                this.droppedItems.spawn(dropId, res.x, res.y, res.z, 1);
              }
              this.addXp(res.xp || 4);
              if (this.currentMobTarget?.mob === mob) this.currentMobTarget = null;
            }
          },
          (bx, by, bz) => {
            this.particles.burst(bx - 0.5, by - 0.5, bz - 0.5, '#cbd5e1', 5, 0.55);
            this.audio.playArrowHit();
          },
        );
        this.droppedItems.update(
          dt,
          this.world,
          this.pos.x,
          this.pos.y,
          this.pos.z,
          (itemId, count) => this.collectItem(itemId, count),
        );
        this.particles.update(dt);
        this.tntManager.update(dt, this.world, this.particles, (x, y, z) =>
          this.detonateTnt(x, y, z, 'Blew up from TNT', 3.5, 11),
        );
        this.updateAtmosphere(dt);

        this.respawnCheckTimer += dt;
        if (this.respawnCheckTimer >= 7.5) {
          this.respawnCheckTimer = 0;
          const isNight = this.timeOfDay < 0.22 || this.timeOfDay > 0.72;
          this.wildlife.ensurePopulation(this.world, this.pos.x, this.pos.z, isNight);
        }

        this.shakeIntensity *= Math.exp(-14 * dt);
        if (this.damageFlash > 0) this.damageFlash = Math.max(0, this.damageFlash - dt * 2.4);

        const shakeX = (Math.random() - 0.5) * this.shakeIntensity;
        const shakeY = (Math.random() - 0.5) * this.shakeIntensity;

        this.camera.position.set(
          this.pos.x + shakeX,
          this.pos.y + EYE_HEIGHT + this.eyeOffsetSmooth + shakeY,
          this.pos.z,
        );
        this.camera.rotation.order = 'YXZ';
        this.camera.rotation.y = this.yaw;
        this.camera.rotation.x = this.pitch;
        this.camera.rotation.z = shakeX * 0.25;

        const speedRatio = Math.min(1, Math.hypot(this.vel.x, this.vel.z) / WALK_SPEED);
        this.viewmodel.update(
          dt,
          this.onGround ? speedRatio : 0.15,
          this.isMiningHeld && !!this.currentTarget,
        );

        this.lightSyncTimer += dt;
        if (this.lightSyncTimer >= 0.18) {
          this.lightSyncTimer = 0;
          this.syncDynamicLights();
        }

        this.saveTimer += dt;
        if (this.saveTimer >= 10) {
          this.saveTimer = 0;
          this.persistNow();
        }
      } else {
        this.particles.update(dt);
      }
    }

    this.hudSyncTimer += dt;
    if (this.hudSyncTimer >= 0.1) {
      this.hudSyncTimer = 0;
      this.emitHud();
    }

    if (!this.webglLost) {
      this.renderer.render(this.scene, this.camera);
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.exitPointerLockSafe();
    this.persistNow();
    this.audio.dispose();

    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    this.pendingSync = releaseWebGLSync(gl, this.pendingSync);

    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);

    const dom = this.renderer.domElement;
    dom.removeEventListener('mousedown', this.onMouseDownBound);
    dom.removeEventListener('wheel', this.onWheelBound);
    dom.removeEventListener('contextmenu', this.onContextMenuBound);
    dom.removeEventListener('webglcontextlost', this.onContextLostBound);
    dom.removeEventListener('webglcontextrestored', this.onContextRestoredBound);

    for (const entry of this.chunkMeshes.values()) {
      entry.solid?.geometry.dispose();
      entry.foliage?.geometry.dispose();
      entry.water?.geometry.dispose();
      entry.glass?.geometry.dispose();
    }
    this.chunkMeshes.clear();

    this.solidMaterial.dispose();
    this.foliageMaterial.dispose();
    this.waterMaterial.dispose();
    this.glassMaterial.dispose();
    this.textures.dispose();
    this.wildlife.dispose();
    this.fireflies?.dispose();
    this.viewmodel.dispose();
    this.droppedItems.dispose();
    this.particles.dispose();
    this.clouds.dispose();
    this.tntManager.dispose();
    this.projectiles.dispose();
    this.highlightBox.geometry.dispose();
    (this.highlightBox.material as THREE.Material).dispose();
    this.crackMesh.geometry.dispose();
    this.crackMaterial.dispose();
    this.sunMesh.geometry.dispose();
    (this.sunMesh.material as THREE.Material).dispose();
    this.moonMesh.geometry.dispose();
    (this.moonMesh.material as THREE.Material).dispose();
    this.starPoints.geometry.dispose();
    (this.starPoints.material as THREE.Material).dispose();
    this.sunLight.dispose();
    this.scene.environment?.dispose();
    this.renderer.dispose();

    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
