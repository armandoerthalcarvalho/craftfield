import { BlockId, DEFAULT_HOTBAR, WorldPreset } from './blocks';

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
}

const STORAGE_KEY = 'craftfield_world_v4';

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
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedWorldState;
    if (!parsed || parsed.version !== 4 || typeof parsed.seed !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveWorldState(state: SavedWorldState): void {
  try {
    const keys = Object.keys(state.edits);
    if (keys.length > 25000) {
      const trimmed: Record<string, number> = {};
      for (const k of keys.slice(keys.length - 25000)) {
        trimmed[k] = state.edits[k];
      }
      state = { ...state, edits: trimmed };
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors
  }
}

export function clearSavedWorld(): void {
  try {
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
