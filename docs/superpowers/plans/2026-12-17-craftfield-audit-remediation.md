# Craftfield Audit Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remediate all 11 Critical, High, and Medium defects identified in the Craftfield technical audit with TDD proof (RED→GREEN) and zero regressions to typechecking or production builds.

**Architecture:** Bootstrap native `tsx --test` + `node:test` verification without adding npm dependencies, harden data boundaries (`blocks.ts`, `storage.ts`, `world.ts`), extract pure interaction/lifecycle predicates where `engine.ts` otherwise couples to DOM/WebGL, and enforce re-entrant-safe simulation and full resource disposal across `entities.ts`, `audio.ts`, `engine.ts`, and `TitleOverlay.tsx`.

**Tech Stack:** TypeScript 7, React 19, Three.js 0.187, Vite 8, Node 24 (`node:test`, `node:assert/strict`), `tsx` (`^4.21.0`).

**Spec:** `dev/audit-report.md`

## Global Constraints

- **Non-git mode:** `c:\Desenvolvimento\craftfield` has no standalone `.git` repository (`git rev-parse --show-toplevel` resolves to parent `C:/Desenvolvimento`). Never run `git worktree`, `git add`, `git commit`, or bash SDD scripts; record progress and `Ruling:` entries in `dev/execution-ledger.md`.
- **Node & Package Constraints:** Node `>=22.0.0` (observed `v24.14.1`). Do not add new npm dependencies.
- **Typecheck Command:** Run `rtk bypass npm run lint` (`tsc --noEmit`), because the `rtk` hook misparses `tsc` output as ESLint JSON.
- **Build Command:** Run `npm run build` (`vite build`).
- **Test Command:** Run `npm test` (`tsx --test tests`) after Task 1 bootstraps it.
- **Determinism & Safety:** Preserve `SeededNoise` and `hash2D` in `src/game/noise.ts`. Preserve `vite.config.ts` `copy-unbundled-src-assets` and `DISABLE_HMR` guards, and never read or echo `.env*` secrets.

## Review Focus

1. Corrupted `localStorage` containing `NaN` fields, `__proto__` keys, malformed coordinates (`",20,5"`), out-of-bounds edits, tool/item/Bedrock IDs (`>= 101` or `unbreakable`) in `edits`, or `y = 0` Bedrock overwrites → pinned in Task 2 (`tests/storage-and-seed.test.ts`).
2. Creeper exploding inside `WildlifeManager.update` while killing multiple adjacent mobs in the same tick → pinned in Task 4 (`tests/entities.test.ts`).
3. Reloaded flowing water neither expands past `MAX_WATER_SPREAD = 6` nor fails to drain back to `Air` when its source block is replaced → pinned in Task 3 (`tests/world-simulation.test.ts`).
4. Growing an Oak Sapling directly beneath solid overhead blocks or while overlapping the player with Bone Meal → pinned in Task 3 (`tests/world-simulation.test.ts`) and Task 5 (`tests/interactions.test.ts`).
5. Right-clicking a Crafting Table while holding Bread or Bow (not sneaking), or attempting to place a Torch underwater in Survival → pinned in Task 5 (`tests/interactions.test.ts`).

---

### Task 1: Test Runner Bootstrap & Survival Recipe Invariants (`M4`, `H1`)

**Files:**
- Modify: `package.json:9-17`
- Modify: `tsconfig.json:7`
- Modify: `src/game/blocks.ts:1552-1568, 1748-1758, 1889-1900`
- Test: `tests/blocks.test.ts` (Create)

**Interfaces:**
- Consumes: `BLOCKS`, `CRAFTING_RECIPES`, `BlockId` from `src/game/blocks.ts`; `createStarterInventory` from `src/game/storage.ts`.
- Produces: `npm test` script (`tsx --test tests`), Node-typed `tsconfig.json`, and Survival-craftable `CRAFTING_RECIPES` free of infinite XP loops.

- [ ] **Step 1: Add `"test": "tsx --test tests"` to `package.json` and `"node"` to `tsconfig.json` `compilerOptions.types`**

  Update `package.json` `"scripts"` to include `"test": "tsx --test tests"`, and `tsconfig.json` `"types"` to `["vite/client", "node"]`.

- [ ] **Step 2: Write the failing test in `tests/blocks.test.ts`**

```typescript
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
```

- [ ] **Step 3: Run test to verify it fails (RED)**

  Run: `npm test`
  Expected: FAIL on `obsidian-forge` (`BlockId.Stone`), `mossy-cobble` (`BlockId.OakLeaves`), and `hay-bale <-> wheat-from-hay` (`xpReward` = 4, expected 0).

