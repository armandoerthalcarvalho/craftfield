import { BLOCKS, BlockId, WorldPreset } from './blocks';
import { SeededNoise } from './noise';

export const CHUNK_SIZE = 16;
export const WORLD_HEIGHT = 64;
export const CHUNK_RADIUS = 4; // 9x9 chunks = 144x144 blocks
export const WATER_LEVEL = 17;

export const MIN_WORLD_X = -CHUNK_RADIUS * CHUNK_SIZE;
export const MAX_WORLD_X = (CHUNK_RADIUS + 1) * CHUNK_SIZE - 1;
export const MIN_WORLD_Z = -CHUNK_RADIUS * CHUNK_SIZE;
export const MAX_WORLD_Z = (CHUNK_RADIUS + 1) * CHUNK_SIZE - 1;

export interface RaycastHit {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  block: BlockId;
  distance: number;
}

export class VoxelWorld {
  public readonly seed: number;
  public readonly preset: WorldPreset;
  private noise: SeededNoise;
  private detailNoise: SeededNoise;
  private caveNoise: SeededNoise;
  private chunks: Map<string, Uint8Array> = new Map();
  public edits: Record<string, number> = {};
  public lightSources: Map<string, [number, number, number]> = new Map();
  public growableBlocks: Map<string, [number, number, number]> = new Map();
  private waterSpreadDist: Map<string, number> = new Map();
  private activeWaterQueue: Map<string, [number, number, number]> = new Map();
  public spawnPoint: [number, number, number] = [5.5, 24, 13.5];
  public chimneyTop: [number, number, number] | null = null;

  constructor(
    seed: number,
    preset: WorldPreset = 'valley',
    savedEdits?: Record<string, number>,
    savedWaterSpread?: Record<string, number>,
  ) {
    this.seed = seed;
    this.preset = preset;
    this.noise = new SeededNoise(seed);
    this.detailNoise = new SeededNoise(seed + 1337);
    this.caveNoise = new SeededNoise(seed + 7919);

    this.generateAllChunks();
    if (preset === 'valley') {
      this.buildStarterHomestead();
    } else if (preset === 'flat') {
      this.buildFlatWelcomePad();
    }

    if (savedEdits) {
      const validEdits: Record<string, number> = {};
      const validCoords: [number, number, number][] = [];
      for (const [key, blockId] of Object.entries(savedEdits)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
        if (!/^-?\d+,-?\d+,-?\d+$/.test(key)) continue;
        if (typeof blockId !== 'number' || !Number.isInteger(blockId)) continue;
        const def = BLOCKS[blockId as BlockId];
        if (!def || def.isTool || def.isItem || def.unbreakable) continue;
        const [sx, sy, sz] = key.split(',');
        const x = Number(sx);
        const y = Number(sy);
        const z = Number(sz);
        if (y >= 1 && this.inBounds(x, y, z) && this.setBlockRaw(x, y, z, blockId as BlockId)) {
          validEdits[key] = blockId;
          validCoords.push([x, y, z]);
        }
      }
      this.edits = validEdits;
      if (savedWaterSpread) {
        for (const [key, dist] of Object.entries(savedWaterSpread)) {
          if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
          if (!/^-?\d+,-?\d+,-?\d+$/.test(key)) continue;
          if (typeof dist !== 'number') continue;
          if (dist !== -1 && (!Number.isInteger(dist) || dist < 1 || dist > 6)) continue;
          const [sx, sy, sz] = key.split(',');
          const x = Number(sx);
          const y = Number(sy);
          const z = Number(sz);
          if (this.inBounds(x, y, z) && this.getBlock(x, y, z) === BlockId.Water) {
            this.waterSpreadDist.set(key, dist);
          }
        }
      }
      // Resume any water flow around saved edits
      for (const [x, y, z] of validCoords) {
        this.scheduleWaterAround(x, y, z);
      }
    }

    // Index all light-emitting blocks for dynamic point light pooling
    this.rebuildLightIndex();

    const sy = this.getSurfaceHeight(5, 13);
    this.spawnPoint = [5.5, Math.max(sy + 1.05, WATER_LEVEL + 2), 13.5];
  }

