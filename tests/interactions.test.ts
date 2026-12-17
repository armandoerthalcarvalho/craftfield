import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOCKS, BlockId } from '../src/game/blocks.ts';
import {
  canEatFood,
  canPlaceBlockInCell,
  overlapsPlayerBox,
  resolveSecondaryActionKind,
  shouldTriggerFreeCursorTap,
} from '../src/game/interactions.ts';

test('resolveSecondaryActionKind opens workbench even while holding food or bow unless sneaking', () => {
  assert.equal(
    resolveSecondaryActionKind({
      targetBlock: BlockId.CraftingTable,
      heldDef: BLOCKS[BlockId.Bread],
      sneaking: false,
      allowTntIgnite: true,
    }),
    'workbench',
  );
  assert.equal(
    resolveSecondaryActionKind({
      targetBlock: BlockId.Furnace,
      heldDef: BLOCKS[BlockId.Bow],
      sneaking: false,
      allowTntIgnite: false,
    }),
    'workbench',
  );
  assert.equal(
    resolveSecondaryActionKind({
      targetBlock: BlockId.CraftingTable,
      heldDef: BLOCKS[BlockId.Bread],
      sneaking: true,
      allowTntIgnite: true,
    }),
    'eat',
  );
});

test('canEatFood blocks eating RottenFlesh when hunger is full and healValue is 0', () => {
  assert.equal(
    canEatFood({
      mode: 'survival',
      hunger: 20,
      maxHunger: 20,
      health: 10,
      maxHealth: 20,
      healValue: BLOCKS[BlockId.RottenFlesh].healValue,
    }),
    false,
  );
  assert.equal(
    canEatFood({
      mode: 'survival',
      hunger: 20,
      maxHunger: 20,
      health: 10,
      maxHealth: 20,
      healValue: BLOCKS[BlockId.Bread].healValue,
    }),
    true,
  );
  assert.equal(
    canEatFood({
      mode: 'survival',
      hunger: 20,
      maxHunger: 20,
      health: 20,
      maxHealth: 20,
      healValue: BLOCKS[BlockId.Bread].healValue,
    }),
    false,
  );
});

test('canPlaceBlockInCell rejects crossPlants in Water while allowing solid blocks', () => {
  assert.deepEqual(canPlaceBlockInCell(BlockId.Water, BLOCKS[BlockId.Torch]), {
    ok: false,
    reason: 'underwater',
  });
  assert.deepEqual(canPlaceBlockInCell(BlockId.Water, BLOCKS[BlockId.OakSapling]), {
    ok: false,
    reason: 'underwater',
  });
  assert.deepEqual(canPlaceBlockInCell(BlockId.Water, BLOCKS[BlockId.Stone]), { ok: true });
  assert.deepEqual(canPlaceBlockInCell(BlockId.Stone, BLOCKS[BlockId.Dirt]), {
    ok: false,
    reason: 'occupied',
  });
});

test('overlapsPlayerBox and shouldTriggerFreeCursorTap guard undo/placement and quick-taps', () => {
  assert.equal(overlapsPlayerBox(5, 21, 5, 5.5, 21, 5.5, 0.29, 1.76), true);
  assert.equal(overlapsPlayerBox(7, 21, 5, 5.5, 21, 5.5, 0.29, 1.76), false);

  assert.equal(
    shouldTriggerFreeCursorTap({
      pointerLocked: false,
      startX: 100,
      startY: 100,
      endX: 101,
      endY: 101,
      movedPx: 1.4,
      nowMs: 1050,
      lockAcquiredAtMs: -Infinity,
    }),
    true,
  );
  assert.equal(
    shouldTriggerFreeCursorTap({
      pointerLocked: false,
      startX: 100,
      startY: 100,
      endX: 101,
      endY: 101,
      movedPx: 1.4,
      nowMs: 1050,
      lockAcquiredAtMs: 1000,
    }),
    false,
  );
});
