import * as THREE from 'three';
import { ATLAS_GRID, BLOCKS, BlockId } from './blocks';
import { VoxelWorld, WATER_LEVEL } from './world';

/**
 * Composite 3-12 part procedural 3D models & pooled effects:
 * 1) WildlifeManager (shared geometries/materials for Sheep, Pigs, and Chickens + roof-safe grounding)
 * 2) FirstPersonViewmodel (composite Iron Pickaxe, Diamond Pickaxe, Timber Axe, Iron Shovel, + Held Block)
 * 3) BlockParticlePool (InstancedMesh zero-GC break & explosion debris)
 * 4) VoxelClouds (InstancedMesh drifting voxel clouds)
 * 5) AmbientEffects (Chimney smoke puffs + night meadow fireflies)
 * 6) PrimedTntManager (flashing, hopping TNT fuse charges with voxel crater detonation)
 */

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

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

export type MobKind = 'sheep' | 'pig' | 'chicken';

export interface MobActor {
  id: number;
  kind: MobKind;
  group: THREE.Group;
  bodyMeshes: THREE.Mesh[];
  originalMats: THREE.Material[];
  legs: THREE.Mesh[];
  wings?: THREE.Mesh[];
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
  hitFlashTimer: number;
  panicTimer: number;
}

export interface MobHitInfo {
  mob: MobActor;
  distance: number;
  label: string;
}

export interface MobDamageResult {
  killed: boolean;
  kind: MobKind;
  x: number;
  y: number;
  z: number;
  drops: BlockId[];
}