  public getWaterSpreadState(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [key, dist] of this.waterSpreadDist.entries()) {
      const [sx, sy, sz] = key.split(',');
      const x = Number(sx);
      const y = Number(sy);
      const z = Number(sz);
      if (this.inBounds(x, y, z) && this.getBlock(x, y, z) === BlockId.Water) {
        out[key] = dist;
      }
    }
    return out;
  }

  public static chunkKey(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  public static worldToChunk(v: number): number {
    return Math.floor(v / CHUNK_SIZE);
  }

  public static worldToLocal(v: number): number {
    return ((v % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
  }

  private getChunkData(cx: number, cz: number): Uint8Array | undefined {
    return this.chunks.get(VoxelWorld.chunkKey(cx, cz));
  }

  public inBounds(x: number, y: number, z: number): boolean {
    return (
      y >= 0 &&
      y < WORLD_HEIGHT &&
      x >= MIN_WORLD_X &&
      x <= MAX_WORLD_X &&
      z >= MIN_WORLD_Z &&
      z <= MAX_WORLD_Z
    );
  }

  public getBlock(x: number, y: number, z: number): BlockId {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (iy < 0) return BlockId.Bedrock;
    if (iy >= WORLD_HEIGHT) return BlockId.Air;
    const cx = VoxelWorld.worldToChunk(ix);
    const cz = VoxelWorld.worldToChunk(iz);
    const chunk = this.getChunkData(cx, cz);
    if (!chunk) return BlockId.Air;
    const lx = VoxelWorld.worldToLocal(ix);
    const lz = VoxelWorld.worldToLocal(iz);
    return chunk[(iy * CHUNK_SIZE + lz) * CHUNK_SIZE + lx] as BlockId;
  }

  private setBlockRaw(x: number, y: number, z: number, id: BlockId): boolean {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (!this.inBounds(ix, iy, iz)) return false;
    const cx = VoxelWorld.worldToChunk(ix);
    const cz = VoxelWorld.worldToChunk(iz);
    const chunk = this.getChunkData(cx, cz);
    if (!chunk) return false;
    const lx = VoxelWorld.worldToLocal(ix);
    const lz = VoxelWorld.worldToLocal(iz);
    chunk[(iy * CHUNK_SIZE + lz) * CHUNK_SIZE + lx] = id;
    return true;
  }

  private rebuildLightIndex() {
    this.lightSources.clear();
    this.growableBlocks.clear();
    for (let cx = -CHUNK_RADIUS; cx <= CHUNK_RADIUS; cx++) {
      for (let cz = -CHUNK_RADIUS; cz <= CHUNK_RADIUS; cz++) {
        const chunk = this.getChunkData(cx, cz);
        if (!chunk) continue;
        const bx = cx * CHUNK_SIZE;
        const bz = cz * CHUNK_SIZE;
        for (let y = 1; y < WORLD_HEIGHT; y++) {
          for (let lz = 0; lz < CHUNK_SIZE; lz++) {
            for (let lx = 0; lx < CHUNK_SIZE; lx++) {
              const id = chunk[(y * CHUNK_SIZE + lz) * CHUNK_SIZE + lx] as BlockId;
              if (BLOCKS[id]?.lightSource) {
                const wx = bx + lx;
                const wz = bz + lz;
                this.lightSources.set(`${wx},${y},${wz}`, [wx + 0.5, y + 0.5, wz + 0.5]);
              }
              if (
                id === BlockId.Wheat0 ||
                id === BlockId.Wheat1 ||
                id === BlockId.OakSapling
              ) {
                const wx = bx + lx;
                const wz = bz + lz;
                this.growableBlocks.set(`${wx},${y},${wz}`, [wx, y, wz]);
              }
            }
          }
        }
      }
    }
  }

  private applyBlockEdit(ix: number, iy: number, iz: number, id: BlockId): [number, number][] {
    if (!this.setBlockRaw(ix, iy, iz, id)) return [];

    const key = `${ix},${iy},${iz}`;
    this.edits[key] = id;

    if (id !== BlockId.Water) {
      this.waterSpreadDist.delete(key);
    }

    if (BLOCKS[id]?.lightSource) {
      this.lightSources.set(key, [ix + 0.5, iy + 0.5, iz + 0.5]);
    } else {
      this.lightSources.delete(key);
    }

    if (id === BlockId.Wheat0 || id === BlockId.Wheat1 || id === BlockId.OakSapling) {
      this.growableBlocks.set(key, [ix, iy, iz]);
    } else {
      this.growableBlocks.delete(key);
    }

    const cx = VoxelWorld.worldToChunk(ix);
    const cz = VoxelWorld.worldToChunk(iz);
    const lx = VoxelWorld.worldToLocal(ix);
    const lz = VoxelWorld.worldToLocal(iz);

    const dirty: [number, number][] = [[cx, cz]];
    if (lx === 0) dirty.push([cx - 1, cz]);
    if (lx === CHUNK_SIZE - 1) dirty.push([cx + 1, cz]);
    if (lz === 0) dirty.push([cx, cz - 1]);
    if (lz === CHUNK_SIZE - 1) dirty.push([cx, cz + 1]);
    if (lx === 0 && lz === 0) dirty.push([cx - 1, cz - 1]);
    if (lx === 0 && lz === CHUNK_SIZE - 1) dirty.push([cx - 1, cz + 1]);
    if (lx === CHUNK_SIZE - 1 && lz === 0) dirty.push([cx + 1, cz - 1]);
    if (lx === CHUNK_SIZE - 1 && lz === CHUNK_SIZE - 1) dirty.push([cx + 1, cz + 1]);

    return dirty.filter(
      ([nx, nz]) =>
        nx >= -CHUNK_RADIUS && nx <= CHUNK_RADIUS && nz >= -CHUNK_RADIUS && nz <= CHUNK_RADIUS,
    );
  }

  public setBlock(x: number, y: number, z: number, id: BlockId): [number, number][] {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (id === BlockId.Water) {
      this.waterSpreadDist.delete(`${ix},${iy},${iz}`);
    }
    const dirty = this.applyBlockEdit(ix, iy, iz, id);
    if (dirty.length > 0) {
      this.scheduleWaterAround(ix, iy, iz);
    }
    return dirty;
  }

  private enqueueWaterCell(x: number, y: number, z: number) {
    if (
      y < 1 ||
      y >= WORLD_HEIGHT ||
      x <= MIN_WORLD_X ||
      x >= MAX_WORLD_X ||
      z <= MIN_WORLD_Z ||
      z >= MAX_WORLD_Z
    ) {
      return;
    }
    this.activeWaterQueue.set(`${x},${y},${z}`, [x, y, z]);
  }

  public scheduleWaterAround(x: number, y: number, z: number) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    this.enqueueWaterCell(ix, iy, iz);
    this.enqueueWaterCell(ix + 1, iy, iz);
    this.enqueueWaterCell(ix - 1, iy, iz);
    this.enqueueWaterCell(ix, iy + 1, iz);
    this.enqueueWaterCell(ix, iy - 1, iz);
    this.enqueueWaterCell(ix, iy, iz + 1);
    this.enqueueWaterCell(ix, iy, iz - 1);
  }

  private canWaterReplace(id: BlockId): boolean {
    return id === BlockId.Air || Boolean(BLOCKS[id]?.crossPlant);
  }

  /**
   * Simulates water gravity (falling down into open cavities) and lateral spreading (up to 6 blocks),
   * plus clean stream draining when a source channel is blocked.
   */
  public stepWaterFlow(maxOps = 44): {
    dirtyChunks: [number, number][];
    flowedPoints: [number, number, number][];
  } {
    if (this.activeWaterQueue.size === 0) {
      return { dirtyChunks: [], flowedPoints: [] };
    }

    const MAX_WATER_SPREAD = 6;
    const dirtyMap = new Map<string, [number, number]>();
    const flowedPoints: [number, number, number][] = [];
    const addDirty = (list: [number, number][]) => {
      for (const [cx, cz] of list) dirtyMap.set(`${cx},${cz}`, [cx, cz]);
    };

    const batch: [string, [number, number, number]][] = [];
    for (const entry of this.activeWaterQueue.entries()) {
      batch.push(entry);
      if (batch.length >= maxOps) break;
    }
    for (const [k] of batch) {
      this.activeWaterQueue.delete(k);
    }

    const cardinals: [number, number][] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    for (const [key, [wx, wy, wz]] of batch) {
      const cur = this.getBlock(wx, wy, wz);
      if (cur !== BlockId.Water) continue;

      const dist = this.waterSpreadDist.get(key) ?? 0;

      // 1. Drain check for non-source flowing/falling water if its feeder was blocked
      if (dist !== 0) {
        const fedFromAbove = this.getBlock(wx, wy + 1, wz) === BlockId.Water;
        let fedHoriz = false;
        if (!fedFromAbove && dist > 0) {
          for (const [dx, dz] of cardinals) {
            const nx = wx + dx;
            const nz = wz + dz;
            if (this.getBlock(nx, wy, nz) === BlockId.Water) {
              const nbDist = this.waterSpreadDist.get(`${nx},${wy},${nz}`) ?? 0;
              if (nbDist < dist) {
                fedHoriz = true;
                break;
              }
            }
          }
        }
        if (!fedFromAbove && !fedHoriz) {
          addDirty(this.applyBlockEdit(wx, wy, wz, BlockId.Air));
          this.scheduleWaterAround(wx, wy, wz);
          continue;
        }
      }

      // 2. Gravity first: pour straight downward into empty/washable space above Bedrock
      if (wy > 1) {
        const below = this.getBlock(wx, wy - 1, wz);
        if (this.canWaterReplace(below)) {
          this.waterSpreadDist.set(`${wx},${wy - 1},${wz}`, -1); // Falling water column
          addDirty(this.applyBlockEdit(wx, wy - 1, wz, BlockId.Water));
          this.scheduleWaterAround(wx, wy - 1, wz);
          flowedPoints.push([wx, wy - 1, wz]);
          continue;
        }
        // Do not pancake sideways in midair while pouring into a falling water column below
        if (below === BlockId.Water && this.waterSpreadDist.get(`${wx},${wy - 1},${wz}`) === -1) {
          continue;
        }
      }

      // 3. Lateral spread across horizontal neighbors when supported below (or standing on lake/source water)
      const spreadPower = Math.max(0, dist);
      if (spreadPower < MAX_WATER_SPREAD) {
        const nextDist = spreadPower + 1;
        for (const [dx, dz] of cardinals) {
          const nx = wx + dx;
          const nz = wz + dz;
          if (nx <= MIN_WORLD_X || nx >= MAX_WORLD_X || nz <= MIN_WORLD_Z || nz >= MAX_WORLD_Z) {
            continue;
          }
          const nb = this.getBlock(nx, wy, nz);
          const nKey = `${nx},${wy},${nz}`;
          if (this.canWaterReplace(nb)) {
            this.waterSpreadDist.set(nKey, nextDist);
            addDirty(this.applyBlockEdit(nx, wy, nz, BlockId.Water));
            this.scheduleWaterAround(nx, wy, nz);
            flowedPoints.push([nx, wy, nz]);
          } else if (nb === BlockId.Water) {
            const existingDist = this.waterSpreadDist.get(nKey) ?? 0;
            if (existingDist > nextDist) {
              this.waterSpreadDist.set(nKey, nextDist);
              this.enqueueWaterCell(nx, wy, nz);
            }
          }
        }
      }
    }

    return {
      dirtyChunks: Array.from(dirtyMap.values()),
      flowedPoints,
    };
  }

  public getSurfaceHeight(x: number, z: number): number {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    for (let y = WORLD_HEIGHT - 1; y >= 1; y--) {
      const b = this.getBlock(ix, y, iz);
      const def = BLOCKS[b];
      if (b !== BlockId.Air && b !== BlockId.Water && b !== BlockId.OakLeaves && !def?.crossPlant) {
        return y;
      }
    }
    return WATER_LEVEL;
  }

  /** Finds the highest solid block at or below `startY` so mobs & TNT never teleport onto overhead roofs */
  public findGroundBelow(x: number, startY: number, z: number): number {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const maxCheck = Math.min(WORLD_HEIGHT - 1, Math.floor(startY + 0.05));
    for (let y = maxCheck; y >= 0; y--) {
      const b = this.getBlock(ix, y, iz);
      if (BLOCKS[b]?.solid) return y;
    }
    return 1;
  }

  public getBiomeAt(x: number, z: number): string {
    if (this.preset === 'flat') return 'Builder Plains';
    const h = this.computeTerrainHeight(x, z);
    const moisture = this.detailNoise.fbm2D(x * 0.015 + 100, z * 0.015 - 60, 3);
    if (h >= 34) return 'Alpine Peaks';
    if (h <= WATER_LEVEL + 1) return 'Sandy Cove';
    if (this.preset === 'archipelago') return 'Coral Atoll';
    if (moisture > 0.12) return 'Oak Forest';
    if (moisture < -0.14) return 'Birch Grove';
    return 'Meadow Valley';
  }

  /** Fast top-down biome/surface color lookup for the live radar minimap */
  public getTopColorForMinimap(x: number, z: number): string {
    for (let y = WORLD_HEIGHT - 1; y >= 1; y--) {
      const b = this.getBlock(x, y, z);
      if (b === BlockId.Wheat2) return '#e0b83c';
      if (b === BlockId.Wheat1) return '#92b83e';
      if (b === BlockId.Torch) return '#ffca47';
      if (b === BlockId.Air || BLOCKS[b]?.crossPlant) continue;
      if (b === BlockId.Water) return '#2f72b5';
      if (b === BlockId.Grass) return '#5ca140';
      if (b === BlockId.Farmland) return '#593b24';
      if (b === BlockId.OakLeaves) return '#3a752b';
      if (b === BlockId.Sand || b === BlockId.Sandstone) return '#dfd09a';
      if (b === BlockId.Snow) return '#e5eff5';
      if (b === BlockId.Brick) return '#a84e3c';
      if (b === BlockId.Pumpkin || b === BlockId.JackOLantern) return '#de781f';
      if (b === BlockId.HayBale) return '#d4ae3b';
      if (b === BlockId.Obsidian) return '#241836';
      if (b === BlockId.OakPlanks || b === BlockId.OakLog || b === BlockId.BirchPlanks) return '#a67b46';
      if (
        b === BlockId.Stone ||
        b === BlockId.Cobblestone ||
        b === BlockId.StoneBricks ||
        b === BlockId.SmoothStone ||
        b === BlockId.ChiseledStone ||
        b === BlockId.Furnace
      ) {
        return '#7c828a';
      }
      if (b === BlockId.Lantern) return '#f7c354';
      return BLOCKS[b]?.particleColor ?? '#66707a';
    }
    return '#1d2733';
  }

  /** Grows a planted Oak Sapling into a full 3D oak tree and returns all dirty chunk coords */
  public growOakTree(
    tx: number,
    ty: number,
    tz: number,
    isBlocked?: (x: number, y: number, z: number) => boolean,
  ): [number, number][] {
    const canClearColumn = (h: number): boolean => {
      if (ty + h + 2 >= WORLD_HEIGHT) return false;
      if (isBlocked?.(tx, ty, tz)) return false;
      for (let y = 1; y < h; y++) {
        const cur = this.getBlock(tx, ty + y, tz);
        if (cur !== BlockId.Air && cur !== BlockId.OakLeaves && !BLOCKS[cur]?.crossPlant) {
          return false;
        }
        if (isBlocked?.(tx, ty + y, tz)) return false;
      }
      return true;
    };

    const preferred = 4 + Math.floor(Math.random() * 2);
    const height = canClearColumn(preferred)
      ? preferred
      : preferred === 5 && canClearColumn(4)
        ? 4
        : 0;
    if (height === 0) return [];

    const dirtyMap = new Map<string, [number, number]>();
    const addDirty = (list: [number, number][]) => {
      for (const [cx, cz] of list) dirtyMap.set(`${cx},${cz}`, [cx, cz]);
    };

    for (let y = 0; y < height; y++) {
      addDirty(this.setBlock(tx, ty + y, tz, BlockId.OakLog));
    }

    const crownStart = ty + height - 2;
    for (let dy = 0; dy <= 3; dy++) {
      const radius = dy >= 2 ? 1 : 2;
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          if (dx === 0 && dz === 0 && dy < 2) continue;
          const dist = Math.abs(dx) + Math.abs(dz);
          if (radius === 2 && dist === 4 && Math.random() > 0.35) continue;
          if (radius === 1 && dy === 3 && dist === 2) continue;
          const bx = tx + dx;
          const by = crownStart + dy;
          const bz = tz + dz;
          const cur = this.getBlock(bx, by, bz);
          if ((cur === BlockId.Air || BLOCKS[cur]?.crossPlant) && !isBlocked?.(bx, by, bz)) {
            addDirty(this.setBlock(bx, by, bz, BlockId.OakLeaves));
          }
        }
      }
    }
    return Array.from(dirtyMap.values());
  }

  private computeTerrainHeight(wx: number, wz: number): number {
    if (this.preset === 'flat') {
      return 20;
    }

    const base = this.noise.fbm2D(wx * 0.012, wz * 0.012, 4, 2.05, 0.5);
    const hills = this.detailNoise.fbm2D(wx * 0.032 + 40, wz * 0.032 - 20, 3, 2.0, 0.45);
    const ridge = 1 - Math.abs(this.noise.noise2D(wx * 0.018 - 70, wz * 0.018 + 50));

    if (this.preset === 'alpine') {
      const spawnCalm = Math.max(0, 1 - Math.hypot(wx - 5, wz - 13) / 14);
      let h = 23 + base * 18 + hills * 6 + Math.pow(Math.max(0, ridge - 0.35), 1.8) * 34;
      h = h * (1 - spawnCalm * 0.65) + 23 * (spawnCalm * 0.65);
      return Math.max(6, Math.min(WORLD_HEIGHT - 7, Math.round(h)));
    }

    if (this.preset === 'archipelago') {
      const spawnIsland = Math.max(0, 1 - Math.hypot(wx - 5, wz - 10) / 18) * 9;
      const islands = this.noise.fbm2D(wx * 0.022 + 12, wz * 0.022 - 18, 4, 2.1, 0.5);
      const h = 15.5 + islands * 15 + hills * 3.5 + spawnIsland;
      return Math.max(5, Math.min(WORLD_HEIGHT - 12, Math.round(h)));
    }

    // Classic Valley preset
    const distFromHome = Math.hypot(wx - 4, wz - 2);
    const homeFlatten = Math.max(0, 1 - distFromHome / 18);
    const distFromCove = Math.hypot(wx + 12, wz - 10);
    const coveDip = Math.max(0, 1 - distFromCove / 16);
    const edgeDist = Math.max(Math.abs(wx), Math.abs(wz));
    const rimLift = Math.max(0, (edgeDist - 46) / 28) * 14;

    let h = 21 + base * 13 + hills * 4.5 + Math.pow(Math.max(0, ridge - 0.55), 2) * 26 + rimLift;
    h -= coveDip * 9.5;
    h = h * (1 - homeFlatten * 0.78) + 21 * (homeFlatten * 0.78);

    return Math.max(5, Math.min(WORLD_HEIGHT - 8, Math.round(h)));
  }

  private generateAllChunks() {
    for (let cx = -CHUNK_RADIUS; cx <= CHUNK_RADIUS; cx++) {
      for (let cz = -CHUNK_RADIUS; cz <= CHUNK_RADIUS; cz++) {
        this.chunks.set(
          VoxelWorld.chunkKey(cx, cz),
          new Uint8Array(CHUNK_SIZE * WORLD_HEIGHT * CHUNK_SIZE),
        );
      }
    }

    // Pass 1: Terrain strata, caves, water, snow peaks, ores
    for (let cx = -CHUNK_RADIUS; cx <= CHUNK_RADIUS; cx++) {
      for (let cz = -CHUNK_RADIUS; cz <= CHUNK_RADIUS; cz++) {
        const chunk = this.getChunkData(cx, cz)!;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const wx = cx * CHUNK_SIZE + lx;
          for (let lz = 0; lz < CHUNK_SIZE; lz++) {
            const wz = cz * CHUNK_SIZE + lz;
            const surfaceY = this.computeTerrainHeight(wx, wz);

            for (let y = 0; y < WORLD_HEIGHT; y++) {
              let block = BlockId.Air;

              if (y === 0) {
                block = BlockId.Bedrock;
              } else if (y <= surfaceY) {
                const isCave =
                  this.preset !== 'flat' &&
                  y > 3 &&
                  y < surfaceY - 4 &&
                  this.caveNoise.noise3D(wx * 0.085, y * 0.11, wz * 0.085) > 0.27;

                if (isCave) {
                  block = BlockId.Air;
                } else if (y === surfaceY) {
                  if (surfaceY >= 34) block = BlockId.Snow;
                  else if (surfaceY >= 31 && this.preset !== 'flat') block = BlockId.Stone;
                  else if (surfaceY <= WATER_LEVEL + 1 && this.preset !== 'flat') block = BlockId.Sand;
                  else block = BlockId.Grass;
                } else if (y >= surfaceY - 3) {
                  if (surfaceY <= WATER_LEVEL + 1 && this.preset !== 'flat') block = BlockId.Sand;
                  else if (surfaceY >= 32 && this.preset !== 'flat') block = BlockId.Stone;
                  else block = BlockId.Dirt;
                } else {
                  block = BlockId.Stone;
                  const oreVal = this.caveNoise.noise3D(wx * 0.22 + 31, y * 0.22, wz * 0.22 - 19);
                  if (y < 10 && oreVal > 0.34) block = BlockId.DiamondOre;
                  else if (y < 15 && oreVal < -0.32) block = BlockId.GoldOre;
                  else if (y < 22 && oreVal > 0.28) block = BlockId.IronOre;
                  else if (oreVal < -0.26) block = BlockId.CoalOre;
                }
              } else if (y <= WATER_LEVEL && this.preset !== 'flat') {
                block = BlockId.Water;
              }

              chunk[(y * CHUNK_SIZE + lz) * CHUNK_SIZE + lx] = block;
            }
          }
        }
      }
    }

    if (this.preset === 'flat') return;

    // Pass 2: Procedural Oak & Birch Forests + Wildflowers & Meadow Grass
    for (let wx = MIN_WORLD_X + 3; wx <= MAX_WORLD_X - 3; wx += 3) {
      for (let wz = MIN_WORLD_Z + 3; wz <= MAX_WORLD_Z - 3; wz += 3) {
        if (this.preset === 'valley' && Math.hypot(wx - 4, wz - 4) < 13) continue;

        const jx = wx + Math.floor(this.noise.hash2D(wx, wz) * 3) - 1;
        const jz = wz + Math.floor(this.noise.hash2D(wz + 19, wx - 7) * 3) - 1;
        const groundY = this.getSurfaceHeight(jx, jz);
        const topBlock = this.getBlock(jx, groundY, jz);

        if (topBlock !== BlockId.Grass || groundY <= WATER_LEVEL + 1 || groundY >= 31) continue;

        const moisture = this.detailNoise.fbm2D(jx * 0.015 + 100, jz * 0.015 - 60, 3);
        const treeChance = moisture > 0.08 ? 0.26 : moisture < -0.1 ? 0.16 : 0.1;
        if (this.noise.hash2D(jx * 3 + 11, jz * 5 - 17) < treeChance) {
          const isBirch = moisture < -0.04 && this.noise.hash2D(jx - 3, jz + 29) > 0.35;
          this.placeTree(jx, groundY + 1, jz, isBirch ? BlockId.BirchLog : BlockId.OakLog);
        }
      }
    }

    // Pass 3: Scatter meadow tall grass, red poppies, golden dandelions, and wild pumpkins
    for (let wx = MIN_WORLD_X + 2; wx <= MAX_WORLD_X - 2; wx++) {
      for (let wz = MIN_WORLD_Z + 2; wz <= MAX_WORLD_Z - 2; wz++) {
        if (this.preset === 'valley' && Math.hypot(wx - 4, wz - 2) < 9) continue;
        const hVal = this.noise.hash2D(wx * 13 + 7, wz * 17 - 3);
        if (hVal > 0.145) continue;
        const gy = this.getSurfaceHeight(wx, wz);
        if (this.getBlock(wx, gy, wz) === BlockId.Grass && this.getBlock(wx, gy + 1, wz) === BlockId.Air) {
          const flowerRoll = this.noise.hash2D(wx * 29, wz * 31);
          const plant =
            flowerRoll < 0.03
              ? BlockId.Pumpkin
              : flowerRoll < 0.18
                ? BlockId.Poppy
                : flowerRoll < 0.35
                  ? BlockId.Dandelion
                  : BlockId.TallGrass;
          this.setBlockRaw(wx, gy + 1, wz, plant);
        }
      }
    }
  }

  private placeTree(tx: number, ty: number, tz: number, logType: BlockId) {
    const height = 4 + Math.floor(this.noise.hash2D(tx + 7, tz + 13) * 3);
    if (ty + height + 2 >= WORLD_HEIGHT) return;

    for (let y = 0; y < height; y++) {
      this.setBlockRaw(tx, ty + y, tz, logType);
    }

    const crownStart = ty + height - 2;
    for (let dy = 0; dy <= 3; dy++) {
      const radius = dy === 3 ? 1 : dy === 2 ? 1 : 2;
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          if (dx === 0 && dz === 0 && dy < 2) continue;
          const dist = Math.abs(dx) + Math.abs(dz);
          if (radius === 2 && dist === 4 && this.noise.hash2D(tx + dx + dy, tz + dz) > 0.35) continue;
          if (radius === 1 && dy === 3 && dist === 2) continue;
          const bx = tx + dx;
          const by = crownStart + dy;
          const bz = tz + dz;
          if (this.getBlock(bx, by, bz) === BlockId.Air) {
            this.setBlockRaw(bx, by, bz, BlockId.OakLeaves);
          }
        }
      }
    }
  }

  private buildFlatWelcomePad() {
    const baseY = 20;
    for (let x = 2; x <= 8; x++) {
      for (let z = 2; z <= 8; z++) {
        const edge = x === 2 || x === 8 || z === 2 || z === 8;
        this.setBlockRaw(x, baseY, z, edge ? BlockId.StoneBricks : BlockId.OakPlanks);
      }
    }
    this.setBlockRaw(2, baseY + 1, 2, BlockId.Lantern);
    this.setBlockRaw(8, baseY + 1, 2, BlockId.Lantern);
    this.setBlockRaw(2, baseY + 1, 8, BlockId.Lantern);
    this.setBlockRaw(8, baseY + 1, 8, BlockId.Lantern);
    this.setBlockRaw(5, baseY + 1, 5, BlockId.CraftingTable);
  }

  private buildStarterHomestead() {
    const ox = 0;
    const oz = -3;
    const baseY = 21;

    for (let x = ox - 2; x <= ox + 9; x++) {
      for (let z = oz - 2; z <= oz + 10; z++) {
        for (let y = baseY + 1; y <= baseY + 10; y++) {
          this.setBlockRaw(x, y, z, BlockId.Air);
        }
        for (let y = baseY; y >= baseY - 6; y--) {
          const existing = this.getBlock(x, y, z);
          if (existing === BlockId.Air || existing === BlockId.Water) {
            this.setBlockRaw(x, y, z, y === baseY ? BlockId.Grass : BlockId.Dirt);
          }
        }
      }
    }

    // Foundation & interior rug
    for (let x = 1; x <= 7; x++) {
      for (let z = -1; z <= 4; z++) {
        const isPerimeter = x === 1 || x === 7 || z === -1 || z === 4;
        const isRug = x >= 3 && x <= 5 && z >= 1 && z <= 2;
        this.setBlockRaw(
          x,
          baseY,
          z,
          isPerimeter ? BlockId.StoneBricks : isRug ? BlockId.RedWool : BlockId.OakPlanks,
        );
      }
    }

    // Timber & stone-brick walls
    for (let y = 1; y <= 3; y++) {
      for (let x = 1; x <= 7; x++) {
        for (let z = -1; z <= 4; z++) {
          const isEdgeX = x === 1 || x === 7;
          const isEdgeZ = z === -1 || z === 4;
          if (!isEdgeX && !isEdgeZ) continue;

          const isCorner = isEdgeX && isEdgeZ;
          if (z === 4 && x === 4 && (y === 1 || y === 2)) continue;

          const isWindow =
            y === 2 &&
            ((z === 4 && (x === 2 || x === 6)) ||
              (z === -1 && (x === 3 || x === 4 || x === 5)) ||
              ((x === 1 || x === 7) && (z === 1 || z === 2)));

          if (isCorner) this.setBlockRaw(x, baseY + y, z, BlockId.OakLog);
          else if (isWindow) this.setBlockRaw(x, baseY + y, z, BlockId.Glass);
          else if (y === 1) this.setBlockRaw(x, baseY + y, z, (x + z) % 3 === 0 ? BlockId.MossyCobble : BlockId.StoneBricks);
          else this.setBlockRaw(x, baseY + y, z, BlockId.OakPlanks);
        }
      }
    }

    // Gabled Brick & Oak roof
    for (let layer = 0; layer <= 3; layer++) {
      for (let x = 0; x <= 8; x++) {
        for (let z = -2 + layer; z <= 5 - layer; z++) {
          const isOuter = z === -2 + layer || z === 5 - layer || x === 0 || x === 8;
          if (isOuter || layer === 3) {
            this.setBlockRaw(x, baseY + 4 + layer, z, x === 0 || x === 8 ? BlockId.OakLog : BlockId.Brick);
          } else if (x === 1 || x === 7) {
            this.setBlockRaw(x, baseY + 4 + layer, z, BlockId.OakPlanks);
          }
        }
      }
    }

    // Stone chimney with smoke emitter top coordinate
    for (let y = baseY + 1; y <= baseY + 8; y++) {
      this.setBlockRaw(1, y, 0, y % 2 === 0 ? BlockId.Cobblestone : BlockId.StoneBricks);
    }
    this.chimneyTop = [1.5, baseY + 9.1, 0.5];

    // Interior furnishings: Crafting Table, Stone Furnace, Bookshelf, Warm Lantern
    this.setBlockRaw(2, baseY + 1, 0, BlockId.CraftingTable);
    this.setBlockRaw(3, baseY + 1, 0, BlockId.Furnace);
    this.setBlockRaw(4, baseY + 1, 0, BlockId.Bookshelf);
    this.setBlockRaw(5, baseY + 1, 0, BlockId.Bookshelf);
    this.setBlockRaw(6, baseY + 1, 0, BlockId.Lantern);
    // Porch lanterns, torches + flower planters
    this.setBlockRaw(3, baseY + 2, 5, BlockId.Lantern);
    this.setBlockRaw(5, baseY + 2, 5, BlockId.Lantern);
    this.setBlockRaw(2, baseY + 1, 5, BlockId.Poppy);
    this.setBlockRaw(6, baseY + 1, 5, BlockId.Dandelion);
    this.setBlockRaw(11, baseY + 1, 5, BlockId.Pumpkin);

    // Cobblestone & mossy garden path
    for (let z = 5; z <= 11; z++) {
      const py = this.getSurfaceHeight(4, z);
      this.setBlockRaw(4, py, z, z % 3 === 0 ? BlockId.MossyCobble : BlockId.Cobblestone);
      if (z % 2 === 0) this.setBlockRaw(3, this.getSurfaceHeight(3, z), z, BlockId.Cobblestone);
    }

    // Lakeside wooden pier with glowing harbor lantern
    for (let x = -4; x >= -10; x--) {
      this.setBlockRaw(x, WATER_LEVEL + 1, 9, BlockId.OakPlanks);
      this.setBlockRaw(x, WATER_LEVEL + 1, 10, BlockId.OakPlanks);
      if (x === -5 || x === -10) {
        for (let py = WATER_LEVEL; py >= WATER_LEVEL - 4; py--) {
          this.setBlockRaw(x, py, 9, BlockId.OakLog);
          this.setBlockRaw(x, py, 10, BlockId.OakLog);
        }
      }
    }
    this.setBlockRaw(-10, WATER_LEVEL + 2, 9, BlockId.OakLog);
    this.setBlockRaw(-10, WATER_LEVEL + 3, 9, BlockId.Lantern);

    // Irrigated starter wheat garden beside the cottage (x = 9..13, z = 0..4)
    for (let x = 9; x <= 13; x++) {
      for (let z = 0; z <= 4; z++) {
        for (let y = baseY + 1; y <= baseY + 6; y++) {
          this.setBlockRaw(x, y, z, BlockId.Air);
        }
        for (let y = baseY; y >= baseY - 4; y--) {
          const ex = this.getBlock(x, y, z);
          if (ex === BlockId.Air || ex === BlockId.Water) {
            this.setBlockRaw(x, y, z, BlockId.Dirt);
          }
        }
        const isBorder = x === 9 || x === 13 || z === 0 || z === 4;
        if (isBorder) {
          this.setBlockRaw(x, baseY, z, BlockId.OakLog);
        } else if (x === 11) {
          this.setBlockRaw(x, baseY, z, BlockId.Water);
        } else {
          this.setBlockRaw(x, baseY, z, BlockId.Farmland);
          const stage = (x + z) % 2 === 0 ? BlockId.Wheat2 : BlockId.Wheat1;
          this.setBlockRaw(x, baseY + 1, z, stage);
        }
      }
    }
    this.setBlockRaw(9, baseY + 1, 0, BlockId.Lantern);
    this.setBlockRaw(13, baseY + 1, 4, BlockId.Lantern);
    // Young oak sapling growing beside the path
    const sapY = this.getSurfaceHeight(9, 7);
    if (this.getBlock(9, sapY, 7) === BlockId.Grass) {
      this.setBlockRaw(9, sapY + 1, 7, BlockId.OakSapling);
    }
  }

  /**
   * Exact 3D DDA voxel raycast (Amanatides & Woo).
   * Fixed: skips i=0 zero-normal origin hits so placement can never overwrite the eye's voxel.
   */
  public raycast(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist = 6.5,
    solidOnly = false,
  ): RaycastHit | null {
    let ix = Math.floor(ox);
    let iy = Math.floor(oy);
    let iz = Math.floor(oz);

    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

    const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;

    let tMaxX =
      stepX > 0 ? (ix + 1 - ox) * tDeltaX : stepX < 0 ? (ox - ix) * tDeltaX : Infinity;
    let tMaxY =
      stepY > 0 ? (iy + 1 - oy) * tDeltaY : stepY < 0 ? (oy - iy) * tDeltaY : Infinity;
    let tMaxZ =
      stepZ > 0 ? (iz + 1 - oz) * tDeltaZ : stepZ < 0 ? (oz - iz) * tDeltaZ : Infinity;

    let dist = 0;
    let nx = 0;
    let ny = 0;
    let nz = 0;

    const maxSteps = Math.max(64, Math.ceil(maxDist * 3) + 4);
    for (let i = 0; i < maxSteps; i++) {
      if (dist > maxDist) return null;

      if (i > 0) {
        const block = this.getBlock(ix, iy, iz);
        const isHit = solidOnly
          ? Boolean(BLOCKS[block]?.solid)
          : block !== BlockId.Air && !BLOCKS[block]?.liquid;
        if (isHit) {
          return { x: ix, y: iy, z: iz, nx, ny, nz, block, distance: dist };
        }
      }

      if (tMaxX < tMaxY) {
        if (tMaxX < tMaxZ) {
          ix += stepX;
          dist = tMaxX;
          tMaxX += tDeltaX;
          nx = -stepX;
          ny = 0;
          nz = 0;
        } else {
          iz += stepZ;
          dist = tMaxZ;
          tMaxZ += tDeltaZ;
          nx = 0;
          ny = 0;
          nz = -stepZ;
        }
      } else {
        if (tMaxY < tMaxZ) {
          iy += stepY;
          dist = tMaxY;
          tMaxY += tDeltaY;
          nx = 0;
          ny = -stepY;
          nz = 0;
        } else {
          iz += stepZ;
          dist = tMaxZ;
          tMaxZ += tDeltaZ;
          nx = 0;
          ny = 0;
          nz = -stepZ;
        }
      }
    }

    return null;
  }

  public getAllChunkCoords(): [number, number][] {
    const coords: [number, number][] = [];
    for (let cx = -CHUNK_RADIUS; cx <= CHUNK_RADIUS; cx++) {
      for (let cz = -CHUNK_RADIUS; cz <= CHUNK_RADIUS; cz++) {
        coords.push([cx, cz]);
      }
    }
    return coords;
  }
}
