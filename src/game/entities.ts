import * as THREE from 'three';
import { ATLAS_GRID, BLOCKS, BlockId } from './blocks';
import { MAX_WORLD_X, MAX_WORLD_Z, MIN_WORLD_X, MIN_WORLD_Z, VoxelWorld, WATER_LEVEL, WORLD_HEIGHT } from './world';

/**
 * Composite 3-12 part procedural 3D models & pooled effects:
 * 1) WildlifeManager (Passive: Sheep, Pig, Chicken, Cow, Wolf + Lethal Hostile: Zombie, Skeleton, Creeper, Spider)
 * 2) ProjectileManager (Physical 3D voxel arrows fired by Skeletons & Player Bow)
 * 3) FirstPersonViewmodel (Composite Tools, Swords, Bow, Item Cards, & 3D Held Blocks)
 * 4) DroppedItemManager (Spinning collectible 3D drops with wall-safe physics & magnetism)
 * 5) BlockParticlePool, VoxelClouds, MeadowFireflies, PrimedTntManager
 */

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export const MAX_PRIMED_TNT = 64;

export function hasLineOfSight(
  world: VoxelWorld,
  ox: number,
  oy: number,
  oz: number,
  tx: number,
  ty: number,
  tz: number,
): boolean {
  if (BLOCKS[world.getBlock(ox, oy, oz)]?.solid) return false;
  const dx = tx - ox;
  const dy = ty - oy;
  const dz = tz - oz;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.001) return true;
  const hit = world.raycast(ox, oy, oz, dx / dist, dy / dist, dz / dist, dist, true);
  return hit === null || hit.distance >= dist - 0.05;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(10, 14, 18, 0.52)');
  grad.addColorStop(0.65, 'rgba(10, 14, 18, 0.2)');
  grad.addColorStop(1, 'rgba(10, 14, 18, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export type MobKind =
  | 'sheep'
  | 'pig'
  | 'chicken'
  | 'cow'
  | 'wolf'
  | 'zombie'
  | 'skeleton'
  | 'creeper'
  | 'spider';

export function isHostileKind(kind: MobKind): boolean {
  return kind === 'zombie' || kind === 'skeleton' || kind === 'creeper' || kind === 'spider';
}

export function getMobLabel(kind: MobKind): string {
  switch (kind) {
    case 'sheep':
      return 'Sheep';
    case 'pig':
      return 'Pig';
    case 'chicken':
      return 'Chicken';
    case 'cow':
      return 'Cow';
    case 'wolf':
      return 'Wolf';
    case 'zombie':
      return 'Zombie';
    case 'skeleton':
      return 'Skeleton';
    case 'creeper':
      return 'Creeper';
    case 'spider':
      return 'Spider';
  }
}

export interface MobActor {
  id: number;
  kind: MobKind;
  hostile: boolean;
  angry: boolean;
  group: THREE.Group;
  bodyMeshes: THREE.Mesh[];
  originalMats: THREE.Material[];
  legs: THREE.Mesh[];
  arms?: THREE.Mesh[];
  wings?: THREE.Mesh[];
  eyeMeshes?: THREE.Mesh[];
  head: THREE.Group;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  targetYaw: number;
  moveTimer: number;
  moving: boolean;
  walkPhase: number;
  speed: number;
  voiceCooldown: number;
  hp: number;
  maxHp: number;
  radius: number;
  height: number;
  hitFlashTimer: number;
  panicTimer: number;
  attackCooldown: number;
  fuseTimer: number;
  hissPlayed: boolean;
}

export interface MobHitInfo {
  mob: MobActor;
  distance: number;
  label: string;
  hostile: boolean;
}

export interface MobDamageResult {
  killed: boolean;
  kind: MobKind;
  hostile: boolean;
  x: number;
  y: number;
  z: number;
  drops: BlockId[];
  xp: number;
}

export interface MobUpdateCallbacks {
  onPlayerMeleeHit: (
    damage: number,
    knockX: number,
    knockZ: number,
    mobLabel: string,
    kind: MobKind,
  ) => void;
  onShootArrow: (
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
  ) => void;
  onCreeperHiss: (x: number, y: number, z: number) => void;
  onCreeperExplode: (x: number, y: number, z: number) => void;
}

export class WildlifeManager {
  public readonly group = new THREE.Group();
  private mobs: MobActor[] = [];
  private nextMobId = 1;
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];
  private shadowTex: THREE.CanvasTexture;

  // Shared passive materials
  private matWool: THREE.MeshStandardMaterial;
  private matSkin: THREE.MeshStandardMaterial;
  private matHoof: THREE.MeshStandardMaterial;
  private matEye: THREE.MeshStandardMaterial;
  private matPig: THREE.MeshStandardMaterial;
  private matSnout: THREE.MeshStandardMaterial;
  private matPigHoof: THREE.MeshStandardMaterial;
  private matFeather: THREE.MeshStandardMaterial;
  private matBeak: THREE.MeshStandardMaterial;
  private matComb: THREE.MeshStandardMaterial;
  private matCowHide: THREE.MeshStandardMaterial;
  private matCowSpot: THREE.MeshStandardMaterial;
  private matHorn: THREE.MeshStandardMaterial;
  private matWolfFur: THREE.MeshStandardMaterial;
  private matWolfBelly: THREE.MeshStandardMaterial;
  private matWolfNose: THREE.MeshStandardMaterial;
  private matRedEye: THREE.MeshStandardMaterial;

  // Shared hostile materials
  private matZombieSkin: THREE.MeshStandardMaterial;
  private matZombieShirt: THREE.MeshStandardMaterial;
  private matZombiePants: THREE.MeshStandardMaterial;
  private matBone: THREE.MeshStandardMaterial;
  private matBoneDark: THREE.MeshStandardMaterial;
  private matBowWood: THREE.MeshStandardMaterial;
  private matCreeperMain: THREE.MeshStandardMaterial;
  private matCreeperSpot: THREE.MeshStandardMaterial;
  private matSpiderBody: THREE.MeshStandardMaterial;
  private matSpiderLeg: THREE.MeshStandardMaterial;
  private matShadow: THREE.MeshBasicMaterial;
  private matHurt: THREE.MeshStandardMaterial;
  private matFlashWhite: THREE.MeshBasicMaterial;

  // Shared geometries
  private geoShadow: THREE.PlaneGeometry;
  private geoEye: THREE.BoxGeometry;

  private geoSheepBody: THREE.BoxGeometry;
  private geoSheepFleece: THREE.BoxGeometry;
  private geoSheepTail: THREE.BoxGeometry;
  private geoSheepSkull: THREE.BoxGeometry;
  private geoSheepCrown: THREE.BoxGeometry;
  private geoSheepEar: THREE.BoxGeometry;
  private geoSheepLeg: THREE.BoxGeometry;
  private geoSheepHoof: THREE.BoxGeometry;

  private geoPigBody: THREE.BoxGeometry;
  private geoPigTail: THREE.BoxGeometry;
  private geoPigSkull: THREE.BoxGeometry;
  private geoPigSnout: THREE.BoxGeometry;
  private geoPigEar: THREE.BoxGeometry;
  private geoPigLeg: THREE.BoxGeometry;
  private geoPigHoof: THREE.BoxGeometry;

  private geoChickBody: THREE.BoxGeometry;
  private geoChickHead: THREE.BoxGeometry;
  private geoChickBeak: THREE.BoxGeometry;
  private geoChickComb: THREE.BoxGeometry;
  private geoChickWing: THREE.BoxGeometry;
  private geoChickLeg: THREE.BoxGeometry;

  private geoCowBody: THREE.BoxGeometry;
  private geoCowSpot: THREE.BoxGeometry;
  private geoCowUdder: THREE.BoxGeometry;
  private geoCowSkull: THREE.BoxGeometry;
  private geoCowHorn: THREE.BoxGeometry;
  private geoCowLeg: THREE.BoxGeometry;

  private geoWolfBody: THREE.BoxGeometry;
  private geoWolfCollar: THREE.BoxGeometry;
  private geoWolfTail: THREE.BoxGeometry;
  private geoWolfHead: THREE.BoxGeometry;
  private geoWolfSnout: THREE.BoxGeometry;
  private geoWolfEar: THREE.BoxGeometry;
  private geoWolfLeg: THREE.BoxGeometry;

  private geoHumanHead: THREE.BoxGeometry;
  private geoHumanTorso: THREE.BoxGeometry;
  private geoHumanArm: THREE.BoxGeometry;
  private geoHumanLeg: THREE.BoxGeometry;

  private geoSkelRib: THREE.BoxGeometry;
  private geoSkelSpine: THREE.BoxGeometry;
  private geoSkelLimb: THREE.BoxGeometry;
  private geoSkelBow: THREE.BoxGeometry;

  private geoCreeperBody: THREE.BoxGeometry;
  private geoCreeperHead: THREE.BoxGeometry;
  private geoCreeperFoot: THREE.BoxGeometry;
  private geoCreeperMouth: THREE.BoxGeometry;
  private geoCreeperPatch: THREE.BoxGeometry;

  private geoSpiderHead: THREE.BoxGeometry;
  private geoSpiderThorax: THREE.BoxGeometry;
  private geoSpiderAbdomen: THREE.BoxGeometry;
  private geoSpiderLeg: THREE.BoxGeometry;

  constructor(world: VoxelWorld) {
    this.shadowTex = createContactShadowTexture();
    this.matShadow = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
    });
    this.matWool = new THREE.MeshStandardMaterial({ color: 0xf2efe8, roughness: 0.94, metalness: 0.0 });
    this.matSkin = new THREE.MeshStandardMaterial({ color: 0xcda993, roughness: 0.72, metalness: 0.0 });
    this.matHoof = new THREE.MeshStandardMaterial({ color: 0x3a3430, roughness: 0.5, metalness: 0.08 });
    this.matEye = new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.18, metalness: 0.1 });
    this.matPig = new THREE.MeshStandardMaterial({ color: 0xe6a19c, roughness: 0.76, metalness: 0.0 });
    this.matSnout = new THREE.MeshStandardMaterial({ color: 0xd98784, roughness: 0.52, metalness: 0.04 });
    this.matPigHoof = new THREE.MeshStandardMaterial({ color: 0x6b4c49, roughness: 0.55, metalness: 0.05 });
    this.matFeather = new THREE.MeshStandardMaterial({ color: 0xf7f5f0, roughness: 0.88, metalness: 0.0 });
    this.matBeak = new THREE.MeshStandardMaterial({ color: 0xe8a838, roughness: 0.48, metalness: 0.05 });
    this.matComb = new THREE.MeshStandardMaterial({ color: 0xd63c34, roughness: 0.65, metalness: 0.0 });
    this.matCowHide = new THREE.MeshStandardMaterial({ color: 0x4f3524, roughness: 0.86, metalness: 0.0 });
    this.matCowSpot = new THREE.MeshStandardMaterial({ color: 0xe8e2d8, roughness: 0.9, metalness: 0.0 });
    this.matHorn = new THREE.MeshStandardMaterial({ color: 0xd9d2c2, roughness: 0.45, metalness: 0.08 });
    this.matWolfFur = new THREE.MeshStandardMaterial({ color: 0xa8a6a1, roughness: 0.9, metalness: 0.0 });
    this.matWolfBelly = new THREE.MeshStandardMaterial({ color: 0xd8d5cc, roughness: 0.92, metalness: 0.0 });
    this.matWolfNose = new THREE.MeshStandardMaterial({ color: 0x262422, roughness: 0.4, metalness: 0.05 });
    this.matRedEye = new THREE.MeshStandardMaterial({
      color: 0xff2b2b,
      emissive: new THREE.Color(0xd91818),
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });

    this.matZombieSkin = new THREE.MeshStandardMaterial({ color: 0x5c8c49, roughness: 0.82, metalness: 0.0 });
    this.matZombieShirt = new THREE.MeshStandardMaterial({ color: 0x257882, roughness: 0.88, metalness: 0.0 });
    this.matZombiePants = new THREE.MeshStandardMaterial({ color: 0x3b3578, roughness: 0.9, metalness: 0.0 });
    this.matBone = new THREE.MeshStandardMaterial({ color: 0xe3dfd2, roughness: 0.68, metalness: 0.05 });
    this.matBoneDark = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.75, metalness: 0.0 });
    this.matBowWood = new THREE.MeshStandardMaterial({ color: 0x7c5329, roughness: 0.82, metalness: 0.0 });
    this.matCreeperMain = new THREE.MeshStandardMaterial({ color: 0x43a834, roughness: 0.88, metalness: 0.0 });
    this.matCreeperSpot = new THREE.MeshStandardMaterial({ color: 0x2e7a24, roughness: 0.92, metalness: 0.0 });
    this.matSpiderBody = new THREE.MeshStandardMaterial({ color: 0x29252b, roughness: 0.76, metalness: 0.08 });
    this.matSpiderLeg = new THREE.MeshStandardMaterial({ color: 0x1c181e, roughness: 0.62, metalness: 0.12 });

    this.matHurt = new THREE.MeshStandardMaterial({
      color: 0xf05252,
      emissive: new THREE.Color(0x991b1b),
      emissiveIntensity: 0.9,
      roughness: 0.6,
      metalness: 0.0,
    });
    this.matFlashWhite = new THREE.MeshBasicMaterial({ color: 0xf8fff4 });

    this.materials.push(
      this.matShadow,
      this.matWool,
      this.matSkin,
      this.matHoof,
      this.matEye,
      this.matPig,
      this.matSnout,
      this.matPigHoof,
      this.matFeather,
      this.matBeak,
      this.matComb,
      this.matCowHide,
      this.matCowSpot,
      this.matHorn,
      this.matWolfFur,
      this.matWolfBelly,
      this.matWolfNose,
      this.matRedEye,
      this.matZombieSkin,
      this.matZombieShirt,
      this.matZombiePants,
      this.matBone,
      this.matBoneDark,
      this.matBowWood,
      this.matCreeperMain,
      this.matCreeperSpot,
      this.matSpiderBody,
      this.matSpiderLeg,
      this.matHurt,
      this.matFlashWhite,
    );

    this.geoShadow = new THREE.PlaneGeometry(1.15, 1.45);
    this.geoShadow.rotateX(-Math.PI / 2);
    this.geoEye = new THREE.BoxGeometry(0.08, 0.08, 0.05);

    this.geoSheepBody = new THREE.BoxGeometry(0.76, 0.56, 1.02);
    this.geoSheepFleece = new THREE.BoxGeometry(0.82, 0.44, 0.78);
    this.geoSheepTail = new THREE.BoxGeometry(0.2, 0.18, 0.18);
    this.geoSheepSkull = new THREE.BoxGeometry(0.42, 0.4, 0.44);
    this.geoSheepCrown = new THREE.BoxGeometry(0.46, 0.18, 0.34);
    this.geoSheepEar = new THREE.BoxGeometry(0.14, 0.1, 0.16);
    this.geoSheepLeg = new THREE.BoxGeometry(0.18, 0.44, 0.18);
    this.geoSheepLeg.translate(0, -0.22, 0);
    this.geoSheepHoof = new THREE.BoxGeometry(0.19, 0.1, 0.19);
    this.geoSheepHoof.translate(0, -0.4, 0);

    this.geoPigBody = new THREE.BoxGeometry(0.66, 0.48, 0.94);
    this.geoPigTail = new THREE.BoxGeometry(0.12, 0.12, 0.14);
    this.geoPigSkull = new THREE.BoxGeometry(0.44, 0.42, 0.42);
    this.geoPigSnout = new THREE.BoxGeometry(0.24, 0.18, 0.12);
    this.geoPigEar = new THREE.BoxGeometry(0.14, 0.12, 0.08);
    this.geoPigLeg = new THREE.BoxGeometry(0.18, 0.34, 0.18);
    this.geoPigLeg.translate(0, -0.17, 0);
    this.geoPigHoof = new THREE.BoxGeometry(0.19, 0.08, 0.19);
    this.geoPigHoof.translate(0, -0.31, 0);

    this.geoChickBody = new THREE.BoxGeometry(0.38, 0.34, 0.48);
    this.geoChickHead = new THREE.BoxGeometry(0.24, 0.26, 0.24);
    this.geoChickBeak = new THREE.BoxGeometry(0.14, 0.08, 0.12);
    this.geoChickComb = new THREE.BoxGeometry(0.07, 0.09, 0.14);
    this.geoChickWing = new THREE.BoxGeometry(0.06, 0.22, 0.34);
    this.geoChickLeg = new THREE.BoxGeometry(0.07, 0.24, 0.07);
    this.geoChickLeg.translate(0, -0.12, 0);

    this.geoCowBody = new THREE.BoxGeometry(0.84, 0.66, 1.24);
    this.geoCowSpot = new THREE.BoxGeometry(0.86, 0.3, 0.44);
    this.geoCowUdder = new THREE.BoxGeometry(0.32, 0.14, 0.34);
    this.geoCowSkull = new THREE.BoxGeometry(0.48, 0.48, 0.44);
    this.geoCowHorn = new THREE.BoxGeometry(0.09, 0.2, 0.09);
    this.geoCowLeg = new THREE.BoxGeometry(0.2, 0.56, 0.2);
    this.geoCowLeg.translate(0, -0.28, 0);

    this.geoWolfBody = new THREE.BoxGeometry(0.46, 0.42, 0.84);
    this.geoWolfCollar = new THREE.BoxGeometry(0.52, 0.46, 0.32);
    this.geoWolfTail = new THREE.BoxGeometry(0.14, 0.14, 0.46);
    this.geoWolfHead = new THREE.BoxGeometry(0.38, 0.36, 0.36);
    this.geoWolfSnout = new THREE.BoxGeometry(0.2, 0.16, 0.22);
    this.geoWolfEar = new THREE.BoxGeometry(0.1, 0.14, 0.08);
    this.geoWolfLeg = new THREE.BoxGeometry(0.14, 0.38, 0.14);
    this.geoWolfLeg.translate(0, -0.19, 0);

    this.geoHumanHead = new THREE.BoxGeometry(0.48, 0.48, 0.48);
    this.geoHumanTorso = new THREE.BoxGeometry(0.5, 0.68, 0.28);
    this.geoHumanArm = new THREE.BoxGeometry(0.2, 0.64, 0.2);
    this.geoHumanArm.translate(0, -0.26, 0);
    this.geoHumanLeg = new THREE.BoxGeometry(0.22, 0.68, 0.22);
    this.geoHumanLeg.translate(0, -0.34, 0);

    this.geoSkelRib = new THREE.BoxGeometry(0.42, 0.1, 0.2);
    this.geoSkelSpine = new THREE.BoxGeometry(0.12, 0.66, 0.12);
    this.geoSkelLimb = new THREE.BoxGeometry(0.12, 0.66, 0.12);
    this.geoSkelLimb.translate(0, -0.3, 0);
    this.geoSkelBow = new THREE.BoxGeometry(0.08, 0.56, 0.14);

    this.geoCreeperBody = new THREE.BoxGeometry(0.48, 0.78, 0.32);
    this.geoCreeperHead = new THREE.BoxGeometry(0.52, 0.52, 0.52);
    this.geoCreeperFoot = new THREE.BoxGeometry(0.22, 0.38, 0.24);
    this.geoCreeperFoot.translate(0, -0.19, 0);
    this.geoCreeperMouth = new THREE.BoxGeometry(0.22, 0.18, 0.04);
    this.geoCreeperPatch = new THREE.BoxGeometry(0.5, 0.22, 0.34);

    this.geoSpiderHead = new THREE.BoxGeometry(0.46, 0.38, 0.46);
    this.geoSpiderThorax = new THREE.BoxGeometry(0.38, 0.32, 0.34);
    this.geoSpiderAbdomen = new THREE.BoxGeometry(0.68, 0.48, 0.78);
    this.geoSpiderLeg = new THREE.BoxGeometry(0.68, 0.1, 0.1);
    this.geoSpiderLeg.translate(0.32, 0, 0);

    this.geometries.push(
      this.geoShadow,
      this.geoEye,
      this.geoSheepBody,
      this.geoSheepFleece,
      this.geoSheepTail,
      this.geoSheepSkull,
      this.geoSheepCrown,
      this.geoSheepEar,
      this.geoSheepLeg,
      this.geoSheepHoof,
      this.geoPigBody,
      this.geoPigTail,
      this.geoPigSkull,
      this.geoPigSnout,
      this.geoPigEar,
      this.geoPigLeg,
      this.geoPigHoof,
      this.geoChickBody,
      this.geoChickHead,
      this.geoChickBeak,
      this.geoChickComb,
      this.geoChickWing,
      this.geoChickLeg,
      this.geoCowBody,
      this.geoCowSpot,
      this.geoCowUdder,
      this.geoCowSkull,
      this.geoCowHorn,
      this.geoCowLeg,
      this.geoWolfBody,
      this.geoWolfCollar,
      this.geoWolfTail,
      this.geoWolfHead,
      this.geoWolfSnout,
      this.geoWolfEar,
      this.geoWolfLeg,
      this.geoHumanHead,
      this.geoHumanTorso,
      this.geoHumanArm,
      this.geoHumanLeg,
      this.geoSkelRib,
      this.geoSkelSpine,
      this.geoSkelLimb,
      this.geoSkelBow,
      this.geoCreeperBody,
      this.geoCreeperHead,
      this.geoCreeperFoot,
      this.geoCreeperMouth,
      this.geoCreeperPatch,
      this.geoSpiderHead,
      this.geoSpiderThorax,
      this.geoSpiderAbdomen,
      this.geoSpiderLeg,
    );

    const spawnSpots: [number, number, MobKind][] = [
      // Passive meadow fauna near homestead
      [11, 8, 'sheep'],
      [16, 3, 'cow'],
      [-3, -9, 'sheep'],
      [14, -7, 'pig'],
      [-8, -4, 'pig'],
      [8, 17, 'chicken'],
      [13, 14, 'chicken'],
      [21, 12, 'cow'],
      [-14, -12, 'wolf'],
      [24, -14, 'sheep'],
      [-16, 18, 'cow'],
      [19, -18, 'wolf'],
      // Hostile lethal monsters lurking in the outer wilds (22-36 blocks away from porch)
      [-22, -18, 'zombie'],
      [28, 22, 'creeper'],
      [-26, 20, 'skeleton'],
      [26, -24, 'spider'],
    ];

    for (const [sx, sz, kind] of spawnSpots) {
      this.spawnMobAt(world, sx, sz, kind);
    }
  }

  private spawnMobAt(world: VoxelWorld, sx: number, sz: number, kind: MobKind): boolean {
    if (Math.abs(sx) > 50 || Math.abs(sz) > 50) return false;
    const sy = world.getSurfaceHeight(sx, sz);
    if (sy <= WATER_LEVEL && world.preset !== 'flat') return false;
    // Ensure head clearance and dry ground for mobs
    const b1 = world.getBlock(sx, sy + 1, sz);
    const b2 = world.getBlock(sx, sy + 2, sz);
    if (
      BLOCKS[b1]?.solid ||
      BLOCKS[b2]?.solid ||
      b1 === BlockId.Water ||
      b2 === BlockId.Water
    ) {
      return false;
    }

    const x = sx + 0.5;
    const y = sy + 1;
    const z = sz + 0.5;
    let actor: MobActor;
    switch (kind) {
      case 'sheep':
        actor = this.createSheep(x, y, z);
        break;
      case 'pig':
        actor = this.createPig(x, y, z);
        break;
      case 'chicken':
        actor = this.createChicken(x, y, z);
        break;
      case 'cow':
        actor = this.createCow(x, y, z);
        break;
      case 'wolf':
        actor = this.createWolf(x, y, z);
        break;
      case 'zombie':
        actor = this.createZombie(x, y, z);
        break;
      case 'skeleton':
        actor = this.createSkeleton(x, y, z);
        break;
      case 'creeper':
        actor = this.createCreeper(x, y, z);
        break;
      case 'spider':
        actor = this.createSpider(x, y, z);
        break;
    }
    this.mobs.push(actor);
    this.group.add(actor.group);
    return true;
  }

  private createSheep(x: number, y: number, z: number): MobActor {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const shadow = new THREE.Mesh(this.geoShadow, this.matShadow);
    shadow.position.y = 0.025;
    root.add(shadow);

    const body = new THREE.Mesh(this.geoSheepBody, this.matWool);
    body.position.set(0, 0.68, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    root.add(body);

    const fleece = new THREE.Mesh(this.geoSheepFleece, this.matWool);
    fleece.position.set(0, 0.72, 0.03);
    fleece.castShadow = true;
    root.add(fleece);

    const tail = new THREE.Mesh(this.geoSheepTail, this.matWool);
    tail.position.set(0, 0.72, -0.56);
    root.add(tail);

    const head = new THREE.Group();
    head.position.set(0, 0.88, 0.52);
    const skull = new THREE.Mesh(this.geoSheepSkull, this.matSkin);
    skull.position.set(0, 0, 0.14);
    skull.castShadow = true;
    const crown = new THREE.Mesh(this.geoSheepCrown, this.matWool);
    crown.position.set(0, 0.2, 0.08);
    const earL = new THREE.Mesh(this.geoSheepEar, this.matSkin);
    earL.position.set(-0.24, 0.06, 0.06);
    const earR = new THREE.Mesh(this.geoSheepEar, this.matSkin);
    earR.position.set(0.24, 0.06, 0.06);
    const eyeL = new THREE.Mesh(this.geoEye, this.matEye);
    eyeL.position.set(-0.12, 0.04, 0.35);
    const eyeR = new THREE.Mesh(this.geoEye, this.matEye);
    eyeR.position.set(0.12, 0.04, 0.35);
    head.add(skull, crown, earL, earR, eyeL, eyeR);
    root.add(head);

    const legs: THREE.Mesh[] = [];
    for (const [lx, ly, lz] of [
      [-0.22, 0.44, 0.32],
      [0.22, 0.44, 0.32],
      [-0.22, 0.44, -0.32],
      [0.22, 0.44, -0.32],
    ]) {
      const leg = new THREE.Mesh(this.geoSheepLeg, this.matSkin);
      leg.position.set(lx, ly, lz);
      leg.castShadow = true;
      leg.add(new THREE.Mesh(this.geoSheepHoof, this.matHoof));
      root.add(leg);
      legs.push(leg);
    }

    const bodyMeshes: THREE.Mesh[] = [body, fleece, tail, skull, crown, ...legs];
    return this.buildBaseActor('sheep', root, bodyMeshes, legs, head, x, y, z, 4, 1.15, 0.68, 1.25);
  }

  private createPig(x: number, y: number, z: number): MobActor {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const shadow = new THREE.Mesh(this.geoShadow, this.matShadow);
    shadow.position.y = 0.025;
    shadow.scale.set(0.9, 1, 0.9);
    root.add(shadow);

    const body = new THREE.Mesh(this.geoPigBody, this.matPig);
    body.position.set(0, 0.56, 0);
    body.castShadow = true;
    root.add(body);
    const tail = new THREE.Mesh(this.geoPigTail, this.matSnout);
    tail.position.set(0, 0.62, -0.5);
    root.add(tail);

    const head = new THREE.Group();
    head.position.set(0, 0.68, 0.46);
    const skull = new THREE.Mesh(this.geoPigSkull, this.matPig);
    skull.position.set(0, 0, 0.12);
    skull.castShadow = true;
    const snout = new THREE.Mesh(this.geoPigSnout, this.matSnout);
    snout.position.set(0, -0.06, 0.36);
    const earL = new THREE.Mesh(this.geoPigEar, this.matSnout);
    earL.position.set(-0.2, 0.18, 0.12);
    const earR = new THREE.Mesh(this.geoPigEar, this.matSnout);
    earR.position.set(0.2, 0.18, 0.12);
    const eyeL = new THREE.Mesh(this.geoEye, this.matEye);
    eyeL.position.set(-0.14, 0.05, 0.33);
    const eyeR = new THREE.Mesh(this.geoEye, this.matEye);
    eyeR.position.set(0.14, 0.05, 0.33);
    head.add(skull, snout, earL, earR, eyeL, eyeR);
    root.add(head);

    const legs: THREE.Mesh[] = [];
    for (const [lx, ly, lz] of [
      [-0.2, 0.34, 0.3],
      [0.2, 0.34, 0.3],
      [-0.2, 0.34, -0.3],
      [0.2, 0.34, -0.3],
    ]) {
      const leg = new THREE.Mesh(this.geoPigLeg, this.matPig);
      leg.position.set(lx, ly, lz);
      leg.castShadow = true;
      leg.add(new THREE.Mesh(this.geoPigHoof, this.matPigHoof));
      root.add(leg);
      legs.push(leg);
    }

    const bodyMeshes: THREE.Mesh[] = [body, tail, skull, snout, ...legs];
    return this.buildBaseActor('pig', root, bodyMeshes, legs, head, x, y, z, 4, 1.3, 0.62, 1.05);
  }

  private createChicken(x: number, y: number, z: number): MobActor {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const shadow = new THREE.Mesh(this.geoShadow, this.matShadow);
    shadow.position.y = 0.025;
    shadow.scale.set(0.45, 1, 0.45);
    root.add(shadow);

    const body = new THREE.Mesh(this.geoChickBody, this.matFeather);
    body.position.set(0, 0.4, 0);
    body.castShadow = true;
    const wingL = new THREE.Mesh(this.geoChickWing, this.matFeather);
    wingL.position.set(-0.22, 0.42, 0);
    const wingR = new THREE.Mesh(this.geoChickWing, this.matFeather);
    wingR.position.set(0.22, 0.42, 0);
    root.add(body, wingL, wingR);

    const head = new THREE.Group();
    head.position.set(0, 0.56, 0.22);
    const skull = new THREE.Mesh(this.geoChickHead, this.matFeather);
    skull.position.set(0, 0.08, 0.04);
    const beak = new THREE.Mesh(this.geoChickBeak, this.matBeak);
    beak.position.set(0, 0.04, 0.19);
    const comb = new THREE.Mesh(this.geoChickComb, this.matComb);
    comb.position.set(0, 0.23, 0.05);
    const eyeL = new THREE.Mesh(this.geoEye, this.matEye);
    eyeL.scale.setScalar(0.65);
    eyeL.position.set(-0.11, 0.11, 0.12);
    const eyeR = new THREE.Mesh(this.geoEye, this.matEye);
    eyeR.scale.setScalar(0.65);
    eyeR.position.set(0.11, 0.11, 0.12);
    head.add(skull, beak, comb, eyeL, eyeR);
    root.add(head);

    const legL = new THREE.Mesh(this.geoChickLeg, this.matBeak);
    legL.position.set(-0.1, 0.24, 0);
    const legR = new THREE.Mesh(this.geoChickLeg, this.matBeak);
    legR.position.set(0.1, 0.24, 0);
    root.add(legL, legR);

    const bodyMeshes: THREE.Mesh[] = [body, wingL, wingR, skull, legL, legR];
    const actor = this.buildBaseActor('chicken', root, bodyMeshes, [legL, legR], head, x, y, z, 2, 1.55, 0.44, 0.9);
    actor.wings = [wingL, wingR];
    return actor;
  }

  private createCow(x: number, y: number, z: number): MobActor {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const shadow = new THREE.Mesh(this.geoShadow, this.matShadow);
    shadow.position.y = 0.025;
    shadow.scale.set(1.15, 1, 1.2);
    root.add(shadow);

    const body = new THREE.Mesh(this.geoCowBody, this.matCowHide);
    body.position.set(0, 0.86, 0);
    body.castShadow = true;
    const spot = new THREE.Mesh(this.geoCowSpot, this.matCowSpot);
    spot.position.set(0, 0.96, 0.14);
    const udder = new THREE.Mesh(this.geoCowUdder, this.matPig);
    udder.position.set(0, 0.5, -0.26);
    root.add(body, spot, udder);

    const head = new THREE.Group();
    head.position.set(0, 1.05, 0.64);
    const skull = new THREE.Mesh(this.geoCowSkull, this.matCowHide);
    skull.position.set(0, 0, 0.14);
    skull.castShadow = true;
    const muzzle = new THREE.Mesh(this.geoPigSnout, this.matCowSpot);
    muzzle.position.set(0, -0.1, 0.37);
    const hornL = new THREE.Mesh(this.geoCowHorn, this.matHorn);
    hornL.position.set(-0.24, 0.26, 0.1);
    const hornR = new THREE.Mesh(this.geoCowHorn, this.matHorn);
    hornR.position.set(0.24, 0.26, 0.1);
    const eyeL = new THREE.Mesh(this.geoEye, this.matEye);
    eyeL.position.set(-0.15, 0.06, 0.36);
    const eyeR = new THREE.Mesh(this.geoEye, this.matEye);
    eyeR.position.set(0.15, 0.06, 0.36);
    head.add(skull, muzzle, hornL, hornR, eyeL, eyeR);
    root.add(head);

    const legs: THREE.Mesh[] = [];
    for (const [lx, ly, lz] of [
      [-0.26, 0.56, 0.4],
      [0.26, 0.56, 0.4],
      [-0.26, 0.56, -0.4],
      [0.26, 0.56, -0.4],
    ]) {
      const leg = new THREE.Mesh(this.geoCowLeg, this.matCowHide);
      leg.position.set(lx, ly, lz);
      leg.castShadow = true;
      root.add(leg);
      legs.push(leg);
    }

    const bodyMeshes: THREE.Mesh[] = [body, spot, skull, muzzle, ...legs];
    return this.buildBaseActor('cow', root, bodyMeshes, legs, head, x, y, z, 6, 1.08, 0.78, 1.42);
  }

  private createWolf(x: number, y: number, z: number): MobActor {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const shadow = new THREE.Mesh(this.geoShadow, this.matShadow);
    shadow.position.y = 0.025;
    shadow.scale.set(0.75, 1, 0.85);
    root.add(shadow);

    const body = new THREE.Mesh(this.geoWolfBody, this.matWolfFur);
    body.position.set(0, 0.56, -0.05);
    body.castShadow = true;
    const collar = new THREE.Mesh(this.geoWolfCollar, this.matWolfBelly);
    collar.position.set(0, 0.58, 0.26);
    const tail = new THREE.Mesh(this.geoWolfTail, this.matWolfFur);
    tail.position.set(0, 0.62, -0.58);
    tail.rotation.x = 0.35;
    root.add(body, collar, tail);

    const head = new THREE.Group();
    head.position.set(0, 0.68, 0.48);
    const skull = new THREE.Mesh(this.geoWolfHead, this.matWolfFur);
    skull.position.set(0, 0, 0.08);
    skull.castShadow = true;
    const snout = new THREE.Mesh(this.geoWolfSnout, this.matWolfBelly);
    snout.position.set(0, -0.06, 0.32);
    const nose = new THREE.Mesh(this.geoEye, this.matWolfNose);
    nose.position.set(0, -0.02, 0.43);
    const earL = new THREE.Mesh(this.geoWolfEar, this.matWolfFur);
    earL.position.set(-0.13, 0.23, 0.06);
    const earR = new THREE.Mesh(this.geoWolfEar, this.matWolfFur);
    earR.position.set(0.13, 0.23, 0.06);
    const eyeL = new THREE.Mesh(this.geoEye, this.matEye);
    eyeL.position.set(-0.11, 0.05, 0.26);
    const eyeR = new THREE.Mesh(this.geoEye, this.matEye);
    eyeR.position.set(0.11, 0.05, 0.26);
    head.add(skull, snout, nose, earL, earR, eyeL, eyeR);
    root.add(head);

    const legs: THREE.Mesh[] = [];
    for (const [lx, ly, lz] of [
      [-0.15, 0.38, 0.28],
      [0.15, 0.38, 0.28],
      [-0.15, 0.38, -0.32],
      [0.15, 0.38, -0.32],
    ]) {
      const leg = new THREE.Mesh(this.geoWolfLeg, this.matWolfFur);
      leg.position.set(lx, ly, lz);
      leg.castShadow = true;
      root.add(leg);
      legs.push(leg);
    }

    const bodyMeshes: THREE.Mesh[] = [body, collar, tail, skull, snout, ...legs];
    const actor = this.buildBaseActor('wolf', root, bodyMeshes, legs, head, x, y, z, 6, 1.75, 0.56, 0.98);
    actor.eyeMeshes = [eyeL, eyeR];
    return actor;
  }

  private createZombie(x: number, y: number, z: number): MobActor {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const shadow = new THREE.Mesh(this.geoShadow, this.matShadow);
    shadow.position.y = 0.025;
    shadow.scale.set(0.75, 1, 0.65);
    root.add(shadow);

    const torso = new THREE.Mesh(this.geoHumanTorso, this.matZombieShirt);
    torso.position.set(0, 1.02, 0);
    torso.castShadow = true;
    root.add(torso);

    const head = new THREE.Group();
    head.position.set(0, 1.56, 0);
    const skull = new THREE.Mesh(this.geoHumanHead, this.matZombieSkin);
    skull.castShadow = true;
    const eyeL = new THREE.Mesh(this.geoEye, this.matBoneDark);
    eyeL.position.set(-0.11, 0.04, 0.24);
    const eyeR = new THREE.Mesh(this.geoEye, this.matBoneDark);
    eyeR.position.set(0.11, 0.04, 0.24);
    head.add(skull, eyeL, eyeR);
    root.add(head);

    // Classic outstretched Zombie arms
    const armL = new THREE.Mesh(this.geoHumanArm, this.matZombieSkin);
    armL.position.set(-0.35, 1.28, 0.02);
    armL.rotation.x = -Math.PI * 0.46;
    armL.castShadow = true;
    const armR = new THREE.Mesh(this.geoHumanArm, this.matZombieSkin);
    armR.position.set(0.35, 1.28, 0.02);
    armR.rotation.x = -Math.PI * 0.46;
    armR.castShadow = true;
    root.add(armL, armR);

    const legL = new THREE.Mesh(this.geoHumanLeg, this.matZombiePants);
    legL.position.set(-0.13, 0.68, 0);
    legL.castShadow = true;
    const legR = new THREE.Mesh(this.geoHumanLeg, this.matZombiePants);
    legR.position.set(0.13, 0.68, 0);
    legR.castShadow = true;
    root.add(legL, legR);

    const bodyMeshes: THREE.Mesh[] = [torso, skull, armL, armR, legL, legR];
    const actor = this.buildBaseActor('zombie', root, bodyMeshes, [legL, legR], head, x, y, z, 10, 2.35, 0.54, 1.85);
    actor.arms = [armL, armR];
    return actor;
  }

  private createSkeleton(x: number, y: number, z: number): MobActor {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const shadow = new THREE.Mesh(this.geoShadow, this.matShadow);
    shadow.position.y = 0.025;
    shadow.scale.set(0.7, 1, 0.6);
    root.add(shadow);

    const spine = new THREE.Mesh(this.geoSkelSpine, this.matBone);
    spine.position.set(0, 1.02, 0);
    spine.castShadow = true;
    const rib1 = new THREE.Mesh(this.geoSkelRib, this.matBone);
    rib1.position.set(0, 1.2, 0);
    const rib2 = new THREE.Mesh(this.geoSkelRib, this.matBone);
    rib2.position.set(0, 1.04, 0);
    const pelvis = new THREE.Mesh(this.geoSkelRib, this.matBone);
    pelvis.position.set(0, 0.74, 0);
    root.add(spine, rib1, rib2, pelvis);

    const head = new THREE.Group();
    head.position.set(0, 1.56, 0);
    const skull = new THREE.Mesh(this.geoHumanHead, this.matBone);
    skull.castShadow = true;
    const eyeL = new THREE.Mesh(this.geoEye, this.matBoneDark);
    eyeL.scale.set(1.25, 1.1, 1);
    eyeL.position.set(-0.12, 0.03, 0.24);
    const eyeR = new THREE.Mesh(this.geoEye, this.matBoneDark);
    eyeR.scale.set(1.25, 1.1, 1);
    eyeR.position.set(0.12, 0.03, 0.24);
    const mouth = new THREE.Mesh(this.geoCreeperMouth, this.matBoneDark);
    mouth.scale.set(1.0, 0.45, 1);
    mouth.position.set(0, -0.14, 0.24);
    head.add(skull, eyeL, eyeR, mouth);
    root.add(head);

    const armL = new THREE.Mesh(this.geoSkelLimb, this.matBone);
    armL.position.set(-0.3, 1.28, 0.04);
    armL.rotation.x = -Math.PI * 0.42;
    const armR = new THREE.Mesh(this.geoSkelLimb, this.matBone);
    armR.position.set(0.3, 1.28, 0.04);
    armR.rotation.x = -Math.PI * 0.42;
    // Wooden bow held in right hand
    const bow = new THREE.Mesh(this.geoSkelBow, this.matBowWood);
    bow.position.set(0, -0.52, 0.14);
    bow.rotation.x = Math.PI * 0.42;
    armR.add(bow);
    root.add(armL, armR);

    const legL = new THREE.Mesh(this.geoSkelLimb, this.matBone);
    legL.position.set(-0.14, 0.68, 0);
    legL.castShadow = true;
    const legR = new THREE.Mesh(this.geoSkelLimb, this.matBone);
    legR.position.set(0.14, 0.68, 0);
    legR.castShadow = true;
    root.add(legL, legR);

    const bodyMeshes: THREE.Mesh[] = [spine, rib1, rib2, pelvis, skull, armL, armR, legL, legR];
    const actor = this.buildBaseActor('skeleton', root, bodyMeshes, [legL, legR], head, x, y, z, 8, 2.1, 0.52, 1.85);
    actor.arms = [armL, armR];
    return actor;
  }

  private createCreeper(x: number, y: number, z: number): MobActor {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const shadow = new THREE.Mesh(this.geoShadow, this.matShadow);
    shadow.position.y = 0.025;
    shadow.scale.set(0.75, 1, 0.75);
    root.add(shadow);

    const body = new THREE.Mesh(this.geoCreeperBody, this.matCreeperMain);
    body.position.set(0, 0.78, 0);
    body.castShadow = true;
    const patch = new THREE.Mesh(this.geoCreeperPatch, this.matCreeperSpot);
    patch.position.set(0, 0.7, 0);
    root.add(body, patch);

    const head = new THREE.Group();
    head.position.set(0, 1.42, 0);
    const skull = new THREE.Mesh(this.geoCreeperHead, this.matCreeperMain);
    skull.castShadow = true;
    const eyeL = new THREE.Mesh(this.geoEye, this.matBoneDark);
    eyeL.scale.set(1.4, 1.4, 1);
    eyeL.position.set(-0.13, 0.07, 0.26);
    const eyeR = new THREE.Mesh(this.geoEye, this.matBoneDark);
    eyeR.scale.set(1.4, 1.4, 1);
    eyeR.position.set(0.13, 0.07, 0.26);
    const frown = new THREE.Mesh(this.geoCreeperMouth, this.matBoneDark);
    frown.position.set(0, -0.09, 0.26);
    head.add(skull, eyeL, eyeR, frown);
    root.add(head);

    const legs: THREE.Mesh[] = [];
    for (const [lx, ly, lz] of [
      [-0.14, 0.38, 0.22],
      [0.14, 0.38, 0.22],
      [-0.14, 0.38, -0.22],
      [0.14, 0.38, -0.22],
    ]) {
      const foot = new THREE.Mesh(this.geoCreeperFoot, this.matCreeperSpot);
      foot.position.set(lx, ly, lz);
      foot.castShadow = true;
      root.add(foot);
      legs.push(foot);
    }

    const bodyMeshes: THREE.Mesh[] = [body, patch, skull, ...legs];
    return this.buildBaseActor('creeper', root, bodyMeshes, legs, head, x, y, z, 10, 2.2, 0.54, 1.72);
  }

  private createSpider(x: number, y: number, z: number): MobActor {
    const root = new THREE.Group();
    root.position.set(x, y, z);
    const shadow = new THREE.Mesh(this.geoShadow, this.matShadow);
    shadow.position.y = 0.025;
    shadow.scale.set(1.3, 1, 1.25);
    root.add(shadow);

    const thorax = new THREE.Mesh(this.geoSpiderThorax, this.matSpiderBody);
    thorax.position.set(0, 0.42, 0.04);
    thorax.castShadow = true;
    const abdomen = new THREE.Mesh(this.geoSpiderAbdomen, this.matSpiderBody);
    abdomen.position.set(0, 0.48, -0.5);
    abdomen.castShadow = true;
    root.add(thorax, abdomen);

    const head = new THREE.Group();
    head.position.set(0, 0.42, 0.4);
    const skull = new THREE.Mesh(this.geoSpiderHead, this.matSpiderBody);
    skull.castShadow = true;
    const eyeL1 = new THREE.Mesh(this.geoEye, this.matRedEye);
    eyeL1.position.set(-0.12, 0.04, 0.23);
    const eyeR1 = new THREE.Mesh(this.geoEye, this.matRedEye);
    eyeR1.position.set(0.12, 0.04, 0.23);
    const eyeL2 = new THREE.Mesh(this.geoEye, this.matRedEye);
    eyeL2.scale.setScalar(0.65);
    eyeL2.position.set(-0.2, 0.1, 0.2);
    const eyeR2 = new THREE.Mesh(this.geoEye, this.matRedEye);
    eyeR2.scale.setScalar(0.65);
    eyeR2.position.set(0.2, 0.1, 0.2);
    head.add(skull, eyeL1, eyeR1, eyeL2, eyeR2);
    root.add(head);

    const legs: THREE.Mesh[] = [];
    const zOffsets = [0.22, 0.07, -0.08, -0.24];
    for (let i = 0; i < 4; i++) {
      const legR = new THREE.Mesh(this.geoSpiderLeg, this.matSpiderLeg);
      legR.position.set(0.16, 0.42, zOffsets[i]);
      legR.rotation.z = -0.55;
      legR.rotation.y = (1.5 - i) * 0.24;
      const legL = new THREE.Mesh(this.geoSpiderLeg, this.matSpiderLeg);
      legL.position.set(-0.16, 0.42, zOffsets[i]);
      legL.rotation.z = Math.PI + 0.55;
      legL.rotation.y = -(1.5 - i) * 0.24;
      root.add(legR, legL);
      legs.push(legR, legL);
    }

    const bodyMeshes: THREE.Mesh[] = [thorax, abdomen, skull, ...legs];
    return this.buildBaseActor('spider', root, bodyMeshes, legs, head, x, y, z, 7, 3.05, 0.85, 0.85);
  }

  private buildBaseActor(
    kind: MobKind,
    root: THREE.Group,
    bodyMeshes: THREE.Mesh[],
    legs: THREE.Mesh[],
    head: THREE.Group,
    x: number,
    y: number,
    z: number,
    hp: number,
    speed: number,
    radius: number,
    height: number,
  ): MobActor {
    const originalMats = bodyMeshes.map((m) => m.material as THREE.Material);
    return {
      id: this.nextMobId++,
      kind,
      hostile: isHostileKind(kind),
      angry: false,
      group: root,
      bodyMeshes,
      originalMats,
      legs,
      head,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: Math.random() * Math.PI * 2,
      targetYaw: Math.random() * Math.PI * 2,
      moveTimer: 1 + Math.random() * 2.5,
      moving: true,
      walkPhase: Math.random() * 6,
      speed,
      voiceCooldown: 0,
      hp,
      maxHp: hp,
      radius,
      height,
      hitFlashTimer: 0,
      panicTimer: 0,
      attackCooldown: 0.6,
      fuseTimer: 0,
      hissPlayed: false,
    };
  }

  /** Exposes mob positions for the top-down radar minimap */
  public getRadarDots(): { x: number; z: number; hostile: boolean }[] {
    return this.mobs.map((m) => ({
      x: m.x,
      z: m.z,
      hostile: m.hostile || m.angry,
    }));
  }

  /** Ray-vs-AABB intersection to target animals & hostile monsters cleanly for combat */
  public raycastMob(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist = 4.8,
  ): MobHitInfo | null {
    let best: MobHitInfo | null = null;

    for (const m of this.mobs) {
      const minX = m.x - m.radius;
      const maxX = m.x + m.radius;
      const minY = m.y;
      const maxY = m.y + m.height;
      const minZ = m.z - m.radius;
      const maxZ = m.z + m.radius;

      let tMin = 0;
      let tMax = maxDist;
      const axes: [number, number, number, number][] = [
        [ox, dx, minX, maxX],
        [oy, dy, minY, maxY],
        [oz, dz, minZ, maxZ],
      ];

      let missed = false;
      for (const [o, d, bMin, bMax] of axes) {
        if (Math.abs(d) < 1e-6) {
          if (o < bMin || o > bMax) {
            missed = true;
            break;
          }
        } else {
          let t1 = (bMin - o) / d;
          let t2 = (bMax - o) / d;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
          }
          tMin = Math.max(tMin, t1);
          tMax = Math.min(tMax, t2);
          if (tMin > tMax) {
            missed = true;
            break;
          }
        }
      }

      if (!missed && tMin <= maxDist && (!best || tMin < best.distance)) {
        best = {
          mob: m,
          distance: tMin,
          label: getMobLabel(m.kind),
          hostile: m.hostile || m.angry,
        };
      }
    }

    return best;
  }

  /** Point-vs-AABB test used by Player Bow Arrows */
  public hitMobAtPoint(px: number, py: number, pz: number): MobActor | null {
    for (const m of this.mobs) {
      if (
        px >= m.x - m.radius - 0.15 &&
        px <= m.x + m.radius + 0.15 &&
        py >= m.y - 0.1 &&
        py <= m.y + m.height + 0.15 &&
        pz >= m.z - m.radius - 0.15 &&
        pz <= m.z + m.radius + 0.15
      ) {
        return m;
      }
    }
    return null;
  }

  private getDropsForMob(kind: MobKind): { drops: BlockId[]; xp: number } {
    switch (kind) {
      case 'sheep':
        return { drops: [BlockId.RoastMutton, BlockId.WhiteWool], xp: 3 };
      case 'pig':
        return { drops: [BlockId.RoastPork, BlockId.RoastPork], xp: 3 };
      case 'chicken':
        return { drops: [BlockId.RoastChicken, BlockId.Arrow], xp: 2 };
      case 'cow':
        return { drops: [BlockId.RoastBeef, BlockId.RoastBeef, BlockId.Leather], xp: 4 };
      case 'wolf':
        return { drops: [BlockId.Bone], xp: 4 };
      case 'zombie':
        return {
          drops: Math.random() < 0.4 ? [BlockId.RottenFlesh, BlockId.IronOre] : [BlockId.RottenFlesh],
          xp: 6,
        };
      case 'skeleton':
        return { drops: [BlockId.Bone, BlockId.Arrow, BlockId.Arrow], xp: 7 };
      case 'creeper':
        return { drops: [BlockId.Gunpowder, BlockId.Gunpowder], xp: 9 };
      case 'spider':
        return { drops: [BlockId.SpiderString, BlockId.SpiderString], xp: 6 };
    }
  }

  /** Applies damage, red flash, directional knockback, anger/panic, and drops on defeat */
  public damageMob(
    mob: MobActor,
    damage: number,
    knockDirX: number,
    knockDirZ: number,
  ): MobDamageResult | null {
    const idx = this.mobs.indexOf(mob);
    if (idx === -1) return null;

    mob.hp -= Math.max(1, damage);
    mob.hitFlashTimer = 0.24;

    if (mob.kind === 'wolf') {
      mob.angry = true;
      if (mob.eyeMeshes) {
        for (const e of mob.eyeMeshes) e.material = this.matRedEye;
      }
    } else if (!mob.hostile) {
      mob.panicTimer = 4.2;
      mob.moving = true;
      mob.moveTimer = 3.5;
    }

    const len = Math.hypot(knockDirX, knockDirZ) || 1;
    const kx = knockDirX / len;
    const kz = knockDirZ / len;
    mob.vx = kx * 7.4;
    mob.vz = kz * 7.4;
    mob.vy = 5.2;
    if (!mob.hostile && !mob.angry) {
      mob.targetYaw = Math.atan2(kx, kz);
    }

    for (const mesh of mob.bodyMeshes) {
      mesh.material = this.matHurt;
    }

    if (mob.hp <= 0) {
      const loot = this.getDropsForMob(mob.kind);
      const res: MobDamageResult = {
        killed: true,
        kind: mob.kind,
        hostile: mob.hostile || mob.angry,
        x: mob.x,
        y: mob.y + 0.55,
        z: mob.z,
        drops: loot.drops,
        xp: loot.xp,
      };
      this.group.remove(mob.group);
      this.mobs.splice(idx, 1);
      return res;
    }

    return {
      killed: false,
      kind: mob.kind,
      hostile: mob.hostile || mob.angry,
      x: mob.x,
      y: mob.y + 0.55,
      z: mob.z,
      drops: [],
      xp: 0,
    };
  }

  /** Explosion splash damage against all mobs inside blast radius */
  public damageInRadius(cx: number, cy: number, cz: number, radius: number, maxDmg = 14): MobDamageResult[] {
    const results: MobDamageResult[] = [];
    for (let i = this.mobs.length - 1; i >= 0; i--) {
      const m = this.mobs[i];
      const d = Math.hypot(m.x - cx, m.y + m.height * 0.5 - cy, m.z - cz);
      if (d > radius) continue;
      const dmg = Math.max(2, Math.round((1 - d / radius) * maxDmg));
      const res = this.damageMob(m, dmg, m.x - cx, m.z - cz);
      if (res) results.push(res);
    }
    return results;
  }

  /** Replenishes both peaceful wildlife and lethal monsters (heavier waves at dusk/night, respecting lit safe zones) */
  public ensurePopulation(world: VoxelWorld, playerX: number, playerZ: number, isNight: boolean) {
    let passiveCount = 0;
    let hostileCount = 0;
    for (const m of this.mobs) {
      if (m.hostile) hostileCount++;
      else passiveCount++;
    }

    if (passiveCount < 9) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 18 + Math.random() * 16;
      const sx = Math.round(playerX + Math.cos(angle) * dist);
      const sz = Math.round(playerZ + Math.sin(angle) * dist);
      const passives: MobKind[] = ['sheep', 'pig', 'chicken', 'cow', 'wolf'];
      const kind = passives[Math.floor(Math.random() * passives.length)];
      this.spawnMobAt(world, sx, sz, kind);
    }

    const desiredHostiles = isNight ? 9 : 4;
    if (hostileCount < desiredHostiles) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const angle = Math.random() * Math.PI * 2;
        const dist = 16 + Math.random() * 18;
        const sx = Math.round(playerX + Math.cos(angle) * dist);
        const sz = Math.round(playerZ + Math.sin(angle) * dist);
        if (Math.abs(sx) > 48 || Math.abs(sz) > 48) continue;

        // Avoid spawning right inside well-lit Torch/Lantern safe zones!
        let nearLight = false;
        for (const [lx, , lz] of world.lightSources.values()) {
          if (Math.hypot(lx - sx, lz - sz) < 7.0) {
            nearLight = true;
            break;
          }
        }
        if (nearLight) continue;

        const hostiles: MobKind[] = ['zombie', 'skeleton', 'creeper', 'spider'];
        const kind = hostiles[Math.floor(Math.random() * hostiles.length)];
        if (this.spawnMobAt(world, sx, sz, kind)) break;
      }
    }
  }

  /** Gently nudges passive mobs if player greets them */
  public interactNear(px: number, py: number, pz: number): { kind: MobKind; x: number; y: number; z: number } | null {
    for (const m of this.mobs) {
      if (m.hostile || m.angry || m.voiceCooldown > 0) continue;
      const dist = Math.hypot(m.x - px, m.y - py, m.z - pz);
      if (dist < 2.6) {
        m.vy = 5.4;
        m.voiceCooldown = 2.0;
        m.targetYaw = Math.atan2(m.x - px, m.z - pz);
        m.moving = true;
        m.moveTimer = 2.6;
        return { kind: m.kind, x: m.x, y: m.y + 0.8, z: m.z };
      }
    }
    return null;
  }

  public update(
    dt: number,
    world: VoxelWorld,
    playerX: number,
    playerY: number,
    playerZ: number,
    canHarmPlayer: boolean,
    callbacks?: MobUpdateCallbacks,
  ) {
    const pendingExplosions: [number, number, number][] = [];
    for (let idx = this.mobs.length - 1; idx >= 0; idx--) {
      const m = this.mobs[idx];
      if (m.voiceCooldown > 0) m.voiceCooldown = Math.max(0, m.voiceCooldown - dt);
      if (m.attackCooldown > 0) m.attackCooldown = Math.max(0, m.attackCooldown - dt);
      if (m.panicTimer > 0) m.panicTimer = Math.max(0, m.panicTimer - dt);

      // Hit flash recovery
      if (m.hitFlashTimer > 0) {
        m.hitFlashTimer -= dt;
        if (m.hitFlashTimer <= 0) {
          m.hitFlashTimer = 0;
          for (let i = 0; i < m.bodyMeshes.length; i++) {
            m.bodyMeshes[i].material = m.originalMats[i];
          }
        }
      }

      // Knockback velocity with wall safety
      if (Math.abs(m.vx) > 0.05 || Math.abs(m.vz) > 0.05) {
        const kx = m.x + m.vx * dt;
        const kz = m.z + m.vz * dt;
        const blocked =
          BLOCKS[world.getBlock(Math.floor(kx), Math.floor(m.y + 0.35), Math.floor(kz))]?.solid ||
          (m.height > 1.3 &&
            BLOCKS[world.getBlock(Math.floor(kx), Math.floor(m.y + 1.35), Math.floor(kz))]?.solid);
        if (!blocked && Math.abs(kx) < 52 && Math.abs(kz) < 52) {
          m.x = kx;
          m.z = kz;
        }
        const drag = Math.exp(-9 * dt);
        m.vx *= drag;
        m.vz *= drag;
      }

      const dxP = playerX - m.x;
      const dyP = playerY - m.y;
      const dzP = playerZ - m.z;
      const horizDist = Math.hypot(dxP, dzP);
      const dist3D = Math.hypot(dxP, dyP, dzP);

      const isAggressive = (m.hostile || m.angry) && canHarmPlayer && dist3D < 22;
      const mobEyeY = m.y + Math.min(1.45, m.height * 0.8);
      const playerChestY = playerY + 1.2;
      const canSeePlayer =
        isAggressive && hasLineOfSight(world, m.x, mobEyeY, m.z, playerX, playerChestY, playerZ);

      // Creeper fuse logic (lethal!)
      if (m.kind === 'creeper') {
        if (isAggressive && canSeePlayer && dist3D < 3.4) {
          if (!m.hissPlayed) {
            m.hissPlayed = true;
            callbacks?.onCreeperHiss(m.x, m.y + 1, m.z);
          }
          m.fuseTimer += dt;
          const flash = Math.sin(m.fuseTimer * 36) > 0;
          if (m.hitFlashTimer <= 0) {
            for (let i = 0; i < m.bodyMeshes.length; i++) {
              m.bodyMeshes[i].material = flash ? this.matFlashWhite : m.originalMats[i];
            }
          }
          const swell = 1 + m.fuseTimer * 0.24;
          m.group.scale.set(swell, 1 + m.fuseTimer * 0.14, swell);

          if (m.fuseTimer >= 1.45) {
            const ex = m.x;
            const ey = m.y + 0.8;
            const ez = m.z;
            this.group.remove(m.group);
            this.mobs.splice(idx, 1);
            pendingExplosions.push([ex, ey, ez]);
            continue;
          }
        } else if (m.fuseTimer > 0) {
          m.fuseTimer = Math.max(0, m.fuseTimer - dt * 1.5);
          m.hissPlayed = false;
          if (m.hitFlashTimer <= 0) {
            for (let i = 0; i < m.bodyMeshes.length; i++) {
              m.bodyMeshes[i].material = m.originalMats[i];
            }
          }
          if (m.fuseTimer === 0) {
            m.group.scale.setScalar(1);
          } else {
            m.group.scale.setScalar(1 + m.fuseTimer * 0.12);
          }
        }
      }

      // AI Steering: Aggressive Chase / Ranged Strafe vs Peaceful Wandering
      let desiredMove = false;
      let moveSpeed = m.speed;

      if (isAggressive) {
        m.targetYaw = Math.atan2(dxP, dzP);
        if (m.kind === 'skeleton') {
          if (horizDist > 11.5) {
            desiredMove = true;
          } else if (horizDist < 5.5) {
            // Back away slightly while aiming
            m.targetYaw = Math.atan2(-dxP, -dzP);
            desiredMove = true;
            moveSpeed = m.speed * 0.72;
          } else {
            desiredMove = false;
          }
          // Shoot arrow at player only with clear line of sight!
          if (canSeePlayer && dist3D < 17 && m.attackCooldown <= 0 && callbacks) {
            m.attackCooldown = 2.15;
            const ox = m.x;
            const oy = m.y + 1.48;
            const oz = m.z;
            const aimY = playerY + 1.15 - oy + dist3D * 0.095; // lead gravity drop
            const len = Math.hypot(dxP, aimY, dzP) || 1;
            callbacks.onShootArrow(ox, oy, oz, dxP / len, aimY / len, dzP / len);
          }
        } else if (m.kind === 'creeper') {
          desiredMove = dist3D > 2.3;
        } else {
          // Zombie, Spider, Angry Wolf pursue directly
          desiredMove = dist3D > 1.35;
          if (m.kind === 'spider' && canSeePlayer && dist3D < 4.4 && dist3D > 1.7 && Math.abs(m.vy) < 0.05) {
            // Spider pounce leap!
            const lLen = Math.hypot(dxP, dzP) || 1;
            m.vx += (dxP / lLen) * 5.2;
            m.vz += (dzP / lLen) * 5.2;
            m.vy = 5.1;
          }
          // Melee strike on contact only with clear line of sight
          if (canSeePlayer && dist3D < (m.kind === 'spider' ? 1.85 : 1.72) && m.attackCooldown <= 0 && callbacks) {
            m.attackCooldown = m.kind === 'spider' ? 0.9 : 1.05;
            const dmg = m.kind === 'zombie' ? 3 : m.kind === 'spider' ? 3 : 2;
            const lLen = Math.hypot(dxP, dzP) || 1;
            callbacks.onPlayerMeleeHit(dmg, dxP / lLen, dzP / lLen, getMobLabel(m.kind), m.kind);
          }
        }
      } else {
        m.moveTimer -= dt;
        if (m.moveTimer <= 0) {
          m.moving = m.panicTimer > 0 ? true : Math.random() > 0.34;
          m.moveTimer = m.panicTimer > 0 ? 1.2 : m.moving ? 2.0 + Math.random() * 3.0 : 1.4 + Math.random() * 2.2;
          if (m.moving) {
            m.targetYaw = m.yaw + (Math.random() - 0.5) * Math.PI * 1.4;
          }
        }
        desiredMove = m.moving;
        moveSpeed = m.panicTimer > 0 ? m.speed * 2.15 : m.speed * (m.hostile ? 0.65 : 1.0);
      }

      // Smooth yaw turn
      let yawDiff = m.targetYaw - m.yaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      m.yaw += yawDiff * (1 - Math.exp(-(isAggressive || m.panicTimer > 0 ? 10 : 5) * dt));

      const mobInWater =
        world.getBlock(m.x, m.y + 0.15, m.z) === BlockId.Water ||
        world.getBlock(m.x, m.y + 0.7, m.z) === BlockId.Water;
      const effectiveSpeed = mobInWater ? moveSpeed * 0.62 : moveSpeed;

      if (desiredMove) {
        const nx = m.x + Math.sin(m.yaw) * effectiveSpeed * dt;
        const nz = m.z + Math.cos(m.yaw) * effectiveSpeed * dt;
        const groundY = world.findGroundBelow(nx, m.y + 0.5, nz);
        const topBlock = world.getBlock(Math.floor(nx), groundY, Math.floor(nz));
        const aboveBlock = world.getBlock(Math.floor(nx), groundY + 1, Math.floor(nz));
        const footClear = !BLOCKS[aboveBlock]?.solid;
        const headClear =
          m.height <= 1.1 || !BLOCKS[world.getBlock(Math.floor(nx), groundY + 2, Math.floor(nz))]?.solid;
        const heightDelta = groundY + 1 - m.y;

        // Land mobs avoid stepping into deep water from dry land, but CAN swim out of water onto shore!
        const nextIsWater = aboveBlock === BlockId.Water || topBlock === BlockId.Water;
        const waterAllowed = mobInWater || (!nextIsWater && (groundY > WATER_LEVEL || world.preset === 'flat'));

        if (
          footClear &&
          headClear &&
          waterAllowed &&
          heightDelta <= (mobInWater ? 1.25 : 1.05) &&
          heightDelta >= -1.8 &&
          Math.abs(nx) < 52 &&
          Math.abs(nz) < 52
        ) {
          m.x = nx;
          m.z = nz;
          if (heightDelta > 0.15 && (mobInWater || Math.abs(m.vy) < 0.05)) {
            m.vy = Math.max(m.vy, mobInWater ? 5.6 : 5.1);
          }
        } else if (!isAggressive) {
          m.targetYaw += Math.PI * 0.78;
        } else {
          // Hostile sidestep around obstacle with full clearance, water & bounds checks
          const sideX = m.x + Math.cos(m.yaw) * effectiveSpeed * 0.65 * dt;
          const sideZ = m.z - Math.sin(m.yaw) * effectiveSpeed * 0.65 * dt;
          const sGroundY = world.findGroundBelow(sideX, m.y + 0.5, sideZ);
          const sTopBlock = world.getBlock(Math.floor(sideX), sGroundY, Math.floor(sideZ));
          const sAboveBlock = world.getBlock(Math.floor(sideX), sGroundY + 1, Math.floor(sideZ));
          const sFootClear = !BLOCKS[sAboveBlock]?.solid;
          const sHeadClear =
            m.height <= 1.1 ||
            !BLOCKS[world.getBlock(Math.floor(sideX), sGroundY + 2, Math.floor(sideZ))]?.solid;
          const sHeightDelta = sGroundY + 1 - m.y;
          const sNextIsWater = sAboveBlock === BlockId.Water || sTopBlock === BlockId.Water;
          const sWaterAllowed =
            mobInWater || (!sNextIsWater && (sGroundY > WATER_LEVEL || world.preset === 'flat'));
          if (
            sFootClear &&
            sHeadClear &&
            sWaterAllowed &&
            sHeightDelta <= (mobInWater ? 1.25 : 1.05) &&
            sHeightDelta >= -1.8 &&
            Math.abs(sideX) < 52 &&
            Math.abs(sideZ) < 52
          ) {
            m.x = sideX;
            m.z = sideZ;
          }
        }

        const strideRate = (m.kind === 'chicken' || m.kind === 'spider' ? 12 : 7.8) * (mobInWater ? 0.75 : 1);
        m.walkPhase += dt * strideRate * (m.panicTimer > 0 ? 1.6 : 1);
        const swing = Math.sin(m.walkPhase) * 0.48;
        if (m.kind === 'spider') {
          for (let li = 0; li < m.legs.length; li++) {
            const side = li % 2 === 0 ? 1 : -1;
            const phase = li % 4 < 2 ? swing : -swing;
            m.legs[li].rotation.y = side * ((1.5 - Math.floor(li / 2)) * 0.24 + phase * 0.45);
          }
        } else if (m.legs.length === 4) {
          m.legs[0].rotation.x = swing;
          m.legs[1].rotation.x = -swing;
          m.legs[2].rotation.x = -swing;
          m.legs[3].rotation.x = swing;
        } else if (m.legs.length === 2) {
          m.legs[0].rotation.x = swing;
          m.legs[1].rotation.x = -swing;
        }
        m.head.rotation.x = isAggressive ? 0 : Math.sin(m.walkPhase * 0.6) * 0.1;
      } else {
        m.walkPhase += dt * 2.0;
        m.head.rotation.x = isAggressive ? 0 : 0.2 + Math.sin(m.walkPhase) * 0.1;
        if (m.kind !== 'spider') {
          for (const leg of m.legs) {
            leg.rotation.x *= Math.exp(-10 * dt);
          }
        }
      }

      // Zombie subtle menacing arm bob
      if (m.kind === 'zombie' && m.arms) {
        const armBob = Math.sin(m.walkPhase * 0.65) * 0.1;
        m.arms[0].rotation.x = -Math.PI * 0.46 + armBob;
        m.arms[1].rotation.x = -Math.PI * 0.46 - armBob;
      }

      if (m.wings) {
        const flutter = m.vy > 0.2 || m.panicTimer > 0 ? Math.sin(performance.now() * 0.04) * 0.65 + 0.45 : 0;
        m.wings[0].rotation.z = flutter;
        m.wings[1].rotation.z = -flutter;
      }

      // Roof-safe floor grounding with water buoyancy bobbing
      const floorY = world.findGroundBelow(m.x, m.y, m.z) + 1;
      if (mobInWater) {
        let topWaterY = Math.floor(m.y + 0.35);
        while (topWaterY + 1 < WORLD_HEIGHT && world.getBlock(m.x, topWaterY + 1, m.z) === BlockId.Water) {
          topWaterY++;
        }
        const floatTargetY = Math.max(floorY, topWaterY + 0.42);
        const buoyVy = THREE.MathUtils.clamp((floatTargetY - m.y) * 5.2, -2.5, 4.2);
        m.vy = THREE.MathUtils.lerp(m.vy, buoyVy, 1 - Math.exp(-7 * dt));
      } else {
        m.vy -= 18 * dt;
      }
      m.y += m.vy * dt;
      if (m.y <= floorY) {
        m.y = floorY;
        m.vy = 0;
      }

      m.group.position.set(m.x, m.y, m.z);
      m.group.rotation.y = m.yaw;
    }

    for (const [ex, ey, ez] of pendingExplosions) {
      callbacks?.onCreeperExplode(ex, ey, ez);
    }
  }

  public dispose() {
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
    this.shadowTex.dispose();
  }
}

