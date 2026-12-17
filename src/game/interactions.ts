import { BlockDefinition, BlockId } from './blocks';

export type SecondaryActionKind =
  | 'workbench'
  | 'eat'
  | 'bow'
  | 'greet'
  | 'bone_meal'
  | 'tnt'
  | 'hoe'
  | 'plant_seeds'
  | 'place_block';

export function resolveSecondaryActionKind(params: {
  targetBlock: BlockId | null;
  heldDef: BlockDefinition | undefined;
  sneaking: boolean;
  allowTntIgnite: boolean;
}): SecondaryActionKind {
  const { targetBlock, heldDef, sneaking, allowTntIgnite } = params;

  if (
    (targetBlock === BlockId.CraftingTable || targetBlock === BlockId.Furnace) &&
    !sneaking
  ) {
    return 'workbench';
  }
  if (heldDef?.foodValue) {
    return 'eat';
  }
  if (heldDef?.toolKind === 'bow') {
    return 'bow';
  }
  if (targetBlock === null) {
    return 'greet';
  }
  if (heldDef?.id === BlockId.BoneMeal) {
    return 'bone_meal';
  }
  if (
    targetBlock === BlockId.TNT &&
    !sneaking &&
    (allowTntIgnite || !heldDef?.placeable)
  ) {
    return 'tnt';
  }
  if (heldDef?.toolKind === 'hoe') {
    return 'hoe';
  }
  if (heldDef?.plantsBlock) {
    return 'plant_seeds';
  }
  return 'place_block';
}

export function canEatFood(params: {
  mode: 'survival' | 'creative';
  hunger: number;
  maxHunger: number;
  health: number;
  maxHealth: number;
  healValue?: number;
}): boolean {
  if (params.mode !== 'survival') return true;
  if (params.hunger < params.maxHunger) return true;
  return (params.healValue ?? 2) > 0 && params.health < params.maxHealth;
}

export function canPlaceBlockInCell(
  existing: BlockId,
  def: BlockDefinition,
): { ok: true } | { ok: false; reason: 'occupied' | 'underwater' } {
  if (
    existing !== BlockId.Air &&
    existing !== BlockId.Water &&
    existing !== BlockId.TallGrass
  ) {
    return { ok: false, reason: 'occupied' };
  }
  if (existing === BlockId.Water && def.crossPlant) {
    return { ok: false, reason: 'underwater' };
  }
  return { ok: true };
}

export function overlapsPlayerBox(
  bx: number,
  by: number,
  bz: number,
  px: number,
  py: number,
  pz: number,
  radius: number,
  height: number,
): boolean {
  return (
    bx + 1 > px - radius &&
    bx < px + radius &&
    by + 1 > py + 0.02 &&
    by < py + height &&
    bz + 1 > pz - radius &&
    bz < pz + radius
  );
}

export function shouldTriggerFreeCursorTap(params: {
  pointerLocked: boolean;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  movedPx: number;
  nowMs: number;
  lockAcquiredAtMs: number;
}): boolean {
  if (params.pointerLocked) return false;
  const dist = Math.hypot(params.endX - params.startX, params.endY - params.startY);
  const justLocked = params.nowMs - params.lockAcquiredAtMs < 120;
  return dist < 5 && params.movedPx < 6 && !justLocked;
}
