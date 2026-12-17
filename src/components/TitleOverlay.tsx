import React, { useMemo, useState } from 'react';
import { WORLD_PRESETS, WorldPreset } from '../game/blocks';
import { GameMode, getSplashNote, normalizeWorldSeed } from '../game/storage';

interface TitleOverlayProps {
  mode: GameMode;
  preset: WorldPreset;
  muted: boolean;
  seed: number;
  onSelectMode: (mode: GameMode) => void;
  onStart: () => void;
  onGenerateWorld: (preset: WorldPreset, customSeed?: number) => void;
  onToggleMute: () => void;
}

const SPLASH_NOTES = [
  'Farm wheat & bake bread!',
  'Mine blocks & collect drops!',
  'Watch out for hungry bellies!',
  'Craft an Iron Sword!',
  'Plant oak saplings!',
];

export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  mode,
  preset,
  muted,
  seed,
  onSelectMode,
  onStart,
  onGenerateWorld,
  onToggleMute,
}) => {
  const [showWorldOpts, setShowWorldOpts] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<WorldPreset>(preset);
  const [seedInput, setSeedInput] = useState(String(seed));

  const splashText = useMemo(
    () => getSplashNote(seed, SPLASH_NOTES),
    [seed],
  );

  const handleCreateCustom = () => {
    const parsed = normalizeWorldSeed(seedInput);
    onGenerateWorld(selectedPreset, parsed ?? undefined);
  };

  return (
    <div className="fixed inset-0 z-20 flex flex-col justify-between pointer-events-none select-none">
      {/* Subtle top & bottom sky contrast scrims keeping sunlit cottage & farm clear */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'linear-gradient(180deg, rgba(10, 14, 18, 0.45) 0%, rgba(10, 14, 18, 0.08) 42%, rgba(10, 14, 18, 0.58) 100%)',
        }}
      />

      {/* Top Spacer */}
      <div className="relative z-10 h-4" />

      {/* Center Classic Minecraft Logo + Stacked Wide Stone-Slab Buttons */}
      <div className="relative z-10 flex flex-col items-center text-center px-4">
        <div className="relative inline-block mb-6">
          {/* Blocky Carved Stone Wordmark SVG */}
          <svg
            viewBox="0 0 600 108"
            className="w-[min(560px,90vw)] h-auto drop-shadow-[0_6px_0_rgba(0,0,0,0.65)]"
            role="img"
            aria-label="CRAFTFIELD"
          >
            <defs>
              <linearGradient id="mcBlockFace" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#d9d9d9" />
                <stop offset="52%" stopColor="#a6a6a6" />
                <stop offset="100%" stopColor="#7a7a7a" />
              </linearGradient>
            </defs>
            {/* Extruded 3D dark stone back-depth */}
            <text
              x="300"
              y="76"
              textAnchor="middle"
              fill="#262626"
              fontFamily="Silkscreen, monospace"
              fontWeight="700"
              fontSize="62"
              letterSpacing="2"
            >
              CRAFTFIELD
            </text>
            <text
              x="300"
              y="72"
              textAnchor="middle"
              fill="#3d3d3d"
              fontFamily="Silkscreen, monospace"
              fontWeight="700"
              fontSize="62"
              letterSpacing="2"
            >
              CRAFTFIELD
            </text>
            {/* Front beveled stone letters */}
            <text
              x="300"
              y="66"
              textAnchor="middle"
              fill="url(#mcBlockFace)"
              stroke="#141414"
              strokeWidth="4"
              paintOrder="stroke"
              fontFamily="Silkscreen, monospace"
              fontWeight="700"
              fontSize="62"
              letterSpacing="2"
            >
              CRAFTFIELD
            </text>
            {/* Crisp grass turf accent stripe */}
            <rect x="115" y="84" width="370" height="8" fill="#5da63e" stroke="#141414" strokeWidth="2.5" />
            <rect x="117" y="86" width="366" height="2" fill="#8ce063" />
          </svg>

          {/* Iconic tilted bouncing golden yellow splash text */}
          <span className="mc-splash hidden sm:block absolute -right-2 -bottom-2 text-xs sm:text-sm font-bold text-[#ffff55] mc-shadow whitespace-nowrap">
            {splashText}
          </span>
        </div>

        {/* Classic Minecraft Menu Stack OR Light-Stone World Generator */}
        {!showWorldOpts ? (
          <div className="pointer-events-auto flex flex-col gap-2.5 w-full max-w-[360px]">
            <button
              type="button"
              onClick={onStart}
              className="mc-btn-green w-full py-3 px-4 text-sm font-bold tracking-wide cursor-pointer"
            >
              Play World
            </button>

            <button
              type="button"
              onClick={() => onSelectMode(mode === 'survival' ? 'creative' : 'survival')}
              className="mc-btn w-full py-2.5 px-4 text-xs sm:text-sm font-bold cursor-pointer"
            >
              Game Mode: {mode === 'survival' ? 'Survival' : 'Creative'}
            </button>

            <div className="grid grid-cols-2 gap-2.5 mt-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedPreset(preset);
                  setSeedInput(String(seed));
                  setShowWorldOpts(true);
                }}
                className="mc-btn py-2.5 px-3 text-xs font-bold cursor-pointer"
              >
                New World...
              </button>
              <button
                type="button"
                onClick={onToggleMute}
                className="mc-btn py-2.5 px-3 text-xs font-bold cursor-pointer"
              >
                Sound: {muted ? 'OFF' : 'ON'}
              </button>
            </div>
          </div>
        ) : (
          <div className="pointer-events-auto mc-gui w-full max-w-[440px] p-4 text-left flex flex-col gap-3">
            <div className="text-sm font-bold text-[#3f3f3f] text-center">
              Create New World
            </div>

            <div className="grid grid-cols-2 gap-2">
              {WORLD_PRESETS.map((p) => {
                const active = selectedPreset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedPreset(p.id)}
                    className={`p-2 text-left cursor-pointer ${
                      active ? 'mc-slot-active text-[#1a1a1a]' : 'mc-slot text-[#f2f2f2]'
                    }`}
                  >
                    <div className={`text-xs font-bold ${active ? 'text-[#111111]' : 'text-white mc-shadow-sm'}`}>
                      {p.name}
                    </div>
                    <div className={`text-[10px] leading-snug mt-0.5 font-sans ${active ? 'text-[#2b2b2b]' : 'text-[#e0e0e0]'}`}>
                      {p.summary}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor="world-seed-input" className="text-[11px] font-bold text-[#3f3f3f]">
                Seed for World Generator
              </label>
              <input
                id="world-seed-input"
                type="text"
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value)}
                placeholder="Enter numeric seed"
                className="bg-[#181818] border-2 border-[#373737] text-white px-2.5 py-2 text-xs font-mono-nums focus:outline-none focus:border-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={handleCreateCustom}
                className="mc-btn-green py-2.5 px-3 text-xs font-bold cursor-pointer"
              >
                Create World
              </button>
              <button
                type="button"
                onClick={() => setShowWorldOpts(false)}
                className="mc-btn py-2.5 px-3 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Authentic Classic Bottom-Edge Text Footer */}
      <div className="relative z-10 flex items-center justify-between px-4 pb-3 text-[11px] text-white/95 mc-shadow-sm">
        <span>Craftfield · Seed {seed}</span>
        <span className="hidden md:inline text-white/85">
          WASD Move · Space Jump · Left Mine/Hit · Right/F Plant/Eat · E Craft
        </span>
      </div>
    </div>
  );
};