interface ArrowEntity {
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fromPlayer: boolean;
  damage: number;
  age: number;
}

/**
 * Physical 3D voxel arrow projectiles fired by Skeletons and the Player's Hunting Bow.
 */
export class ProjectileManager {
  public readonly group = new THREE.Group();
  private arrows: ArrowEntity[] = [];
  private shaftGeo: THREE.BoxGeometry;
  private tipGeo: THREE.BoxGeometry;
  private finGeo: THREE.BoxGeometry;
  private shaftMat: THREE.MeshStandardMaterial;
  private tipMat: THREE.MeshStandardMaterial;
  private finMat: THREE.MeshStandardMaterial;

  constructor() {
    this.shaftGeo = new THREE.BoxGeometry(0.045, 0.045, 0.68);
    this.tipGeo = new THREE.BoxGeometry(0.08, 0.08, 0.14);
    this.finGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    this.shaftMat = new THREE.MeshStandardMaterial({ color: 0x8c5e32, roughness: 0.85 });
    this.tipMat = new THREE.MeshStandardMaterial({ color: 0xd9e2ec, roughness: 0.25, metalness: 0.85 });
    this.finMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.9 });
  }

  public spawnArrow(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    speed: number,
    fromPlayer: boolean,
    damage: number,
  ) {
    if (this.arrows.length >= 36) {
      const oldest = this.arrows.shift();
      if (oldest) this.group.remove(oldest.group);
    }

    const root = new THREE.Group();
    const shaft = new THREE.Mesh(this.shaftGeo, this.shaftMat);
    const tip = new THREE.Mesh(this.tipGeo, this.tipMat);
    tip.position.z = 0.36;
    const fin = new THREE.Mesh(this.finGeo, this.finMat);
    fin.position.z = -0.32;
    root.add(shaft, tip, fin);
    root.position.set(ox, oy, oz);
    this.group.add(root);

    const len = Math.hypot(dx, dy, dz) || 1;
    const vx = (dx / len) * speed;
    const vy = (dy / len) * speed;
    const vz = (dz / len) * speed;

    this.arrows.push({
      group: root,
      x: ox,
      y: oy,
      z: oz,
      vx,
      vy,
      vz,
      fromPlayer,
      damage,
      age: 0,
    });
  }

  public update(
    dt: number,
    world: VoxelWorld,
    wildlife: WildlifeManager,
    playerX: number,
    playerY: number,
    playerZ: number,
    canHarmPlayer: boolean,
    onHitPlayer: (damage: number, knockX: number, knockZ: number) => void,
    onHitMob: (mob: MobActor, damage: number, knockX: number, knockZ: number, hitX: number, hitY: number, hitZ: number) => void,
    onHitBlock: (x: number, y: number, z: number) => void,
  ) {
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.age += dt;
      if (a.age > 4.5) {
        this.group.remove(a.group);
        this.arrows.splice(i, 1);
        continue;
      }

      const inWater = world.getBlock(a.x, a.y, a.z) === BlockId.Water;
      a.vy -= (inWater ? 5.5 : 12.5) * dt;
      if (inWater) {
        const waterDrag = Math.exp(-5.0 * dt);
        a.vx *= waterDrag;
        a.vy *= waterDrag;
        a.vz *= waterDrag;
      }
      const steps = 3;
      const sDt = dt / steps;
      let removed = false;

      for (let s = 0; s < steps; s++) {
        a.x += a.vx * sDt;
        a.y += a.vy * sDt;
        a.z += a.vz * sDt;

        // Solid block impact
        const block = world.getBlock(a.x, a.y, a.z);
        if (BLOCKS[block]?.solid) {
          onHitBlock(a.x, a.y, a.z);
          removed = true;
          break;
        }

        if (a.fromPlayer) {
          const hitMob = wildlife.hitMobAtPoint(a.x, a.y, a.z);
          if (hitMob) {
            onHitMob(hitMob, a.damage, a.vx, a.vz, a.x, a.y, a.z);
            removed = true;
            break;
          }
        } else if (canHarmPlayer) {
          const dx = Math.abs(a.x - playerX);
          const dz = Math.abs(a.z - playerZ);
          if (dx < 0.45 && dz < 0.45 && a.y >= playerY && a.y <= playerY + 1.75) {
            onHitPlayer(a.damage, a.vx, a.vz);
            removed = true;
            break;
          }
        }
      }

      if (removed) {
        this.group.remove(a.group);
        this.arrows.splice(i, 1);
        continue;
      }

      a.group.position.set(a.x, a.y, a.z);
      a.group.lookAt(a.x + a.vx, a.y + a.vy, a.z + a.vz);
    }
  }

  public clear() {
    for (const a of this.arrows) {
      this.group.remove(a.group);
    }
    this.arrows = [];
  }

  public dispose() {
    this.clear();
    this.shaftGeo.dispose();
    this.tipGeo.dispose();
    this.finGeo.dispose();
    this.shaftMat.dispose();
    this.tipMat.dispose();
    this.finMat.dispose();
  }
}

