/**
 * Geometria física contínua do fundo oceânico e relevos submarinos (TASK-COLLISION-5).
 *
 * Particiona todo o leito navegável [-200 .. 30.400] em trechos estáticos contíguos no
 * `SpatialHashGrid`, derivando a superfície física dos relevos diretamente das mesmas polilinhas
 * de `generateReliefPolygonPoints` e emendando sem lacunas nem sobreposição às fronteiras do Boqueirão.
 */

import { GAME_CONFIG } from "../config";
import { getSpatialGrid, type SpatialAABB } from "./spatialHashGrid";
import {
  buildMonotonicSolidPolygonGeometry,
  type PolygonContourPoint,
  type SolidPolygonGeometry,
} from "./solidPolygonGeometry";
import { SUBMARINE_RELIEFS, generateReliefPolygonPoints } from "./oceanFloorTopography";

export const OCEAN_FLOOR_WORLD_MIN_X = -200;
export const OCEAN_FLOOR_WORLD_MAX_X = GAME_CONFIG.ROUTE_TOTAL_DISTANCE + 400;
export const OCEAN_FLOOR_BOQUEIRAO_GAP = { startX: 25400, endX: 27300 } as const;
export const OCEAN_FLOOR_MAX_FLAT_CHUNK_WIDTH = 1000;
export const OCEAN_FLOOR_SENTINEL_ID = "ocean_floor_chunk_0";

export interface OceanFloorCollisionChunk {
  readonly id: string;
  readonly startX: number;
  readonly endX: number;
  readonly hasRelief: boolean;
  readonly reliefName?: string;
  readonly geometry: SolidPolygonGeometry;
}

export interface OceanFloorCollisionBuildOptions {
  readonly worldMinX?: number;
  readonly worldMaxX?: number;
  readonly maxFlatChunkWidth?: number;
  readonly excludedInterval?: { readonly startX: number; readonly endX: number } | null;
}

const floorProbeBoxScratch: SpatialAABB = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

function isSeabedOrBoqueiraoFloorEntity(candidate: unknown): boolean {
  if (!candidate || typeof candidate !== "object") return false;
  const entry = candidate as {
    id?: string;
    tag?: string;
    tags?: readonly string[];
    is?: (tagName: string) => boolean;
  };
  if (entry.tag === "ocean_seabed" || entry.tag === "boqueirao_rock_collider") {
    return true;
  }
  if (typeof entry.id === "string") {
    if (entry.id.startsWith("ocean_floor_chunk_") || entry.id === "boqueirao_submarine_terrain") {
      return true;
    }
  }
  if (typeof entry.is === "function") {
    if (entry.is("ocean_seabed") || entry.is("boqueirao_rock_collider")) {
      return true;
    }
  }
  if (Array.isArray(entry.tags)) {
    return entry.tags.includes("ocean_seabed") || entry.tags.includes("boqueirao_rock_collider");
  }
  return false;
}

/**
 * Indica se há colisor físico contínuo do fundo oceânico (ou maciço submarino do Boqueirão)
 * ativo no `SpatialHashGrid` — globalmente (sem argumentos) ou cobrindo localmente `playerX`.
 * Usado por `playerPhysics.ts` para manter autoridade física única e segura mesmo em inicialização parcial.
 */
export function hasActiveOceanFloorColliders(playerX?: number, floorBaseY?: number): boolean {
  const spatialGrid = getSpatialGrid();
  if (!spatialGrid) return false;

  if (typeof playerX === "number" && Number.isFinite(playerX)) {
    const safeMaxY =
      typeof floorBaseY === "number" && Number.isFinite(floorBaseY)
        ? Math.max(1200, floorBaseY + 120)
        : 1500;
    floorProbeBoxScratch.minX = playerX - 2;
    floorProbeBoxScratch.minY = 120;
    floorProbeBoxScratch.maxX = playerX + 2;
    floorProbeBoxScratch.maxY = safeMaxY;
    const candidates = spatialGrid.queryAABB(floorProbeBoxScratch);
    for (let i = 0; i < candidates.length; i++) {
      if (isSeabedOrBoqueiraoFloorEntity(candidates[i])) {
        return true;
      }
    }
    return false;
  }

  if (spatialGrid.has(OCEAN_FLOOR_SENTINEL_ID)) {
    return true;
  }
  if (spatialGrid.getStats().entityCount === 0) {
    return false;
  }
  floorProbeBoxScratch.minX = OCEAN_FLOOR_WORLD_MIN_X;
  floorProbeBoxScratch.minY = 120;
  floorProbeBoxScratch.maxX = OCEAN_FLOOR_WORLD_MAX_X;
  floorProbeBoxScratch.maxY = 1500;
  const fallbackCandidates = spatialGrid.queryAABB(floorProbeBoxScratch);
  for (let i = 0; i < fallbackCandidates.length; i++) {
    if (isSeabedOrBoqueiraoFloorEntity(fallbackCandidates[i])) {
      return true;
    }
  }
  return false;
}