- [ ] **Step 4: Fix the 3 recipes in `src/game/blocks.ts`**

  - `hay-bale` (`src/game/blocks.ts:1556`): set `xpReward: 0`.
  - `wheat-from-hay` (`src/game/blocks.ts:1565`): set `xpReward: 0`.
  - `mossy-cobble` (`src/game/blocks.ts:1754-1757`): replace `{ block: BlockId.OakLeaves, count: 2 }` with `{ block: BlockId.OakSapling, count: 1 }`.
  - `obsidian-forge` (`src/game/blocks.ts:1895-1899`): replace `{ block: BlockId.Stone, count: 4 }` with `{ block: BlockId.Cobblestone, count: 4 }`.

- [ ] **Step 5: Run tests, typecheck, and build to verify GREEN**

  Run: `npm test`, `rtk bypass npm run lint`, `npm run build`
  Expected: all tests in `tests/blocks.test.ts` PASS; `tsc --noEmit` EXIT 0; `vite build` EXIT 0.

- [ ] **Step 6: Ledger**

  Append `Task 1: complete (tests: npm test → <pass>/<total> pass)` to `dev/execution-ledger.md`.

---

### Task 2: Save State Sanitization, Seed Normalization & TitleOverlay Sync (`H4`, `M3`)

**Files:**
- Modify: `src/game/storage.ts:5-119`
- Modify: `src/game/world.ts:54-75`
- Modify: `src/game/engine.ts:686-738, 976-990`
- Modify: `src/components/TitleOverlay.tsx:16-47, 150-157`
- Test: `tests/storage-and-seed.test.ts` (Create)

**Interfaces:**
- Consumes: `BlockId`, `BLOCKS`, `DEFAULT_HOTBAR`, `WorldPreset` (`src/game/blocks.ts`); `MIN_WORLD_X`, `MAX_WORLD_X`, `MIN_WORLD_Z`, `MAX_WORLD_Z`, `WORLD_HEIGHT` (`src/game/world.ts`).
- Produces:
  - `SavedWorldState.waterSpread?: Record<string, number>`
  - `normalizeWorldSeed(raw: unknown): number | null` (exported from `src/game/storage.ts`)
  - `sanitizeSavedWorld(raw: unknown): SavedWorldState | null` (exported from `src/game/storage.ts`)
  - `getSplashNote(seed: number, notes: readonly string[]): string` (exported from `src/game/storage.ts`)

- [ ] **Step 1: Write the failing test in `tests/storage-and-seed.test.ts`**

```typescript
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
    '{"version":4,"seed":42,"preset":"mars","mode":"god","timeOfDay":null,"playerPos":["x",10,0],"playerYaw":null,"playerPitch":9,"hotbar":[99999,0,1,2,3,4,5,6,7],"selectedSlot":99,"inventory":{"__proto__":99,"122":2,"106":-5},"health":null,"hunger":null,"xp":-10,"blocksPlaced":-1,"blocksMined":null,"edits":{"":3,",20,5":3,"5,0,5":0,"5,21,5":20,"999,20,5":3,"5,20,5":106,"6,20,6":3},"waterSpread":{"6,20,6":2,"7,20,7":99,"bad":-1}}',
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
  assert.equal(clean.waterSpread?.['6,20,6'], 2);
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
```

- [ ] **Step 2: Run test to verify it fails (RED)**

  Run: `npx tsx --test tests/storage-and-seed.test.ts`
  Expected: FAIL with missing exports (`normalizeWorldSeed`, `sanitizeSavedWorld`, `getSplashNote`) from `src/game/storage.ts`.