/**
 * First-person composite viewmodel: renders exact held Tools/Swords/Bow,
 * held pixel Item/Food/Plant/Torch cards, OR textured 3D Voxel Blocks.
 */
export class FirstPersonViewmodel {
  public readonly group = new THREE.Group();
  private swingAnchor = new THREE.Group();
  private blockMesh: THREE.Mesh;
  private blockGeo: THREE.BoxGeometry;
  private itemCardMesh: THREE.Mesh;
  private itemCardMat: THREE.MeshBasicMaterial;
  private itemTextures: Record<number, THREE.CanvasTexture>;

  private stonePickGroup = new THREE.Group();
  private ironPickGroup = new THREE.Group();
  private diamondPickGroup = new THREE.Group();
  private axeGroup = new THREE.Group();
  private diamondAxeGroup = new THREE.Group();
  private shovelGroup = new THREE.Group();
  private hoeGroup = new THREE.Group();
  private woodSwordGroup = new THREE.Group();
  private stoneSwordGroup = new THREE.Group();
  private ironSwordGroup = new THREE.Group();
  private diamondSwordGroup = new THREE.Group();
  private bowGroup = new THREE.Group();

  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];

  private currentItem: BlockId = BlockId.IronSword;
  private swingTimer = 0;
  private eatTimer = 0;
  private bobPhase = 0;
  private tempPickTimer = 0;

  constructor(
    albedoAtlas: THREE.CanvasTexture,
    roughnessAtlas: THREE.CanvasTexture,
    itemTextures: Record<number, THREE.CanvasTexture>,
  ) {
    this.itemTextures = itemTextures;
    this.group.position.set(0.46, -0.44, -0.68);
    this.group.add(this.swingAnchor);

    const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x3b6e8c, roughness: 0.88, metalness: 0.0 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xd5a47d, roughness: 0.72, metalness: 0.0 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x7c552e, roughness: 0.86, metalness: 0.0 });
    const leatherMat = new THREE.MeshStandardMaterial({ color: 0x452d1c, roughness: 0.92, metalness: 0.0 });
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x8f969e, roughness: 0.72, metalness: 0.1 });
    const stoneEdgeMat = new THREE.MeshStandardMaterial({ color: 0xb8c0c8, roughness: 0.62, metalness: 0.15 });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0xc8d2dc, roughness: 0.25, metalness: 0.82 });
    const ironEdgeMat = new THREE.MeshStandardMaterial({ color: 0xe6eff7, roughness: 0.15, metalness: 0.92 });
    const goldGuardMat = new THREE.MeshStandardMaterial({ color: 0xd99b26, roughness: 0.28, metalness: 0.75 });
    const diamondMat = new THREE.MeshStandardMaterial({
      color: 0x3ee0d5,
      emissive: new THREE.Color(0x0d524e),
      emissiveIntensity: 0.65,
      roughness: 0.16,
      metalness: 0.45,
    });
    const timberBladeMat = new THREE.MeshStandardMaterial({ color: 0xb88b4e, roughness: 0.75, metalness: 0.05 });
    const stringMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.9 });

    this.materials.push(
      sleeveMat,
      skinMat,
      woodMat,
      leatherMat,
      stoneMat,
      stoneEdgeMat,
      ironMat,
      ironEdgeMat,
      goldGuardMat,
      diamondMat,
      timberBladeMat,
      stringMat,
    );

    // Forearm & Cuff
    const armGeo = new THREE.BoxGeometry(0.14, 0.14, 0.36);
    const arm = new THREE.Mesh(armGeo, skinMat);
    arm.position.set(0.08, -0.08, 0.18);
    arm.rotation.set(0.28, -0.25, 0.15);
    this.swingAnchor.add(arm);

    const cuffGeo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
    const cuff = new THREE.Mesh(cuffGeo, sleeveMat);
    cuff.position.set(0.12, -0.14, 0.34);
    cuff.rotation.set(0.28, -0.25, 0.15);
    this.swingAnchor.add(cuff);
    this.geometries.push(armGeo, cuffGeo);

    // Held 3D Block
    this.blockGeo = new THREE.BoxGeometry(0.26, 0.26, 0.26);
    const blockMat = new THREE.MeshStandardMaterial({
      map: albedoAtlas,
      roughnessMap: roughnessAtlas,
      roughness: 0.9,
      metalness: 0.05,
      alphaTest: 0.4,
    });
    this.materials.push(blockMat);
    this.blockMesh = new THREE.Mesh(this.blockGeo, blockMat);
    this.blockMesh.position.set(-0.04, 0.05, -0.02);
    this.blockMesh.rotation.set(0.12, -0.58, 0.08);
    this.swingAnchor.add(this.blockMesh);

    // Held flat pixel item card (Food, Seeds, Wheat, Sapling, Flowers, Torch, Mob drops)
    const cardGeo = new THREE.PlaneGeometry(0.32, 0.32);
    this.geometries.push(cardGeo);
    this.itemCardMat = new THREE.MeshBasicMaterial({
      transparent: true,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
    });
    this.materials.push(this.itemCardMat);
    this.itemCardMesh = new THREE.Mesh(cardGeo, this.itemCardMat);
    this.itemCardMesh.position.set(-0.06, 0.11, -0.04);
    this.itemCardMesh.rotation.set(0.08, -0.45, 0.12);
    this.itemCardMesh.visible = false;
    this.swingAnchor.add(this.itemCardMesh);

    // Tool geometries
    const handleGeo = new THREE.BoxGeometry(0.045, 0.44, 0.045);
    const pommelGeo = new THREE.BoxGeometry(0.06, 0.07, 0.06);
    const collarGeo = new THREE.BoxGeometry(0.075, 0.08, 0.075);
    const headCenterGeo = new THREE.BoxGeometry(0.055, 0.065, 0.18);
    const prongGeo = new THREE.BoxGeometry(0.045, 0.055, 0.12);
    const tipGeo = new THREE.BoxGeometry(0.032, 0.04, 0.09);
    const axeBladeGeo = new THREE.BoxGeometry(0.045, 0.16, 0.16);
    const axeEdgeGeo = new THREE.BoxGeometry(0.03, 0.18, 0.05);
    const shovelBladeGeo = new THREE.BoxGeometry(0.14, 0.17, 0.035);
    const shovelTipGeo = new THREE.BoxGeometry(0.1, 0.06, 0.03);
    const hoeBladeGeo = new THREE.BoxGeometry(0.045, 0.055, 0.22);
    const hoeTipGeo = new THREE.BoxGeometry(0.04, 0.09, 0.05);
    const swordGripGeo = new THREE.BoxGeometry(0.045, 0.17, 0.045);
    const swordGuardGeo = new THREE.BoxGeometry(0.055, 0.045, 0.2);
    const swordBladeGeo = new THREE.BoxGeometry(0.028, 0.44, 0.09);
    const swordTipGeo = new THREE.BoxGeometry(0.024, 0.08, 0.055);
    const bowLimbGeo = new THREE.BoxGeometry(0.045, 0.28, 0.055);
    const bowStringGeo = new THREE.BoxGeometry(0.015, 0.56, 0.015);

    this.geometries.push(
      handleGeo,
      pommelGeo,
      collarGeo,
      headCenterGeo,
      prongGeo,
      tipGeo,
      axeBladeGeo,
      axeEdgeGeo,
      shovelBladeGeo,
      shovelTipGeo,
      hoeBladeGeo,
      hoeTipGeo,
      swordGripGeo,
      swordGuardGeo,
      swordBladeGeo,
      swordTipGeo,
      bowLimbGeo,
      bowStringGeo,
    );

    const buildPickaxe = (target: THREE.Group, headMat: THREE.Material, tipMat: THREE.Material) => {
      target.add(new THREE.Mesh(handleGeo, woodMat));
      const p = new THREE.Mesh(pommelGeo, leatherMat);
      p.position.y = -0.21;
      const col = new THREE.Mesh(collarGeo, headMat);
      col.position.y = 0.19;
      const hc = new THREE.Mesh(headCenterGeo, headMat);
      hc.position.y = 0.21;
      const pf = new THREE.Mesh(prongGeo, headMat);
      pf.position.set(0, 0.18, -0.13);
      pf.rotation.x = 0.42;
      const pb = new THREE.Mesh(prongGeo, headMat);
      pb.position.set(0, 0.18, 0.13);
      pb.rotation.x = -0.42;
      const tf = new THREE.Mesh(tipGeo, tipMat);
      tf.position.set(0, 0.13, -0.2);
      tf.rotation.x = 0.72;
      const tb = new THREE.Mesh(tipGeo, tipMat);
      tb.position.set(0, 0.13, 0.2);
      tb.rotation.x = -0.72;
      target.add(p, col, hc, pf, pb, tf, tb);
      target.position.set(-0.04, 0.12, -0.05);
      target.rotation.set(-0.35, -0.18, 0.22);
      target.visible = false;
      this.swingAnchor.add(target);
    };

    const buildAxe = (target: THREE.Group, bladeMat: THREE.Material, edgeMat: THREE.Material) => {
      target.add(new THREE.Mesh(handleGeo, woodMat));
      const pom = new THREE.Mesh(pommelGeo, leatherMat);
      pom.position.y = -0.21;
      const col = new THREE.Mesh(collarGeo, bladeMat);
      col.position.y = 0.18;
      const blade = new THREE.Mesh(axeBladeGeo, bladeMat);
      blade.position.set(0, 0.17, -0.1);
      const edge = new THREE.Mesh(axeEdgeGeo, edgeMat);
      edge.position.set(0, 0.16, -0.18);
      target.add(pom, col, blade, edge);
      target.position.set(-0.04, 0.12, -0.05);
      target.rotation.set(-0.32, -0.15, 0.2);
      target.visible = false;
      this.swingAnchor.add(target);
    };

    const buildSword = (
      target: THREE.Group,
      bladeMat: THREE.Material,
      edgeMat: THREE.Material,
      guardMat: THREE.Material,
    ) => {
      const sGrip = new THREE.Mesh(swordGripGeo, leatherMat);
      sGrip.position.y = -0.1;
      const sPommel = new THREE.Mesh(pommelGeo, guardMat);
      sPommel.position.y = -0.2;
      const sGuard = new THREE.Mesh(swordGuardGeo, guardMat);
      sGuard.position.y = 0.0;
      const sBlade = new THREE.Mesh(swordBladeGeo, bladeMat);
      sBlade.position.y = 0.24;
      const sTip = new THREE.Mesh(swordTipGeo, edgeMat);
      sTip.position.y = 0.49;
      target.add(sGrip, sPommel, sGuard, sBlade, sTip);
      target.position.set(-0.04, 0.08, -0.08);
      target.rotation.set(-0.42, -0.16, 0.2);
      target.visible = false;
      this.swingAnchor.add(target);
    };

    buildPickaxe(this.stonePickGroup, stoneMat, stoneEdgeMat);
    buildPickaxe(this.ironPickGroup, ironMat, ironEdgeMat);
    buildPickaxe(this.diamondPickGroup, diamondMat, diamondMat);
    buildAxe(this.axeGroup, timberBladeMat, ironEdgeMat);
    buildAxe(this.diamondAxeGroup, diamondMat, diamondMat);
    buildSword(this.woodSwordGroup, timberBladeMat, timberBladeMat, woodMat);
    buildSword(this.stoneSwordGroup, stoneMat, stoneEdgeMat, stoneMat);
    buildSword(this.ironSwordGroup, ironMat, ironEdgeMat, goldGuardMat);
    buildSword(this.diamondSwordGroup, diamondMat, diamondMat, goldGuardMat);

    // Iron Shovel
    this.shovelGroup.add(new THREE.Mesh(handleGeo, woodMat));
    const shovPommel = new THREE.Mesh(pommelGeo, leatherMat);
    shovPommel.position.y = -0.21;
    const shovCollar = new THREE.Mesh(collarGeo, ironMat);
    shovCollar.position.y = 0.19;
    const shovBlade = new THREE.Mesh(shovelBladeGeo, ironMat);
    shovBlade.position.set(0, 0.28, 0);
    const shovTip = new THREE.Mesh(shovelTipGeo, ironEdgeMat);
    shovTip.position.set(0, 0.37, 0);
    this.shovelGroup.add(shovPommel, shovCollar, shovBlade, shovTip);
    this.shovelGroup.position.set(-0.04, 0.08, -0.05);
    this.shovelGroup.rotation.set(-0.48, -0.2, 0.18);
    this.shovelGroup.visible = false;
    this.swingAnchor.add(this.shovelGroup);

    // Iron Hoe
    this.hoeGroup.add(new THREE.Mesh(handleGeo, woodMat));
    const hoePommel = new THREE.Mesh(pommelGeo, leatherMat);
    hoePommel.position.y = -0.21;
    const hoeCollar = new THREE.Mesh(collarGeo, ironMat);
    hoeCollar.position.y = 0.19;
    const hoeBlade = new THREE.Mesh(hoeBladeGeo, ironMat);
    hoeBlade.position.set(0, 0.21, -0.09);
    const hoeTip = new THREE.Mesh(hoeTipGeo, ironEdgeMat);
    hoeTip.position.set(0, 0.16, -0.19);
    this.hoeGroup.add(hoePommel, hoeCollar, hoeBlade, hoeTip);
    this.hoeGroup.position.set(-0.04, 0.11, -0.05);
    this.hoeGroup.rotation.set(-0.36, -0.18, 0.2);
    this.hoeGroup.visible = false;
    this.swingAnchor.add(this.hoeGroup);

    // Hunting Bow
    const bowCenter = new THREE.Mesh(swordGripGeo, leatherMat);
    bowCenter.position.set(0, 0.05, -0.12);
    const bowTop = new THREE.Mesh(bowLimbGeo, woodMat);
    bowTop.position.set(0, 0.24, -0.05);
    bowTop.rotation.x = 0.45;
    const bowBot = new THREE.Mesh(bowLimbGeo, woodMat);
    bowBot.position.set(0, -0.14, -0.05);
    bowBot.rotation.x = -0.45;
    const bowStr = new THREE.Mesh(bowStringGeo, stringMat);
    bowStr.position.set(0, 0.05, 0.02);
    this.bowGroup.add(bowCenter, bowTop, bowBot, bowStr);
    this.bowGroup.position.set(-0.08, 0.08, -0.06);
    this.bowGroup.rotation.set(-0.08, -0.18, 0.14);
    this.bowGroup.visible = false;
    this.swingAnchor.add(this.bowGroup);

    this.setHeldItem(BlockId.IronSword);
  }

  public setHeldItem(itemId: BlockId) {
    this.currentItem = itemId;
    const def = BLOCKS[itemId] ?? BLOCKS[BlockId.Dirt];
    this.syncVisibility(false);

    if (def.isItem || def.crossPlant) {
      const tex = this.itemTextures[itemId];
      if (tex) {
        this.itemCardMat.map = tex;
        this.itemCardMat.needsUpdate = true;
      }
    } else if (!def.isTool) {
      const uvAttr = this.blockGeo.attributes.uv as THREE.BufferAttribute;
      const faceSlots: ('top' | 'side' | 'bottom')[] = ['side', 'side', 'top', 'bottom', 'side', 'side'];
      const step = 1 / ATLAS_GRID;
      const eps = 0.002;
      for (let f = 0; f < 6; f++) {
        const tile = def.tiles[faceSlots[f]];
        const u0 = tile[0] * step + eps;
        const u1 = (tile[0] + 1) * step - eps;
        const v1 = 1 - tile[1] * step - eps;
        const v0 = 1 - (tile[1] + 1) * step + eps;
        const base = f * 4;
        uvAttr.setXY(base + 0, u0, v1);
        uvAttr.setXY(base + 1, u1, v1);
        uvAttr.setXY(base + 2, u0, v0);
        uvAttr.setXY(base + 3, u1, v0);
      }
      uvAttr.needsUpdate = true;
    }
  }

  private syncVisibility(forcePick: boolean) {
    this.blockMesh.visible = false;
    this.itemCardMesh.visible = false;
    this.stonePickGroup.visible = false;
    this.ironPickGroup.visible = false;
    this.diamondPickGroup.visible = false;
    this.axeGroup.visible = false;
    this.diamondAxeGroup.visible = false;
    this.shovelGroup.visible = false;
    this.hoeGroup.visible = false;
    this.woodSwordGroup.visible = false;
    this.stoneSwordGroup.visible = false;
    this.ironSwordGroup.visible = false;
    this.diamondSwordGroup.visible = false;
    this.bowGroup.visible = false;

    const def = BLOCKS[this.currentItem];

    switch (this.currentItem) {
      case BlockId.StonePickaxe:
        this.stonePickGroup.visible = true;
        return;
      case BlockId.IronPickaxe:
        this.ironPickGroup.visible = true;
        return;
      case BlockId.DiamondPickaxe:
        this.diamondPickGroup.visible = true;
        return;
      case BlockId.WoodAxe:
        this.axeGroup.visible = true;
        return;
      case BlockId.DiamondAxe:
        this.diamondAxeGroup.visible = true;
        return;
      case BlockId.IronShovel:
        this.shovelGroup.visible = true;
        return;
      case BlockId.IronHoe:
        this.hoeGroup.visible = true;
        return;
      case BlockId.WoodSword:
        this.woodSwordGroup.visible = true;
        return;
      case BlockId.StoneSword:
        this.stoneSwordGroup.visible = true;
        return;
      case BlockId.IronSword:
        this.ironSwordGroup.visible = true;
        return;
      case BlockId.DiamondSword:
        this.diamondSwordGroup.visible = true;
        return;
      case BlockId.Bow:
        this.bowGroup.visible = true;
        return;
    }

    if (forcePick) {
      this.ironPickGroup.visible = true;
    } else if ((def?.isItem || def?.crossPlant) && this.itemTextures[this.currentItem]) {
      this.itemCardMesh.visible = true;
    } else {
      this.blockMesh.visible = true;
    }
  }

  public triggerSwing(usePickFallback = false) {
    this.swingTimer = 1.0;
    if (usePickFallback && !BLOCKS[this.currentItem]?.isTool) {
      this.tempPickTimer = 0.85;
    } else if (!usePickFallback) {
      this.tempPickTimer = 0;
    }
  }

  public triggerEat() {
    this.eatTimer = 0.42;
    this.tempPickTimer = 0;
  }

  public update(dt: number, moveSpeedRatio: number, isMining: boolean) {
    if (isMining) {
      if (!BLOCKS[this.currentItem]?.isTool) this.tempPickTimer = 0.65;
      if (this.swingTimer <= 0.15) this.swingTimer = 1.0;
    } else if (this.tempPickTimer > 0) {
      this.tempPickTimer = Math.max(0, this.tempPickTimer - dt);
    }

    this.syncVisibility(this.tempPickTimer > 0);

    if (moveSpeedRatio > 0.05) {
      this.bobPhase += dt * (7.5 + moveSpeedRatio * 3.5);
    }
    const bobX = Math.cos(this.bobPhase * 0.5) * 0.018 * moveSpeedRatio;
    const bobY = Math.abs(Math.sin(this.bobPhase * 0.5)) * 0.022 * moveSpeedRatio;

    if (this.swingTimer > 0) {
      this.swingTimer = Math.max(0, this.swingTimer - dt * 5.4);
    }
    const swingArc = Math.sin(this.swingTimer * Math.PI);

    if (this.eatTimer > 0) {
      this.eatTimer = Math.max(0, this.eatTimer - dt);
      const munch = Math.sin(this.eatTimer * 44) * 0.035;
      this.swingAnchor.position.set(bobX - 0.14, -bobY + 0.08 + munch, -0.05);
      this.swingAnchor.rotation.set(0.35 + munch * 2, 0.3, 0.1);
      return;
    }

    this.swingAnchor.position.set(
      bobX - swingArc * 0.12,
      -bobY - swingArc * 0.09,
      -swingArc * 0.16,
    );
    this.swingAnchor.rotation.set(-swingArc * 0.95, swingArc * 0.35, swingArc * 0.22);
  }

  public dispose() {
    this.blockGeo.dispose();
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
  }
}

