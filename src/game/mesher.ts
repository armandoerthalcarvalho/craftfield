import * as THREE from 'three';
import { ATLAS_GRID, BLOCKS, BlockId } from './blocks';
import { CHUNK_SIZE, VoxelWorld, WORLD_HEIGHT } from './world';

interface FaceDef {
  dir: [number, number, number];
  corners: [number, number, number][];
  uvs: [number, number][];
  tileSlot: 'top' | 'side' | 'bottom';
  shade: number;
  aoAxes: [[number, number, number], [number, number, number]];
}

const FACES: FaceDef[] = [
  // +Y (Top)
  {
    dir: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    tileSlot: 'top',
    shade: 1.0,
    aoAxes: [
      [1, 0, 0],
      [0, 0, -1],
    ],
  },
  // -Y (Bottom)
  {
    dir: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    tileSlot: 'bottom',
    shade: 0.62,
    aoAxes: [
      [1, 0, 0],
      [0, 0, 1],
    ],
  },
  // +X (East)
  {
    dir: [1, 0, 0],
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    tileSlot: 'side',
    shade: 0.86,
    aoAxes: [
      [0, 0, -1],
      [0, 1, 0],
    ],
  },
  // -X (West)
  {
    dir: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    tileSlot: 'side',
    shade: 0.82,
    aoAxes: [
      [0, 0, 1],
      [0, 1, 0],
    ],
  },
  // +Z (South)
  {
    dir: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    tileSlot: 'side',
    shade: 0.92,
    aoAxes: [
      [1, 0, 0],
      [0, 1, 0],
    ],
  },
  // -Z (North)
  {
    dir: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    tileSlot: 'side',
    shade: 0.78,
    aoAxes: [
      [-1, 0, 0],
      [0, 1, 0],
    ],
  },
];

const AO_CURVE = [1.0, 0.84, 0.7, 0.56];
const UV_EPS = 0.0018;
const TILE_STEP = 1 / ATLAS_GRID;

export interface ChunkGeometries {
  solid: THREE.BufferGeometry | null;
  foliage: THREE.BufferGeometry | null;
  water: THREE.BufferGeometry | null;
  glass: THREE.BufferGeometry | null;
}

function isOccludingForAO(id: BlockId): boolean {
  const def = BLOCKS[id];
  return id !== BlockId.Air && !!def && !def.transparent;
}

