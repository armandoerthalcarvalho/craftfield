# EGM 3-Lens Technical Plan Review Report

- **Plan Reviewed:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md`
- **Spec:** `dev/audit-report.md`
- **Lenses Run:** `egm-codebase-details`, `egm-implementation-readiness`, `egm-design`

---

## Consolidated Findings (Deduplicated)

### Blockers

1. **B1 — Task 4 Creeper re-entrancy test spawns Creeper at index 0, masking C1 crash in RED** (`egm-codebase-details`, `egm-implementation-readiness`)
   - **Location:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md:470-489`; `src/game/entities.ts:1342, 1401-1409`
   - **Issue:** `WildlifeManager.update` iterates backwards (`idx = this.mobs.length - 1` down to `0`). Spawning `'creeper'` first (`idx = 0`) and `'sheep'` after (`idx = 1..3`) means Creeper runs last, so killing `0..2` makes `idx--` become `-1` and exits cleanly before hitting `undefined`.
   - **Fix:** Spawn the 3 `'sheep'` first (`idx = 0..2`) and `'creeper'` last (`idx = 3`).

2. **B2 — Task 4 ceiling-collision tests place `Stone` at `y = 23`, passing in RED before any fix** (`egm-codebase-details`, `egm-implementation-readiness`, `egm-design`)
   - **Location:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md:581, 592-608`; `src/game/entities.ts:2345, 2401-2403, 2759, 2774-2775`
   - **Issue:** `PrimedTntManager` peaks at `~21.82` and `DroppedItemManager` peaks at `~22.38`, both `< 23`, and `DroppedItemManager` scatters horizontally (`spd <= 2.4`), so a single block at `y = 23` never blocks either entity in RED.
   - **Fix:** Place a `3x3` ceiling at `y = 22` (around `(2, 22, 2)` and `(4, 22, 4)`), and assert `tntItems[0].y <= 21.51 + 1e-6` (`22 - 0.49`) and `dropList[0].y <= 21.8 + 1e-6` (`22 - 0.2`).

3. **B3 — Task 4 `hasLineOfSight` ray endpoints & origin-voxel occlusion underspecified** (`egm-implementation-readiness`, `egm-codebase-details`, `egm-design`)
   - **Location:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md:524-533, 621, 625`; `src/game/world.ts:860`
   - **Issue:** Test clears `(3, 22, 0..1)` leaving `y = 21` as `Stone`. If `hasLineOfSight` uses feet/low heights, it hits `y = 21` and fails GREEN. Also `VoxelWorld.raycast` skips `i === 0`, so a mob inside a solid block could still see through it, and `dist < 0.001` needs explicit `true` guard against `0/0`.
   - **Fix:** Pin exact eye/chest coordinates (`m.y + Math.min(1.45, m.height * 0.8)` to `playerY + 1.2`), check `!BLOCKS[world.getBlock(ox, oy, oz)]?.solid`, and guard `dist < 0.001 -> true`.

4. **B4 — Task 6 `afterDraw` guard permanently stalls Software WebGL loop on `webglcontextlost`** (`egm-codebase-details`, `egm-implementation-readiness`, `egm-design`)
   - **Location:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md:933`; `src/game/engine.ts:522-530, 2649-2664, 2831-2835`
   - **Issue:** On Software WebGL, `tick()` schedules the next frame only via `afterDraw`. Returning early without `window.setTimeout(cb, 80)` halts the loop permanently so `webglcontextrestored` never renders.
   - **Fix:** When `this.webglLost || gl.isContextLost()` (or `!gl.fenceSync`), release `this.pendingSync` via `releaseWebGLSync`, still schedule `this.frameId = window.setTimeout(cb, 80)`, and clear `this.pendingSync` in `onContextLostBound` / `poll()`.

---

### Majors

5. **M1 — Task 2 `sanitizeSavedWorld` vs `createFreshWorldState` `deepEqual` mismatch & incomplete field/seed rules** (`egm-codebase-details`, `egm-implementation-readiness`, `egm-design`)
   - **Location:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md:220-245, 270-287`; `src/game/storage.ts:95-119`
   - **Issue:** Outputting `waterSpread: {}` when empty fails `assert.deepEqual(clean, fresh)`; exact clamp/fallback bounds for every `SavedWorldState` field, `hotbar` non-empty/placeable validation, `Object.create(null)` avoidance, `"-7"` negative seed string rejection, and `",20,5"` test coverage were missing.
   - **Fix:** Omit `waterSpread` when empty, specify exact min/max/default rules for every field, build plain `{}` skipping `__proto__/constructor/prototype`, reject leading `-` in `normalizeWorldSeed`, and add `",20,5"` to `tests/storage-and-seed.test.ts`.

