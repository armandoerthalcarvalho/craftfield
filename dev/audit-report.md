# Craftfield Technical Audit Report

- **Workspace:** `c:\Desenvolvimento\craftfield`
- **Date:** 2026-12-17
- **Runtime:** Node `v24.14.1`, npm `11.11.0`, Windows PowerShell
- **Git Topology Ruling:** `git rev-parse --show-toplevel` resolves to parent directory `C:/Desenvolvimento`; `Test-Path .git` is `False`; `git ls-files --error-unmatch package.json` exits non-zero (untracked). Craftfield has no standalone `.git` repository, so all work must run in non-git ledger mode (`dev/execution-ledger.md`) without `git worktree`, `git add`, or `git commit`.

## Baseline Checks

- **Test Suite:** None present (`package.json` defines no `"test"` script; 0 test files on disk).
- **Typecheck (`rtk bypass npm run lint` → `tsc --noEmit`):** `EXIT 0` (0 errors). Note: `rtk` hook misparses `tsc` output if not bypassed.
- **Production Build (`npm run build` → `vite build`):** `EXIT 0` (`✓ 32 modules transformed`, `dist/assets/index-Bk267N4y.js 969.09 kB`, built in 1.16s).

---

## Verified Findings

### Critical

#### C1 — Re-entrant array mutation crash on Creeper detonation & TNT update
- **Locations:** `src/game/entities.ts:1342-1409`, `src/game/entities.ts:1258-1269`, `src/game/entities.ts:2750-2803`, `src/game/engine.ts:1797-1838`, `src/game/engine.ts:2720-2722`
- **Root Cause:** `WildlifeManager.update` iterates `this.mobs` backwards (`for (let idx = this.mobs.length - 1; idx >= 0; idx--)`), splices out the exploding Creeper, and immediately invokes `callbacks?.onCreeperExplode(ex, ey, ez)`. In `engine.ts`, that callback calls `detonateTnt`, which calls `this.wildlife.damageInRadius(...)` and splices killed mobs out of the same `this.mobs` array. On return to `WildlifeManager.update`, `idx` can exceed the shrunken `this.mobs.length`, making `const m = this.mobs[idx]` `undefined` and throwing a `TypeError` that crashes the `requestAnimationFrame` loop. `PrimedTntManager.update` has the same re-entrant mutation hazard if `onDetonate` calls `clear()` or `spawn()`, and `PrimedTntManager.spawn` has no entity cap against runaway chain TNT explosions.
- **Impact:** Permanent freeze/crash of the game loop whenever a Creeper explosion kills nearby mobs or when TNT callbacks mutate active collections.
- **Fix:** Defer `onCreeperExplode` and `onDetonate` callbacks until after their iteration loops complete, cap `PrimedTntManager` at `MAX_PRIMED_TNT = 64` (returning `boolean` from `spawn`), and check `spawn` return value before deleting chain-reacted TNT blocks in `engine.detonateTnt`.

---

### High

#### H1 — Unobtainable Survival crafting recipes & infinite zero-cost XP cycle
- **Locations:** `src/game/blocks.ts:192-206`, `src/game/blocks.ts:250-262`, `src/game/blocks.ts:1552-1568`, `src/game/blocks.ts:1748-1758`, `src/game/blocks.ts:1889-1900`, `src/game/engine.ts:1377-1385`
- **Root Cause:**
  1. `obsidian-forge` requires `4 BlockId.Stone`, but mining `BlockId.Stone` drops `BlockId.Cobblestone` and no starter slot, mob drop, or crafting recipe produces `BlockId.Stone`.
  2. `mossy-cobble` requires `2 BlockId.OakLeaves`, but breaking `BlockId.OakLeaves` drops only `OakSapling` or `Apple` (`engine.ts:1377-1385`), and nothing produces `BlockId.OakLeaves`.
  3. `hay-bale` (`4 Wheat -> 1 HayBale`, `xpReward: 3`) and `wheat-from-hay` (`1 HayBale -> 4 Wheat`, `xpReward: 1`) form a lossless reversible loop granting +4 XP per round-trip.
- **Impact:** Obsidian and Mossy Stone cannot be crafted in Survival mode, while Hay Bale packing/unpacking grants infinite XP.
- **Fix:** Change `obsidian-forge` to require `4 BlockId.Cobblestone`, change `mossy-cobble` to require `1 BlockId.OakSapling`, and set `xpReward: 0` on both `hay-bale` and `wheat-from-hay`.