interface DroppedItemEntity {
  itemId: BlockId;
  count: number;
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  bobPhase: number;
}

/**
 * Physical spinning 3D dropped items spawned when mining blocks or defeating mobs.
 * Hardened with horizontal solid-wall collision so items never teleport onto roofs!
 */
export class DroppedItemManager {
  public readonly group = new THREE.Group();
  private drops: DroppedItemEntity[] = [];
  private albedoAtlas: THREE.CanvasTexture;
  private itemTextures: Record<number, THREE.CanvasTexture>;
  private blockMat: THREE.MeshStandardMaterial;
  private cubeGeoCache: Map<number, THREE.BoxGeometry> = new Map();
  private quadGeo: THREE.PlaneGeometry;
  private itemMatCache: Map<number, THREE.MeshBasicMaterial> = new Map();

  constructor(
    albedoAtlas: THREE.CanvasTexture,
    itemTextures: Record<number, THREE.CanvasTexture>,
  ) {
    this.albedoAtlas = albedoAtlas;
    this.itemTextures = itemTextures;
    this.blockMat = new THREE.MeshStandardMaterial({
      map: this.albedoAtlas,
      roughness: 0.85,
      metalness: 0.05,
      alphaTest: 0.4,
    });
    this.quadGeo = new THREE.PlaneGeometry(0.38, 0.38);
  }

