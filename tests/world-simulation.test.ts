import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockId } from '../src/game/blocks.ts';
import { VoxelWorld } from '../src/game/world.ts';

function countWaterBlocks(
  world: VoxelWorld,
  minX: number,
  maxX: number,
  y: number,
  minZ: number,
  maxZ: number,
): number {
  let count = 0;
  for (let x = minX; x <= maxX; x++) {
    for (let z = minZ; z <= maxZ; z++) {
      if (world.getBlock(x, y, z) === BlockId.Water) count++;
    }
  }
  return count;
}

test('reloaded flowing water does not expand past spread limit and drains when source removed', () => {
  const world1 = new VoxelWorld(77, 'flat');
  world1.setBlock(0, 21, 0, BlockId.Water);
  for (let i = 0; i < 30; i++) world1.stepWaterFlow(64);

  const countBeforeReload = countWaterBlocks(world1, -12, 12, 21, -12, 12);
  assert.ok(countBeforeReload > 1 && countBeforeReload < 150);

  const world2 = new VoxelWorld(77, 'flat', world1.edits, world1.getWaterSpreadState());
  for (let i = 0; i < 25; i++) world2.stepWaterFlow(64);
  assert.equal(countWaterBlocks(world2, -12, 12, 21, -12, 12), countBeforeReload);

  world2.setBlock(0, 21, 0, BlockId.Dirt);
  for (let i = 0; i < 60; i++) world2.stepWaterFlow(64);
  assert.equal(countWaterBlocks(world2, -12, 12, 21, -12, 12), 0);
});

test('growOakTree aborts without overwriting overhead solid blocks or overlapping player', () => {
  const world = new VoxelWorld(88, 'flat');
  world.setBlock(10, 21, 10, BlockId.OakSapling);
  world.setBlock(10, 23, 10, BlockId.Stone);

  const blockedDirty = world.growOakTree(10, 21, 10);
  assert.deepEqual(blockedDirty, []);
  assert.equal(world.getBlock(10, 23, 10), BlockId.Stone);
  assert.equal(world.getBlock(10, 21, 10), BlockId.OakSapling);

  world.setBlock(10, 23, 10, BlockId.Air);
  const playerDirty = world.growOakTree(10, 21, 10, (x, y, z) => x === 10 && y === 21 && z === 10);
  assert.deepEqual(playerDirty, []);
  assert.equal(world.getBlock(10, 21, 10), BlockId.OakSapling);

  // Leaf crown also skips cells where isBlocked returns true
  const okDirty = world.growOakTree(10, 21, 10, (x, y, z) => x === 11 && y === 23 && z === 10);
  assert.ok(okDirty.length > 0);
  assert.equal(world.getBlock(10, 21, 10), BlockId.OakLog);
  assert.equal(world.getBlock(11, 23, 10), BlockId.Air);
});

test('raycast with solidOnly ignores TallGrass and supports >64 DDA steps', () => {
  const world = new VoxelWorld(99, 'flat');
  world.setBlock(1, 21, 0, BlockId.TallGrass);
  world.setBlock(70, 21, 0, BlockId.Stone);

  const defaultHit = world.raycast(0.2, 21.5, 0.5, 1, 0, 0, 75);
  assert.equal(defaultHit?.block, BlockId.TallGrass);

  const solidHit = world.raycast(0.2, 21.5, 0.5, 1, 0, 0, 75, true);
  assert.equal(solidHit?.block, BlockId.Stone);
  assert.equal(solidHit?.x, 70);
});
