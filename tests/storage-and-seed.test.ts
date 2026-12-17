import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockId, DEFAULT_HOTBAR } from '../src/game/blocks.ts';
import {
  createFreshWorldState,
  getSplashNote,
  normalizeWorldSeed,
  sanitizeSavedWorld,
} from '../src/game/storage.ts';
import { VoxelWorld } from '../src/game/world.ts';

test('normalizeWorldSeed handles digits, overflow strings, and invalid inputs', () => {
  assert.equal(normalizeWorldSeed(482913), 482913);
  assert.equal(normalizeWorldSeed('12345'), 12345);
  assert.equal(normalizeWorldSeed('0'), null);
  assert.equal(normalizeWorldSeed('-7'), null);
  assert.equal(normalizeWorldSeed(''), null);
  assert.equal(normalizeWorldSeed(NaN), null);
  assert.equal(normalizeWorldSeed(Infinity), null);
  assert.equal(normalizeWorldSeed(-7), null);
  const big = normalizeWorldSeed('999999999999999999999999999');
  assert.ok(big !== null && Number.isSafeInteger(big) && big >= 1 && big <= 2147483647);
});

test('sanitizeSavedWorld rejects invalid roots and repairs NaN/invalid/Bedrock/item corruption', () => {
  assert.equal(sanitizeSavedWorld(null), null);
  assert.equal(sanitizeSavedWorld({ version: 3, seed: 100 }), null);
  assert.equal(sanitizeSavedWorld({ version: 4, seed: Number.NaN }), null);

  const raw = JSON.parse(
    '{"version":4,"seed":42,"preset":"mars","mode":"god","timeOfDay":null,"playerPos":["x",10,0],"playerYaw":null,"playerPitch":9,"hotbar":[99999,0,1,2,3,4,5,6,7],"selectedSlot":99,"inventory":{"__proto__":99,"122":2,"106":-5},"health":null,"hunger":null,"xp":-10,"blocksPlaced":-1,"blocksMined":null,"edits":{"":3,",20,5":3,"5,0,5":0,"5,21,5":20,"999,20,5":3,"5,20,5":106,"6,20,6":3,"7,21,7":9},"waterSpread":{"7,21,7":2,"6,20,6":2,"7,20,7":99,"bad":-1}}',
  );
  raw.playerYaw = Number.NaN;
  const clean = sanitizeSavedWorld(raw);
  assert.ok(clean !== null);
  assert.equal(clean.preset, 'valley');
  assert.equal(clean.mode, 'survival');
  assert.equal(clean.timeOfDay, 0.3);
  assert.deepEqual(clean.playerPos, [5.5, 25, 13.5]);
  assert.equal(clean.playerYaw, -0.45);
  assert.ok(clean.playerPitch >= -Math.PI / 2 && clean.playerPitch <= Math.PI / 2);
  assert.equal(clean.hotbar[0], DEFAULT_HOTBAR[0]);
  assert.equal(clean.hotbar[1], DEFAULT_HOTBAR[1]);
  assert.equal(clean.selectedSlot, 8);
  assert.equal(Object.hasOwn(clean.inventory, '__proto__'), false);
  assert.equal(clean.inventory[BlockId.Bread], 2);
  assert.equal(clean.inventory[BlockId.IronSword], undefined);
  assert.equal(clean.xp, 0);
  assert.equal(clean.edits[''], undefined);
  assert.equal(clean.edits[',20,5'], undefined);
  assert.equal(clean.edits['5,0,5'], undefined);
  assert.equal(clean.edits['5,21,5'], undefined);
  assert.equal(clean.edits['999,20,5'], undefined);
  assert.equal(clean.edits['5,20,5'], undefined);
  assert.equal(clean.edits['6,20,6'], BlockId.Stone);
  assert.equal(clean.edits['7,21,7'], BlockId.Water);
  assert.equal(clean.waterSpread?.['7,21,7'], 2);
  assert.equal(clean.waterSpread?.['6,20,6'], undefined);
  assert.equal(clean.waterSpread?.['7,20,7'], undefined);
});

test('VoxelWorld ignores malformed, out-of-bounds, tool-ID, and Bedrock edits directly', () => {
  const world = new VoxelWorld(101, 'flat', {
    '': BlockId.Stone,
    ',20,5': BlockId.Stone,
    '5,0,5': BlockId.Air,
    '5,21,5': BlockId.Bedrock,
    '5,20,5': BlockId.IronSword,
    '999,20,5': BlockId.Stone,
    '6,21,6': BlockId.Brick,
  });
  assert.equal(world.getBlock(5, 0, 5), BlockId.Bedrock);
  assert.equal(world.getBlock(5, 21, 5), BlockId.CraftingTable);
  assert.equal(world.getBlock(5, 20, 5), BlockId.OakPlanks);
  assert.equal(world.getBlock(6, 21, 6), BlockId.Brick);
  assert.equal(world.edits['5,0,5'], undefined);
  assert.equal(world.edits['5,21,5'], undefined);
  assert.equal(world.edits['5,20,5'], undefined);
});

test('getSplashNote returns a defined note for negative, float, zero, and NaN seeds', () => {
  const notes = ['A', 'B', 'C'];
  for (const s of [-17, 0, 3.7, Number.NaN, 999999999999]) {
    const note = getSplashNote(s, notes);
    assert.ok(notes.includes(note), `Unexpected note for seed ${s}: ${note}`);
  }
});

test('fresh world state satisfies sanitizeSavedWorld round-trip', () => {
  const fresh = createFreshWorldState(123456, 'creative', 'alpine');
  const clean = sanitizeSavedWorld(fresh);
  assert.deepEqual(clean, fresh);
});
