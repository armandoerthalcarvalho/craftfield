import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOCKS, BlockId, CRAFTING_RECIPES } from '../src/game/blocks.ts';
import { createStarterInventory } from '../src/game/storage.ts';

function computeObtainableSurvivalIds(): Set<BlockId> {
  const obtainable = new Set<BlockId>();

  for (const [idStr, count] of Object.entries(createStarterInventory())) {
    if (count > 0) obtainable.add(Number(idStr) as BlockId);
  }

  for (const def of Object.values(BLOCKS)) {
    if (def.id === BlockId.Air || def.unbreakable || def.isTool || def.isItem) continue;
    if (def.drops !== BlockId.Air) obtainable.add(def.drops);
  }

  // Special drop tables in engine.ts spawnBlockDrops
  obtainable.add(BlockId.Wheat);
  obtainable.add(BlockId.WheatSeeds);
  obtainable.add(BlockId.OakSapling);
  obtainable.add(BlockId.Apple);

  // Mob loot drops in entities.ts getDropsForMob
  for (const id of [
    BlockId.RoastMutton,
    BlockId.WhiteWool,
    BlockId.RoastPork,
    BlockId.RoastChicken,
    BlockId.Arrow,
    BlockId.RoastBeef,
    BlockId.Leather,
    BlockId.Bone,
    BlockId.RottenFlesh,
    BlockId.IronOre,
    BlockId.Gunpowder,
    BlockId.SpiderString,
  ]) {
    obtainable.add(id);
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const recipe of CRAFTING_RECIPES) {
      if (recipe.ingredients.every((ing) => obtainable.has(ing.block))) {
        if (!obtainable.has(recipe.output)) {
          obtainable.add(recipe.output);
          changed = true;
        }
      }
    }
  }
  return obtainable;
}

test('every crafting recipe ingredient is obtainable in Survival and non-degenerate', () => {
  const obtainable = computeObtainableSurvivalIds();
  for (const recipe of CRAFTING_RECIPES) {
    const seen = new Set<BlockId>();
    for (const ing of recipe.ingredients) {
      assert.ok(ing.count > 0, `${recipe.id} must have positive ingredient count`);
      assert.ok(!seen.has(ing.block), `${recipe.id} has duplicate ingredient ${ing.block}`);
      seen.add(ing.block);
      assert.ok(
        obtainable.has(ing.block),
        `${recipe.id} requires unobtainable ingredient ${BLOCKS[ing.block]?.name ?? ing.block}`,
      );
    }
  }
});

test('no reversible packing/unpacking recipe pair grants free infinite XP', () => {
  for (let i = 0; i < CRAFTING_RECIPES.length; i++) {
    const r1 = CRAFTING_RECIPES[i];
    if (r1.ingredients.length !== 1) continue;
    for (let j = i + 1; j < CRAFTING_RECIPES.length; j++) {
      const r2 = CRAFTING_RECIPES[j];
      if (r2.ingredients.length !== 1) continue;
      const a = r1.ingredients[0];
      const b = r2.ingredients[0];
      if (
        r1.output === b.block &&
        r2.output === a.block &&
        r1.outputCount >= b.count &&
        r2.outputCount >= a.count
      ) {
        assert.equal(
          r1.xpReward + r2.xpReward,
          0,
          `Reversible pair ${r1.id} <-> ${r2.id} grants free XP`,
        );
      }
    }
  }
});