- [ ] **Step 3: Implement `normalizeWorldSeed`, `sanitizeSavedWorld`, `getSplashNote`, and `waterSpread` persistence in `src/game/storage.ts`**

  - Add `waterSpread?: Record<string, number>;` to `SavedWorldState`.
  - `normalizeWorldSeed(raw: unknown): number | null`:
    - If `typeof raw === 'number'`: return `Number.isFinite(raw) && raw > 0 ? Math.min(2147483647, Math.floor(raw)) || null : null`.
    - If `typeof raw === 'string'`: if `/^\s*-/.test(raw)` return `null`; strip non-digits; if empty or `/^0+$/.test(digits)` return `null`; fold via `BigInt(digits)`: if `<= 2147483647n` return `Number(val)`, else `Number((val % 2147483646n) + 1n)`.
    - Otherwise return `null`.
  - `getSplashNote(seed: number, notes: readonly string[]): string`: use `Math.abs(Math.trunc(Number.isFinite(seed) ? seed : 0)) % notes.length`.
  - `sanitizeSavedWorld(raw: unknown): SavedWorldState | null`:
    - Reject non-object/null/array, `version !== 4`, or `normalizeWorldSeed(raw.seed) === null`.
    - `preset`: `'valley' | 'alpine' | 'archipelago' | 'flat'`, default `'valley'`.
    - `mode`: `'survival' | 'creative'`, default `'survival'`.
    - `timeOfDay`: finite `[0, 1)` (`((t % 1) + 1) % 1`), default `0.3`.
    - `playerPos`: 3-element array where ALL 3 elements are finite numbers and within `[MIN_WORLD_X, MAX_WORLD_X + 1]`, `[1, WORLD_HEIGHT + 22]`, `[MIN_WORLD_Z, MAX_WORLD_Z + 1]`, else fallback to whole `[5.5, 25, 13.5]`.
    - `playerYaw`: finite number, default `-0.45`. `playerPitch`: finite number clamped to `[-Math.PI / 2 + 0.04, Math.PI / 2 - 0.04]`, default `-0.15`.
    - `hotbar`: 9 entries; each slot `i` must exist in `BLOCKS`, have `id !== BlockId.Air`, `!def.unbreakable`, and `(def.placeable || def.isTool || def.isItem)`, else fallback to `DEFAULT_HOTBAR[i]`.
    - `selectedSlot`: finite integer clamped to `[0, 8]`, default `0`.
    - `health`: finite `> 0` clamped to `[1, 20]` (if `<= 0` or non-finite → `20`). `hunger`: finite clamped to `[0, 20]`, default `20`.
    - `xp`, `blocksPlaced`, `blocksMined`: finite `>= 0` floored, default `0`.
    - `inventory`: plain `{}` object; iterate `Object.entries`, skip keys `'__proto__'`, `'constructor'`, `'prototype'`, require integer key in `BLOCKS`, `id !== BlockId.Air`, finite value `>= 0` floored.
    - `edits`: plain `{}` object; require `/^-?\d+,-?\d+,-?\d+$/`, `x` in `[MIN_WORLD_X, MAX_WORLD_X]`, `y` in `[1, WORLD_HEIGHT - 1]`, `z` in `[MIN_WORLD_Z, MAX_WORLD_Z]`, integer `blockId` in `BLOCKS` with `!def.isTool && !def.isItem && !def.unbreakable`.
    - `waterSpread`: build plain `{}` filtering to keys present in sanitized `edits` with `edits[k] === BlockId.Water` and value `v === -1 || (Number.isInteger(v) && v >= 1 && v <= 6)`. **Omit** `waterSpread` property from returned object if empty so `sanitizeSavedWorld(createFreshWorldState(...))` matches `deepEqual`.
  - Update `loadSavedWorld()` to guard `typeof window === 'undefined'` and return `sanitizeSavedWorld(JSON.parse(raw))`.
  - Update `saveWorldState()` to prune `waterSpread` to surviving `edits` keys when trimming over 25,000 edits.

- [ ] **Step 4: Harden `VoxelWorld`, `CraftfieldEngine`, and `TitleOverlay.tsx`**

  - `src/game/world.ts:54-75`: validate `savedEdits` entries with `/^-?\d+,-?\d+,-?\d+$/`, `y >= 1 && this.inBounds(x, y, z)`, and valid world block (`def && !def.isTool && !def.isItem && !def.unbreakable`), storing only valid applied entries in `this.edits`.
  - `src/game/engine.ts:692`: change `this.inventory = { ...createStarterInventory(), ...(state.inventory ?? {}) };` to `this.inventory = { ...(state.inventory ?? {}) };`.
  - `src/game/engine.ts:978-981`: use `normalizeWorldSeed(customSeed) ?? Math.floor(Math.random() * 899999 + 100000)`.
  - `src/components/TitleOverlay.tsx`: use `getSplashNote(seed, SPLASH_NOTES)`, reset `selectedPreset` (`setSelectedPreset(preset)`) and `seedInput` (`setSeedInput(String(seed))`) when clicking `"New World..."`, and pass `normalizeWorldSeed(seedInput) ?? undefined` in `handleCreateCustom`.

- [ ] **Step 5: Run tests, typecheck, and build to verify GREEN**

  Run: `npm test`, `rtk bypass npm run lint`, `npm run build`
  Expected: all tests PASS; `tsc --noEmit` EXIT 0; `vite build` EXIT 0.

