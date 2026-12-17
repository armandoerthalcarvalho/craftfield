import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BlockId } from '../src/game/blocks.ts';
import {
  DroppedItemManager,
  MAX_PRIMED_TNT,
  PrimedTntManager,
  WildlifeManager,
  hasLineOfSight,
} from '../src/game/entities.ts';
import { VoxelWorld } from '../src/game/world.ts';
import { installCanvasStub } from './helpers/canvas-stub.ts';

test('WildlifeManager survives Creeper explosion killing multiple nearby mobs in the same tick', (t) => {
  const restore = installCanvasStub();
  t.after(restore);

  const world = new VoxelWorld(11, 'flat');
  const mgr = new WildlifeManager(world);
  const mgrAny = mgr as unknown as {
    mobs: { x: number; y: number; z: number; kind: string; fuseTimer: number }[];
    spawnMobAt: (w: VoxelWorld, sx: number, sz: number, kind: string) => boolean;
  };
  for (const m of [...mgrAny.mobs]) mgr.damageMob(m as never, 999, 1, 0);
  // Spawn sheep FIRST (idx 0..2) and creeper LAST (idx 3) so backwards loop visits creeper first
  mgrAny.spawnMobAt(world, 1, 0, 'sheep');
  mgrAny.spawnMobAt(world, 0, 1, 'sheep');
  mgrAny.spawnMobAt(world, -1, 0, 'sheep');
  mgrAny.spawnMobAt(world, 0, 0, 'creeper');

  let exploded = 0;
  mgr.update(1.5, world, 0.5, 21, 0.5, true, {
    onPlayerMeleeHit: () => {},
    onShootArrow: () => {},
    onCreeperHiss: () => {},
    onCreeperExplode: (ex, ey, ez) => {
      exploded++;
      mgr.damageInRadius(ex, ey, ez, 8, 50);
    },
  });

  assert.equal(exploded, 1);
  assert.equal(mgrAny.mobs.length, 0);
  mgr.dispose();
});

test('hasLineOfSight and hostile AI block attacks/arrows/fuses through solid walls', (t) => {
  const restore = installCanvasStub();
  t.after(restore);

  const world = new VoxelWorld(12, 'flat');
  for (let y = 21; y <= 24; y++) {
    for (let z = -3; z <= 3; z++) {
      world.setBlock(3, y, z, BlockId.Stone);
    }
  }
  assert.equal(hasLineOfSight(world, 1.5, 22.5, 0.5, 5.5, 22.5, 0.5), false);
  // Origin inside solid block must also fail LoS
  assert.equal(hasLineOfSight(world, 3.5, 22.5, 0.5, 5.5, 22.5, 0.5), false);

  const mgr = new WildlifeManager(world);
  const mgrAny = mgr as unknown as {
    mobs: { kind: string; attackCooldown: number; fuseTimer: number }[];
    spawnMobAt: (w: VoxelWorld, sx: number, sz: number, kind: string) => boolean;
  };
  for (const m of [...mgrAny.mobs]) mgr.damageMob(m as never, 999, 1, 0);
  mgrAny.spawnMobAt(world, 2, 0, 'skeleton');
  mgrAny.spawnMobAt(world, 2, 1, 'creeper');

  let shots = 0;
  let hisses = 0;
  for (const m of mgrAny.mobs) m.attackCooldown = 0;
  mgr.update(0.1, world, 4.5, 21, 0.5, true, {
    onPlayerMeleeHit: () => {},
    onShootArrow: () => { shots++; },
    onCreeperHiss: () => { hisses++; },
    onCreeperExplode: () => {},
  });
  assert.equal(shots, 0);
  assert.equal(hisses, 0);

  world.setBlock(3, 22, 0, BlockId.Air);
  world.setBlock(3, 22, 1, BlockId.Air);
  mgr.update(0.1, world, 4.5, 21, 0.5, true, {
    onPlayerMeleeHit: () => {},
    onShootArrow: () => { shots++; },
    onCreeperHiss: () => { hisses++; },
    onCreeperExplode: () => {},
  });
  assert.ok(shots > 0);
  assert.ok(hisses > 0);
  mgr.dispose();
});

