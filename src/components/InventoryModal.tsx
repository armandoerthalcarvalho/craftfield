import React, { useState } from 'react';
import { BLOCKS, BlockId, CATALOG_ITEMS, CRAFTING_RECIPES, RecipeCategory } from '../game/blocks';
import { HudSnapshot } from '../game/engine';

interface InventoryModalProps {
  hud: HudSnapshot;
  blockIcons: Record<number, string>;
  onAssignSlot: (slotIndex: number, blockId: BlockId) => void;
  onSelectSlot: (slotIndex: number) => void;
  onCraft: (recipeId: string) => void;
  onClose: () => void;
}

type CategoryFilter = 'all' | 'tools' | 'farming' | 'building' | 'terrain' | 'nature' | 'ores';
type CraftFilter = 'all' | 'ready' | RecipeCategory;

const TAB_LABELS: { id: CategoryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'tools', label: 'Gear' },
  { id: 'farming', label: 'Farm & Food' },
  { id: 'building', label: 'Blocks' },
  { id: 'terrain', label: 'Terrain' },
  { id: 'nature', label: 'Nature' },
  { id: 'ores', label: 'Ores & Loot' },
];

const CRAFT_TABS: { id: CraftFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'ready', label: 'Ready' },
  { id: 'tools', label: 'Gear' },
  { id: 'food', label: 'Food' },
  { id: 'building', label: 'Build' },
  { id: 'utility', label: 'Utility' },
];