- [ ] **Step 6: Ledger**

  Append `Task 2: complete (tests: npm test → <pass>/<total> pass)` to `dev/execution-ledger.md`.

---

### Task 3: Water Spread Persistence, Raycast `solidOnly` & Tree Growth Clearance (`H2`, `H3`)

**Files:**
- Modify: `src/game/world.ts:40-75, 267-376, 451-484, 824-903`
- Modify: `src/game/engine.ts:697, 1033-1053, 1559-1573, 2308-2319`
- Test: `tests/world-simulation.test.ts` (Create)

**Interfaces:**
- Consumes: `SavedWorldState.waterSpread` (Task 2); inline `PLAYER_RADIUS` / `PLAYER_HEIGHT` AABB check in `engine.ts` (replaced by `overlapsPlayerBox` in Task 5).
- Produces:
  - `new VoxelWorld(seed, preset, savedEdits?, savedWaterSpread?)`
  - `VoxelWorld.prototype.getWaterSpreadState(): Record<string, number>`
  - `VoxelWorld.prototype.raycast(ox, oy, oz, dx, dy, dz, maxDist?, solidOnly?): RaycastHit | null`
  - `VoxelWorld.prototype.growOakTree(tx, ty, tz, isBlocked?: (x: number, y: number, z: number) => boolean): [number, number][]`

- [ ] **Step 1: Write the failing test in `tests/world-simulation.test.ts`**

```typescript
import test from 'node:test';
import assert from 'node:assert/strict';
import { BlockId } from '../src/game/blocks.ts';
import { VoxelWorld } from '../src/game/world.ts';

function countWaterBlocks(world: VoxelWorld, minX: number, maxX: number, y: number, minZ: number, maxZ: number): number {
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
```

- [ ] **Step 2: Run test to verify it fails (RED)**

  Run: `npx tsx --test tests/world-simulation.test.ts`
  Expected: FAIL — `getWaterSpreadState` does not exist / water expands on reload; `growOakTree` overwrites `Stone` at `y=23`; `raycast` stops at `TallGrass` and hits 64-step limit before `x=70`.

- [ ] **Step 3: Implement water spread persistence, `growOakTree` clearance, and `raycast(..., solidOnly)` in `src/game/world.ts`**

  - Add 4th constructor parameter `savedWaterSpread?: Record<string, number>` and restore valid distances (`v === -1 || (Number.isInteger(v) && v >= 1 && v <= 6)`) for existing `BlockId.Water` cells BEFORE `scheduleWaterAround`.
  - Add `public getWaterSpreadState(): Record<string, number>` iterating `this.waterSpreadDist` and returning entries whose block is still `BlockId.Water`.
  - In `growOakTree(tx, ty, tz, isBlocked?: (x: number, y: number, z: number) => boolean)`: choose height `4` or `5` (if `5` hits world ceiling or column obstruction, try `4`; return `[]` if `4` is also obstructed), verify `!isBlocked?.(tx, ty, tz)` and for `y = 1..height` verify `cur === BlockId.Air || cur === BlockId.OakLeaves || BLOCKS[cur]?.crossPlant` and `!isBlocked?.(tx, ty + y, tz)` BEFORE mutating any voxel; also skip placing individual leaf blocks at `(bx, by, bz)` when `isBlocked?.(bx, by, bz)` is `true`.
  - In `raycast`: accept `solidOnly = false`, compute `const maxSteps = Math.max(64, Math.ceil(maxDist * 3) + 4);`, and match `solidOnly ? Boolean(BLOCKS[block]?.solid) : block !== BlockId.Air && !BLOCKS[block]?.liquid`.

- [ ] **Step 4: Wire `waterSpread` & tree clearance checks in `src/game/engine.ts`**

  - `loadWorldFromState` (`engine.ts:697`): pass `state.waterSpread` to `new VoxelWorld(...)`.
  - `persistNow` (`engine.ts:1051`): save `waterSpread: this.world.getWaterSpreadState()`.
  - Bone Meal on `OakSapling` (`engine.ts:1559-1573`): pass player AABB overlap predicate; if `dirty.length === 0`, toast `'Not enough room to grow Oak Tree'` and return without consuming Bone Meal or emitting grow particles/sound.
  - `updateCropGrowth` (`engine.ts:2308-2319`): pass player AABB overlap predicate and emit particles/sound only when `grownChunks.length > 0`.

- [ ] **Step 5: Run tests, typecheck, and build to verify GREEN**

  Run: `npm test`, `rtk bypass npm run lint`, `npm run build`
  Expected: all tests PASS; `tsc --noEmit` EXIT 0; `vite build` EXIT 0.