test('idle leg decay, Creeper flash reset, water spawn prevention, and sidestep bounds work', (t) => {
  const restore = installCanvasStub();
  t.after(restore);

  const world = new VoxelWorld(13, 'flat');
  world.setBlock(15, 21, 15, BlockId.Water);
  const mgr = new WildlifeManager(world);
  const mgrAny = mgr as unknown as {
    mobs: {
      kind: string;
      x: number;
      z: number;
      yaw: number;
      moving: boolean;
      moveTimer: number;
      fuseTimer: number;
      hissPlayed: boolean;
      legs: THREE.Mesh[];
      bodyMeshes: THREE.Mesh[];
      originalMats: THREE.Material[];
    }[];
    spawnMobAt: (w: VoxelWorld, sx: number, sz: number, kind: string) => boolean;
  };
  for (const m of [...mgrAny.mobs]) mgr.damageMob(m as never, 999, 1, 0);
  assert.equal(mgrAny.spawnMobAt(world, 15, 15, 'sheep'), false);

  assert.equal(mgrAny.spawnMobAt(world, 0, 0, 'sheep'), true);
  const sheep = mgrAny.mobs[0];
  sheep.moving = false;
  sheep.moveTimer = 5;
  sheep.legs[0].rotation.x = 1.0;
  mgr.update(0.016, world, 40, 21, 40, false);
  assert.ok(sheep.legs[0].rotation.x > 0.8 && sheep.legs[0].rotation.x < 0.9);

  mgrAny.spawnMobAt(world, 5, 5, 'creeper');
  const creeper = mgrAny.mobs[1];
  mgr.update(0.2, world, 5.5, 21, 5.5, true);
  assert.ok(creeper.fuseTimer > 0);
  mgr.update(0.05, world, 40, 21, 40, true);
  assert.equal(creeper.bodyMeshes[0].material, creeper.originalMats[0]);

  // Hostile zombie facing +Z wall near x=52 boundary must not sidestep past |x| < 52
  for (let x = 49; x <= 53; x++) {
    world.setBlock(x, 21, 50, BlockId.Stone);
    world.setBlock(x, 22, 50, BlockId.Stone);
  }
  mgrAny.spawnMobAt(world, 50, 49, 'zombie');
  const zombie = mgrAny.mobs[2];
  zombie.x = 51.8;
  zombie.z = 49.5;
  zombie.yaw = 0;
  for (let i = 0; i < 10; i++) {
    mgr.update(0.05, world, 51.8, 21, 55, true);
  }
  assert.ok(Math.abs(zombie.x) < 52 && Math.abs(zombie.z) < 52);
  mgr.dispose();
});

test('PrimedTntManager caps spawns, defers re-entrant onDetonate, and respects ceilings; DroppedItemManager respects ceilings', () => {
  const world = new VoxelWorld(14, 'flat');
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      world.setBlock(12 + dx, 22, 12 + dz, BlockId.Stone);
    }
  }
  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) {
      world.setBlock(16 + dx, 22, 16 + dz, BlockId.Stone);
    }
  }

  const tnt = new PrimedTntManager();
  for (let i = 0; i < MAX_PRIMED_TNT; i++) {
    assert.equal(tnt.spawn(10, 21, 10, 0.05), true);
  }
  assert.equal(tnt.spawn(10, 21, 10, 0.05), false);
  tnt.update(0.1, world, { spawnSmoke: () => {} } as never, () => {
    tnt.clear();
  });

  tnt.spawn(12, 21, 12, 2.0);
  const tntItems = (tnt as unknown as { items: { y: number }[] }).items;
  for (let i = 0; i < 15; i++) {
    tnt.update(0.03, world, { spawnSmoke: () => {} } as never, () => {});
    assert.ok(tntItems[0].y <= 21.51 + 1e-6);
  }
  tnt.dispose();

  const atlas = new THREE.CanvasTexture();
  const drops = new DroppedItemManager(atlas, {});
  drops.spawn(BlockId.Dirt, 16.5, 21.5, 16.5, 1);
  const dropList = (drops as unknown as { drops: { y: number }[] }).drops;
  for (let i = 0; i < 15; i++) {
    drops.update(0.03, world, 40, 21, 40, () => {});
    assert.ok(dropList[0].y <= 21.8 + 1e-6);
  }
  drops.dispose();
  atlas.dispose();
});
