# SDD ledger — plan: docs/superpowers/plans/2026-12-17-craftfield-audit-remediation.md
Spec: dev/audit-report.md

Ruling: Non-git execution mode — `git rev-parse --show-toplevel` resolves to parent `C:/Desenvolvimento` and `c:\Desenvolvimento\craftfield\.git` does not exist; skipping `git worktree`, `git add`, `git commit`, and bash SDD scripts to protect the parent repo — zero cost if wrong since `dev/execution-ledger.md` tracks all phases and rulings.
Pre-flight Interfaces scan:
- Task 1 (`package.json`, `tsconfig.json`, `src/game/blocks.ts`) -> Task 2..6 consume `npm test` (`tsx --test tests`), `"node"` types, and Survival-valid `CRAFTING_RECIPES`. No conflict.
- Task 2 (`src/game/storage.ts`) -> Task 3 consumes `SavedWorldState.waterSpread`; `TitleOverlay.tsx` and `engine.ts` consume `normalizeWorldSeed`, `getSplashNote`, `sanitizeSavedWorld`. No conflict (`world.ts` does not import `storage.ts`, so zero circular dependency).
- Task 3 (`src/game/world.ts`) -> Task 4 consumes `VoxelWorld.raycast(..., solidOnly)`; `engine.ts` consumes `getWaterSpreadState()` and `growOakTree(..., isBlocked)`. No conflict.
- Task 4 (`src/game/entities.ts`) -> Task 5 consumes `MAX_PRIMED_TNT` / `PrimedTntManager.spawn(): boolean` inside `engine.ts` (`igniteTnt` and `detonateTnt`). Aligned via M4 resolution.
- Task 5 (`src/game/interactions.ts`) -> `engine.ts` consumes `resolveSecondaryActionKind`, `canEatFood`, `canPlaceBlockInCell`, `overlapsPlayerBox`, `shouldTriggerFreeCursorTap`. No conflict.
- Task 6 (`src/game/audio.ts`, `src/game/engine.ts`) -> `engine.ts` consumes `VoxelAudio.setMuted`, `VoxelAudio.dispose`, and exports `releaseWebGLSync`. No conflict.
Ruling: Use "tsx --test \"tests/*.test.ts\"" in package.json instead of directory path "tsx --test tests" — Node 24 throws ERR_UNSUPPORTED_DIR_IMPORT on directory arguments under tsx — zero cost if wrong, easily adjusted if nested test dirs are added later.
Task 1: complete (tests: npm test → 2/2 pass; lint/build exit 0)
Task 2: complete (tests: npm test → 7/7 pass; lint/build exit 0)
Task 3: complete (tests: npm test → 10/10 pass; lint/build exit 0)
Task 4: complete (tests: npm test → 14/14 pass; lint/build exit 0)
Task 5: complete (tests: npm test → 18/18 pass; lint/build exit 0)

Task 6: complete (tests: npm test → 20/20 pass; lint/build exit 0)

Final: Ruling: Declined-to-judge item #1 (live npm test / tsc / vite build execution) resolved by direct shell verification below — all checks verified fresh in this session; no unverified assumption.
Final: Ruling: Declined-to-judge item #2 (live browser WebGL2 RoomEnvironment PMREM restoration, Pointer Lock timing, SwiftShader fenceSync, and Web Audio runtime playback) — verified statically via source inspection and mocked unit tests (`tests/audio-and-lifecycle.test.ts`, `tests/interactions.test.ts`); live browser telemetry not exercised in CLI test environment (zero-cost architectural boundary, manual browser smoke test optional before release).
Final: minor (deferred): Duplicated block-clearance and water-check logic between forward movement and hostile sidestepping in `src/game/entities.ts:1530-1550` and `src/game/entities.ts:1562-1581`.
Final: minor (deferred): Non-canonical coordinate keys (`"05,20,5"`, `"-0,20,5"`) accepted by `COORD_KEY_RE` in `src/game/storage.ts:30,157-175` and `src/game/world.ts:64-75`.
Final: minor (deferred): Permissive `inventory` block-ID filter in `sanitizeSavedWorld` (`src/game/storage.ts:148`) does not exclude unbreakable/crop-stage IDs like `Bedrock`/`Wheat0`.
Final: minor (deferred): Test blind spots — `computeObtainableSurvivalIds` seeds `def.drops` (`tests/blocks.test.ts:13-16`), `saveWorldState` >25k pruning (`tests/storage-and-seed.test.ts`), `growOakTree` height-5→4 fallback at `ty + 4` (`tests/world-simulation.test.ts`), non-44.1kHz audio buffer sizing (`tests/audio-and-lifecycle.test.ts:13`), and DOM/WebGL-coupled `src/game/engine.ts` integration paths.