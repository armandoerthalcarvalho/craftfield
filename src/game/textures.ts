import * as THREE from 'three';
import { ATLAS_GRID, BLOCKS, BlockId } from './blocks';
import { mulberry32 } from './noise';

export interface VoxelTextureBundle {
  albedoAtlas: THREE.CanvasTexture;
  roughnessAtlas: THREE.CanvasTexture;
  emissiveAtlas: THREE.CanvasTexture;
  crackTextures: THREE.CanvasTexture[];
  blockIcons: Record<number, string>;
  itemTextures: Record<number, THREE.CanvasTexture>;
  dispose: () => void;
}

const TILE_PX = 16;
const SCALE = 2;
const TILE_SIZE = TILE_PX * SCALE;
const ATLAS_SIZE = ATLAS_GRID * TILE_SIZE;

function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.replace('#', ''), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function shade(hex: string, delta: number): string {
  const [r, g, b] = hexToRgb(hex);
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n + delta)));
  return `rgb(${clamp(r)},${clamp(g)},${clamp(b)})`;
}

export function createVoxelTextures(maxAnisotropy: number): VoxelTextureBundle {
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = ATLAS_SIZE;
  albedoCanvas.height = ATLAS_SIZE;
  const ctx = albedoCanvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = ATLAS_SIZE;
  roughCanvas.height = ATLAS_SIZE;
  const rctx = roughCanvas.getContext('2d')!;
  rctx.imageSmoothingEnabled = false;
  rctx.fillStyle = 'rgb(218,218,218)';
  rctx.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = ATLAS_SIZE;
  emissiveCanvas.height = ATLAS_SIZE;
  const ectx = emissiveCanvas.getContext('2d')!;
  ectx.imageSmoothingEnabled = false;
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);

  const drawTile = (
    col: number,
    row: number,
    seed: number,
    painter: (
      px: (x: number, y: number, color: string) => void,
      rpx: (x: number, y: number, rough0to255: number) => void,
      epx: (x: number, y: number, color: string) => void,
      rand: () => number,
    ) => void,
  ) => {
    const ox = col * TILE_SIZE;
    const oy = row * TILE_SIZE;
    const rand = mulberry32(seed);
    const px = (x: number, y: number, color: string) => {
      if (x < 0 || x >= 16 || y < 0 || y >= 16) return;
      ctx.fillStyle = color;
      ctx.fillRect(ox + x * SCALE, oy + y * SCALE, SCALE, SCALE);
    };
    const rpx = (x: number, y: number, rough0to255: number) => {
      if (x < 0 || x >= 16 || y < 0 || y >= 16) return;
      const v = Math.max(0, Math.min(255, Math.round(rough0to255)));
      rctx.fillStyle = `rgb(${v},${v},${v})`;
      rctx.fillRect(ox + x * SCALE, oy + y * SCALE, SCALE, SCALE);
    };
    const epx = (x: number, y: number, color: string) => {
      if (x < 0 || x >= 16 || y < 0 || y >= 16) return;
      ectx.fillStyle = color;
      ectx.fillRect(ox + x * SCALE, oy + y * SCALE, SCALE, SCALE);
    };
    painter(px, rpx, epx, rand);
  };

  // [0,0] Grass Top
  drawTile(0, 0, 101, (px, rpx, _epx, rand) => {
    const palette = ['#5b9e3f', '#64ab45', '#528f39', '#6fb64e', '#4d8734'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        px(x, y, palette[Math.floor(rand() * palette.length)]);
        rpx(x, y, 225 + (rand() - 0.5) * 20);
      }
    }
  });

  // [2,0] Dirt
  drawTile(2, 0, 102, (px, rpx, _epx, rand) => {
    const base = ['#855c3c', '#7c5536', '#8f6544', '#714c30', '#976c4a'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const r = rand();
        if (r > 0.92) px(x, y, '#a48f7c');
        else if (r < 0.08) px(x, y, '#5c3c24');
        else px(x, y, base[Math.floor(rand() * base.length)]);
        rpx(x, y, 238);
      }
    }
  });

  // [1,0] Grass Side
  drawTile(1, 0, 103, (px, rpx, _epx, rand) => {
    const dirt = ['#855c3c', '#7c5536', '#8f6544', '#714c30'];
    const grass = ['#5b9e3f', '#66ad47', '#4e8a36', '#72b850'];
    for (let x = 0; x < 16; x++) {
      const overhang = 3 + Math.floor(rand() * 3) + (x % 3 === 0 ? 1 : 0);
      for (let y = 0; y < 16; y++) {
        if (y < overhang) {
          px(x, y, y === overhang - 1 ? '#467d30' : grass[Math.floor(rand() * grass.length)]);
          rpx(x, y, 220);
        } else {
          px(x, y, y === overhang ? '#65442b' : dirt[Math.floor(rand() * dirt.length)]);
          rpx(x, y, 238);
        }
      }
    }
  });

  // [3,0] Stone
  drawTile(3, 0, 104, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      const band = (y % 4 === 0 ? -7 : 0) + (y % 7 === 0 ? 6 : 0);
      for (let x = 0; x < 16; x++) {
        px(x, y, shade('#82878d', (rand() - 0.5) * 26 + band));
        rpx(x, y, 205 + (rand() - 0.5) * 25);
      }
    }
  });

  // [4,0] Cobblestone
  drawTile(4, 0, 105, (px, rpx, _epx, rand) => {
    const mortar = '#4e5258';
    const stones = ['#8c9198', '#797e85', '#9aa0a7', '#6c7178'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const rowH = y < 5 ? 0 : y < 11 ? 1 : 2;
        const offset = rowH === 1 ? 3 : rowH === 2 ? 6 : 0;
        const sx = (x + offset) % 8;
        const sy = rowH === 0 ? y : rowH === 1 ? y - 5 : y - 11;
        const isMortar = sx === 0 || sy === 0 || (sx === 7 && sy === 4) || (sx === 1 && sy === 1 && rand() > 0.6);
        if (isMortar) {
          px(x, y, mortar);
          rpx(x, y, 245);
        } else {
          const cellId = (Math.floor((x + offset) / 8) + rowH * 3) % stones.length;
          const highlight = sy === 1 ? 12 : sx === 6 ? -10 : 0;
          px(x, y, shade(stones[cellId], highlight + (rand() - 0.5) * 14));
          rpx(x, y, 195);
        }
      }
    }
  });

  // [5,0] Oak Log Side
  drawTile(5, 0, 106, (px, rpx, _epx, rand) => {
    for (let x = 0; x < 16; x++) {
      const groove = x % 4 === 0 ? -18 : x % 4 === 2 ? 10 : 0;
      for (let y = 0; y < 16; y++) {
        const knot = (x === 6 && y === 7) || (x === 7 && y === 8) ? -22 : 0;
        px(x, y, shade('#6b4f32', groove + knot + (rand() - 0.5) * 14));
        rpx(x, y, 232);
      }
    }
  });

  // [6,0] Log Top
  drawTile(6, 0, 107, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        if (x === 0 || x === 15 || y === 0 || y === 15) {
          px(x, y, shade('#5c4127', (rand() - 0.5) * 14));
          rpx(x, y, 235);
        } else {
          const dist = Math.hypot(x - 7.5, y - 7.5);
          const ring = Math.floor(dist) % 2 === 0 ? 12 : -10;
          px(x, y, shade('#ba925a', ring + (rand() - 0.5) * 12));
          rpx(x, y, 210);
        }
      }
    }
  });

  // [7,0] Oak Planks
  drawTile(7, 0, 108, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      const plankRow = Math.floor(y / 4);
      const isHorizSeam = y % 4 === 0;
      const vertSeamX = (plankRow * 5 + 3) % 16;
      for (let x = 0; x < 16; x++) {
        if (isHorizSeam || x === vertSeamX) {
          px(x, y, '#7e5c33');
          rpx(x, y, 240);
        } else {
          const grain = (y % 4 === 1 ? 10 : y % 4 === 3 ? -7 : 0) + (rand() - 0.5) * 12;
          px(x, y, shade('#bc9156', grain));
          rpx(x, y, 190);
        }
      }
    }
  });

  // [0,1] Oak Leaves
  drawTile(0, 1, 109, (px, rpx, _epx, rand) => {
    ctx.clearRect(0 * TILE_SIZE, 1 * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    const leaves = ['#3e7c2e', '#4c9138', '#336a25', '#5aa443', '#2c5b20'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const hole = rand() < 0.16 && x > 0 && x < 15 && y > 0 && y < 15;
        if (!hole) {
          px(x, y, leaves[Math.floor(rand() * leaves.length)]);
          rpx(x, y, 225);
        }
      }
    }
  });

  // [1,1] Sand
  drawTile(1, 1, 110, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      const ripple = Math.sin((y / 16) * Math.PI * 4) * 7;
      for (let x = 0; x < 16; x++) {
        px(x, y, shade('#e2d49f', ripple + (rand() - 0.5) * 16));
        rpx(x, y, 230);
      }
    }
  });

  // [2,1] Water
  drawTile(2, 1, 111, (px, rpx, _epx, rand) => {
    ctx.clearRect(2 * TILE_SIZE, 1 * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const wave = Math.sin((x + y * 0.6) * 0.75) * 16;
        const foam = (x + y * 2) % 13 === 0 && rand() > 0.55 ? 36 : 0;
        const r = Math.min(255, Math.max(0, 44 + wave * 0.4 + foam));
        const g = Math.min(255, Math.max(0, 128 + wave * 0.7 + foam));
        const b = Math.min(255, Math.max(0, 198 + wave * 0.5 + foam));
        px(x, y, `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},0.78)`);
        rpx(x, y, 36);
      }
    }
  });

  // [3,1] Glass
  drawTile(3, 1, 112, (px, rpx) => {
    ctx.clearRect(3 * TILE_SIZE, 1 * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const border = x === 0 || x === 15 || y === 0 || y === 15;
        const inner = x === 1 || x === 14 || y === 1 || y === 14;
        const streak =
          (x + y === 6 && x >= 2 && x <= 5) ||
          (x + y === 7 && x >= 3 && x <= 4) ||
          (x + y === 23 && x >= 11 && x <= 13);
        if (border) {
          px(x, y, 'rgba(205,232,242,0.92)');
          rpx(x, y, 50);
        } else if (inner) {
          px(x, y, 'rgba(175,218,235,0.45)');
          rpx(x, y, 30);
        } else if (streak) {
          px(x, y, 'rgba(245,252,255,0.8)');
          rpx(x, y, 18);
        } else {
          px(x, y, 'rgba(195,234,248,0.16)');
          rpx(x, y, 15);
        }
      }
    }
  });

  // [4,1] Clay Bricks
  drawTile(4, 1, 113, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      const row = Math.floor(y / 4);
      const isMortarH = y % 4 === 3;
      const offset = row % 2 === 0 ? 0 : 4;
      for (let x = 0; x < 16; x++) {
        if (isMortarH || (x + offset) % 8 === 7) {
          px(x, y, '#c9c2b5');
          rpx(x, y, 240);
        } else {
          const brickShade = (((Math.floor((x + offset) / 8) + row * 2) % 3) - 1) * 10;
          const topEdge = y % 4 === 0 ? 10 : 0;
          px(x, y, shade('#a44e3c', brickShade + topEdge + (rand() - 0.5) * 12));
          rpx(x, y, 215);
        }
      }
    }
  });

  // Ores helper
  const paintOre = (
    col: number,
    row: number,
    seed: number,
    oreColor: string,
    highlightColor: string,
    oreRoughness: number,
    glowColor?: string,
  ) => {
    drawTile(col, row, seed, (px, rpx, epx, rand) => {
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          px(x, y, shade('#7f848a', (rand() - 0.5) * 22));
          rpx(x, y, 210);
        }
      }
      const clusters = [
        [3, 3],
        [10, 4],
        [5, 10],
        [11, 11],
      ];
      for (const [cx, cy] of clusters) {
        const pts = [
          [cx, cy],
          [cx + 1, cy],
          [cx, cy + 1],
          [cx + (rand() > 0.5 ? 2 : -1), cy + 1],
          [cx + 1, cy + (rand() > 0.5 ? 2 : -1)],
        ];
        pts.forEach(([ox, oy], idx) => {
          if (ox >= 1 && ox <= 14 && oy >= 1 && oy <= 14) {
            px(ox, oy, idx === 0 ? highlightColor : oreColor);
            rpx(ox, oy, oreRoughness);
            if (glowColor) epx(ox, oy, glowColor);
          }
        });
      }
    });
  };

  paintOre(5, 1, 114, '#24272c', '#3c4048', 180);
  paintOre(6, 1, 115, '#c69e7e', '#e3c3a6', 90);
  paintOre(7, 1, 116, '#e5bd38', '#fff09c', 55, '#423208');
  paintOre(0, 2, 117, '#3bdad0', '#b4fff9', 35, '#135754');

  // [1,2] Snow
  drawTile(1, 2, 118, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const r = rand();
        px(x, y, r > 0.8 ? '#dcecf5' : r < 0.15 ? '#ffffff' : '#eef6fa');
        rpx(x, y, 220);
      }
    }
  });

  // [2,2] Glow Lantern
  drawTile(2, 2, 119, (px, rpx, epx, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const frame =
          x <= 1 ||
          x >= 14 ||
          y <= 1 ||
          y >= 14 ||
          ((x === 7 || x === 8) && (y === 2 || y === 13)) ||
          ((y === 7 || y === 8) && (x === 2 || x === 13));
        if (frame) {
          px(x, y, shade('#4f4136', (rand() - 0.5) * 14));
          rpx(x, y, 105);
        } else {
          const center = Math.abs(x - 7.5) < 3 && Math.abs(y - 7.5) < 3;
          px(x, y, center ? '#fff6cc' : '#f7bf4f');
          rpx(x, y, 65);
          epx(x, y, center ? '#ffdf8c' : '#e09a2b');
        }
      }
    }
  });

  // [3,2] Crafting Table Top
  drawTile(3, 2, 120, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        if (x === 0 || x === 15 || y === 0 || y === 15) {
          px(x, y, '#6e4e2a');
          rpx(x, y, 220);
        } else if (x === 5 || x === 10 || y === 5 || y === 10) {
          px(x, y, '#583d1f');
          rpx(x, y, 235);
        } else {
          px(x, y, shade('#bd8d52', (rand() - 0.5) * 14));
          rpx(x, y, 195);
        }
      }
    }
  });

  // [4,2] Crafting Table Side
  drawTile(4, 2, 121, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        if (y <= 2) {
          px(x, y, shade('#7f582f', (rand() - 0.5) * 10));
          rpx(x, y, 210);
        } else if (x <= 1 || x >= 14 || y === 15) {
          px(x, y, '#6c4b27');
          rpx(x, y, 225);
        } else if ((x >= 4 && x <= 6 && y >= 5 && y <= 12) || (x >= 9 && x <= 12 && y >= 5 && y <= 7)) {
          px(x, y, '#9ca4ae');
          rpx(x, y, 75);
        } else if (x === 10 && y >= 8 && y <= 13) {
          px(x, y, '#5e3f20');
          rpx(x, y, 210);
        } else {
          px(x, y, shade('#b58950', (rand() - 0.5) * 12));
          rpx(x, y, 200);
        }
      }
    }
  });

  // [5,2] Birch Log Side
  drawTile(5, 2, 122, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        px(x, y, shade('#e4e1d6', (rand() - 0.5) * 14));
        rpx(x, y, 225);
      }
    }
    const streaks = [
      [2, 3, 4],
      [9, 5, 5],
      [1, 9, 5],
      [8, 12, 4],
      [4, 14, 3],
    ];
    for (const [sx, sy, len] of streaks) {
      for (let i = 0; i < len; i++) {
        px((sx + i) % 16, sy, i === 0 ? '#575550' : '#353431');
      }
    }
  });

  // [6,2] Bedrock
  drawTile(6, 2, 123, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const v = rand();
        px(x, y, v < 0.3 ? '#1e2024' : v > 0.72 ? '#4d5158' : '#31343a');
        rpx(x, y, 240);
      }
    }
  });

  // [7,2] Stone Bricks (chiseled ashlar masonry)
  drawTile(7, 2, 124, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      const row = y < 8 ? 0 : 1;
      const offset = row === 1 ? 8 : 0;
      const sy = y % 8;
      for (let x = 0; x < 16; x++) {
        const sx = (x + offset) % 16;
        if (sy === 7 || sx === 15) {
          px(x, y, '#4a4f57');
          rpx(x, y, 240);
        } else if (sy === 0 || sx === 0) {
          px(x, y, shade('#9ea4ac', (rand() - 0.5) * 10));
          rpx(x, y, 185);
        } else {
          px(x, y, shade('#7e848c', (rand() - 0.5) * 16));
          rpx(x, y, 200);
        }
      }
    }
  });

  // [0,3] Mossy Cobblestone
  drawTile(0, 3, 125, (px, rpx, _epx, rand) => {
    const stones = ['#868b92', '#73787f', '#92989f', '#686d74'];
    const moss = ['#4d8237', '#5d9843', '#3f6e2d'];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const rowH = y < 5 ? 0 : y < 11 ? 1 : 2;
        const offset = rowH === 1 ? 3 : rowH === 2 ? 6 : 0;
        const sx = (x + offset) % 8;
        const sy = rowH === 0 ? y : rowH === 1 ? y - 5 : y - 11;
        const isMortar = sx === 0 || sy === 0;
        const isMoss = (isMortar && rand() > 0.35) || (rand() > 0.78 && (x + y) % 3 === 0);
        if (isMoss) {
          px(x, y, moss[Math.floor(rand() * moss.length)]);
          rpx(x, y, 232);
        } else if (isMortar) {
          px(x, y, '#484d52');
          rpx(x, y, 244);
        } else {
          const cid = (Math.floor((x + offset) / 8) + rowH * 3) % stones.length;
          px(x, y, shade(stones[cid], (sy === 1 ? 10 : 0) + (rand() - 0.5) * 14));
          rpx(x, y, 200);
        }
      }
    }
  });

  // [1,3] Sandstone Top
  drawTile(1, 3, 126, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const border = x === 0 || x === 15 || y === 0 || y === 15;
        px(x, y, shade(border ? '#c7b278' : '#dfd09c', (rand() - 0.5) * 14));
        rpx(x, y, 222);
      }
    }
  });

  // [2,3] Sandstone Side (carved Egyptian-style lintel + stratified rock)
  drawTile(2, 3, 127, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        if (y === 3 || y === 12) {
          px(x, y, '#b39d66');
        } else if (y < 3) {
          px(x, y, shade('#e4d6a5', (rand() - 0.5) * 10));
        } else {
          const band = y % 3 === 0 ? -8 : 4;
          px(x, y, shade('#d6c48c', band + (rand() - 0.5) * 14));
        }
        rpx(x, y, 218);
      }
    }
  });

  // [3,3] Bookshelf
  drawTile(3, 3, 128, (px, rpx, _epx, rand) => {
    const spines = ['#a83834', '#335c9c', '#3b8248', '#c99736', '#7a4487', '#c45b33'];
    for (let y = 0; y < 16; y++) {
      const shelf = y <= 1 || y === 7 || y === 8 || y >= 14;
      for (let x = 0; x < 16; x++) {
        if (shelf) {
          px(x, y, shade('#b58950', (y % 7 === 0 ? -12 : 6) + (rand() - 0.5) * 10));
          rpx(x, y, 195);
        } else if (x === 0 || x === 15) {
          px(x, y, '#8f6737');
          rpx(x, y, 210);
        } else {
          const row = y < 7 ? 0 : 1;
          const bookIdx = Math.floor((x - 1) / 2);
          const color = spines[(bookIdx * 3 + row * 2) % spines.length];
          const isGap = (x - 1) % 2 === 1 && y === (row === 0 ? 2 : 9) && (bookIdx + row) % 2 === 0;
          if (isGap) {
            px(x, y, '#2b2016');
          } else {
            const band = y === 4 || y === 11 ? 26 : (x % 2 === 0 ? 8 : -10);
            px(x, y, shade(color, band));
          }
          rpx(x, y, 180);
        }
      }
    }
  });

  // [4,3] TNT Side (iconic crimson sticks + white center band + pixel TNT)
  drawTile(4, 3, 129, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        if (y >= 5 && y <= 10) {
          px(x, y, shade('#ebe6dc', (rand() - 0.5) * 10));
          rpx(x, y, 225);
        } else {
          const seam = x % 4 === 0 ? -24 : x % 4 === 2 ? 12 : 0;
          px(x, y, shade('#cf382b', seam + (rand() - 0.5) * 12));
          rpx(x, y, 195);
        }
      }
    }
    // Crisp dark "TNT" pixel lettering on center band
    const glyph: [number, number][] = [
      // T
      [2, 6], [3, 6], [4, 6], [3, 7], [3, 8], [3, 9],
      // N
      [6, 6], [6, 7], [6, 8], [6, 9], [7, 7], [8, 8], [9, 6], [9, 7], [9, 8], [9, 9],
      // T
      [11, 6], [12, 6], [13, 6], [12, 7], [12, 8], [12, 9],
    ];
    for (const [gx, gy] of glyph) {
      px(gx, gy, '#1d1e22');
    }
  });

  // [5,3] TNT Top (bundled stick ends + central black fuse)
  drawTile(5, 3, 130, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const ring = x % 4 === 0 || y % 4 === 0;
        px(x, y, ring ? '#9c271d' : shade('#d64536', (rand() - 0.5) * 14));
        rpx(x, y, 210);
      }
    }
    for (let y = 6; y <= 9; y++) {
      for (let x = 6; x <= 9; x++) {
        px(x, y, x === 7 && y === 7 ? '#e6dec8' : '#26282e');
      }
    }
  });

  // [6,3] Crimson Wool & [7,3] Cobalt Wool
  const paintWool = (col: number, row: number, seed: number, baseHex: string) => {
    drawTile(col, row, seed, (px, rpx, _epx, rand) => {
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const weave = (x + y) % 2 === 0 ? 9 : -8;
          px(x, y, shade(baseHex, weave + (rand() - 0.5) * 14));
          rpx(x, y, 242);
        }
      }
    });
  };
  paintWool(6, 3, 131, '#b53733');
  paintWool(7, 3, 132, '#355aa1');

  // [0,4] Tall Grass (alpha cutout botanical blades)
  drawTile(0, 4, 133, (px, rpx, _epx, rand) => {
    ctx.clearRect(0 * TILE_SIZE, 4 * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    const blades = [
      [3, 15, 7],
      [5, 15, 11],
      [7, 15, 12],
      [9, 15, 9],
      [11, 15, 11],
      [13, 15, 6],
    ];
    for (const [bx, by, h] of blades) {
      let cx = bx;
      for (let i = 0; i < h; i++) {
        if (i === Math.floor(h * 0.6)) cx += rand() > 0.5 ? 1 : -1;
        px(cx, by - i, i > h - 3 ? '#76c450' : '#4a8f34');
        rpx(cx, by - i, 220);
      }
    }
  });

  // [1,4] Red Poppy
  drawTile(1, 4, 134, (px, rpx) => {
    ctx.clearRect(1 * TILE_SIZE, 4 * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    for (let y = 9; y <= 15; y++) {
      px(8, y, '#3e7f2d');
      rpx(8, y, 220);
    }
    px(7, 12, '#4d9638');
    px(6, 11, '#4d9638');
    px(9, 13, '#4d9638');
    const petals = [
      [7, 6], [8, 6], [9, 6],
      [6, 7], [7, 7], [8, 7], [9, 7], [10, 7],
      [7, 8], [8, 8], [9, 8],
    ];
    for (const [fx, fy] of petals) {
      px(fx, fy, fx === 8 && fy === 7 ? '#2b1c19' : fy === 6 ? '#f25244' : '#d6322b');
      rpx(fx, fy, 190);
    }
  });

  // [2,4] Sun Dandelion
  drawTile(2, 4, 135, (px, rpx) => {
    ctx.clearRect(2 * TILE_SIZE, 4 * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    for (let y = 10; y <= 15; y++) {
      px(8, y, '#458732');
      rpx(8, y, 220);
    }
    px(9, 13, '#539e3d');
    px(7, 14, '#539e3d');
    const bloom = [
      [7, 7], [8, 7], [9, 7],
      [6, 8], [7, 8], [8, 8], [9, 8], [10, 8],
      [7, 9], [8, 9], [9, 9],
    ];
    for (const [fx, fy] of bloom) {
      px(fx, fy, fx === 8 && fy === 8 ? '#d6991c' : fy === 7 ? '#fff078' : '#f2c938');
      rpx(fx, fy, 195);
    }
  });

  // [3,4] Moist Plowed Farmland Top
  drawTile(3, 4, 136, (px, rpx, _epx, rand) => {
    for (let y = 0; y < 16; y++) {
      const furrow = y % 4 === 0 ? -24 : y % 4 === 1 ? 14 : y % 4 === 3 ? -12 : 4;
      for (let x = 0; x < 16; x++) {
        px(x, y, shade('#593b23', furrow + (rand() - 0.5) * 14));
        rpx(x, y, y % 4 === 0 ? 175 : 225);
      }
    }
  });

  // [4,4] Wheat Stage 0 (young sprouts)
  drawTile(4, 4, 137, (px, rpx) => {
    ctx.clearRect(4 * TILE_SIZE, 4 * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    const cols = [2, 5, 8, 11, 13];
    for (const cx of cols) {
      for (let y = 12; y <= 15; y++) {
        px(cx, y, y === 12 ? '#8ad14b' : '#4a8c32');
        rpx(cx, y, 220);
      }
      if (cx % 2 === 0) px(cx + 1, 13, '#6eb83e');
    }
  });

  // [5,4] Wheat Stage 1 (growing green-gold stalks)
  drawTile(5, 4, 138, (px, rpx) => {
    ctx.clearRect(5 * TILE_SIZE, 4 * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    const stalks = [
      [2, 7], [5, 6], [8, 5], [11, 6], [13, 7],
    ];
    for (const [cx, topY] of stalks) {
      for (let y = topY; y <= 15; y++) {
        px(cx, y, y <= topY + 2 ? '#b7c947' : y < 12 ? '#6ca83b' : '#4b822d');
        rpx(cx, y, 215);
      }
      px(cx + 1, topY + 2, '#99ba41');
      px(cx - 1, topY + 4, '#5a9934');
    }
  });

  // [6,4] Wheat Stage 2 (ripe golden harvest wheat)
  drawTile(6, 4, 139, (px, rpx) => {
    ctx.clearRect(6 * TILE_SIZE, 4 * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    const stalks = [
      [2, 2], [5, 1], [8, 1], [11, 2], [13, 3],
    ];
    for (const [cx, topY] of stalks) {
      for (let y = topY; y <= 15; y++) {
        const isHead = y <= topY + 5;
        px(
          cx,
          y,
          isHead ? (y % 2 === 0 ? '#f0ca4d' : '#d6a42b') : y < 12 ? '#c49831' : '#8f722c',
        );
        rpx(cx, y, 205);
      }
      px(cx + 1, topY + 1, '#f7dc6f');
      px(cx - 1, topY + 3, '#e0b338');
      px(cx + 1, topY + 4, '#d19e26');
    }
  });

  // [7,4] Oak Sapling (alpha cutout baby oak tree)
  drawTile(7, 4, 140, (px, rpx, _epx, rand) => {
    ctx.clearRect(7 * TILE_SIZE, 4 * TILE_SIZE, TILE_SIZE, TILE_SIZE);
    // Trunk
    for (let y = 9; y <= 15; y++) {
      px(7, y, '#6e4d2e');
      px(8, y, '#593d23');
      rpx(7, y, 230);
      rpx(8, y, 230);
    }
    px(6, 15, '#593d23');
    px(9, 15, '#6e4d2e');
    // Leaf crown
    const crown: [number, number][] = [
      [6, 3], [7, 3], [8, 3], [9, 3],
      [5, 4], [6, 4], [7, 4], [8, 4], [9, 4], [10, 4],
      [4, 5], [5, 5], [6, 5], [7, 5], [8, 5], [9, 5], [10, 5], [11, 5],
      [4, 6], [5, 6], [6, 6], [7, 6], [8, 6], [9, 6], [10, 6], [11, 6],
      [5, 7], [6, 7], [7, 7], [8, 7], [9, 7], [10, 7],
      [6, 8], [7, 8], [8, 8], [9, 8],
    ];
    const greens = ['#4e9638', '#5eab44', '#3d7d2c', '#6ec052'];
    for (const [lx, ly] of crown) {
      px(lx, ly, greens[Math.floor(rand() * greens.length)]);
      rpx(lx, ly, 220);
    }
  });

  // Configure textures
  const albedoAtlas = new THREE.CanvasTexture(albedoCanvas);
  albedoAtlas.colorSpace = THREE.SRGBColorSpace;
  albedoAtlas.magFilter = THREE.NearestFilter;
  albedoAtlas.minFilter = THREE.NearestFilter;
  albedoAtlas.generateMipmaps = false;
  albedoAtlas.anisotropy = Math.min(8, maxAnisotropy);
  albedoAtlas.needsUpdate = true;

  const roughnessAtlas = new THREE.CanvasTexture(roughCanvas);
  roughnessAtlas.magFilter = THREE.NearestFilter;
  roughnessAtlas.minFilter = THREE.NearestFilter;
  roughnessAtlas.generateMipmaps = false;
  roughnessAtlas.anisotropy = Math.min(8, maxAnisotropy);
  roughnessAtlas.needsUpdate = true;

  const emissiveAtlas = new THREE.CanvasTexture(emissiveCanvas);
  emissiveAtlas.colorSpace = THREE.SRGBColorSpace;
  emissiveAtlas.magFilter = THREE.NearestFilter;
  emissiveAtlas.minFilter = THREE.NearestFilter;
  emissiveAtlas.generateMipmaps = false;
  emissiveAtlas.needsUpdate = true;

  // Mining crack overlays (6 stages)
  const crackTextures: THREE.CanvasTexture[] = [];
  for (let stage = 0; stage < 6; stage++) {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const cctx = c.getContext('2d')!;
    cctx.clearRect(0, 0, 64, 64);
    const rand = mulberry32(900 + stage * 17);
    cctx.strokeStyle = 'rgba(15, 18, 22, 0.88)';
    cctx.lineWidth = 2.5 + stage * 0.45;
    const branches = 3 + stage * 3;
    for (let b = 0; b < branches; b++) {
      let cx = 32;
      let cy = 32;
      const angle = (b / branches) * Math.PI * 2 + (rand() - 0.5) * 0.5;
      const len = 8 + stage * 4.5;
      cctx.beginPath();
      cctx.moveTo(cx, cy);
      for (let s = 1; s <= 3; s++) {
        cx += Math.cos(angle + (rand() - 0.5) * 0.8) * (len / 3);
        cy += Math.sin(angle + (rand() - 0.5) * 0.8) * (len / 3);
        cctx.lineTo(Math.round(cx / 4) * 4, Math.round(cy / 4) * 4);
      }
      cctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    crackTextures.push(tex);
  }

  // Generate 2D isometric block icons + crisp pixel-art tool, item & plant icons
  const blockIcons: Record<number, string> = {};
  const itemTextures: Record<number, THREE.CanvasTexture> = {};
  const iconCanvas = document.createElement('canvas');
  iconCanvas.width = 64;
  iconCanvas.height = 64;
  const ictx = iconCanvas.getContext('2d')!;
  ictx.imageSmoothingEnabled = false;

  const paintPixelItem = (kind: BlockId): boolean => {
    ictx.clearRect(0, 0, 64, 64);
    const cell = (x: number, y: number, color: string) => {
      ictx.fillStyle = color;
      ictx.fillRect(x * 4, y * 4, 4, 4);
    };

    const drawHandle = (maxI = 10) => {
      for (let i = 2; i <= maxI; i++) {
        cell(i, 15 - i, i % 2 === 0 ? '#8c6137' : '#6e4a27');
      }
    };

    if (kind === BlockId.IronPickaxe || kind === BlockId.DiamondPickaxe) {
      drawHandle(10);
      const main = kind === BlockId.DiamondPickaxe ? '#3ee2d7' : '#cad4df';
      const hi = kind === BlockId.DiamondPickaxe ? '#b0fff8' : '#f1f5f9';
      const dark = kind === BlockId.DiamondPickaxe ? '#1f9e98' : '#7f8b99';
      const head: [number, number, string][] = [
        [6, 2, hi], [7, 2, hi], [8, 2, hi], [9, 2, main], [10, 2, main], [11, 2, dark],
        [5, 3, main], [10, 3, hi], [11, 3, main], [12, 3, main],
        [11, 4, main], [12, 4, hi], [13, 4, dark],
        [12, 5, main], [13, 5, main],
        [13, 6, main], [13, 7, dark], [13, 8, dark],
      ];
      for (const [x, y, c] of head) cell(x, y, c);
      return true;
    }

    if (kind === BlockId.WoodAxe) {
      drawHandle(10);
      const blade: [number, number, string][] = [
        [8, 2, '#d1a464'], [9, 2, '#d1a464'], [10, 2, '#b88b4e'], [11, 2, '#8c6332'],
        [7, 3, '#d1a464'], [8, 3, '#e3bc82'], [9, 3, '#c4985a'], [10, 3, '#b88b4e'], [11, 3, '#8c6332'],
        [8, 4, '#c4985a'], [9, 4, '#b88b4e'], [10, 4, '#8c6332'], [11, 4, '#8c6332'],
        [10, 5, '#b88b4e'], [11, 5, '#8c6332'], [12, 5, '#6e4c23'],
        [11, 6, '#8c6332'],
      ];
      for (const [x, y, c] of blade) cell(x, y, c);
      return true;
    }

    if (kind === BlockId.IronShovel) {
      drawHandle(10);
      const spade: [number, number, string][] = [
        [10, 2, '#f1f5f9'], [11, 2, '#f1f5f9'], [12, 2, '#cad4df'],
        [9, 3, '#f1f5f9'], [10, 3, '#cad4df'], [11, 3, '#cad4df'], [12, 3, '#94a3b8'], [13, 3, '#7f8b99'],
        [9, 4, '#cad4df'], [10, 4, '#cad4df'], [11, 4, '#94a3b8'], [12, 4, '#7f8b99'],
        [10, 5, '#94a3b8'], [11, 5, '#7f8b99'],
      ];
      for (const [x, y, c] of spade) cell(x, y, c);
      return true;
    }

    if (kind === BlockId.IronHoe) {
      drawHandle(11);
      const blade: [number, number, string][] = [
        [6, 2, '#f1f5f9'], [7, 2, '#f1f5f9'], [8, 2, '#cad4df'], [9, 2, '#cad4df'], [10, 2, '#94a3b8'], [11, 2, '#7f8b99'],
        [5, 3, '#cad4df'], [6, 3, '#94a3b8'], [10, 3, '#cad4df'], [11, 3, '#7f8b99'], [12, 3, '#64748b'],
        [11, 4, '#94a3b8'], [12, 4, '#64748b'],
      ];
      for (const [x, y, c] of blade) cell(x, y, c);
      return true;
    }

    if (kind === BlockId.IronSword) {
      // Pommel + grip
      cell(2, 13, '#475569');
      cell(3, 12, '#784e2b');
      cell(4, 11, '#5e3b1f');
      // Crossguard
      cell(3, 9, '#d97706');
      cell(4, 10, '#f59e0b');
      cell(5, 10, '#f59e0b');
      cell(5, 11, '#b45309');
      cell(6, 12, '#92400e');
      // Steel blade
      for (let i = 0; i < 8; i++) {
        const bx = 6 + i;
        const by = 9 - i;
        cell(bx, by, '#e2e8f0');
        if (bx - 1 >= 5 && by >= 1) cell(bx - 1, by, '#f8fafc');
        if (by + 1 <= 10 && bx <= 13) cell(bx, by + 1, '#94a3b8');
      }
      cell(13, 1, '#ffffff');
      cell(14, 1, '#cbd5e1');
      cell(14, 2, '#94a3b8');
      return true;
    }

    if (kind === BlockId.WheatSeeds) {
      const seeds: [number, number, string][] = [
        [5, 5, '#4c7c2c'], [6, 5, '#78b83f'], [6, 6, '#5f9c31'], [5, 6, '#395e20'],
        [10, 4, '#4c7c2c'], [11, 4, '#88c94b'], [11, 5, '#5f9c31'], [10, 5, '#395e20'],
        [8, 8, '#4c7c2c'], [9, 8, '#88c94b'], [9, 9, '#5f9c31'], [8, 9, '#395e20'],
        [4, 10, '#4c7c2c'], [5, 10, '#78b83f'], [5, 11, '#4c7c2c'],
        [11, 10, '#5f9c31'], [12, 10, '#88c94b'], [11, 11, '#395e20'],
      ];
      for (const [x, y, c] of seeds) cell(x, y, c);
      return true;
    }

    if (kind === BlockId.Wheat) {
      for (let i = 0; i < 10; i++) {
        cell(3 + i, 12 - i, i < 4 ? '#a3822c' : '#e5bd3c');
        cell(4 + i, 13 - i, i < 4 ? '#8c6d23' : '#f5d76e');
        if (i >= 3) cell(3 + i, 11 - i, '#c99b2a');
      }
      // Red twine tie
      cell(6, 9, '#b9382c');
      cell(7, 10, '#8f261d');
      return true;
    }

    if (kind === BlockId.Bread) {
      const loaf: [number, number, string][] = [
        [5, 5, '#8c531e'], [6, 5, '#b8722b'], [7, 5, '#c98234'], [8, 5, '#b8722b'], [9, 5, '#8c531e'], [10, 5, '#734216'],
        [3, 6, '#8c531e'], [4, 6, '#c98234'], [5, 6, '#e6a94e'], [6, 6, '#f2c16b'], [7, 6, '#e6a94e'], [8, 6, '#d9963b'], [9, 6, '#f2c16b'], [10, 6, '#c98234'], [11, 6, '#8c531e'], [12, 6, '#6e3f14'],
        [2, 7, '#734216'], [3, 7, '#c98234'], [4, 7, '#f2c16b'], [5, 7, '#e6a94e'], [6, 7, '#d9963b'], [7, 7, '#e6a94e'], [8, 7, '#f2c16b'], [9, 7, '#d9963b'], [10, 7, '#c98234'], [11, 7, '#b8722b'], [12, 7, '#8c531e'], [13, 7, '#5c3410'],
        [2, 8, '#6e3f14'], [3, 8, '#b8722b'], [4, 8, '#d9963b'], [5, 8, '#c98234'], [6, 8, '#b8722b'], [7, 8, '#c98234'], [8, 8, '#b8722b'], [9, 8, '#a36021'], [10, 8, '#8c531e'], [11, 8, '#734216'], [12, 8, '#5c3410'], [13, 8, '#4a290b'],
        [3, 9, '#5c3410'], [4, 9, '#734216'], [5, 9, '#8c531e'], [6, 9, '#734216'], [7, 9, '#734216'], [8, 9, '#6e3f14'], [9, 9, '#5c3410'], [10, 9, '#5c3410'], [11, 9, '#4a290b'], [12, 9, '#4a290b'],
      ];
      for (const [x, y, c] of loaf) cell(x, y, c);
      return true;
    }

    if (kind === BlockId.Apple) {
      cell(8, 2, '#5c3b1e');
      cell(8, 3, '#6e4926');
      cell(9, 3, '#52a336');
      cell(10, 2, '#6bc248');
      for (let y = 4; y <= 12; y++) {
        for (let x = 4; x <= 11; x++) {
          const corner = (x === 4 || x === 11) && (y === 4 || y === 12);
          if (corner) continue;
          if (y === 4 && (x === 7 || x === 8)) continue;
          const isHighlight = (x === 5 || x === 6) && (y === 6 || y === 7);
          const isDark = x >= 10 || y >= 11;
          cell(x, y, isHighlight ? '#ff8b80' : isDark ? '#991b1b' : '#dc2626');
        }
      }
      return true;
    }

    if (kind === BlockId.RoastMutton || kind === BlockId.RoastPork) {
      const dark = kind === BlockId.RoastMutton ? '#6e311d' : '#7c3a1d';
      const mid = kind === BlockId.RoastMutton ? '#a84b2c' : '#bf6337';
      const hi = kind === BlockId.RoastMutton ? '#d47953' : '#e09165';
      for (let y = 5; y <= 11; y++) {
        for (let x = 3; x <= 12; x++) {
          const d = Math.hypot((x - 7.5) * 0.85, (y - 8) * 1.15);
          if (d > 4.2) continue;
          const rim = d > 3.2;
          const sear = (x + y) % 3 === 0 && !rim;
          cell(x, y, rim ? dark : sear ? hi : mid);
        }
      }
      // Bone fleck
      cell(10, 7, '#f5efe0');
      cell(11, 7, '#e6dcc5');
      cell(10, 8, '#d9ccb0');
      return true;
    }

    if (kind === BlockId.RoastChicken) {
      // Crispy drumstick body
      for (let y = 4; y <= 10; y++) {
        for (let x = 5; x <= 12; x++) {
          const d = Math.hypot(x - 8.8, y - 7);
          if (d > 3.6) continue;
          const rim = d > 2.7;
          cell(x, y, rim ? '#8a4a16' : x < 9 && y < 7 ? '#f0b254' : '#c97828');
        }
      }
      // Bone stick
      cell(4, 10, '#f5efe0');
      cell(3, 11, '#e8dfc8');
      cell(2, 11, '#d6cab0');
      cell(3, 12, '#d6cab0');
      return true;
    }

    return false;
  };

  const drawIsoBlockIcon = (blockId: BlockId): string => {
    const def = BLOCKS[blockId];
    ictx.clearRect(0, 0, 64, 64);

    if (def.isTool || def.isItem) {
      if (paintPixelItem(blockId)) {
        const texCanvas = document.createElement('canvas');
        texCanvas.width = 64;
        texCanvas.height = 64;
        const tctx = texCanvas.getContext('2d')!;
        tctx.imageSmoothingEnabled = false;
        tctx.drawImage(iconCanvas, 0, 0);
        const tex = new THREE.CanvasTexture(texCanvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
        tex.needsUpdate = true;
        itemTextures[blockId] = tex;
        return iconCanvas.toDataURL('image/png');
      }
    }

    if (def.crossPlant) {
      const tile = def.tiles.side;
      ictx.drawImage(
        albedoCanvas,
        tile[0] * TILE_SIZE,
        tile[1] * TILE_SIZE,
        TILE_SIZE,
        TILE_SIZE,
        8,
        8,
        48,
        48,
      );
      const texCanvas = document.createElement('canvas');
      texCanvas.width = 64;
      texCanvas.height = 64;
      const tctx = texCanvas.getContext('2d')!;
      tctx.imageSmoothingEnabled = false;
      tctx.drawImage(iconCanvas, 0, 0);
      const tex = new THREE.CanvasTexture(texCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.needsUpdate = true;
      itemTextures[blockId] = tex;
      return iconCanvas.toDataURL('image/png');
    }

    const drawFace = (
      tile: [number, number],
      a: number,
      b: number,
      c: number,
      d: number,
      e: number,
      f: number,
      shadeAlpha: number,
    ) => {
      ictx.save();
      ictx.setTransform(a, b, c, d, e, f);
      ictx.drawImage(
        albedoCanvas,
        tile[0] * TILE_SIZE,
        tile[1] * TILE_SIZE,
        TILE_SIZE,
        TILE_SIZE,
        0,
        0,
        1,
        1,
      );
      if (shadeAlpha > 0) {
        ictx.fillStyle = `rgba(0,0,0,${shadeAlpha})`;
        ictx.fillRect(0, 0, 1, 1);
      }
      ictx.restore();
    };

    drawFace(def.tiles.top, 24, 12, -24, 12, 32, 8, 0);
    drawFace(def.tiles.side, 24, 12, 0, 26, 8, 20, 0.16);
    drawFace(def.tiles.side, 24, -12, 0, 26, 32, 32, 0.34);

    return iconCanvas.toDataURL('image/png');
  };

  for (const def of Object.values(BLOCKS)) {
    if (def.id !== BlockId.Air) {
      blockIcons[def.id] = drawIsoBlockIcon(def.id);
    }
  }

  return {
    albedoAtlas,
    roughnessAtlas,
    emissiveAtlas,
    crackTextures,
    blockIcons,
    itemTextures,
    dispose: () => {
      albedoAtlas.dispose();
      roughnessAtlas.dispose();
      emissiveAtlas.dispose();
      crackTextures.forEach((t) => t.dispose());
      Object.values(itemTextures).forEach((t) => t.dispose());
    },
  };
}