function buildFloorChunk(
  index: number,
  startX: number,
  endX: number,
  topProfile: readonly PolygonContourPoint[],
  floorBaseY: number,
  worldMinX: number,
  worldMaxX: number,
  hasRelief: boolean,
  reliefName?: string
): OceanFloorCollisionChunk {
  const abyssY = Math.max(1200, floorBaseY + 300);
  const bottomProfile: PolygonContourPoint[] = [
    { offsetX: startX, offsetY: abyssY },
    { offsetX: endX, offsetY: abyssY },
  ];

  const geometry = buildMonotonicSolidPolygonGeometry(topProfile, bottomProfile, 0, 0, {
    isBreakableTopSurface: false,
    suppressLeftCap: startX > worldMinX,
    suppressRightCap: endX < worldMaxX,
    suppressBottomEdge: true,
  });

  return {
    id: `ocean_floor_chunk_${index}`,
    startX,
    endX,
    hasRelief,
    ...(reliefName ? { reliefName } : {}),
    geometry,
  };
}

/**
 * Constrói todos os trechos estáticos contíguos do leito marinho + `SUBMARINE_RELIEFS`
 * respeitando a janela do Boqueirão [25.400m..27.300m] sem sobreposições ou lacunas.
 */
export function buildOceanFloorCollisionChunks(
  floorBaseY: number,
  options?: OceanFloorCollisionBuildOptions
): OceanFloorCollisionChunk[] {
  const worldMinX = options?.worldMinX ?? OCEAN_FLOOR_WORLD_MIN_X;
  const worldMaxX = options?.worldMaxX ?? OCEAN_FLOOR_WORLD_MAX_X;
  const maxFlatChunkWidth = Math.max(
    100,
    options?.maxFlatChunkWidth ?? OCEAN_FLOOR_MAX_FLAT_CHUNK_WIDTH
  );
  const excluded =
    options?.excludedInterval === undefined ? OCEAN_FLOOR_BOQUEIRAO_GAP : options.excludedInterval;

  const sortedReliefs = SUBMARINE_RELIEFS.slice().sort((a, b) => a.startX - b.startX);
  const chunks: OceanFloorCollisionChunk[] = [];
  let chunkIndex = 0;

  const emitFlatSpan = (spanStartX: number, spanEndX: number): void => {
    let cursorX = spanStartX;
    while (cursorX < spanEndX - 1e-4) {
      const nextX = Math.min(spanEndX, cursorX + maxFlatChunkWidth);
      chunks.push(
        buildFloorChunk(
          chunkIndex++,
          cursorX,
          nextX,
          [
            { offsetX: cursorX, offsetY: floorBaseY },
            { offsetX: nextX, offsetY: floorBaseY },
          ],
          floorBaseY,
          worldMinX,
          worldMaxX,
          false
        )
      );
      cursorX = nextX;
    }
  };

  const populateInterval = (intervalStartX: number, intervalEndX: number): void => {
    let cursorX = intervalStartX;
    for (let i = 0; i < sortedReliefs.length; i++) {
      const relief = sortedReliefs[i];
      const rStartX = relief.startX;
      const rEndX = relief.startX + relief.width;
      if (rEndX <= intervalStartX || rStartX >= intervalEndX) continue;

      const clampedStartX = Math.max(intervalStartX, rStartX);
      const clampedEndX = Math.min(intervalEndX, rEndX);
      if (clampedStartX > cursorX + 1e-4) {
        emitFlatSpan(cursorX, clampedStartX);
      }

      const rawPoly = generateReliefPolygonPoints(relief, floorBaseY);
      const upperVerts = rawPoly.slice(1, -1).map((pt) => ({
        offsetX: relief.startX + pt.x,
        offsetY: pt.y,
      }));
      chunks.push(
        buildFloorChunk(
          chunkIndex++,
          clampedStartX,
          clampedEndX,
          upperVerts,
          floorBaseY,
          worldMinX,
          worldMaxX,
          true,
          relief.name
        )
      );
      cursorX = Math.max(cursorX, clampedEndX);
    }

    if (cursorX < intervalEndX - 1e-4) {
      emitFlatSpan(cursorX, intervalEndX);
    }
  };

  if (excluded && excluded.startX < worldMaxX && excluded.endX > worldMinX) {
    if (excluded.startX > worldMinX) {
      populateInterval(worldMinX, Math.min(worldMaxX, excluded.startX));
    }
    if (excluded.endX < worldMaxX) {
      populateInterval(Math.max(worldMinX, excluded.endX), worldMaxX);
    }
  } else {
    populateInterval(worldMinX, worldMaxX);
  }

  return chunks;
}