- [ ] **Step 6: Ledger**

  Append `Task 3: complete (tests: npm test → <pass>/<total> pass)` to `dev/execution-ledger.md`.

---

### Task 4: Entity Re-Entrancy Safety, Line-of-Sight AI, Sidestep, Spawn & Ceiling Physics (`C1`, `H5`, `M2`)

**Files:**
- Modify: `src/game/entities.ts:493-541, 1333-1601, 2389-2408, 2737-2818`
- Modify: `src/game/engine.ts:1797-1822`
- Create: `tests/helpers/canvas-stub.ts`
- Test: `tests/entities.test.ts` (Create)

**Interfaces:**
- Consumes: `VoxelWorld.raycast(..., solidOnly)` (Task 3).
- Produces:
  - `MAX_PRIMED_TNT = 64` (exported from `src/game/entities.ts`)
  - `hasLineOfSight(world: VoxelWorld, ox: number, oy: number, oz: number, tx: number, ty: number, tz: number): boolean` (exported from `src/game/entities.ts`)
  - `PrimedTntManager.prototype.spawn(bx: number, by: number, bz: number, fuseSeconds?: number): boolean`
  - Deferred callback dispatch in `WildlifeManager.update` and `PrimedTntManager.update`.

- [ ] **Step 1: Create `tests/helpers/canvas-stub.ts` and write the failing test in `tests/entities.test.ts`**

  `tests/helpers/canvas-stub.ts` exports `installCanvasStub(): () => void` installing a minimal `globalThis.document.createElement('canvas')` stub with `getContext('2d')` (`createRadialGradient`, `fillRect`) and restoring `globalThis.document` on teardown.

```typescript
import test from 'node:test';
import assert from 'node:assert/strict';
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
import * as THREE from 'three';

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

  // Hostile zombie blocked forward and with overhang/out-of-bounds sidestep stays within bounds
  for (let z = 44; z <= 52; z++) {
    world.setBlock(50, 21, z, BlockId.Stone);
    world.setBlock(50, 22, z, BlockId.Stone);
  }
  mgrAny.spawnMobAt(world, 49, 48, 'zombie');
  const zombie = mgrAny.mobs[2];
  zombie.x = 49.5;
  zombie.z = 51.9;
  zombie.yaw = Math.PI / 2; // facing +X wall at 50; sidestep (cos(yaw), -sin(yaw)) tries -Z or +Z
  for (let i = 0; i < 10; i++) {
    mgr.update(0.05, world, 55, 21, 51.9, true);
  }
  assert.ok(Math.abs(zombie.x) < 52 && Math.abs(zombie.z) < 52);
  mgr.dispose();
});

test('PrimedTntManager caps spawns, defers re-entrant onDetonate, and respects ceilings; DroppedItemManager respects ceilings', () => {
  const world = new VoxelWorld(14, 'flat');
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      world.setBlock(2 + dx, 22, 2 + dz, BlockId.Stone);
      world.setBlock(4 + dx, 22, 4 + dz, BlockId.Stone);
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

  tnt.spawn(2, 21, 2, 2.0);
  const tntItems = (tnt as unknown as { items: { y: number }[] }).items;
  for (let i = 0; i < 15; i++) {
    tnt.update(0.03, world, { spawnSmoke: () => {} } as never, () => {});
    assert.ok(tntItems[0].y <= 21.51 + 1e-6);
  }
  tnt.dispose();

  const atlas = new THREE.CanvasTexture();
  const drops = new DroppedItemManager(atlas, {});
  drops.spawn(BlockId.Dirt, 4.5, 21.5, 4.5, 1);
  const dropList = (drops as unknown as { drops: { y: number }[] }).drops;
  for (let i = 0; i < 15; i++) {
    drops.update(0.03, world, 40, 21, 40, () => {});
    assert.ok(dropList[0].y <= 21.8 + 1e-6);
  }
  drops.dispose();
  atlas.dispose();
});
```

- [ ] **Step 2: Run test to verify it fails (RED)**

  Run: `npx tsx --test tests/entities.test.ts`
  Expected: FAIL — `MAX_PRIMED_TNT` and `hasLineOfSight` not exported, Creeper re-entrant crash, leg rotation snaps below `0.2`, Creeper stays white, water spawn succeeds, ceiling collision exceeds `21.51`/`21.8`.

