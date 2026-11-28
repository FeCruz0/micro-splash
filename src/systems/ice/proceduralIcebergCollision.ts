/**
 * Decomposição convexa determinística e geometria de colisão dos icebergs procedurais (TASK-COLLISION-3).
 *
 * Delega à primitiva genérica `buildMonotonicSolidPolygonGeometry` em `solidPolygonGeometry.ts`,
 * preservando integralmente os contratos, máscaras e regras de quebra dos icebergs.
 */

import {
  POLYGON_EDGE_BOTTOM,
  POLYGON_EDGE_LEFT,
  POLYGON_EDGE_RIGHT,
  POLYGON_EDGE_TOP,
  buildMonotonicSolidPolygonGeometry,
  type ConvexTrapezoidSlice,
  type PolygonContourPoint,
  type PolygonExternalEdge,
  type PolygonExternalRegion,
  type SolidPolygonGeometry,
} from "../solidPolygonGeometry";

export type IcebergCollisionContourPoint = PolygonContourPoint;

export const ICEBERG_EDGE_TOP = POLYGON_EDGE_TOP;
export const ICEBERG_EDGE_BOTTOM = POLYGON_EDGE_BOTTOM;
export const ICEBERG_EDGE_LEFT = POLYGON_EDGE_LEFT;
export const ICEBERG_EDGE_RIGHT = POLYGON_EDGE_RIGHT;

export type IcebergExternalRegion = PolygonExternalRegion;
export type IcebergConvexTrapezoid = ConvexTrapezoidSlice;
export type IcebergExternalEdge = PolygonExternalEdge;
export type IcebergCollisionGeometry = SolidPolygonGeometry;

/**
 * Constrói a geometria convexa completa de colisão de um iceberg a partir dos contornos visuais
 * `surfaceContour` (acima/na linha d'água) e `submergedContour` (quilhas e reentrâncias submersas).
 */
export function buildProceduralIcebergCollisionGeometry(
  surfaceContour: readonly IcebergCollisionContourPoint[],
  submergedContour: readonly IcebergCollisionContourPoint[],
  baseX: number,
  seaLevelY: number
): IcebergCollisionGeometry {
  return buildMonotonicSolidPolygonGeometry(surfaceContour, submergedContour, baseX, seaLevelY, {
    isBreakableTopSurface: true,
    suppressLeftCap: false,
    suppressRightCap: false,
    suppressBottomEdge: false,
    baselineOffsetY: 2,
  });
}
