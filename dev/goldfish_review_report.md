# Goldfish Plan Review Resolution Report

- **Status:** resolved
- **Plan:** `docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md`
- **Review Source:** `dev/egm_review_report.md`

| ID | Classification | Rationale & Action |
| --- | --- | --- |
| B1 | `PROPOSE FIX` | Verified in `src/game/entities.ts:1342`: backwards loop requires Creeper at end of `mobs` (`idx = 3`) to expose C1 in RED. Updated Task 4 test order (`sheep` x3 first, `creeper` last). |
| B2 | `PROPOSE FIX` | Verified `PrimedTntManager` (`vy=3.4, g=18`) peaks at `21.82` and `DroppedItemManager` (`vy<=5.3, g=16`) peaks at `22.38`, both `< 23`. Updated Task 4 ceiling test to `3x3` Stone roof at `y = 22` and exact clamping assertions (`<= 21.51 + 1e-6`, `<= 21.8 + 1e-6`). |
| B3 | `PROPOSE FIX` | Verified `world.ts:860` skips `i === 0` and Task 4 test opens `(3, 22, 0..1)` above `Stone` at `y = 21`. Pinned `hasLineOfSight` origin occlusion check, `dist < 0.001` guard, and chest/eye call-site heights (`m.y + Math.min(1.45, m.height * 0.8)` to `playerY + 1.2`) in Task 4. |
| B4 | `PROPOSE FIX` | Verified `engine.ts:2831-2835` relies on `afterDraw` to continue `tick()` under Software GL. Updated Task 6 so `afterDraw` releases `pendingSync` and always schedules `setTimeout(cb, 80)` when context is lost, and clears `pendingSync` in `onContextLostBound`/`poll()`. |
| M1 | `PROPOSE FIX` | Verified `createFreshWorldState` omits `waterSpread`. Pinned exact min/max/fallback rules for all `SavedWorldState` fields, omitted empty `waterSpread`, plain `{}` construction, negative-sign rejection in `normalizeWorldSeed`, and `",20,5"` test case in Task 2. |
| M2 | `PROPOSE FIX` | Verified `OakLeaves` is `solid: true` (`blocks.ts:253`). Updated Task 3 `growOakTree` to also skip individual leaf placements where `isBlocked?.(bx, by, bz)` is `true`. |
| M3 | `PROPOSE FIX` | Verified axis-aligned ray to `x = 25` is 25 steps (`< 64`) and sidestep assertion was missing. Updated Task 3 `raycast` test to `x = 70` (`maxDist = 75`) and added explicit hostile sidestep bounds/overhang test in Task 4. |
| M4 | `PROPOSE FIX` | Pinned exact branch precedence table in Task 5 `resolveSecondaryActionKind`, moved `tntManager.spawn(...)` check before block mutation in `igniteTnt`, gated `undoLastEdit` overlap check on `solid`, and deferred single `dirtyCoords` rebuild in `detonateTnt` until after `chainTnts`. |
| N1 | `PROPOSE FIX` | Excluded `def.isTool || def.isItem` in `tests/blocks.test.ts` `computeObtainableSurvivalIds` so non-block definitions are not treated as mined block drops. |
| N2 | `PROPOSE FIX` | Added `!def.unbreakable` check to `sanitizeSavedWorld` and `VoxelWorld` `savedEdits` validation in Task 2 so `BlockId.Bedrock` cannot be injected via saved edits. |
| N3 | `PROPOSE FIX` | Removed forward-reference to `overlapsPlayerBox` from Task 3 `Interfaces: Consumes` (Task 3 uses inline `PLAYER_RADIUS`/`PLAYER_HEIGHT` check; Task 5 replaces inline checks with `overlapsPlayerBox`). |
| N4 | `DECLINE` | Low-value Nit outside `dev/audit-report.md` (`M3` specifically scopes `TitleOverlay.tsx`). |
