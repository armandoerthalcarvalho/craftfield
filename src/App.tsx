import { useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { InventoryModal } from './components/InventoryModal';
import { PauseModal } from './components/PauseModal';
import { TitleOverlay } from './components/TitleOverlay';
import { DEFAULT_HOTBAR } from './game/blocks';
import { CraftfieldEngine, HudSnapshot } from './game/engine';

const INITIAL_HUD: HudSnapshot = {
  screen: 'title',
  mode: 'survival',
  preset: 'valley',
  pointerLocked: false,
  flying: false,
  sneaking: false,
  underwater: false,
  photoMode: false,
  showMinimap: true,
  health: 20,
  maxHealth: 20,
  hunger: 20,
  maxHunger: 20,
  oxygen: 10,
  maxOxygen: 10,
  xp: 0,
  level: 0,
  xpProgress: 0,
  damageFlash: 0,
  coords: [5, 22, 13],
  yaw: -0.45,
  headingLabel: 'NE',
  biome: 'Meadow Valley',
  timeLabel: 'Day',
  timeOfDay: 0.3,
  hotbar: [...DEFAULT_HOTBAR],
  selectedSlot: 1,
  inventory: {},
  targetBlockName: null,
  targetMobName: null,
  targetMobHostile: false,
  targetMobHp: 0,
  targetMobMaxHp: 0,
  targetIsTnt: false,
  miningProgress: 0,
  muted: false,
  blocksPlaced: 0,
  blocksMined: 0,
  seed: 482913,
  toastText: null,
  deathCause: null,
  webglLost: false,
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<CraftfieldEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [blockIcons, setBlockIcons] = useState<Record<number, string>>({});

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const engine = new CraftfieldEngine(mount, (snapshot) => {
      setHud(snapshot);
    });
    engineRef.current = engine;
    setBlockIcons(engine.getBlockIcons());

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#11161c]">
      {/* Isolated WebGL canvas mount — never re-rendered by HUD state changes */}
      <div
        ref={canvasMountRef}
        className="fixed inset-0 w-full h-full"
        aria-label="Craftfield 3D Voxel World"
      />

      {/* Graceful fallback if WebGL context is ever lost */}
      {hud.webglLost && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#11161c] p-6 text-center">
          <div className="mc-gui max-w-sm p-6">
            <h2 className="text-base font-bold text-[#3f3f3f]">Graphics Context Paused</h2>
            <p className="mt-2 text-xs text-[#4f4f4f]">
              Restoring the 3D viewport automatically. Refresh the page if it stays paused.
            </p>
          </div>
        </div>
      )}

      {/* Title Screen */}
      {hud.screen === 'title' && (
        <TitleOverlay
          mode={hud.mode}
          preset={hud.preset}
          muted={hud.muted}
          seed={hud.seed}
          onSelectMode={(m) => engineRef.current?.setMode(m)}
          onStart={() => engineRef.current?.startGame()}
          onGenerateWorld={(preset, customSeed) =>
            engineRef.current?.generateNewWorld(preset, customSeed, true)
          }
          onToggleMute={() => engineRef.current?.setMuted(!hud.muted)}
        />
      )}

      {/* Active Playing HUD */}
      {hud.screen === 'playing' && (
        <GameHud
          hud={hud}
          blockIcons={blockIcons}
          engineRef={engineRef}
          onSelectSlot={(idx) => engineRef.current?.selectHotbarSlot(idx)}
          onOpenInventory={() => engineRef.current?.toggleInventory()}
          onToggleMap={() => engineRef.current?.toggleMinimap()}
          onTeleportHome={() => engineRef.current?.teleportHome()}
          onTogglePhotoMode={() => engineRef.current?.togglePhotoMode()}
          onPause={() => engineRef.current?.pauseGame()}
          onToggleMute={() => engineRef.current?.setMuted(!hud.muted)}
          onLockPointer={() => engineRef.current?.requestPointerLockSafe()}
        />
      )}

      {/* Workbench & Block Catalog */}
      {hud.screen === 'inventory' && (
        <InventoryModal
          hud={hud}
          blockIcons={blockIcons}
          onAssignSlot={(slot, blockId) => engineRef.current?.assignHotbarBlock(slot, blockId)}
          onSelectSlot={(slot) => engineRef.current?.selectHotbarSlot(slot)}
          onCraft={(recipeId) => engineRef.current?.craftRecipe(recipeId)}
          onClose={() => engineRef.current?.resumeGame()}
        />
      )}

      {/* Pause & Game Over Modals */}
      {(hud.screen === 'paused' || hud.screen === 'gameover') && (
        <PauseModal
          hud={hud}
          onResume={() => engineRef.current?.resumeGame()}
          onRespawn={() => engineRef.current?.respawnPlayer()}
          onTeleportHome={() => engineRef.current?.teleportHome()}
          onSelectMode={(m) => engineRef.current?.setMode(m)}
          onSetTime={(preset) => engineRef.current?.setTimePreset(preset)}
          onToggleMute={() => engineRef.current?.setMuted(!hud.muted)}
          onNewWorld={(preset, customSeed) =>
            engineRef.current?.generateNewWorld(preset, customSeed, true)
          }
          onReturnTitle={() => engineRef.current?.returnToTitle()}
        />
      )}
    </div>
  );
}