- [ ] **Step 3: Implement entity fixes in `src/game/entities.ts` and chain TNT guard in `src/game/engine.ts`**

  - Export `MAX_PRIMED_TNT = 64` and `hasLineOfSight(world, ox, oy, oz, tx, ty, tz): boolean`:
    - Return `false` if `BLOCKS[world.getBlock(ox, oy, oz)]?.solid`.
    - Compute `dx = tx - ox, dy = ty - oy, dz = tz - oz, dist = Math.hypot(dx, dy, dz)`.
    - If `dist < 0.001` return `true`.
    - Call `const hit = world.raycast(ox, oy, oz, dx / dist, dy / dist, dz / dist, dist, true);` and return `hit === null || hit.distance >= dist - 0.05`.
  - `WildlifeManager.spawnMobAt`: reject if `b1` or `b2` is solid OR `BlockId.Water`.
  - `WildlifeManager.update`:
    - Collect `pendingExplosions: [number, number, number][]` and invoke `callbacks?.onCreeperExplode(...)` AFTER the loop.
    - Compute `const mobEyeY = m.y + Math.min(1.45, m.height * 0.8);` and `const playerChestY = playerY + 1.2;` and gate Creeper fuse, Skeleton shooting, and Zombie/Spider/Angry Wolf melee on `hasLineOfSight(world, m.x, mobEyeY, m.z, playerX, playerChestY, playerZ)`.
    - Restore `m.originalMats` in the Creeper fuse-cooldown `else if (m.fuseTimer > 0)` branch immediately when `m.hitFlashTimer <= 0`.
    - Enforce `Math.abs(sideX) < 52 && Math.abs(sideZ) < 52`, foot + head clearance, `waterAllowed`, and `heightDelta` bounds via `world.findGroundBelow` on hostile sidestepping.
    - Change idle leg decay to `leg.rotation.x *= Math.exp(-10 * dt);`.
  - `PrimedTntManager`: cap `spawn()` at `MAX_PRIMED_TNT` returning `boolean`; add upward ceiling collision (`topOffset = 0.49`) before upward `y` integration; defer `onDetonate` calls until after the `for` loop.
  - `DroppedItemManager.update`: add upward ceiling collision (`topOffset = 0.2`) before upward `y` integration.
  - `src/game/engine.ts:1797-1822`: record `chainTnts` without deleting them mid-loop, then after the blast loop, for each `[tx, ty, tz]` of `chainTnts`, if `this.tntManager.spawn(tx, ty, tz, 0.55)` returns `true`, call `markDirty(this.world.setBlock(tx, ty, tz, BlockId.Air))` and increment `spawnedChainCount`; then rebuild `dirtyCoords` ONCE after the `chainTnts` loop and call `this.audio.playFuse()` only if `spawnedChainCount > 0`.

- [ ] **Step 4: Run tests, typecheck, and build to verify GREEN**

  Run: `npm test`, `rtk bypass npm run lint`, `npm run build`
  Expected: all tests PASS; `tsc --noEmit` EXIT 0; `vite build` EXIT 0.

- [ ] **Step 5: Ledger**

  Append `Task 4: complete (tests: npm test → <pass>/<total> pass)` to `dev/execution-ledger.md`.

---

### Task 5: Secondary Action Priority, Placement/Food/TNT/Undo Safety & Free-Cursor Tap (`M1`)

**Files:**
- Create: `src/game/interactions.ts`
- Modify: `src/game/engine.ts:252, 1010-1023, 1065-1090, 1249-1273, 1444-1757, 2308-2319`
- Test: `tests/interactions.test.ts` (Create)

**Interfaces:**
- Consumes: `BlockId`, `BlockDefinition` (`src/game/blocks.ts`).
- Produces in `src/game/interactions.ts`:
  - `SecondaryActionKind = 'workbench' | 'eat' | 'bow' | 'greet' | 'bone_meal' | 'tnt' | 'hoe' | 'plant_seeds' | 'place_block'`
  - `resolveSecondaryActionKind(params: { targetBlock: BlockId | null; heldDef: BlockDefinition | undefined; sneaking: boolean; allowTntIgnite: boolean }): SecondaryActionKind`
  - `canEatFood(params: { mode: 'survival' | 'creative'; hunger: number; maxHunger: number; health: number; maxHealth: number; healValue?: number }): boolean`
  - `canPlaceBlockInCell(existing: BlockId, def: BlockDefinition): { ok: true } | { ok: false; reason: 'occupied' | 'underwater' }`
  - `overlapsPlayerBox(bx: number, by: number, bz: number, px: number, py: number, pz: number, radius: number, height: number): boolean`
  - `shouldTriggerFreeCursorTap(params: { pointerLocked: boolean; startX: number; startY: number; endX: number; endY: number; movedPx: number; nowMs: number; lockAcquiredAtMs: number }): boolean`

