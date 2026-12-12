import React, { useState } from 'react';
import { WORLD_PRESETS, WorldPreset } from '../game/blocks';
import { HudSnapshot } from '../game/engine';
import { GameMode } from '../game/storage';

interface PauseModalProps {
  hud: HudSnapshot;
  onResume: () => void;
  onRespawn: () => void;
  onTeleportHome: () => void;
  onSelectMode: (mode: GameMode) => void;
  onSetTime: (preset: 'dawn' | 'noon' | 'sunset' | 'night') => void;
  onToggleMute: () => void;
  onNewWorld: (preset: WorldPreset, customSeed?: number) => void;
  onReturnTitle: () => void;
}

export const PauseModal: React.FC<PauseModalProps> = ({
  hud,
  onResume,
  onRespawn,
  onTeleportHome,
  onSelectMode,
  onSetTime,
  onToggleMute,
  onNewWorld,
  onReturnTitle,
}) => {
  const isGameOver = hud.screen === 'gameover';
  const [showNewWorld, setShowNewWorld] = useState(false);
  const [nextPreset, setNextPreset] = useState<WorldPreset>(hud.preset);

  return (
    <div
      className={`fixed inset-0 z-30 flex items-center justify-center p-4 select-none ${
        isGameOver ? 'bg-[#4f0c0c]/75' : 'bg-black/62'
      }`}
    >
      <div className="w-full max-w-[380px] flex flex-col items-center gap-3">
        {/* Authentic Minecraft Screen Header */}
        <h2
          className={`text-2xl font-bold mc-shadow tracking-wide ${
            isGameOver ? 'text-[#ff5555]' : 'text-white'
          }`}
        >
          {isGameOver ? 'You Died!' : 'Game Menu'}
        </h2>

        {isGameOver && hud.deathCause && (
          <p className="text-xs font-bold text-[#ffcccc] mc-shadow-sm -mt-1">
            {hud.deathCause}
          </p>
        )}

        <p className="text-[11px] text-[#e0e0e0] mc-shadow-sm font-mono-nums -mt-1 mb-1">
          Seed {hud.seed} · Mined {hud.blocksMined} · Placed {hud.blocksPlaced} · Lv {hud.level}
        </p>

        {/* Primary Action */}
        <button
          type="button"
          onClick={isGameOver ? onRespawn : onResume}
          className="mc-btn-green w-full py-2.5 px-4 text-sm font-bold cursor-pointer"
        >
          {isGameOver ? 'Respawn' : 'Back to Game'}
        </button>

        {!isGameOver && !showNewWorld && (
          <>
            <div className="grid grid-cols-2 gap-2.5 w-full">
              <button
                type="button"
                onClick={() => onSelectMode(hud.mode === 'survival' ? 'creative' : 'survival')}
                className="mc-btn py-2.5 px-3 text-xs font-bold cursor-pointer"
              >
                Mode: {hud.mode === 'survival' ? 'Survival' : 'Creative'}
              </button>
              <button
                type="button"
                onClick={onToggleMute}
                className="mc-btn py-2.5 px-3 text-xs font-bold cursor-pointer"
              >
                Sound: {hud.muted ? 'OFF' : 'ON'}
              </button>
            </div>

            {/* Sky Time Presets */}
            <div className="grid grid-cols-4 gap-1.5 w-full">
              {(['dawn', 'noon', 'sunset', 'night'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onSetTime(preset)}
                  className="mc-btn py-2 px-1 text-[10px] font-bold capitalize cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2.5 w-full">
              <button
                type="button"
                onClick={() => {
                  onTeleportHome();
                  onResume();
                }}
                className="mc-btn py-2.5 px-3 text-xs font-bold cursor-pointer"
              >
                Teleport Home
              </button>
              <button
                type="button"
                onClick={() => setShowNewWorld(true)}
                className="mc-btn py-2.5 px-3 text-xs font-bold cursor-pointer"
              >
                New World...
              </button>
            </div>
          </>
        )}

        {!isGameOver && showNewWorld && (
          <div className="mc-gui w-full p-3 flex flex-col gap-2">
            <div className="text-xs font-bold text-[#3f3f3f] text-center">
              Select Terrain Preset
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {WORLD_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setNextPreset(p.id)}
                  className={`py-2 px-2 text-[11px] font-bold text-left cursor-pointer ${
                    nextPreset === p.id ? 'mc-slot-active text-[#111]' : 'mc-slot text-white mc-shadow-sm'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => onNewWorld(nextPreset)}
                className="mc-btn-green py-2 text-xs font-bold cursor-pointer"
              >
                Generate
              </button>
              <button
                type="button"
                onClick={() => setShowNewWorld(false)}
                className="mc-btn py-2 text-xs font-bold cursor-pointer"
              >
                Back
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={onReturnTitle}
          className="mc-btn w-full py-2.5 px-4 text-xs font-bold cursor-pointer mt-1"
        >
          Save and Quit to Title
        </button>

        {!isGameOver && (
          <div className="mt-2 text-[10px] text-[#cccccc] mc-shadow-sm text-center leading-relaxed">
            WASD Move · Shift Sprint · C Sneak · Space Jump
            <br />
            Left Mine/Attack · Right/F Eat/Shoot/Plant/Place · Right/X Ignite TNT (F Safe) · E Craft
          </div>
        )}
      </div>
    </div>
  );
};