6. **M2 — Task 3 & Task 5 `growOakTree` solid `OakLeaves` overlap & Bone Meal / crop growth check** (`egm-design`)
   - **Location:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md:402`; `src/game/blocks.ts:253`; `src/game/world.ts:451-484`
   - **Issue:** `OakLeaves` has `solid: true`, so checking `isBlocked` only on the trunk column can encase a player standing adjacent to the crown.
   - **Fix:** Also skip placing individual leaf blocks at `(bx, by, bz)` when `isBlocked?.(bx, by, bz)` returns `true`.

7. **M3 — Task 3 & Task 4 missing test coverage for `raycast` > 64 steps and hostile sidestep bounds** (`egm-implementation-readiness`, `egm-codebase-details`, `egm-design`)
   - **Location:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md:379-396, 537-577`
   - **Issue:** Axis-aligned ray to `x = 25` takes only 25 DDA steps (`< 64`), and the sidestep test title has no sidestep assertion.
   - **Fix:** Move raycast test target to `x = 70` (`maxDist = 75`) or diagonal > 64 voxel steps, and add explicit hostile sidestep bounds/overhang assertions in `tests/entities.test.ts`.

8. **M4 — Task 5 `resolveSecondaryActionKind` precedence, `igniteTnt` cap check & `undoLastEdit` solid guard** (`egm-implementation-readiness`, `egm-codebase-details`, `egm-design`)
   - **Location:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md:655, 797-801`; `src/game/engine.ts:1082-1090, 1444-1680, 1751-1757`
   - **Issue:** Exact branch order in `resolveSecondaryActionKind` was omitted; `igniteTnt` mutates voxels before checking `tntManager.spawn(...)` capacity; `undoLastEdit` needs `BLOCKS[entry.prevBlock]?.solid && overlapsPlayerBox(...)`; `detonateTnt` rebuilds overlapping chunks twice if chain TNT rebuilds run separately.
   - **Fix:** Pin the exact precedence table in Task 5, check `tntManager.spawn` before deleting TNT in `igniteTnt`, gate `undoLastEdit` overlap check on `solid`, and defer single `dirtyCoords` rebuild in `detonateTnt` until after `chainTnts`.

---

### Nits

9. **N1 — Task 1 `computeObtainableSurvivalIds` includes `isTool`/`isItem` `drops` fields** (`egm-codebase-details`)
   - **Location:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md:63-66`
   - **Fix:** Skip `def.isTool || def.isItem` in the block-drop loop.

10. **N2 — Task 2 `savedEdits` allows `BlockId.Bedrock` (`unbreakable: true`) at `y >= 1`** (`egm-codebase-details`)
    - **Location:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md:293`; `src/game/blocks.ts:436-450`
    - **Fix:** Reject `def.unbreakable` in `sanitizeSavedWorld` and `VoxelWorld` `savedEdits` check.

11. **N3 — Task 3 `Interfaces: Consumes` forward-references Task 5's `overlapsPlayerBox`** (`egm-implementation-readiness`)
    - **Location:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md:317`
    - **Fix:** Task 3 consumes inline `PLAYER_RADIUS`/`PLAYER_HEIGHT` AABB check; Task 5 replaces inline checks with `overlapsPlayerBox`.

12. **N4 — `PauseModal.tsx` stale `nextPreset` on opening "New World..."** (`egm-design`)
    - **Location:** `src/components/PauseModal.tsx:114`
    - **Fix:** Low-priority UI polish (not in `dev/audit-report.md` scope).

---

## Traceability Matrix

| Finding ID | Source Reviewer(s) | Plan Section | Severity |
| --- | --- | --- | --- |
| B1 | `egm-codebase-details`, `egm-implementation-readiness` | Task 4 (`tests/entities.test.ts`) | Blocker |
| B2 | `egm-codebase-details`, `egm-implementation-readiness`, `egm-design` | Task 4 (`tests/entities.test.ts`) | Blocker |
| B3 | `egm-implementation-readiness`, `egm-codebase-details`, `egm-design` | Task 4 (`entities.ts`) | Blocker |
| B4 | `egm-codebase-details`, `egm-implementation-readiness`, `egm-design` | Task 6 (`engine.ts`) | Blocker |
| M1 | `egm-codebase-details`, `egm-implementation-readiness`, `egm-design` | Task 2 (`storage.ts`, `world.ts`) | Major |
| M2 | `egm-design` | Task 3 (`world.ts`) | Major |
| M3 | `egm-implementation-readiness`, `egm-codebase-details`, `egm-design` | Task 3 & Task 4 tests | Major |
| M4 | `egm-implementation-readiness`, `egm-codebase-details`, `egm-design` | Task 4 & Task 5 (`interactions.ts`, `engine.ts`) | Major |
| N1 | `egm-codebase-details` | Task 1 (`tests/blocks.test.ts`) | Nit |
| N2 | `egm-codebase-details` | Task 2 (`storage.ts`, `world.ts`) | Nit |
| N3 | `egm-implementation-readiness` | Task 3 (`Interfaces`) | Nit |
| N4 | `egm-design` | `PauseModal.tsx` (out of spec) | Nit |
