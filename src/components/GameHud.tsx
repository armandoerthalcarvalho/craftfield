import React, { useEffect, useRef } from 'react';
import { BLOCKS, BlockId } from '../game/blocks';
import { CraftfieldEngine, HudSnapshot } from '../game/engine';

interface GameHudProps {
  hud: HudSnapshot;
  blockIcons: Record<number, string>;
  engineRef: React.RefObject<CraftfieldEngine | null>;
  onSelectSlot: (idx: number) => void;
  onOpenInventory: () => void;
  onToggleMap: () => void;
  onTeleportHome: () => void;
  onTogglePhotoMode: () => void;
  onPause: () => void;
  onToggleMute: () => void;
  onLockPointer: () => void;
}

/** Crisp 9×9 pixel Minecraft Heart supporting full / half / empty states */
const PixelHeart: React.FC<{ state: 'full' | 'half' | 'empty' }> = ({ state }) => (
  <svg width="16" height="16" viewBox="0 0 9 9" className="pixelated" aria-hidden="true">
    {/* Black pixel border */}
    <path
      d="M1 1h2v1h1v1h1V2h1V1h2v1h1v3H8v1H7v1H6v1H5v1H4V8H3V7H2V6H1V5H0V2h1V1z"
      fill="#181818"
    />
    {/* Empty background interior */}
    <path d="M1 2h2v1h1v1h1V3h1V2h2v3H7v1H6v1H5v1H4V7H3V6H2V5H1V2z" fill="#3a1c1c" />
    {/* Left half fill */}
    {(state === 'full' || state === 'half') && (
      <>
        <path d="M1 2h2v1h1v4H3V6H2V5H1V2z" fill="#e62b2b" />
        <rect x="4" y="4" width="1" height="4" fill="#d41f1f" />
        <rect x="2" y="2" width="1" height="1" fill="#ff9e9e" />
      </>
    )}
    {/* Right half fill */}
    {state === 'full' && (
      <path d="M5 3h1V2h2v3H7v1H6v1H5V3z" fill="#cc1f1f" />
    )}
  </svg>
);

/** Crisp 9×9 pixel Minecraft Hunger Drumstick supporting full / half / empty states */
const PixelDrumstick: React.FC<{ state: 'full' | 'half' | 'empty'; low: boolean }> = ({
  state,
  low,
}) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 9 9"
    className={`pixelated ${low ? 'mc-hunger-low' : ''}`}
    aria-hidden="true"
  >
    {/* Dark outline */}
    <path
      d="M3 0h4v1h1v1h1v3H8v1H7v1H5v1H3v1H1V8H0V6h1V5h1V4h1V2H2V1h1V0z"
      fill="#1b1410"
    />
    {/* Empty cavity */}
    <path d="M3 1h4v1h1v3H7v1H5v1H3V5H2V4h1V1z" fill="#382920" />
    {/* Bone handle */}
    <rect x="1" y="6" width="2" height="2" fill={state === 'empty' ? '#594b42' : '#f2ead8'} />
    <rect x="2" y="5" width="1" height="1" fill={state === 'empty' ? '#4a3d35' : '#d6cab0'} />
    {/* Half meat */}
    {(state === 'full' || state === 'half') && (
      <>
        <path d="M3 2h2v4H3V2z" fill="#b86532" />
        <rect x="4" y="2" width="1" height="1" fill="#e39d62" />
      </>
    )}
    {/* Full meat */}
    {state === 'full' && (
      <>
        <path d="M5 1h2v1h1v3H7v1H5V1z" fill="#9c4e22" />
        <rect x="5" y="2" width="2" height="2" fill="#c7723a" />
        <rect x="5" y="1" width="1" height="1" fill="#e8a86b" />
      </>
    )}
  </svg>
);

/** Crisp 9×9 pixel Air Bubble for swimming underwater */
const PixelBubble: React.FC<{ filled: boolean }> = ({ filled }) => (
  <svg width="14" height="14" viewBox="0 0 9 9" className="pixelated" aria-hidden="true">
    <path d="M2 1h5v1h1v5H7v1H2V7H1V2h1V1z" fill={filled ? '#1a4f7a' : '#1b242c'} />
    {filled && (
      <>
        <rect x="2" y="2" width="5" height="5" fill="#4cb5f5" />
        <rect x="3" y="3" width="2" height="2" fill="#d9f4ff" />
      </>
    )}
  </svg>
);