  private getCubeGeometry(itemId: BlockId): THREE.BoxGeometry {
    const cached = this.cubeGeoCache.get(itemId);
    if (cached) return cached;
    const def = BLOCKS[itemId] ?? BLOCKS[BlockId.Dirt];
    const geo = new THREE.BoxGeometry(0.28, 0.28, 0.28);
    const uvAttr = geo.attributes.uv as THREE.BufferAttribute;
    const faceSlots: ('top' | 'side' | 'bottom')[] = ['side', 'side', 'top', 'bottom', 'side', 'side'];
    const step = 1 / ATLAS_GRID;
    const eps = 0.002;
    for (let f = 0; f < 6; f++) {
      const tile = def.tiles[faceSlots[f]];
      const u0 = tile[0] * step + eps;
      const u1 = (tile[0] + 1) * step - eps;
      const v1 = 1 - tile[1] * step - eps;
      const v0 = 1 - (tile[1] + 1) * step + eps;
      const base = f * 4;
      uvAttr.setXY(base + 0, u0, v1);
      uvAttr.setXY(base + 1, u1, v1);
      uvAttr.setXY(base + 2, u0, v0);
      uvAttr.setXY(base + 3, u1, v0);
    }
    uvAttr.needsUpdate = true;
    this.cubeGeoCache.set(itemId, geo);
    return geo;
  }