#### H2 — Flowing water turns into source blocks on save/reload and floods the world
- **Locations:** `src/game/world.ts:35-36`, `src/game/world.ts:54-75`, `src/game/world.ts:267-376`, `src/game/storage.ts:5-23`, `src/game/engine.ts:1033-1053`
- **Root Cause:** `stepWaterFlow` persists flowing and falling water blocks into `this.edits`, but stores flow distance (`waterSpreadDist`) only in memory. On reload, `VoxelWorld` restores `savedEdits` and calls `scheduleWaterAround`, causing every restored flowing water block to default to `dist = 0` (full water source).
- **Impact:** Every save/reload converts existing streams into new water sources that expand 6 blocks farther and cannot drain when the original source is blocked.
- **Fix:** Persist `waterSpread?: Record<string, number>` in `SavedWorldState`, pass it into `VoxelWorld` constructor before `scheduleWaterAround`, export `getWaterSpreadState()` filtered to active water blocks, and prune `waterSpread` alongside `edits` in `saveWorldState`.

#### H3 — `growOakTree` overwrites solid blocks & traps player; Bone Meal consumed on failed growth
- **Locations:** `src/game/world.ts:451-484`, `src/game/engine.ts:1559-1573`, `src/game/engine.ts:2308-2319`
- **Root Cause:** `growOakTree` writes `OakLog` trunk blocks directly via `setBlock` without checking if overhead blocks are solid or if the player is standing in the trunk column. Meanwhile `engine.ts` consumes `BoneMeal` and plays growth particles/sound/toast even if `growOakTree` returns `[]`.
- **Impact:** Saplings destroy ceilings, Crafting Tables, Furnaces, or player builds, can suffocate the player inside solid logs, and waste Bone Meal near world height limit.
- **Fix:** Validate trunk column clearance (`Air | OakLeaves | crossPlant` and `!isBlocked(x, y, z)`) in `growOakTree` before writing any blocks, pass player overlap predicate from `engine.ts`, and abort Bone Meal consumption / growth effects when `dirty.length === 0`.

#### H4 — Unvalidated `localStorage` save data causes `NaN` corruption, Bedrock overwrite, item-IDs in chunks & starter-item duplication
- **Locations:** `src/game/storage.ts:59-85`, `src/game/world.ts:54-65`, `src/game/engine.ts:686-738`
- **Root Cause:** `loadSavedWorld` checks only `parsed.version === 4 && typeof parsed.seed === 'number'`, which accepts `NaN`/`Infinity` in `seed`, `playerYaw`, `playerPitch`, `timeOfDay`, `health`, `hunger`, `xp`, and `selectedSlot`; invalid `preset`, `mode`, or `hotbar` values; `__proto__` keys; malformed coordinate strings (`""` → `0`); item/tool IDs (`>= 101`) written into chunk `Uint8Array`s; and `y === 0` Bedrock overwrites. Additionally, `engine.ts:692` merges `createStarterInventory()` over `state.inventory`, restoring starter items if any key was deleted or omitted.
- **Impact:** Corrupted saves crash or softlock physics/rendering (`NaN` camera/position), punch holes through Bedrock, corrupt chunk meshes, or duplicate starter tools/food.
- **Fix:** Add strict `sanitizeSavedWorld` in `storage.ts`, validate `savedEdits` in `VoxelWorld` constructor (key regex, `y >= 1 && inBounds`, valid placeable/world `BlockId`), and load `this.inventory = { ...state.inventory }` without re-merging starter inventory.

#### H5 — Hostile mobs attack/shoot/detonate through solid walls & sidestep past bounds/ceilings
- **Locations:** `src/game/entities.ts:1385-1391`, `src/game/entities.ts:1443-1471`, `src/game/entities.ts:1527-1535`, `src/game/world.ts:824-903`
- **Root Cause:** Skeleton arrow firing, Zombie/Spider/Angry Wolf melee attacks, and Creeper fuse ignition check only `dist3D` without line-of-sight occlusion. `VoxelWorld.raycast` also treats `TallGrass`/flowers as hits and caps iterations at 64. Hostile sidestep (`entities.ts:1527-1535`) checks only a single waist block, ignoring head clearance, arena bounds `±52`, cliffs, and water.
- **Impact:** Monsters shoot, hit, and blow up players through closed cottage walls, and clip into overhangs or past arena boundaries.
- **Fix:** Add `solidOnly = false` and distance-scaled step limit to `VoxelWorld.raycast`, gate hostile attacks/arrows/Creeper fuse on `hasLineOfSight(world, ...)`, and apply full clearance/water/bounds validation to hostile sidestepping.