- [ ] **Step 1: Write the failing test in `tests/interactions.test.ts`**

```typescript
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
```

- [ ] **Step 2: Run test to verify it fails (RED)**

  Run: `npx tsx --test tests/interactions.test.ts`
  Expected: FAIL — `Cannot find module '../src/game/interactions.ts'`.

- [ ] **Step 3: Implement `src/game/interactions.ts` and wire into `src/game/engine.ts`**

  - Exact precedence in `resolveSecondaryActionKind`:
    1. If `(targetBlock === BlockId.CraftingTable || targetBlock === BlockId.Furnace) && !sneaking` → `'workbench'`
    2. If `heldDef?.foodValue` → `'eat'`
    3. If `heldDef?.toolKind === 'bow'` → `'bow'`
    4. If `targetBlock === null` → `'greet'`
    5. If `heldDef?.id === BlockId.BoneMeal` → `'bone_meal'`
    6. If `targetBlock === BlockId.TNT && !sneaking && (allowTntIgnite || !heldDef?.placeable)` → `'tnt'`
    7. If `heldDef?.toolKind === 'hoe'` → `'hoe'`
    8. If `heldDef?.plantsBlock` → `'plant_seeds'`
    9. Otherwise → `'place_block'`
  - Wire into `src/game/engine.ts`:
    - Use `resolveSecondaryActionKind`, `canEatFood`, `canPlaceBlockInCell` (pushing `'Cannot place underwater'` on `'underwater'`), and `overlapsPlayerBox` in `trySecondaryAction`, `growOakTree` calls, and `undoLastEdit`.
    - In `igniteTnt`: guard `if (this.world.getBlock(x, y, z) !== BlockId.TNT) return;` and check `if (!this.tntManager.spawn(x, y, z, fuse)) { this.pushToast('Too many active TNTs'); return; }` BEFORE calling `setBlock(x, y, z, BlockId.Air)`, then uproot/drop any `requiresSoil` plant at `(x, y + 1, z)`, rebuild dirty chunks, and call `syncDynamicLights()`.
    - In `undoLastEdit`: guard with `if (BLOCKS[entry.prevBlock]?.solid && overlapsPlayerBox(entry.x, entry.y, entry.z, this.pos.x, this.pos.y, this.pos.z, PLAYER_RADIUS, PLAYER_HEIGHT))`, re-push `entry` onto `undoStack`, toast `'Step clear to undo'`, and return; otherwise apply block, rebuild chunks, and call `this.syncDynamicLights()`.
    - Replace `justRequestedLockAt` with `lastPointerLockAcquiredAt = -Infinity` stamped only in `handlePointerLockChange` when `!wasLocked && locked`, and evaluate taps in `handleMouseUp` via `shouldTriggerFreeCursorTap`.

- [ ] **Step 4: Run tests, typecheck, and build to verify GREEN**

  Run: `npm test`, `rtk bypass npm run lint`, `npm run build`
  Expected: all tests PASS; `tsc --noEmit` EXIT 0; `vite build` EXIT 0.

- [ ] **Step 5: Ledger**

  Append `Task 5: complete (tests: npm test → <pass>/<total> pass)` to `dev/execution-ledger.md`.

---

### Task 6: Audio & WebGL Lifecycle Disposal, Sync Guard & Context-Restore Recovery (`H6`)

**Files:**
- Modify: `src/game/audio.ts:19-53`
- Modify: `src/game/engine.ts:326-331, 450, 522-530, 902-905, 2649-2664, 2838-2896`
- Test: `tests/audio-and-lifecycle.test.ts` (Create)

**Interfaces:**
- Consumes: `VoxelAudio` (`src/game/audio.ts`).
- Produces:
  - `VoxelAudio.prototype.setMuted(muted: boolean): void`
  - `VoxelAudio.prototype.dispose(): void`
  - `releaseWebGLSync(gl: Pick<WebGL2RenderingContext, 'deleteSync' | 'isContextLost'>, sync: WebGLSync | null): null` (exported from `src/game/engine.ts`)

- [ ] **Step 1: Write the failing test in `tests/audio-and-lifecycle.test.ts`**

