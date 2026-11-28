/**
 * Geometria física contínua compartilhada do Boqueirão e Ilha do Farol (TASK-COLLISION-5).
 *
 * Fonte única de verdade para os contornos rochosos usados na renderização visual e na geração
 * dos dois colisores sólidos contínuos no `SpatialHashGrid`:
 * 1. `boqueirao_submarine_terrain`: rampa de subida + parede esquerda + fundo do vale + parede direita + rampa de descida.
 * 2. `boqueirao_island_cliff_collider`: promontório emerso e base na linha d'água da Ilha do Farol.
 */

import {
  buildMonotonicSolidPolygonGeometry,
  type PolygonContourPoint,
  type SolidPolygonGeometry,
} from "../solidPolygonGeometry";
import type { CanyonConfig } from "./canyonTypes";

export const BOQUEIRAO_CREST_Y = 190;
export const BOQUEIRAO_VALLEY_FLOOR_Y = 340;
export const BOQUEIRAO_ISLAND_START_X = 25750;
export const BOQUEIRAO_ISLAND_END_X = 26950;
export const BOQUEIRAO_ISLAND_BASELINE_OFFSET_Y = 12;

export const BOQUEIRAO_COLLIDER_IDS = {
  SUBMARINE_TERRAIN: "boqueirao_submarine_terrain",
  ISLAND_CLIFF: "boqueirao_island_cliff_collider",
} as const;

/**
 * Gera a polilinha superior contínua em coordenadas mundiais (X crescente) de todo o maciço
 * submarino do Boqueirão, ligando o leito profundo `deepFloorY` nos extremos às rampas, cristas e vale em V.
 */
export function buildBoqueiraoSubmarineTopProfile(config: CanyonConfig): PolygonContourPoint[] {
  const { deepFloorY, boqueiraoStartX, rampUpEndX, plateauEndX, boqueiraoEndX } = config;
  const rampUpWidth = rampUpEndX - boqueiraoStartX;
  const plateauWidth = plateauEndX - rampUpEndX;
  const rightWallOffsetX = plateauWidth - 640;
  const rampDownWidth = boqueiraoEndX - plateauEndX;
  const dropDepth = deepFloorY - BOQUEIRAO_CREST_Y;

  return [
    { offsetX: boqueiraoStartX, offsetY: deepFloorY },
    { offsetX: boqueiraoStartX + rampUpWidth * 0.25, offsetY: deepFloorY - dropDepth * 0.2 },
    { offsetX: boqueiraoStartX + rampUpWidth * 0.55, offsetY: deepFloorY - dropDepth * 0.5 },
    { offsetX: boqueiraoStartX + rampUpWidth * 0.8, offsetY: deepFloorY - dropDepth * 0.8 },
    { offsetX: rampUpEndX, offsetY: BOQUEIRAO_CREST_Y },
    { offsetX: rampUpEndX + 150, offsetY: BOQUEIRAO_VALLEY_FLOOR_Y },
    { offsetX: rampUpEndX + rightWallOffsetX + 490, offsetY: BOQUEIRAO_VALLEY_FLOOR_Y },
    { offsetX: plateauEndX, offsetY: BOQUEIRAO_CREST_Y },
    { offsetX: plateauEndX + rampDownWidth * 0.2, offsetY: deepFloorY - dropDepth * 0.8 },
    { offsetX: plateauEndX + rampDownWidth * 0.45, offsetY: deepFloorY - dropDepth * 0.5 },
    { offsetX: plateauEndX + rampDownWidth * 0.75, offsetY: deepFloorY - dropDepth * 0.2 },
    { offsetX: boqueiraoEndX, offsetY: deepFloorY },
  ];
}

/**
 * Constrói o colisor sólido contínuo único do relevo submerso do Boqueirão em trapézios convexos.
 * Suprime tampa esquerda/direita/fundo abissal para emendar continuamente ao leito oceânico.
 */
export function buildBoqueiraoSubmarineCollisionGeometry(
  config: CanyonConfig
): SolidPolygonGeometry {
  const topProfile = buildBoqueiraoSubmarineTopProfile(config);
  const abyssY = Math.max(1200, config.deepFloorY + 300);
  const bottomProfile: PolygonContourPoint[] = [
    { offsetX: config.boqueiraoStartX, offsetY: abyssY },
    { offsetX: config.boqueiraoEndX, offsetY: abyssY },
  ];

  return buildMonotonicSolidPolygonGeometry(topProfile, bottomProfile, 0, 0, {
    isBreakableTopSurface: false,
    suppressLeftCap: true,
    suppressRightCap: true,
    suppressBottomEdge: true,
  });
}

/**
 * Gera a polilinha superior exata do promontório emerso da Ilha do Farol em coordenadas mundiais.
 */
export function buildBoqueiraoIslandCliffTopProfile(config: CanyonConfig): PolygonContourPoint[] {
  const { surfaceY, lighthouseX } = config;
  const islandPeakY = surfaceY - 82;

  return [
    { offsetX: BOQUEIRAO_ISLAND_START_X, offsetY: surfaceY },
    { offsetX: BOQUEIRAO_ISLAND_START_X + 220, offsetY: surfaceY - 38 },
    { offsetX: lighthouseX - 90, offsetY: islandPeakY + 16 },
    { offsetX: lighthouseX, offsetY: islandPeakY },
    { offsetX: lighthouseX + 85, offsetY: islandPeakY + 18 },
    { offsetX: BOQUEIRAO_ISLAND_END_X - 190, offsetY: surfaceY - 32 },
    { offsetX: BOQUEIRAO_ISLAND_END_X, offsetY: surfaceY },
  ];
}

/**
 * Constrói o colisor contínuo fiel ao promontório da Ilha do Farol (cumes + linha d'água em `surfaceY + 12`).
 */
export function buildBoqueiraoIslandCliffCollisionGeometry(
  config: CanyonConfig
): SolidPolygonGeometry {
  const topProfile = buildBoqueiraoIslandCliffTopProfile(config);
  const waterlineBottomY = config.surfaceY + BOQUEIRAO_ISLAND_BASELINE_OFFSET_Y;
  const bottomProfile: PolygonContourPoint[] = [
    { offsetX: BOQUEIRAO_ISLAND_START_X, offsetY: waterlineBottomY },
    { offsetX: BOQUEIRAO_ISLAND_END_X, offsetY: waterlineBottomY },
  ];

  return buildMonotonicSolidPolygonGeometry(topProfile, bottomProfile, 0, 0, {
    isBreakableTopSurface: false,
    suppressLeftCap: false,
    suppressRightCap: false,
    suppressBottomEdge: false,
  });
}