export const GameHud: React.FC<GameHudProps> = ({
  hud,
  blockIcons,
  engineRef,
  onSelectSlot,
  onOpenInventory,
  onToggleMap,
  onTogglePhotoMode,
  onPause,
  onLockPointer,
}) => {
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeItem = BLOCKS[hud.hotbar[hud.selectedSlot]];

  useEffect(() => {
    if (!hud.showMinimap || hud.photoMode) return;
    const canvas = minimapCanvasRef.current;
    if (canvas && engineRef.current) {
      engineRef.current.renderMinimap(canvas);
    }
  }, [
    hud.coords[0],
    hud.coords[2],
    hud.yaw,
    hud.showMinimap,
    hud.photoMode,
    hud.blocksPlaced,
    hud.blocksMined,
    engineRef,
  ]);

  if (hud.photoMode) {
    return (
      <div className="fixed bottom-4 right-4 z-10 pointer-events-auto">
        <button
          type="button"
          onClick={onTogglePhotoMode}
          className="mc-btn px-3 py-1.5 text-[11px] font-bold cursor-pointer"
        >
          Press P for HUD
        </button>
      </div>
    );
  }

  // Contextual hint under crosshair for hostile mobs, blocks, farming, Bone Meal, Bow, eating, and safe TNT
  let targetLine: string | null = null;
  if (hud.targetMobName) {
    targetLine = hud.targetMobHostile
      ? `${hud.targetMobName} [HOSTILE] (${hud.targetMobHp}/${hud.targetMobMaxHp} HP) · Left-Click Strike`
      : `${hud.targetMobName} (${hud.targetMobHp}/${hud.targetMobMaxHp} HP) · Left-Click Hit`;
  } else if (hud.targetBlockName) {
    if (hud.targetIsTnt) {
      targetLine = 'TNT · Right-Click or X to Ignite (F Safe)';
    } else if (hud.targetBlockName === 'Crafting Table' || hud.targetBlockName === 'Stone Furnace') {
      targetLine = `${hud.targetBlockName} · Right-Click to Open`;
    } else if (
      activeItem?.id === BlockId.BoneMeal &&
      (hud.targetBlockName === 'Wheat Sprouts' ||
        hud.targetBlockName === 'Growing Wheat' ||
        hud.targetBlockName === 'Oak Sapling')
    ) {
      targetLine = `${hud.targetBlockName} · Right-Click / F to Grow`;
    } else if (hud.targetBlockName === 'Ripe Wheat') {
      targetLine = 'Ripe Wheat · Break to Harvest';
    } else if (
      (hud.targetBlockName === 'Grass Block' || hud.targetBlockName === 'Dirt') &&
      activeItem?.toolKind === 'hoe'
    ) {
      targetLine = `${hud.targetBlockName} · Right-Click to Till`;
    } else if (
      (hud.targetBlockName === 'Farmland' ||
        hud.targetBlockName === 'Grass Block' ||
        hud.targetBlockName === 'Dirt') &&
      (activeItem?.id === BlockId.WheatSeeds || activeItem?.id === BlockId.OakSapling)
    ) {
      targetLine = `${hud.targetBlockName} · Right-Click to Plant`;
    } else {
      targetLine = hud.targetBlockName;
    }
  } else if (activeItem?.foodValue && hud.hunger < hud.maxHunger) {
    targetLine = `${activeItem.name} (+${activeItem.foodValue} Food) · Right-Click / F to Eat`;
  } else if (activeItem?.toolKind === 'bow') {
    const arrows = hud.mode === 'creative' ? '∞' : String(hud.inventory[BlockId.Arrow] ?? 0);
    targetLine = `Hunting Bow (${arrows} Arrows) · Right-Click / F to Shoot`;
  }

  const lowHunger = hud.mode === 'survival' && hud.hunger <= 4;
  const starving = hud.mode === 'survival' && hud.hunger === 0;

  return (
    <div className="fixed inset-0 z-10 pointer-events-none select-none">
      {/* Underwater blue tint */}
      {hud.underwater && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{ backgroundColor: 'rgba(18, 72, 128, 0.36)' }}
        />
      )}

      {/* Survival damage flash vignette */}
      {hud.damageFlash > 0.01 && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            opacity: hud.damageFlash,
            boxShadow: 'inset 0 0 110px 36px rgba(205, 34, 34, 0.72)',
          }}
        />
      )}

      {/* Top Perimeter: Classic F3-style shadow text on left, clean pixel Minimap on right (zero web toolbar!) */}
      <div className="flex items-start justify-between px-3.5 pt-3">
        <div className="flex flex-col gap-0.5 text-[11px] leading-tight text-white mc-shadow-sm">
          <div className="font-mono-nums">
            XYZ: {hud.coords[0]} / {hud.coords[1]} / {hud.coords[2]} ({hud.headingLabel})
          </div>
          <div className="text-[#e2e2e2]">
            {hud.biome} · {hud.timeLabel}
            {hud.flying ? ' · Flying' : ''}
            {hud.sneaking ? ' · Sneak' : ''}
          </div>
        </div>

        {hud.showMinimap && (
          <div className="bg-[#141414]/80 border-2 border-black p-1 shadow-[inset_1px_1px_0_rgba(255,255,255,0.2)]">
            <div className="relative border border-[#3a3a3a]">
              <canvas
                ref={minimapCanvasRef}
                width={98}
                height={98}
                className="block pixelated"
              />
              <span className="absolute top-0.5 left-1/2 -translate-x-1/2 text-[9px] font-bold text-white mc-shadow-sm">
                N
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Gentle pointer-lock bar when mouse is unlocked */}
      {!hud.pointerLocked && (
        <div className="fixed top-12 left-1/2 -translate-x-1/2 pointer-events-auto">
          <button
            type="button"
            onClick={onLockPointer}
            className="mc-btn px-3 py-1 text-[11px] font-bold whitespace-nowrap cursor-pointer"
          >
            Click to Lock Mouse · Esc Menu
          </button>
        </div>
      )}

      {/* Iconic Classic Minecraft Center Crosshair */}
      <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center">
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <path
            d="M9 2h2v7h7v2h-7v7H9v-7H2V9h7V2z"
            fill={
              hud.targetMobHostile
                ? '#ff3b3b'
                : hud.targetMobName
                  ? '#ff9d6b'
                  : 'rgba(255,255,255,0.92)'
            }
            stroke="#000000"
            strokeWidth="1.2"
          />
        </svg>

        {hud.miningProgress > 0.02 && (
          <div className="mt-2 w-16 h-2 bg-black border border-[#555555] p-[1px]">
            <div
              className="h-full bg-[#80ff20]"
              style={{ width: `${Math.min(100, Math.round(hud.miningProgress * 100))}%` }}
            />
          </div>
        )}

        {targetLine && (
          <div
            className={`mt-2 text-[11px] mc-shadow whitespace-nowrap ${
              hud.targetMobHostile ? 'text-[#ff7373] font-bold' : 'text-white'
            }`}
          >
            {targetLine}
          </div>
        )}
      </div>

      {/* Classic Minecraft Bottom HUD Stack: Hearts + Drumsticks + XP Bar + 9-Slot Hotbar */}
      <div className="fixed bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center">
        {hud.toastText && (
          <div className="mb-1 text-xs font-bold text-[#ffff55] mc-shadow whitespace-nowrap">
            {hud.toastText}
          </div>
        )}

        {/* Held Item Label */}
        <div className="mb-1.5 text-xs text-white mc-shadow whitespace-nowrap">
          {activeItem?.name ?? ''}
        </div>

        {/* Exact width matched to the 9-slot hotbar */}
        <div className="w-[378px] sm:w-[414px] max-w-[96vw] flex flex-col gap-1">
          {hud.mode === 'survival' && (
            <>
              {/* Starving warning or Air Bubbles above Drumsticks */}
              {starving && (
                <div className="flex justify-end pr-0.5">
                  <span className="text-[10px] font-bold text-[#ff5555] mc-shadow-sm animate-pulse">
                    STARVING — EAT FOOD!
                  </span>
                </div>
              )}
              {(hud.underwater || hud.oxygen < hud.maxOxygen) && (
                <div className="flex justify-end gap-[2px] pr-0.5">
                  {Array.from({ length: hud.maxOxygen }).map((_, i) => (
                    <PixelBubble key={i} filled={i < hud.oxygen} />
                  ))}
                </div>
              )}

              {/* 10 Pixel Hearts (Left) + 10 Pixel Hunger Drumsticks (Right) */}
              <div className="flex items-center justify-between px-0.5">
                <div
                  className="flex items-center gap-[1px]"
                  aria-label={`Health ${hud.health} of ${hud.maxHealth}`}
                >
                  {Array.from({ length: 10 }).map((_, idx) => {
                    const hpForHeart = hud.health - idx * 2;
                    const state = hpForHeart >= 2 ? 'full' : hpForHeart === 1 ? 'half' : 'empty';
                    return <PixelHeart key={idx} state={state} />;
                  })}
                </div>

                <div
                  className="flex items-center gap-[1px]"
                  aria-label={`Hunger ${hud.hunger} of ${hud.maxHunger}`}
                >
                  {Array.from({ length: 10 }).map((_, idx) => {
                    // Fill drumsticks right-to-left like classic Minecraft
                    const revIdx = 9 - idx;
                    const foodForSlot = hud.hunger - revIdx * 2;
                    const state =
                      foodForSlot >= 2 ? 'full' : foodForSlot === 1 ? 'half' : 'empty';
                    return <PixelDrumstick key={idx} state={state} low={lowHunger} />;
                  })}
                </div>
              </div>
            </>
          )}

          {/* Classic Minecraft Segmented XP Bar with centered green Level number */}
          <div className="relative h-2.5 flex items-center mt-0.5">
            <div className="w-full h-[7px] bg-[#141414] border border-black relative overflow-hidden">
              <div
                className="h-full bg-[#80ff20]"
                style={{
                  width: `${Math.round(hud.xpProgress * 100)}%`,
                  boxShadow: 'inset 0 -2px 0 #3f9910',
                }}
              />
              {/* Classic XP bar tick notches */}
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  backgroundImage:
                    'repeating-linear-gradient(90deg, transparent 0px, transparent 21px, rgba(0,0,0,0.45) 21px, rgba(0,0,0,0.45) 22px)',
                }}
              />
            </div>
            {hud.level > 0 && (
              <span className="absolute left-1/2 -top-2.5 -translate-x-1/2 text-xs font-bold text-[#80ff20] mc-shadow font-mono-nums">
                {hud.level}
              </span>
            )}
          </div>

          {/* 9-Slot Classic Minecraft Hotbar */}
          <div className="pointer-events-auto mc-hotbar p-[3px] grid grid-cols-9 gap-[3px]">
            {hud.hotbar.map((itemId, idx) => {
              const isSelected = idx === hud.selectedSlot;
              const def = BLOCKS[itemId];
              const count = hud.inventory[itemId] ?? 0;
              const isEmptySurvival = hud.mode === 'survival' && count <= 0;
              const icon = blockIcons[itemId];
              const label = def?.name ?? 'Item';

              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onSelectSlot(idx)}
                  title={`${idx + 1}: ${label}`}
                  className={`relative aspect-square flex items-center justify-center cursor-pointer ${
                    isSelected ? 'mc-hotbar-selected' : 'mc-hotbar-slot hover:brightness-115'
                  } ${isEmptySurvival ? 'opacity-40' : ''}`}
                >
                  {icon ? (
                    <img
                      src={icon}
                      alt={label}
                      className="w-7 h-7 sm:w-8 sm:h-8 pixelated pointer-events-none"
                    />
                  ) : (
                    <div
                      className="w-5 h-5"
                      style={{ backgroundColor: def?.particleColor ?? '#888' }}
                    />
                  )}
                  {hud.mode === 'survival' && (!def?.isTool || count === 0) && (
                    <span className="absolute bottom-0 right-1 text-[10px] font-bold text-white mc-shadow-sm font-mono-nums leading-none">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Quiet bottom-right clickable keybind hints (zero toolbar bloat) */}
      <div className="fixed bottom-3 right-3.5 pointer-events-auto hidden md:flex items-center gap-3 text-[10px] text-white/85 mc-shadow-sm">
        <button type="button" onClick={onOpenInventory} className="hover:text-[#ffff55] cursor-pointer">
          [E] Craft
        </button>
        <button type="button" onClick={onToggleMap} className="hover:text-[#ffff55] cursor-pointer">
          [Tab] Map
        </button>
        <button type="button" onClick={onPause} className="hover:text-[#ffff55] cursor-pointer">
          [Esc] Menu
        </button>
      </div>
    </div>
  );
};