#### H6 — Web Audio & WebGL lifecycle leaks
- **Locations:** `src/game/audio.ts:19-53`, `src/game/engine.ts:326-331`, `src/game/engine.ts:450`, `src/game/engine.ts:522-530`, `src/game/engine.ts:902-905`, `src/game/engine.ts:2649-2664`, `src/game/engine.ts:2838-2896`
- **Root Cause:** `VoxelAudio` never closes `AudioContext` on dispose or suspends on mute. `CraftfieldEngine` leaks a temporary `new THREE.BoxGeometry(1.006, 1.006, 1.006)` at line 450, never disposes `sunLight` or exits pointer lock on `dispose()`, never deletes an in-flight `WebGLSync`, allows `afterDraw` to create/poll fences while `webglLost` is true, and does not rebuild `RoomEnvironment` PMREM (`scene.environment`) on `webglcontextrestored`.
- **Impact:** Audio contexts and GPU resources leak across mounts/context loss, and WebGL context restoration loses environment lighting.
- **Fix:** Add `setMuted` and `dispose` to `VoxelAudio`, dispose temp geometry and `sunLight`, exit pointer lock and release `pendingSync` via `releaseWebGLSync` on `dispose`, guard `afterDraw` when context is lost, and rebuild environment PMREM on context restore.

---

### Medium

#### M1 — Secondary action priority, placement/food/TNT/undo safety & free-cursor quick-tap defects
- **Locations:** `src/game/engine.ts:1014`, `src/game/engine.ts:1082-1090`, `src/game/engine.ts:1214-1224`, `src/game/engine.ts:1251-1254`, `src/game/engine.ts:1451-1600`, `src/game/engine.ts:1696-1709`, `src/game/engine.ts:1751-1757`
- **Root Cause:**
  1. Holding food/bow preempts right-clicking `CraftingTable`/`Furnace` (steps 1–2 run before step 5).
  2. Placing `crossPlant` blocks (`Torch`, `OakSapling`, `Poppy`, `Dandelion`, `TallGrass`) into `Water` is allowed (`existing === BlockId.Water`), consuming the item before water flow destroys it.
  3. `RottenFlesh` (`healValue: 0`) is edible at full hunger when injured for zero health gain.
  4. `igniteTnt` removes TNT without uprooting soil-dependent plants sitting on top (`y + 1`).
  5. `undoLastEdit` skips `syncDynamicLights()` and can restore a solid block overlapping the player.
  6. Unlocked `mousedown` sets `justRequestedLockAt = performance.now()` before `requestPointerLockSafe()`, swallowing legitimate <120ms free-cursor taps when pointer lock is denied or unsupported.
- **Fix:** Extract pure decision helpers into `src/game/interactions.ts`, check workbench priority before food/bow when `!sneaking`, forbid `crossPlant` placement in water, gate eating on actual hunger or `healValue > 0`, uproot plants above ignited TNT, guard undo against player overlap + call `syncDynamicLights()`, and stamp `lastPointerLockAcquiredAt` only on actual lock acquisition in `handlePointerLockChange`.

#### M2 — Entity animation, spawning & ceiling collision defects
- **Locations:** `src/game/entities.ts:493-504`, `src/game/entities.ts:1386-1422`, `src/game/entities.ts:1559-1563`, `src/game/entities.ts:2390-2407`, `src/game/entities.ts:2774-2782`
- **Root Cause:** Idle leg decay uses `1 - Math.exp(-10 * dt)` instead of `Math.exp(-10 * dt)` (snapping ~85% per frame); `spawnMobAt` checks only `solid` at `sy + 1`/`sy + 2`, allowing spawns in shallow water above `WATER_LEVEL`; an aborted Creeper remains stuck on `matFlashWhite` while `fuseTimer` decays toward `0`; `PrimedTntManager` and `DroppedItemManager` have floor clamping without upward ceiling collision, allowing entities popped upward to enter/snap above overhead roofs.
- **Fix:** Fix leg decay to `Math.exp(-10 * dt)`, reject `BlockId.Water` in `spawnMobAt`, restore Creeper materials immediately when fuse cools down, and add upward ceiling checks in `PrimedTntManager.update` and `DroppedItemManager.update`.

#### M3 — `TitleOverlay` stale seed/preset state & seed overflow/negative modulo
- **Locations:** `src/components/TitleOverlay.tsx:35-46`, `src/game/engine.ts:978-981`
- **Root Cause:** `selectedPreset` and `seedInput` initialize once from initial props and never sync when opening `"New World..."` after generating a new world; `SPLASH_NOTES[seed % SPLASH_NOTES.length]` evaluates to `undefined` for negative or fractional seeds; >20-digit seed strings overflow JS `Number` to `Infinity` or lose precision.
- **Fix:** Add `normalizeWorldSeed` (safe integer `[1, 2147483647]` via `BigInt` folding for large digit strings) and `getSplashNote` (safe integer modulo), and reset `selectedPreset`/`seedInput` from current props when clicking `"New World..."`.

#### M4 — Missing automated test runner & Node type definitions
- **Locations:** `package.json`, `tsconfig.json`
- **Root Cause:** `package.json` defines no `"test"` script and `tsconfig.json` omits `"node"` in `compilerOptions.types`, preventing `tsc --noEmit` from typechecking `node:test` suites.
- **Fix:** Add `"test": "tsx --test tests"` to `package.json` and include `"node"` in `tsconfig.json` `types`.