  private getItemQuadMaterial(itemId: BlockId): THREE.MeshBasicMaterial | null {
    const tex = this.itemTextures[itemId];
    if (!tex) return null;
    const cached = this.itemMatCache.get(itemId);
    if (cached) return cached;
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
    });
    this.itemMatCache.set(itemId, mat);
    return mat;
  }

  public spawn(itemId: BlockId, x: number, y: number, z: number, count = 1) {
    if (itemId === BlockId.Air || count <= 0) return;

    if (this.drops.length >= 72) {
      const oldest = this.drops.shift();
      if (oldest) this.group.remove(oldest.mesh);
    }

    const def = BLOCKS[itemId];
    const quadMat = (def?.isItem || def?.isTool || def?.crossPlant)
      ? this.getItemQuadMaterial(itemId)
      : null;

    const mesh = quadMat
      ? new THREE.Mesh(this.quadGeo, quadMat)
      : new THREE.Mesh(this.getCubeGeometry(itemId), this.blockMat);

    mesh.position.set(x, y, z);
    this.group.add(mesh);

    const angle = Math.random() * Math.PI * 2;
    const spd = 1.1 + Math.random() * 1.3;
    this.drops.push({
      itemId,
      count,
      mesh,
      x,
      y,
      z,
      vx: Math.cos(angle) * spd,
      vy: 4.1 + Math.random() * 1.2,
      vz: Math.sin(angle) * spd,
      age: 0,
      bobPhase: Math.random() * Math.PI * 2,
    });
  }

  public update(
    dt: number,
    world: VoxelWorld,
    playerX: number,
    playerY: number,
    playerZ: number,
    onCollect: (itemId: BlockId, count: number) => void,
  ) {
    const targetY = playerY + 0.85;

    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.age += dt;
      if (d.age > 90) {
        this.group.remove(d.mesh);
        this.drops.splice(i, 1);
        continue;
      }

      // Horizontal movement with solid-wall bounce (prevents clipping into walls & ceiling snaps)
      const nextX = THREE.MathUtils.clamp(d.x + d.vx * dt, MIN_WORLD_X + 1, MAX_WORLD_X - 1);
      if (!BLOCKS[world.getBlock(nextX, d.y, d.z)]?.solid) {
        d.x = nextX;
      } else {
        d.vx = -d.vx * 0.4;
      }
      const nextZ = THREE.MathUtils.clamp(d.z + d.vz * dt, MIN_WORLD_Z + 1, MAX_WORLD_Z - 1);
      if (!BLOCKS[world.getBlock(d.x, d.y, nextZ)]?.solid) {
        d.z = nextZ;
      } else {
        d.vz = -d.vz * 0.4;
      }

      const damp = Math.exp(-5.5 * dt);
      d.vx *= damp;
      d.vz *= damp;

      // Vertical gravity with buoyant water floating so drops rise to the surface
      const floorY = world.findGroundBelow(d.x, d.y - 0.1, d.z) + 1.22;
      const inWater = world.getBlock(d.x, d.y - 0.15, d.z) === BlockId.Water;
      if (inWater) {
        let topWaterY = Math.floor(d.y - 0.15);
        while (topWaterY + 1 < WORLD_HEIGHT && world.getBlock(d.x, topWaterY + 1, d.z) === BlockId.Water) {
          topWaterY++;
        }
        const surfaceTargetY = Math.max(floorY, topWaterY + 0.78);
        const floatVy = THREE.MathUtils.clamp((surfaceTargetY - d.y) * 5.0, -2.0, 3.4);
        d.vy = THREE.MathUtils.lerp(d.vy, floatVy, 1 - Math.exp(-7 * dt));
      } else {
        d.vy -= 16 * dt;
      }
      d.y += d.vy * dt;
      if (d.vy > 0) {
        const ceilingBlock = world.getBlock(d.x, d.y + 0.2, d.z);
        if (BLOCKS[ceilingBlock]?.solid) {
          d.y = Math.floor(d.y + 0.2) - 0.2;
          d.vy = 0;
        }
      }
      if (d.y <= floorY) {
        d.y = floorY;
        d.vy = 0;
      }

      // Magnetize smoothly into player after 0.25s visible pop
      if (d.age > 0.25) {
        const dx = playerX - d.x;
        const dy = targetY - d.y;
        const dz = playerZ - d.z;
        const dist = Math.hypot(dx, dy, dz);

        if (dist < 0.95) {
          this.group.remove(d.mesh);
          this.drops.splice(i, 1);
          onCollect(d.itemId, d.count);
          continue;
        }

        if (dist < 3.1) {
          const pull = (1 - dist / 3.1) * 14 + 5.5;
          d.x += (dx / dist) * pull * dt;
          d.y += (dy / dist) * pull * dt;
          d.z += (dz / dist) * pull * dt;
        }
      }

      const bob = Math.sin(d.age * 3.4 + d.bobPhase) * 0.08;
      d.mesh.position.set(d.x, d.y + bob, d.z);
      d.mesh.rotation.y = d.age * 2.4 + d.bobPhase;
    }
  }

  public clear() {
    for (const d of this.drops) {
      this.group.remove(d.mesh);
    }
    this.drops = [];
  }

  public dispose() {
    this.clear();
    this.quadGeo.dispose();
    this.blockMat.dispose();
    this.cubeGeoCache.forEach((g) => g.dispose());
    this.itemMatCache.forEach((m) => m.dispose());
  }
}