```typescript
import test from 'node:test';
import assert from 'node:assert/strict';
import { VoxelAudio } from '../src/game/audio.ts';
import { releaseWebGLSync } from '../src/game/engine.ts';

test('VoxelAudio suspends on mute, closes on dispose, and ignores post-dispose calls', () => {
  let created = 0;
  let suspended = 0;
  let closed = 0;
  const prevWindow = (globalThis as Record<string, unknown>).window;

  class FakeAudioContext {
    sampleRate = 44100;
    currentTime = 0;
    state: AudioContextState = 'running';
    destination = {};
    constructor() {
      created++;
    }
    createBuffer() {
      return { getChannelData: () => new Float32Array(35280) };
    }
    createBufferSource() {
      return { buffer: null, connect() {}, start() {} };
    }
    createBiquadFilter() {
      return { type: 'bandpass', frequency: { setValueAtTime() {} }, Q: { setValueAtTime() {} }, connect() {} };
    }
    createGain() {
      return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
    }
    createOscillator() {
      return { type: 'sine', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} };
    }
    resume() {
      this.state = 'running';
      return Promise.resolve();
    }
    suspend() {
      suspended++;
      this.state = 'suspended';
      return Promise.resolve();
    }
    close() {
      closed++;
      this.state = 'closed';
      return Promise.resolve();
    }
  }

  (globalThis as Record<string, unknown>).window = { AudioContext: FakeAudioContext };
  try {
    const audio = new VoxelAudio();
    audio.playJump();
    assert.equal(created, 1);

    audio.setMuted(true);
    assert.equal(suspended, 1);

    audio.dispose();
    assert.equal(closed, 1);

    audio.setMuted(false);
    audio.unlock();
    audio.playJump();
    assert.equal(created, 1);
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test('releaseWebGLSync deletes active sync and skips lost-context or null sync', () => {
  let deleted = 0;
  const fakeSync = {} as WebGLSync;
  const activeGl = { isContextLost: () => false, deleteSync: () => { deleted++; } };
  const lostGl = { isContextLost: () => true, deleteSync: () => { deleted++; } };

  assert.equal(releaseWebGLSync(lostGl, fakeSync), null);
  assert.equal(deleted, 0);
  assert.equal(releaseWebGLSync(activeGl, null), null);
  assert.equal(deleted, 0);
  assert.equal(releaseWebGLSync(activeGl, fakeSync), null);
  assert.equal(deleted, 1);
});
```

- [ ] **Step 2: Run test to verify it fails (RED)**

  Run: `npx tsx --test tests/audio-and-lifecycle.test.ts`
  Expected: FAIL — `audio.setMuted` / `audio.dispose` / `releaseWebGLSync` do not exist.

- [ ] **Step 3: Implement audio and WebGL lifecycle fixes in `src/game/audio.ts` and `src/game/engine.ts`**

  - `src/game/audio.ts`: add `private disposed = false;`, guard `ensureContext()` on `this.disposed || this.muted || typeof window === 'undefined'`, use `Math.floor(this.ctx.sampleRate * 0.8)` in `buildNoiseBuffer()`, and add `setMuted(muted)` + `dispose()`.
  - `src/game/engine.ts`:
    - Export `releaseWebGLSync(gl, sync): null`.
    - Add `private pendingSync: WebGLSync | null = null;` and `private rebuildEnvironment()`.
    - Dispose temp `BoxGeometry` passed to `EdgesGeometry` at L450.
    - Call `this.rebuildEnvironment()` in constructor and `onContextRestoredBound`, disposing any prior `this.scene.environment`.
    - In `onContextLostBound`: set `this.webglLost = true` and `this.pendingSync = releaseWebGLSync(this.renderer.getContext() as WebGL2RenderingContext, this.pendingSync)`.
    - In `setMuted`: call `this.audio.setMuted(muted)`.
    - In `afterDraw`: if `this.webglLost || gl.isContextLost()`, release `this.pendingSync` and schedule `this.frameId = window.setTimeout(cb, 80)` before returning; otherwise create `sync`, store `this.pendingSync = sync`, and inside `poll()`, if `this.webglLost || gl.isContextLost()` release `this.pendingSync` and schedule `cb`, else wait if `UNSIGNALED`, else release `this.pendingSync` and schedule `cb`.
    - In `dispose()`: call `this.exitPointerLockSafe()`, `this.audio.dispose()`, `this.pendingSync = releaseWebGLSync(this.renderer.getContext() as WebGL2RenderingContext, this.pendingSync)`, and `this.sunLight.dispose()`.

- [ ] **Step 4: Run tests, typecheck, and build to verify GREEN**

  Run: `npm test`, `rtk bypass npm run lint`, `npm run build`
  Expected: all tests PASS; `tsc --noEmit` EXIT 0; `vite build` EXIT 0.

- [ ] **Step 5: Ledger**

  Append `Task 6: complete (tests: npm test → <pass>/<total> pass)` to `dev/execution-ledger.md`.