export class WildlifeManager {
  public readonly group = new THREE.Group();
  private mobs: MobActor[] = [];
  private nextMobId = 1;
  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];
  private shadowTex: THREE.CanvasTexture;

  // Shared materials across all mobs (fixes redundant GPU material allocation)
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
  private matShadow: THREE.MeshBasicMaterial;
  private matHurt: THREE.MeshStandardMaterial;

  // Shared geometries
  private geoShadow: THREE.PlaneGeometry;
  private geoSheepBody: THREE.BoxGeometry;
  private geoSheepFleece: THREE.BoxGeometry;
  private geoSheepTail: THREE.BoxGeometry;
  private geoSheepSkull: THREE.BoxGeometry;
  private geoSheepCrown: THREE.BoxGeometry;
  private geoSheepEar: THREE.BoxGeometry;
  private geoEye: THREE.BoxGeometry;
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
    this.matHurt = new THREE.MeshStandardMaterial({
      color: 0xf05252,
      emissive: new THREE.Color(0x991b1b),
      emissiveIntensity: 0.85,
      roughness: 0.6,
      metalness: 0.0,
    });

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
      this.matHurt,
    );

    this.geoShadow = new THREE.PlaneGeometry(1.15, 1.45);
    this.geoShadow.rotateX(-Math.PI / 2);

    this.geoSheepBody = new THREE.BoxGeometry(0.76, 0.56, 1.02);
    this.geoSheepFleece = new THREE.BoxGeometry(0.82, 0.44, 0.78);
    this.geoSheepTail = new THREE.BoxGeometry(0.2, 0.18, 0.18);
    this.geoSheepSkull = new THREE.BoxGeometry(0.42, 0.4, 0.44);
    this.geoSheepCrown = new THREE.BoxGeometry(0.46, 0.18, 0.34);
    this.geoSheepEar = new THREE.BoxGeometry(0.14, 0.1, 0.16);
    this.geoEye = new THREE.BoxGeometry(0.08, 0.08, 0.05);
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

    this.geometries.push(
      this.geoShadow,
      this.geoSheepBody,
      this.geoSheepFleece,
      this.geoSheepTail,
      this.geoSheepSkull,
      this.geoSheepCrown,
      this.geoSheepEar,
      this.geoEye,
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
    );

    const spawnSpots: [number, number, MobKind][] = [
      [11, 8, 'sheep'],
      [15, 3, 'sheep'],
      [-3, -9, 'sheep'],
      [14, -7, 'pig'],
      [-8, -4, 'pig'],
      [8, 16, 'chicken'],
      [12, 13, 'chicken'],
      [20, 14, 'sheep'],
      [8, 22, 'chicken'],
      [-14, -12, 'pig'],
      [24, -14, 'sheep'],
      [-16, 18, 'sheep'],
    ];

    for (const [sx, sz, kind] of spawnSpots) {
      const sy = world.getSurfaceHeight(sx, sz);
      if (sy <= WATER_LEVEL && world.preset !== 'flat') continue;
      const actor =
        kind === 'sheep'
          ? this.createSheep(sx + 0.5, sy + 1, sz + 0.5)
          : kind === 'pig'
            ? this.createPig(sx + 0.5, sy + 1, sz + 0.5)
            : this.createChicken(sx + 0.5, sy + 1, sz + 0.5);
      this.mobs.push(actor);
      this.group.add(actor.group);
    }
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
    head.add(skull);

    const crown = new THREE.Mesh(this.geoSheepCrown, this.matWool);
    crown.position.set(0, 0.2, 0.08);
    head.add(crown);

    const earL = new THREE.Mesh(this.geoSheepEar, this.matSkin);
    earL.position.set(-0.24, 0.06, 0.06);
    const earR = new THREE.Mesh(this.geoSheepEar, this.matSkin);
    earR.position.set(0.24, 0.06, 0.06);
    head.add(earL, earR);

    const eyeL = new THREE.Mesh(this.geoEye, this.matEye);
    eyeL.position.set(-0.12, 0.04, 0.35);
    const eyeR = new THREE.Mesh(this.geoEye, this.matEye);
    eyeR.position.set(0.12, 0.04, 0.35);
    head.add(eyeL, eyeR);
    root.add(head);

    const legs: THREE.Mesh[] = [];
    const legPos: [number, number, number][] = [
      [-0.22, 0.44, 0.32],
      [0.22, 0.44, 0.32],
      [-0.22, 0.44, -0.32],
      [0.22, 0.44, -0.32],
    ];
    for (const [lx, ly, lz] of legPos) {
      const leg = new THREE.Mesh(this.geoSheepLeg, this.matSkin);
      leg.position.set(lx, ly, lz);
      leg.castShadow = true;
      leg.add(new THREE.Mesh(this.geoSheepHoof, this.matHoof));
      root.add(leg);
      legs.push(leg);
    }

    const bodyMeshes: THREE.Mesh[] = [body, fleece, tail, skull, crown, ...legs];
    const originalMats = bodyMeshes.map((m) => m.material as THREE.Material);

    return {
      id: this.nextMobId++,
      kind: 'sheep',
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
      moveTimer: 1 + Math.random() * 3,
      moving: true,
      walkPhase: Math.random() * 6,
      speed: 1.15,
      voiceCooldown: 0,
      hp: 4,
      maxHp: 4,
      hitFlashTimer: 0,
      panicTimer: 0,
    };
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
    body.receiveShadow = true;
    root.add(body);

    const tail = new THREE.Mesh(this.geoPigTail, this.matSnout);
    tail.position.set(0, 0.62, -0.5);
    root.add(tail);

    const head = new THREE.Group();
    head.position.set(0, 0.68, 0.46);

    const skull = new THREE.Mesh(this.geoPigSkull, this.matPig);
    skull.position.set(0, 0, 0.12);
    skull.castShadow = true;
    head.add(skull);

    const snout = new THREE.Mesh(this.geoPigSnout, this.matSnout);
    snout.position.set(0, -0.06, 0.36);
    head.add(snout);

    const earL = new THREE.Mesh(this.geoPigEar, this.matSnout);
    earL.position.set(-0.2, 0.18, 0.12);
    const earR = new THREE.Mesh(this.geoPigEar, this.matSnout);
    earR.position.set(0.2, 0.18, 0.12);
    head.add(earL, earR);

    const eyeL = new THREE.Mesh(this.geoEye, this.matEye);
    eyeL.position.set(-0.14, 0.05, 0.33);
    const eyeR = new THREE.Mesh(this.geoEye, this.matEye);
    eyeR.position.set(0.14, 0.05, 0.33);
    head.add(eyeL, eyeR);
    root.add(head);

    const legs: THREE.Mesh[] = [];
    const legPos: [number, number, number][] = [
      [-0.2, 0.34, 0.3],
      [0.2, 0.34, 0.3],
      [-0.2, 0.34, -0.3],
      [0.2, 0.34, -0.3],
    ];
    for (const [lx, ly, lz] of legPos) {
      const leg = new THREE.Mesh(this.geoPigLeg, this.matPig);
      leg.position.set(lx, ly, lz);
      leg.castShadow = true;
      leg.add(new THREE.Mesh(this.geoPigHoof, this.matPigHoof));
      root.add(leg);
      legs.push(leg);
    }

    const bodyMeshes: THREE.Mesh[] = [body, tail, skull, snout, ...legs];
    const originalMats = bodyMeshes.map((m) => m.material as THREE.Material);

    return {
      id: this.nextMobId++,
      kind: 'pig',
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
      moveTimer: 1 + Math.random() * 3,
      moving: true,
      walkPhase: Math.random() * 6,
      speed: 1.3,
      voiceCooldown: 0,
      hp: 4,
      maxHp: 4,
      hitFlashTimer: 0,
      panicTimer: 0,
    };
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
    root.add(body);

    const wingL = new THREE.Mesh(this.geoChickWing, this.matFeather);
    wingL.position.set(-0.22, 0.42, 0);
    const wingR = new THREE.Mesh(this.geoChickWing, this.matFeather);
    wingR.position.set(0.22, 0.42, 0);
    root.add(wingL, wingR);

    const head = new THREE.Group();
    head.position.set(0, 0.56, 0.22);

    const skull = new THREE.Mesh(this.geoChickHead, this.matFeather);
    skull.position.set(0, 0.08, 0.04);
    head.add(skull);

    const beak = new THREE.Mesh(this.geoChickBeak, this.matBeak);
    beak.position.set(0, 0.04, 0.19);
    head.add(beak);

    const comb = new THREE.Mesh(this.geoChickComb, this.matComb);
    comb.position.set(0, 0.23, 0.05);
    head.add(comb);

    const eyeL = new THREE.Mesh(this.geoEye, this.matEye);
    eyeL.scale.setScalar(0.65);
    eyeL.position.set(-0.11, 0.11, 0.12);
    const eyeR = new THREE.Mesh(this.geoEye, this.matEye);
    eyeR.scale.setScalar(0.65);
    eyeR.position.set(0.11, 0.11, 0.12);
    head.add(eyeL, eyeR);
    root.add(head);

    const legL = new THREE.Mesh(this.geoChickLeg, this.matBeak);
    legL.position.set(-0.1, 0.24, 0);
    const legR = new THREE.Mesh(this.geoChickLeg, this.matBeak);
    legR.position.set(0.1, 0.24, 0);
    root.add(legL, legR);

    const bodyMeshes: THREE.Mesh[] = [body, wingL, wingR, skull, legL, legR];
    const originalMats = bodyMeshes.map((m) => m.material as THREE.Material);

    return {
      id: this.nextMobId++,
      kind: 'chicken',
      group: root,
      bodyMeshes,
      originalMats,
      legs: [legL, legR],
      wings: [wingL, wingR],
      head,
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: Math.random() * Math.PI * 2,
      targetYaw: Math.random() * Math.PI * 2,
      moveTimer: 0.8 + Math.random() * 2.5,
      moving: true,
      walkPhase: Math.random() * 6,
      speed: 1.55,
      voiceCooldown: 0,
      hp: 2,
      maxHp: 2,
      hitFlashTimer: 0,
      panicTimer: 0,
    };
  }

  /** Ray-vs-AABB intersection to target animals cleanly for combat */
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
      const r = m.kind === 'chicken' ? 0.44 : m.kind === 'pig' ? 0.62 : 0.68;
      const h = m.kind === 'chicken' ? 0.9 : m.kind === 'pig' ? 1.05 : 1.25;

      const minX = m.x - r;
      const maxX = m.x + r;
      const minY = m.y;
      const maxY = m.y + h;
      const minZ = m.z - r;
      const maxZ = m.z + r;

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
        const label = m.kind === 'sheep' ? 'Sheep' : m.kind === 'pig' ? 'Pig' : 'Chicken';
        best = { mob: m, distance: tMin, label };
      }
    }

    return best;
  }

  /** Applies damage, red flash, directional knockback, panic flee, and drops on defeat */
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
    mob.panicTimer = 4.2;
    mob.moving = true;
    mob.moveTimer = 3.5;

    const len = Math.hypot(knockDirX, knockDirZ) || 1;
    const kx = knockDirX / len;
    const kz = knockDirZ / len;
    mob.vx = kx * 7.2;
    mob.vz = kz * 7.2;
    mob.vy = 5.4;
    mob.targetYaw = Math.atan2(kx, kz);

    for (const mesh of mob.bodyMeshes) {
      mesh.material = this.matHurt;
    }

    if (mob.hp <= 0) {
      const drops: BlockId[] =
        mob.kind === 'sheep'
          ? [BlockId.RoastMutton, BlockId.RedWool]
          : mob.kind === 'pig'
            ? [BlockId.RoastPork, BlockId.RoastPork]
            : [BlockId.RoastChicken];
      const res: MobDamageResult = {
        killed: true,
        kind: mob.kind,
        x: mob.x,
        y: mob.y + 0.55,
        z: mob.z,
        drops,
      };
      this.group.remove(mob.group);
      this.mobs.splice(idx, 1);
      return res;
    }

    return {
      killed: false,
      kind: mob.kind,
      x: mob.x,
      y: mob.y + 0.55,
      z: mob.z,
      drops: [],
    };
  }

  /** Gently replenishes meadow wildlife at a comfortable distance if count drops low */
  public ensurePopulation(world: VoxelWorld, playerX: number, playerZ: number) {
    if (this.mobs.length >= 6) return;
    const angle = Math.random() * Math.PI * 2;
    const dist = 20 + Math.random() * 14;
    const sx = Math.round(playerX + Math.cos(angle) * dist);
    const sz = Math.round(playerZ + Math.sin(angle) * dist);
    if (Math.abs(sx) > 48 || Math.abs(sz) > 48) return;
    const sy = world.getSurfaceHeight(sx, sz);
    if (sy <= WATER_LEVEL && world.preset !== 'flat') return;
    const kinds: MobKind[] = ['sheep', 'pig', 'chicken'];
    const kind = kinds[Math.floor(Math.random() * kinds.length)];
    const actor =
      kind === 'sheep'
        ? this.createSheep(sx + 0.5, sy + 1, sz + 0.5)
        : kind === 'pig'
          ? this.createPig(sx + 0.5, sy + 1, sz + 0.5)
          : this.createChicken(sx + 0.5, sy + 1, sz + 0.5);
    this.mobs.push(actor);
    this.group.add(actor.group);
  }

  /** Gently nudges mobs if player greets them; returns kind if one reacted */
  public interactNear(px: number, py: number, pz: number): { kind: MobKind; x: number; y: number; z: number } | null {
    for (const m of this.mobs) {
      if (m.voiceCooldown > 0) continue;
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

  public update(dt: number, world: VoxelWorld) {
    for (const m of this.mobs) {
      if (m.voiceCooldown > 0) m.voiceCooldown = Math.max(0, m.voiceCooldown - dt);

      if (m.hitFlashTimer > 0) {
        m.hitFlashTimer -= dt;
        if (m.hitFlashTimer <= 0) {
          m.hitFlashTimer = 0;
          for (let i = 0; i < m.bodyMeshes.length; i++) {
            m.bodyMeshes[i].material = m.originalMats[i];
          }
        }
      }

      if (m.panicTimer > 0) {
        m.panicTimer = Math.max(0, m.panicTimer - dt);
      }

      // Apply knockback velocity with friction
      if (Math.abs(m.vx) > 0.05 || Math.abs(m.vz) > 0.05) {
        const kx = m.x + m.vx * dt;
        const kz = m.z + m.vz * dt;
        if (
          !BLOCKS[world.getBlock(Math.floor(kx), Math.floor(m.y + 0.35), Math.floor(kz))]?.solid &&
          Math.abs(kx) < 52 &&
          Math.abs(kz) < 52
        ) {
          m.x = kx;
          m.z = kz;
        }
        const drag = Math.exp(-9 * dt);
        m.vx *= drag;
        m.vz *= drag;
      }

      m.moveTimer -= dt;
      if (m.moveTimer <= 0) {
        m.moving = m.panicTimer > 0 ? true : Math.random() > 0.32;
        m.moveTimer = m.panicTimer > 0 ? 1.2 : m.moving ? 2.0 + Math.random() * 3.2 : 1.4 + Math.random() * 2.2;
        if (m.moving) {
          m.targetYaw = m.yaw + (Math.random() - 0.5) * Math.PI * 1.4;
        }
      }

      let yawDiff = m.targetYaw - m.yaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      m.yaw += yawDiff * (1 - Math.exp(-(m.panicTimer > 0 ? 10 : 5) * dt));

      const activeSpeed = m.panicTimer > 0 ? m.speed * 2.15 : m.speed;

      if (m.moving) {
        const nx = m.x + Math.sin(m.yaw) * activeSpeed * dt;
        const nz = m.z + Math.cos(m.yaw) * activeSpeed * dt;
        const groundY = world.findGroundBelow(nx, m.y + 0.6, nz);
        const topBlock = world.getBlock(Math.floor(nx), groundY, Math.floor(nz));
        const headClear = !BLOCKS[world.getBlock(Math.floor(nx), groundY + 1, Math.floor(nz))]?.solid;
        const heightDelta = groundY + 1 - m.y;

        if (
          headClear &&
          topBlock !== BlockId.Water &&
          (groundY > WATER_LEVEL || world.preset === 'flat') &&
          heightDelta <= 1.05 &&
          heightDelta >= -1.5 &&
          Math.abs(nx) < 52 &&
          Math.abs(nz) < 52
        ) {
          m.x = nx;
          m.z = nz;
          if (heightDelta > 0.15 && Math.abs(m.vy) < 0.01) {
            m.vy = 4.9;
          }
        } else {
          m.targetYaw += Math.PI * 0.78;
        }

        m.walkPhase += dt * (m.kind === 'chicken' ? 11 : 7.5) * (m.panicTimer > 0 ? 1.7 : 1);
        const swing = Math.sin(m.walkPhase) * 0.45;
        if (m.legs.length === 4) {
          m.legs[0].rotation.x = swing;
          m.legs[1].rotation.x = -swing;
          m.legs[2].rotation.x = -swing;
          m.legs[3].rotation.x = swing;
        } else if (m.legs.length === 2) {
          m.legs[0].rotation.x = swing;
          m.legs[1].rotation.x = -swing;
        }
        m.head.rotation.x = Math.sin(m.walkPhase * 0.6) * 0.1;
      } else {
        m.walkPhase += dt * 2.0;
        m.head.rotation.x = 0.25 + Math.sin(m.walkPhase) * 0.12;
        for (const leg of m.legs) {
          leg.rotation.x *= 1 - Math.exp(-10 * dt);
        }
      }

      // Chicken wing flutter when hopping
      if (m.wings) {
        const flutter = m.vy > 0.2 || m.panicTimer > 0 ? Math.sin(performance.now() * 0.04) * 0.65 + 0.45 : 0;
        m.wings[0].rotation.z = flutter;
        m.wings[1].rotation.z = -flutter;
      }

      // Roof-safe floor grounding
      const floorY = world.findGroundBelow(m.x, m.y, m.z) + 1;
      m.vy -= 18 * dt;
      m.y += m.vy * dt;
      if (m.y <= floorY) {
        m.y = floorY;
        m.vy = 0;
      }

      m.group.position.set(m.x, m.y, m.z);
      m.group.rotation.y = m.yaw;
    }
  }

  public dispose() {
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
    this.shadowTex.dispose();
  }
}

/**
 * First-person composite viewmodel: renders the exact held Tool (Iron Sword, Iron Pickaxe,
 * Diamond Pickaxe, Timber Axe, Iron Shovel, Iron Hoe), held pixel Item/Food/Plant card,
 * OR textured 3D Voxel Block with articulated forearm, swing physics & eating bob.
 */
export class FirstPersonViewmodel {
  public readonly group = new THREE.Group();
  private swingAnchor = new THREE.Group();
  private blockMesh: THREE.Mesh;
  private blockGeo: THREE.BoxGeometry;
  private itemCardMesh: THREE.Mesh;
  private itemCardMat: THREE.MeshBasicMaterial;
  private itemTextures: Record<number, THREE.CanvasTexture>;

  private ironPickGroup = new THREE.Group();
  private diamondPickGroup = new THREE.Group();
  private axeGroup = new THREE.Group();
  private shovelGroup = new THREE.Group();
  private hoeGroup = new THREE.Group();
  private swordGroup = new THREE.Group();

  private geometries: THREE.BufferGeometry[] = [];
  private materials: THREE.Material[] = [];

  private currentItem: BlockId = BlockId.Grass;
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

    this.materials.push(
      sleeveMat,
      skinMat,
      woodMat,
      leatherMat,
      ironMat,
      ironEdgeMat,
      goldGuardMat,
      diamondMat,
      timberBladeMat,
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

    // Held flat pixel item card (Food, Seeds, Wheat, Sapling, Flowers)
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

    // Shared tool handle geometries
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
    );

    const buildPickaxe = (target: THREE.Group, headMat: THREE.Material, tipMat: THREE.Material) => {
      target.add(new THREE.Mesh(handleGeo, woodMat));
      const p = new THREE.Mesh(pommelGeo, leatherMat);
      p.position.y = -0.21;
      target.add(p);
      const col = new THREE.Mesh(collarGeo, headMat);
      col.position.y = 0.19;
      target.add(col);
      const hc = new THREE.Mesh(headCenterGeo, headMat);
      hc.position.y = 0.21;
      target.add(hc);
      const pf = new THREE.Mesh(prongGeo, headMat);
      pf.position.set(0, 0.18, -0.13);
      pf.rotation.x = 0.42;
      const pb = new THREE.Mesh(prongGeo, headMat);
      pb.position.set(0, 0.18, 0.13);
      pb.rotation.x = -0.42;
      target.add(pf, pb);
      const tf = new THREE.Mesh(tipGeo, tipMat);
      tf.position.set(0, 0.13, -0.2);
      tf.rotation.x = 0.72;
      const tb = new THREE.Mesh(tipGeo, tipMat);
      tb.position.set(0, 0.13, 0.2);
      tb.rotation.x = -0.72;
      target.add(tf, tb);
      target.position.set(-0.04, 0.12, -0.05);
      target.rotation.set(-0.35, -0.18, 0.22);
      target.visible = false;
      this.swingAnchor.add(target);
    };

    buildPickaxe(this.ironPickGroup, ironMat, ironEdgeMat);
    buildPickaxe(this.diamondPickGroup, diamondMat, diamondMat);

    // Timber Axe
    this.axeGroup.add(new THREE.Mesh(handleGeo, woodMat));
    const axePommel = new THREE.Mesh(pommelGeo, leatherMat);
    axePommel.position.y = -0.21;
    const axeCollar = new THREE.Mesh(collarGeo, ironMat);
    axeCollar.position.y = 0.18;
    const axeBlade = new THREE.Mesh(axeBladeGeo, timberBladeMat);
    axeBlade.position.set(0, 0.17, -0.1);
    const axeEdge = new THREE.Mesh(axeEdgeGeo, ironEdgeMat);
    axeEdge.position.set(0, 0.16, -0.18);
    this.axeGroup.add(axePommel, axeCollar, axeBlade, axeEdge);
    this.axeGroup.position.set(-0.04, 0.12, -0.05);
    this.axeGroup.rotation.set(-0.32, -0.15, 0.2);
    this.axeGroup.visible = false;
    this.swingAnchor.add(this.axeGroup);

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

    // Iron Sword
    const sGrip = new THREE.Mesh(swordGripGeo, leatherMat);
    sGrip.position.y = -0.1;
    const sPommel = new THREE.Mesh(pommelGeo, ironMat);
    sPommel.position.y = -0.2;
    const sGuard = new THREE.Mesh(swordGuardGeo, goldGuardMat);
    sGuard.position.y = 0.0;
    const sBlade = new THREE.Mesh(swordBladeGeo, ironMat);
    sBlade.position.y = 0.24;
    const sTip = new THREE.Mesh(swordTipGeo, ironEdgeMat);
    sTip.position.y = 0.49;
    this.swordGroup.add(sGrip, sPommel, sGuard, sBlade, sTip);
    this.swordGroup.position.set(-0.04, 0.08, -0.08);
    this.swordGroup.rotation.set(-0.42, -0.16, 0.2);
    this.swordGroup.visible = false;
    this.swingAnchor.add(this.swordGroup);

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
    this.ironPickGroup.visible = false;
    this.diamondPickGroup.visible = false;
    this.axeGroup.visible = false;
    this.shovelGroup.visible = false;
    this.hoeGroup.visible = false;
    this.swordGroup.visible = false;

    const def = BLOCKS[this.currentItem];

    if (this.currentItem === BlockId.IronPickaxe) {
      this.ironPickGroup.visible = true;
    } else if (this.currentItem === BlockId.DiamondPickaxe) {
      this.diamondPickGroup.visible = true;
    } else if (this.currentItem === BlockId.WoodAxe) {
      this.axeGroup.visible = true;
    } else if (this.currentItem === BlockId.IronShovel) {
      this.shovelGroup.visible = true;
    } else if (this.currentItem === BlockId.IronHoe) {
      this.hoeGroup.visible = true;
    } else if (this.currentItem === BlockId.IronSword) {
      this.swordGroup.visible = true;
    } else if (forcePick) {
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
 * Physical spinning 3D dropped items spawned when mining blocks or defeating animals.
 * Items pop out with arc physics, settle on solid ground, bob gently, and magnetize
 * into the player when nearby for authentic Minecraft collection!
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

    // Cap total active dropped entities
    if (this.drops.length >= 64) {
      const oldest = this.drops.shift();
      if (oldest) this.group.remove(oldest.mesh);
    }

    const def = BLOCKS[itemId];
    let mesh: THREE.Mesh;
    const quadMat = (def?.isItem || def?.isTool || def?.crossPlant)
      ? this.getItemQuadMaterial(itemId)
      : null;

    if (quadMat) {
      mesh = new THREE.Mesh(this.quadGeo, quadMat);
    } else {
      mesh = new THREE.Mesh(this.getCubeGeometry(itemId), this.blockMat);
    }

    mesh.position.set(x, y, z);
    this.group.add(mesh);

    const angle = Math.random() * Math.PI * 2;
    const spd = 1.2 + Math.random() * 1.4;
    this.drops.push({
      itemId,
      count,
      mesh,
      x,
      y,
      z,
      vx: Math.cos(angle) * spd,
      vy: 4.1 + Math.random() * 1.3,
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

      // Gravity & settle on solid ground
      const floorY = world.findGroundBelow(d.x, d.y + 0.2, d.z) + 1.22;
      d.vy -= 16 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;

      const damp = Math.exp(-5.5 * dt);
      d.vx *= damp;
      d.vz *= damp;

      if (d.y <= floorY) {
        d.y = floorY;
        d.vy = 0;
      }

      // After a brief visible pop delay (0.28s), magnetize smoothly toward the player
      if (d.age > 0.28) {
        const dx = playerX - d.x;
        const dy = targetY - d.y;
        const dz = playerZ - d.z;
        const dist = Math.hypot(dx, dy, dz);

        if (dist < 0.9) {
          this.group.remove(d.mesh);
          this.drops.splice(i, 1);
          onCollect(d.itemId, d.count);
          continue;
        }

        if (dist < 2.95) {
          const pull = (1 - dist / 2.95) * 14 + 5;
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

  /** Soft rising smoke puff (negative gravity) for cottage chimney & TNT fuse */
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

/**
 * Glowing golden fireflies floating gently over meadows during dusk & night.
 */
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

  public spawn(bx: number, by: number, bz: number, fuseSeconds = 2.2) {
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
  }

  public update(
    dt: number,
    world: VoxelWorld,
    particles: BlockParticlePool,
    onDetonate: (x: number, y: number, z: number) => void,
  ) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const t = this.items[i];
      t.fuse -= dt;
      t.vy -= 18 * dt;
      t.y += t.vy * dt;

      const floorY = world.findGroundBelow(t.x, t.y, t.z) + 1.5;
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
        onDetonate(t.x, t.y, t.z);
      }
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
