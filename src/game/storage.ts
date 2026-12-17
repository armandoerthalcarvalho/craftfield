import { BLOCKS, BlockId, DEFAULT_HOTBAR, WorldPreset } from './blocks';
import { MAX_WORLD_X, MAX_WORLD_Z, MIN_WORLD_X, MIN_WORLD_Z, WORLD_HEIGHT } from './world';

export type GameMode = 'creative' | 'survival';

export interface SavedWorldState {
  version: number;
  seed: number;
  preset: WorldPreset;
  mode: GameMode;
  timeOfDay: number;
  playerPos: [number, number, number];
  playerYaw: number;
  playerPitch: number;
  hotbar: BlockId[];
  selectedSlot: number;
  inventory: Record<number, number>;
  health: number;
  hunger: number;
  xp: number;
  blocksPlaced: number;
  blocksMined: number;
  edits: Record<string, number>;
  waterSpread?: Record<string, number>;
}

const STORAGE_KEY = 'craftfield_world_v4';
const VALID_PRESETS = new Set<WorldPreset>(['valley', 'alpine', 'archipelago', 'flat']);
const VALID_MODES = new Set<GameMode>(['creative', 'survival']);
const COORD_KEY_RE = /^-?\d+,-?\d+,-?\d+$/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_SAFE_SEED = 2147483647;

export function normalizeWorldSeed(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    const floored = Math.floor(raw);
    if (floored <= 0) return null;
    return Math.min(MAX_SAFE_SEED, floored);
  }
  if (typeof raw === 'string') {
    if (/^\s*-/.test(raw)) return null;
    const digits = raw.replace(/[^0-9]/g, '');
    if (!digits || /^0+$/.test(digits)) return null;
    const big = BigInt(digits);
    if (big <= BigInt(MAX_SAFE_SEED)) return Number(big);
    return Number((big % BigInt(MAX_SAFE_SEED - 1)) + 1n);
  }
  return null;
}

export function getSplashNote(seed: number, notes: readonly string[]): string {
  if (notes.length === 0) return '';
  const safeSeed = Number.isFinite(seed) ? Math.trunc(seed) : 0;
  const idx = Math.abs(safeSeed) % notes.length;
  return notes[idx] ?? notes[0];
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

export function sanitizeSavedWorld(raw: unknown): SavedWorldState | null {
  if (!isPlainRecord(raw)) return null;
  if (raw.version !== 4) return null;

  const seed = normalizeWorldSeed(raw.seed);
  if (seed === null) return null;

  const preset: WorldPreset =
    typeof raw.preset === 'string' && VALID_PRESETS.has(raw.preset as WorldPreset)
      ? (raw.preset as WorldPreset)
      : 'valley';

  const mode: GameMode =
    typeof raw.mode === 'string' && VALID_MODES.has(raw.mode as GameMode)
      ? (raw.mode as GameMode)
      : 'survival';

  const timeOfDay =
    typeof raw.timeOfDay === 'number' && Number.isFinite(raw.timeOfDay)
      ? raw.timeOfDay >= 0 && raw.timeOfDay < 1
        ? raw.timeOfDay
        : ((raw.timeOfDay % 1) + 1) % 1
      : 0.3;

  let playerPos: [number, number, number] = [5.5, 25, 13.5];
  if (
    Array.isArray(raw.playerPos) &&
    raw.playerPos.length === 3 &&
    raw.playerPos.every((v) => typeof v === 'number' && Number.isFinite(v))
  ) {
    const [px, py, pz] = raw.playerPos as [number, number, number];
    if (
      px >= MIN_WORLD_X &&
      px <= MAX_WORLD_X + 1 &&
      py >= 1 &&
      py <= WORLD_HEIGHT + 22 &&
      pz >= MIN_WORLD_Z &&
      pz <= MAX_WORLD_Z + 1
    ) {
      playerPos = [px, py, pz];
    }
  }

  const playerYaw =
    typeof raw.playerYaw === 'number' && Number.isFinite(raw.playerYaw) ? raw.playerYaw : -0.45;

  const maxPitch = Math.PI / 2 - 0.04;
  const playerPitch =
    typeof raw.playerPitch === 'number' && Number.isFinite(raw.playerPitch)
      ? Math.max(-maxPitch, Math.min(maxPitch, raw.playerPitch))
      : -0.15;

  const hotbar: BlockId[] = DEFAULT_HOTBAR.map((fallback, idx) => {
    if (!Array.isArray(raw.hotbar) || idx >= raw.hotbar.length) return fallback;
    const candidate = raw.hotbar[idx];
    if (typeof candidate !== 'number' || !Number.isInteger(candidate)) return fallback;
    const def = BLOCKS[candidate as BlockId];
    if (!def || candidate === BlockId.Air || def.unbreakable) return fallback;
    if (!def.placeable && !def.isTool && !def.isItem) return fallback;
    return candidate as BlockId;
  });

  const selectedSlot =
    typeof raw.selectedSlot === 'number' && Number.isFinite(raw.selectedSlot)
      ? Math.max(0, Math.min(8, Math.floor(raw.selectedSlot)))
      : 0;

  const health =
    typeof raw.health === 'number' && Number.isFinite(raw.health) && raw.health > 0
      ? Math.max(1, Math.min(20, raw.health))
      : 20;

  const hunger =
    typeof raw.hunger === 'number' && Number.isFinite(raw.hunger)
      ? Math.max(0, Math.min(20, raw.hunger))
      : 20;

  const nonNegInt = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;

  const inventory: Record<number, number> = {};
  if (isPlainRecord(raw.inventory)) {
    for (const [k, v] of Object.entries(raw.inventory)) {
      if (UNSAFE_KEYS.has(k) || !/^\d+$/.test(k)) continue;
      const id = Number(k) as BlockId;
      if (!Number.isInteger(id) || id === BlockId.Air || !BLOCKS[id]) continue;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) continue;
      inventory[id] = Math.floor(v);
    }
  }

  const edits: Record<string, number> = {};
  if (isPlainRecord(raw.edits)) {
    for (const [k, v] of Object.entries(raw.edits)) {
      if (UNSAFE_KEYS.has(k) || !COORD_KEY_RE.test(k)) continue;
      if (typeof v !== 'number' || !Number.isInteger(v)) continue;
      const def = BLOCKS[v as BlockId];
      if (!def || def.isTool || def.isItem || def.unbreakable) continue;
      const [sx, sy, sz] = k.split(',');
      const x = Number(sx);
      const y = Number(sy);
      const z = Number(sz);
      if (
        x >= MIN_WORLD_X &&
        x <= MAX_WORLD_X &&
        y >= 1 &&
        y < WORLD_HEIGHT &&
        z >= MIN_WORLD_Z &&
        z <= MAX_WORLD_Z
      ) {
        edits[k] = v;
      }
    }
  }

  const waterSpread: Record<string, number> = {};
  if (isPlainRecord(raw.waterSpread)) {
    for (const [k, v] of Object.entries(raw.waterSpread)) {
      if (UNSAFE_KEYS.has(k) || edits[k] !== BlockId.Water) continue;
      if (typeof v === 'number' && (v === -1 || (Number.isInteger(v) && v >= 1 && v <= 6))) {
        waterSpread[k] = v;
      }
    }
  }

  const result: SavedWorldState = {
    version: 4,
    seed,
    preset,
    mode,
    timeOfDay,
    playerPos,
    playerYaw,
    playerPitch,
    hotbar,
    selectedSlot,
    inventory,
    health,
    hunger,
    xp: nonNegInt(raw.xp),
    blocksPlaced: nonNegInt(raw.blocksPlaced),
    blocksMined: nonNegInt(raw.blocksMined),
    edits,
  };

  if (Object.keys(waterSpread).length > 0) {
    result.waterSpread = waterSpread;
  }

  return result;
}