export const InventoryModal: React.FC<InventoryModalProps> = ({
  hud,
  blockIcons,
  onAssignSlot,
  onSelectSlot,
  onCraft,
  onClose,
}) => {
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [craftTab, setCraftTab] = useState<CraftFilter>('all');

  const filteredItems = CATALOG_ITEMS.filter(
    (b) => category === 'all' || b.category === category,
  );

  const canCraft = (recipeId: string) => {
    if (hud.mode === 'creative') return true;
    const recipe = CRAFTING_RECIPES.find((r) => r.id === recipeId);
    if (!recipe) return false;
    return recipe.ingredients.every((ing) => (hud.inventory[ing.block] ?? 0) >= ing.count);
  };

  const filteredRecipes = CRAFTING_RECIPES.filter((r) => {
    if (craftTab === 'all') return true;
    if (craftTab === 'ready') return canCraft(r.id);
    return r.category === craftTab;
  });

  const readyCount = CRAFTING_RECIPES.filter((r) => canCraft(r.id)).length;

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center p-3 sm:p-4 bg-black/65 select-none">
      {/* Classic Minecraft Light-Stone #c6c6c6 Workbench GUI */}
      <div className="mc-gui w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden p-3 sm:p-4 gap-3">
        {/* Top Title Bar */}
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-[#3f3f3f]">
              {hud.mode === 'creative' ? 'Creative Inventory & Crafting' : 'Inventory & Crafting Bench'}
            </h2>
            <p className="text-[10px] text-[#555555] mt-0.5">
              Click an owned item to equip in Hotbar Slot {hud.selectedSlot + 1} · {CRAFTING_RECIPES.length} Recipes ({readyCount} Ready) · Press E to close
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="mc-btn px-3 py-1 text-xs font-bold cursor-pointer"
          >
            Done
          </button>
        </div>

        {/* Category Tabs */}
        <div className="flex items-center gap-1 flex-wrap">
          {TAB_LABELS.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`px-2.5 py-1 text-[10px] font-bold cursor-pointer ${
                  active ? 'mc-btn-green' : 'mc-btn'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Main 2-Column Content */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* Left: Classic Recessed #8b8b8b Item Grid */}
          <div className="lg:col-span-7 flex flex-col gap-1.5 min-h-0">
            <div className="text-[11px] font-bold text-[#3f3f3f]">
              {hud.mode === 'creative' ? 'Item Catalog' : 'Backpack (Craft or Gather to Unlock)'}
            </div>
            <div className="flex-1 overflow-y-auto pr-1">
              <div className="grid grid-cols-4 sm:grid-cols-5 gap-1">
                {filteredItems.map((item) => {
                  const count = hud.inventory[item.id] ?? 0;
                  const isActive = hud.hotbar[hud.selectedSlot] === item.id;
                  const lockedSurvival = hud.mode === 'survival' && count <= 0;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={lockedSurvival}
                      onClick={() => onAssignSlot(hud.selectedSlot, item.id)}
                      title={
                        lockedSurvival
                          ? `${item.name} — craft or gather first`
                          : item.attackDamage
                            ? `${item.name} (${item.attackDamage} DMG)`
                            : item.name
                      }
                      className={`relative flex flex-col items-center justify-center p-1.5 gap-0.5 ${
                        isActive ? 'mc-slot-active' : 'mc-slot'
                      } ${lockedSurvival ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
                    >
                      <img
                        src={blockIcons[item.id]}
                        alt={item.name}
                        className="w-9 h-9 pixelated"
                      />
                      <span className="text-[9px] text-white mc-shadow-sm truncate w-full text-center leading-tight">
                        {item.name}
                      </span>
                      {hud.mode === 'survival' && (!item.isTool || count !== 1) && (
                        <span className="absolute top-0.5 right-1 text-[10px] font-bold text-white mc-shadow-sm font-mono-nums">
                          {count}
                        </span>
                      )}
                      {item.foodValue && (
                        <span className="absolute top-0.5 left-1 text-[9px] font-bold text-[#ffdf7a] mc-shadow-sm">
                          +{item.foodValue}F
                        </span>
                      )}
                      {!item.foodValue && item.attackDamage && item.attackDamage >= 3 && (
                        <span className="absolute top-0.5 left-1 text-[9px] font-bold text-[#ffb0b0] mc-shadow-sm">
                          {item.attackDamage}D
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right: Classic Crafting Bench with Category Tabs */}
          <div className="lg:col-span-5 flex flex-col gap-1.5 min-h-0">
            <div className="flex items-center justify-between text-[11px] font-bold text-[#3f3f3f]">
              <span>Crafting ({filteredRecipes.length})</span>
              <span className="font-mono-nums text-[#2c6e18]">Lv {hud.level}</span>
            </div>

            <div className="flex items-center gap-1 flex-wrap">
              {CRAFT_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setCraftTab(t.id)}
                  className={`px-2 py-0.5 text-[9px] font-bold cursor-pointer ${
                    craftTab === t.id ? 'mc-btn-green' : 'mc-btn'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto flex flex-col gap-1.5 pr-1">
              {filteredRecipes.length === 0 && (
                <div className="mc-slot p-3 text-center text-[10px] text-[#e5e5e5]">
                  No recipes ready yet — gather wood, stone, ore, or mob drops!
                </div>
              )}
              {filteredRecipes.map((recipe) => {
                const craftable = canCraft(recipe.id);
                return (
                  <div
                    key={recipe.id}
                    className="mc-slot flex items-center justify-between gap-2 p-1.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <img
                        src={blockIcons[recipe.output]}
                        alt={recipe.name}
                        className="w-8 h-8 pixelated shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-white mc-shadow-sm truncate">
                          {recipe.name} ×{recipe.outputCount}
                        </div>
                        <div className="text-[9px] text-[#e5e5e5] truncate">
                          {recipe.ingredients
                            .map((i) => {
                              const have = hud.inventory[i.block] ?? 0;
                              return hud.mode === 'survival'
                                ? `${i.count} ${BLOCKS[i.block].name} (${have})`
                                : `${i.count} ${BLOCKS[i.block].name}`;
                            })
                            .join(' + ')}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={!craftable}
                      onClick={() => onCraft(recipe.id)}
                      className={`px-2.5 py-1 text-[10px] font-bold shrink-0 ${
                        craftable ? 'mc-btn-green cursor-pointer' : 'mc-btn opacity-65'
                      }`}
                    >
                      Craft
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom Classic 9-Slot Hotbar Row */}
        <div className="pt-2 border-t-2 border-[#7b7b7b] flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1">
            {hud.hotbar.map((itemId, idx) => {
              const count = hud.inventory[itemId] ?? 0;
              const def = BLOCKS[itemId];
              const empty = hud.mode === 'survival' && count <= 0;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onSelectSlot(idx)}
                  className={`relative w-10 h-10 flex items-center justify-center cursor-pointer ${
                    idx === hud.selectedSlot ? 'mc-slot-active' : 'mc-slot'
                  } ${empty ? 'opacity-45' : ''}`}
                >
                  <img
                    src={blockIcons[itemId]}
                    alt={def?.name}
                    className="w-7 h-7 pixelated"
                  />
                  {hud.mode === 'survival' && (!def?.isTool || count === 0) && (
                    <span className="absolute bottom-0 right-1 text-[9px] font-bold text-white mc-shadow-sm font-mono-nums">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <span className="text-[10px] text-[#3f3f3f]">
            Select slot 1–9, then click any owned item above
          </span>
        </div>
      </div>
    </div>
  );
};