interface DebrisParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  vrx: number;
  vry: number;
  life: number;
  maxLife: number;
  scale: number;
  gravity: number;
}

const MAX_PARTICLES = 180;

export class BlockParticlePool {
  public readonly mesh: THREE.InstancedMesh;
  private particles: DebrisParticle[] = [];
  private cursor = 0;

  constructor() {
    const geo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0.05,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, MAX_PARTICLES);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    _dummy.scale.setScalar(0);
    _dummy.updateMatrix();
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        vrx: 0,
        vry: 0,
        life: 0,
        maxLife: 0.5,
        scale: 1,
        gravity: 14,
      });
      this.mesh.setMatrixAt(i, _dummy.matrix);
      this.mesh.setColorAt(i, _color.setHex(0xffffff));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public burst(bx: number, by: number, bz: number, hexColor: string, count = 14, speedMult = 1.0) {
    for (let i = 0; i < count; i++) {
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_PARTICLES;
      const p = this.particles[idx];
      p.active = true;
      p.x = bx + 0.15 + Math.random() * 0.7;
      p.y = by + 0.15 + Math.random() * 0.7;
      p.z = bz + 0.15 + Math.random() * 0.7;
      p.vx = (Math.random() - 0.5) * 4.5 * speedMult;
      p.vy = (1.8 + Math.random() * 3.5) * speedMult;
      p.vz = (Math.random() - 0.5) * 4.5 * speedMult;
      p.rx = Math.random() * 6;
      p.ry = Math.random() * 6;
      p.vrx = (Math.random() - 0.5) * 12;
      p.vry = (Math.random() - 0.5) * 12;
      p.maxLife = 0.45 + Math.random() * 0.4;
      p.life = p.maxLife;
      p.scale = 0.65 + Math.random() * 0.75;
      p.gravity = 14;

      const shadeFactor = 0.8 + Math.random() * 0.35;
      this.mesh.setColorAt(idx, _color.set(hexColor).multiplyScalar(shadeFactor));
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public spawnSmoke(x: number, y: number, z: number, hexColor = '#d4d8de') {
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    const p = this.particles[idx];
    p.active = true;
    p.x = x + (Math.random() - 0.5) * 0.3;
    p.y = y;
    p.z = z + (Math.random() - 0.5) * 0.3;
    p.vx = 0.35 + (Math.random() - 0.5) * 0.25;
    p.vy = 0.95 + Math.random() * 0.45;
    p.vz = (Math.random() - 0.5) * 0.25;
    p.rx = Math.random() * 3;
    p.ry = Math.random() * 3;
    p.vrx = 0.8;
    p.vry = 0.8;
    p.maxLife = 2.6;
    p.life = 2.6;
    p.scale = 1.65;
    p.gravity = -0.15;
    this.mesh.setColorAt(idx, _color.set(hexColor));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  public update(dt: number) {
    let anyChanged = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyChanged = true;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        _dummy.position.set(0, -100, 0);
        _dummy.scale.setScalar(0);
        _dummy.updateMatrix();
        this.mesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }

      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rx += p.vrx * dt;
      p.ry += p.vry * dt;

      const s = p.scale * Math.min(1, (p.life / p.maxLife) * 2.0);
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(p.rx, p.ry, 0);
      _dummy.scale.setScalar(s);
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(i, _dummy.matrix);
    }
    if (anyChanged) {
      this.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

export class VoxelClouds {
  public readonly mesh: THREE.InstancedMesh;
  private clouds: { x: number; y: number; z: number; sx: number; sz: number }[] = [];

  constructor() {
    const geo = new THREE.BoxGeometry(1, 1.35, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0.0,
      transparent: true,
      opacity: 0.88,
    });

    const count = 34;
    this.mesh = new THREE.InstancedMesh(geo, mat, count);
    this.mesh.frustumCulled = false;

    for (let i = 0; i < count; i++) {
      this.clouds.push({
        x: (Math.random() - 0.5) * 240,
        y: 52 + Math.random() * 7,
        z: (Math.random() - 0.5) * 240,
        sx: 7 + Math.random() * 14,
        sz: 5 + Math.random() * 10,
      });
    }
    this.syncMatrices();
  }

  private syncMatrices() {
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      _dummy.position.set(c.x, c.y, c.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(c.sx, 1, c.sz);
      _dummy.updateMatrix();
      this.mesh.setMatrixAt(i, _dummy.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  public update(dt: number, tintColor: THREE.Color) {
    (this.mesh.material as THREE.MeshStandardMaterial).color.copy(tintColor);
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.x += dt * 1.15;
      if (c.x > 130) c.x = -130;
    }
    this.syncMatrices();
  }

  public dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

export class MeadowFireflies {
  public readonly points: THREE.Points;
  private basePos: Float32Array;
  private phases: Float32Array;
  private count = 48;

  constructor(world: VoxelWorld) {
    const pos = new Float32Array(this.count * 3);
    this.basePos = new Float32Array(this.count * 3);
    this.phases = new Float32Array(this.count);

    for (let i = 0; i < this.count; i++) {
      const rx = (Math.random() - 0.5) * 68;
      const rz = (Math.random() - 0.5) * 68;
      const ry = Math.max(WATER_LEVEL + 1.5, world.getSurfaceHeight(rx, rz) + 1.8 + Math.random() * 2.5);
      this.basePos[i * 3] = rx;
      this.basePos[i * 3 + 1] = ry;
      this.basePos[i * 3 + 2] = rz;
      pos[i * 3] = rx;
      pos[i * 3 + 1] = ry;
      pos[i * 3 + 2] = rz;
      this.phases[i] = Math.random() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffe478,
      size: 0.24,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.points = new THREE.Points(geo, mat);
  }

  public update(elapsed: number, nightFactor: number) {
    const mat = this.points.material as THREE.PointsMaterial;
    const vis = Math.max(0, Math.min(0.92, nightFactor * 1.1));
    mat.opacity = vis;
    this.points.visible = vis > 0.02;
    if (!this.points.visible) return;

    const attr = this.points.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < this.count; i++) {
      const ph = this.phases[i];
      attr.setXYZ(
        i,
        this.basePos[i * 3] + Math.sin(elapsed * 0.7 + ph) * 1.4,
        this.basePos[i * 3 + 1] + Math.sin(elapsed * 1.3 + ph * 1.7) * 0.55,
        this.basePos[i * 3 + 2] + Math.cos(elapsed * 0.65 + ph) * 1.4,
      );
    }
    attr.needsUpdate = true;
  }

  public dispose() {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

export interface PrimedTnt {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vy: number;
  fuse: number;
  smokeTimer: number;
}

export class PrimedTntManager {
  public readonly group = new THREE.Group();
  private items: PrimedTnt[] = [];
  private geo: THREE.BoxGeometry;
  private matRed: THREE.MeshStandardMaterial;
  private matFlash: THREE.MeshBasicMaterial;

  constructor() {
    this.geo = new THREE.BoxGeometry(0.98, 0.98, 0.98);
    this.matRed = new THREE.MeshStandardMaterial({ color: 0xd63b2f, roughness: 0.7 });
    this.matFlash = new THREE.MeshBasicMaterial({ color: 0xfff8dc });
  }

  public spawn(bx: number, by: number, bz: number, fuseSeconds = 2.2): boolean {
    if (this.items.length >= MAX_PRIMED_TNT) return false;
    const mesh = new THREE.Mesh(this.geo, this.matRed);
    mesh.position.set(bx + 0.5, by + 0.5, bz + 0.5);
    this.group.add(mesh);
    this.items.push({
      mesh,
      x: bx + 0.5,
      y: by + 0.5,
      z: bz + 0.5,
      vy: 3.4,
      fuse: fuseSeconds,
      smokeTimer: 0,
    });
    return true;
  }

  public update(
    dt: number,
    world: VoxelWorld,
    particles: BlockParticlePool,
    onDetonate: (x: number, y: number, z: number) => void,
  ) {
    const detonations: [number, number, number][] = [];
    for (let i = this.items.length - 1; i >= 0; i--) {
      const t = this.items[i];
      t.fuse -= dt;
      t.vy -= 18 * dt;
      t.y += t.vy * dt;
      if (t.vy > 0) {
        const ceilingBlock = world.getBlock(t.x, t.y + 0.49, t.z);
        if (BLOCKS[ceilingBlock]?.solid) {
          t.y = Math.floor(t.y + 0.49) - 0.49;
          t.vy = 0;
        }
      }

      // Pass bottom of TNT cube (t.y - 0.45) so overhead ceilings never pull TNT upward
      const floorY = world.findGroundBelow(t.x, t.y - 0.45, t.z) + 1.5;
      if (t.y < floorY) {
        t.y = floorY;
        t.vy = 0;
      }

      t.mesh.position.set(t.x, t.y, t.z);
      const flashHz = t.fuse < 0.7 ? 16 : 7;
      const isFlash = Math.sin(t.fuse * Math.PI * flashHz) > 0;
      t.mesh.material = isFlash ? this.matFlash : this.matRed;
      const swell = t.fuse < 0.35 ? 1 + (0.35 - t.fuse) * 0.65 : 1;
      t.mesh.scale.setScalar(swell);

      t.smokeTimer += dt;
      if (t.smokeTimer >= 0.14) {
        t.smokeTimer = 0;
        particles.spawnSmoke(t.x, t.y + 0.55, t.z, '#e8e4dc');
      }

      if (t.fuse <= 0) {
        this.group.remove(t.mesh);
        this.items.splice(i, 1);
        detonations.push([t.x, t.y, t.z]);
      }
    }

    for (const [dx, dy, dz] of detonations) {
      onDetonate(dx, dy, dz);
    }
  }

  public clear() {
    for (const t of this.items) {
      this.group.remove(t.mesh);
    }
    this.items = [];
  }

  public dispose() {
    this.clear();
    this.geo.dispose();
    this.matRed.dispose();
    this.matFlash.dispose();
  }
}