function buildGeometry(
  positions: number[],
  normals: number[],
  uvs: number[],
  colors: number[],
  indices: number[],
): THREE.BufferGeometry | null {
  if (positions.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

interface MeshBuf {
  pos: number[];
  norm: number[];
  uv: number[];
  col: number[];
  idx: number[];
}

function createBuf(): MeshBuf {
  return { pos: [], norm: [], uv: [], col: [], idx: [] };
}

/**
 * Face-culled chunk mesher with smooth 4-corner per-vertex voxel AO,
 * dedicated water/glass/foliage passes, and crossed-quad botanical wildflowers.
 */
export function buildChunkGeometry(world: VoxelWorld, cx: number, cz: number): ChunkGeometries {
  const solid = createBuf();
  const foliage = createBuf();
  const water = createBuf();
  const glass = createBuf();

  const baseX = cx * CHUNK_SIZE;
  const baseZ = cz * CHUNK_SIZE;

  for (let y = 0; y < WORLD_HEIGHT; y++) {
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseZ + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;
        const blockId = world.getBlock(wx, y, wz);
        if (blockId === BlockId.Air) continue;

        const def = BLOCKS[blockId];
        if (!def) continue;

        // Crossed-quad botanical wildflowers & tall grass
        if (def.crossPlant) {
          const tile = def.tiles.side;
          const u0 = tile[0] * TILE_STEP + UV_EPS;
          const u1 = (tile[0] + 1) * TILE_STEP - UV_EPS;
          const v1 = 1 - tile[1] * TILE_STEP - UV_EPS;
          const v0 = 1 - (tile[1] + 1) * TILE_STEP + UV_EPS;

          const diagQuads: [number, number, number][][] = [
            [
              [0.14, 0, 0.14],
              [0.86, 0, 0.86],
              [0.86, 0.9, 0.86],
              [0.14, 0.9, 0.14],
            ],
            [
              [0.86, 0, 0.14],
              [0.14, 0, 0.86],
              [0.14, 0.9, 0.86],
              [0.86, 0.9, 0.14],
            ],
          ];

          for (const quad of diagQuads) {
            const baseV = foliage.pos.length / 3;
            const qUvs: [number, number][] = [
              [u0, v0],
              [u1, v0],
              [u1, v1],
              [u0, v1],
            ];
            for (let c = 0; c < 4; c++) {
              foliage.pos.push(wx + quad[c][0], y + quad[c][1], wz + quad[c][2]);
              foliage.norm.push(0, 1, 0);
              foliage.uv.push(qUvs[c][0], qUvs[c][1]);
              const b = c < 2 ? 0.82 : 1.0;
              foliage.col.push(b, b, b);
            }
            foliage.idx.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
          }
          continue;
        }

        const target =
          blockId === BlockId.Water
            ? water
            : blockId === BlockId.Glass
              ? glass
              : solid;

        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const [dx, dy, dz] = face.dir;
          const neighborId = world.getBlock(wx + dx, y + dy, wz + dz);
          const neighborDef = BLOCKS[neighborId];

          if (blockId === BlockId.Water) {
            if (neighborId === BlockId.Water) continue;
            if (neighborDef && !neighborDef.transparent) continue;
          } else if (blockId === BlockId.Glass) {
            if (neighborId === BlockId.Glass) continue;
            if (neighborDef && !neighborDef.transparent) continue;
          } else if (blockId === BlockId.OakLeaves) {
            // Cull interior leaf-to-leaf faces on hidden negative sides to cut overdraw by ~50% while preserving lush depth
            if (neighborDef && !neighborDef.transparent) continue;
            if (neighborId === BlockId.OakLeaves && (dx < 0 || dy < 0 || dz < 0)) continue;
          } else {
            if (neighborDef && !neighborDef.transparent) continue;
          }

          const tile = def.tiles[face.tileSlot];
          const u0 = tile[0] * TILE_STEP + UV_EPS;
          const u1 = (tile[0] + 1) * TILE_STEP - UV_EPS;
          const v1 = 1 - tile[1] * TILE_STEP - UV_EPS;
          const v0 = 1 - (tile[1] + 1) * TILE_STEP + UV_EPS;

          const baseVertex = target.pos.length / 3;
          const aoValues: number[] = [1, 1, 1, 1];

          const waterTopDrop =
            blockId === BlockId.Water && world.getBlock(wx, y + 1, wz) !== BlockId.Water ? 0.12 : 0;

          const [axisU, axisV] = face.aoAxes;

          for (let c = 0; c < 4; c++) {
            const [cxOff, cyOff, czOff] = face.corners[c];
            const py = y + cyOff - (cyOff === 1 ? waterTopDrop : 0);
            target.pos.push(wx + cxOff, py, wz + czOff);
            target.norm.push(dx, dy, dz);

            const [lu, lv] = face.uvs[c];
            target.uv.push(lu === 0 ? u0 : u1, lv === 0 ? v0 : v1);

            let aoFactor = 1.0;
            if (!def.emissive && blockId !== BlockId.Water) {
              const su = lu === 0 ? -1 : 1;
              const sv = lv === 0 ? -1 : 1;
              const side1 = isOccludingForAO(
                world.getBlock(
                  wx + dx + axisU[0] * su,
                  y + dy + axisU[1] * su,
                  wz + dz + axisU[2] * su,
                ),
              )
                ? 1
                : 0;
              const side2 = isOccludingForAO(
                world.getBlock(
                  wx + dx + axisV[0] * sv,
                  y + dy + axisV[1] * sv,
                  wz + dz + axisV[2] * sv,
                ),
              )
                ? 1
                : 0;
              const corner =
                side1 && side2
                  ? 1
                  : isOccludingForAO(
                      world.getBlock(
                        wx + dx + axisU[0] * su + axisV[0] * sv,
                        y + dy + axisU[1] * su + axisV[1] * sv,
                        wz + dz + axisU[2] * su + axisV[2] * sv,
                      ),
                    )
                  ? 1
                  : 0;

              const occ = side1 && side2 ? 3 : side1 + side2 + corner;
              aoFactor = AO_CURVE[occ];
            }

            aoValues[c] = aoFactor;
            const bright = def.emissive ? 1.0 : face.shade * aoFactor;
            target.col.push(bright, bright, bright);
          }

          if (aoValues[0] + aoValues[2] > aoValues[1] + aoValues[3]) {
            target.idx.push(
              baseVertex,
              baseVertex + 1,
              baseVertex + 2,
              baseVertex,
              baseVertex + 2,
              baseVertex + 3,
            );
          } else {
            target.idx.push(
              baseVertex + 1,
              baseVertex + 2,
              baseVertex + 3,
              baseVertex + 1,
              baseVertex + 3,
              baseVertex,
            );
          }
        }
      }
    }
  }

  return {
    solid: buildGeometry(solid.pos, solid.norm, solid.uv, solid.col, solid.idx),
    foliage: buildGeometry(foliage.pos, foliage.norm, foliage.uv, foliage.col, foliage.idx),
    water: buildGeometry(water.pos, water.norm, water.uv, water.col, water.idx),
    glass: buildGeometry(glass.pos, glass.norm, glass.uv, glass.col, glass.idx),
  };
}