export function createStarterInventory(): Record<number, number> {
  return {
    [BlockId.IronSword]: 1,
    [BlockId.IronPickaxe]: 1,
    [BlockId.IronHoe]: 1,
    [BlockId.WoodAxe]: 1,
    [BlockId.IronShovel]: 1,
    [BlockId.Bow]: 1,
    [BlockId.Arrow]: 16,
    [BlockId.Stick]: 8,
    [BlockId.WheatSeeds]: 12,
    [BlockId.OakSapling]: 6,
    [BlockId.Bread]: 4,
    [BlockId.Apple]: 4,
    [BlockId.Torch]: 12,
    [BlockId.Grass]: 24,
    [BlockId.Dirt]: 32,
    [BlockId.Cobblestone]: 32,
    [BlockId.StoneBricks]: 24,
    [BlockId.OakPlanks]: 32,
    [BlockId.OakLog]: 16,
    [BlockId.Brick]: 16,
    [BlockId.Glass]: 16,
    [BlockId.Lantern]: 6,
    [BlockId.Sand]: 24,
    [BlockId.CoalOre]: 8,
    [BlockId.IronOre]: 6,
    [BlockId.TNT]: 4,
    [BlockId.CraftingTable]: 2,
  };
}

export function loadSavedWorld(): SavedWorldState | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return sanitizeSavedWorld(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveWorldState(state: SavedWorldState): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const keys = Object.keys(state.edits);
    if (keys.length > 25000) {
      const trimmed: Record<string, number> = {};
      for (const k of keys.slice(keys.length - 25000)) {
        trimmed[k] = state.edits[k];
      }
      let trimmedSpread: Record<string, number> | undefined;
      if (state.waterSpread) {
        const nextSpread: Record<string, number> = {};
        for (const [k, v] of Object.entries(state.waterSpread)) {
          if (Object.hasOwn(trimmed, k)) {
            nextSpread[k] = v;
          }
        }
        if (Object.keys(nextSpread).length > 0) {
          trimmedSpread = nextSpread;
        }
      }
      state = { ...state, edits: trimmed, waterSpread: trimmedSpread };
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export function clearSavedWorld(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function createFreshWorldState(
  seed = Math.floor(Math.random() * 899999 + 100000),
  mode: GameMode = 'survival',
  preset: WorldPreset = 'valley',
): SavedWorldState {
  return {
    version: 4,
    seed,
    preset,
    mode,
    timeOfDay: 0.3,
    playerPos: [5.5, 25, 13.5],
    playerYaw: -0.45,
    playerPitch: -0.15,
    hotbar: [...DEFAULT_HOTBAR],
    selectedSlot: 0,
    inventory: createStarterInventory(),
    health: 20,
    hunger: 20,
    xp: 0,
    blocksPlaced: 0,
    blocksMined: 0,
    edits: {},
  };
}
