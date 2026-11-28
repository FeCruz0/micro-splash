/**
 * Geometria genérica de decomposição poligonal X-monotônica em trapézios convexos
 * e arestas externas expostas (TASK-COLLISION-3 / TASK-COLLISION-5).
 *
 * Puramente de domínio (zero dependências gráficas), determinística e compartilhada entre:
 * - Icebergs procedurais flutuantes (topo quebrável, contorno emerso + quilhas submersas);
 * - Formações rochosas contínuas do Boqueirão e Ilha do Farol;
 * - Trechos contínuos do fundo oceânico e relevos submarinos (`SUBMARINE_RELIEFS`).
 */

import type { SpatialAABB } from "./spatialHashGrid";

export interface PolygonContourPoint {
  readonly offsetX: number;
  readonly offsetY: number;
}

export const POLYGON_EDGE_TOP = 1;
export const POLYGON_EDGE_BOTTOM = 2;
export const POLYGON_EDGE_LEFT = 4;
export const POLYGON_EDGE_RIGHT = 8;

export type PolygonExternalRegion = "top" | "bottom" | "left_cap" | "right_cap";

export interface ConvexTrapezoidSlice {
  readonly index: number;
  readonly x0: number;
  readonly x1: number;
  readonly topY0: number;
  readonly topY1: number;
  readonly botY0: number;
  readonly botY1: number;
  readonly minY: number;
  readonly maxY: number;
  /** Bitmask de arestas expostas para fora do sólido (`POLYGON_EDGE_*`). */
  readonly externalEdgeMask: number;
  /** Bitmask das costuras verticais internas compartilhadas com fatias vizinhas (`LEFT | RIGHT`). */
  readonly internalEdgeMask: number;
}

export interface PolygonExternalEdge {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  /** Versor normal unitário apontando do sólido PARA FORA. */
  readonly normalX: number;
  readonly normalY: number;
  readonly region: PolygonExternalRegion;
  /** Verdadeiro exclusivamente para a face superior quebrável (ex.: icebergs procedurais). */
  readonly isBreakableSurface: boolean;
}

export interface SolidPolygonGeometry {
  readonly seaLevelY: number;
  readonly bounds: SpatialAABB;
  readonly trapezoids: readonly ConvexTrapezoidSlice[];
  readonly externalEdges: readonly PolygonExternalEdge[];
  readonly minTopY: number;
  readonly maxBottomY: number;
  readonly isBreakableTopSurface: boolean;
  readonly suppressLeftCap: boolean;
  readonly suppressRightCap: boolean;
  readonly suppressBottomEdge: boolean;
}

export interface SolidPolygonBuildOptions {
  /** Marca as arestas superiores (`region === "top"`) como quebráveis pelo salto descendente da baleia. */
  readonly isBreakableTopSurface?: boolean;
  /** Omite tampa vertical externa esquerda e suprime canto de costura na fronteira esquerda do trecho. */
  readonly suppressLeftCap?: boolean;
  /** Omite tampa vertical externa direita e suprime canto de costura na fronteira direita do trecho. */
  readonly suppressRightCap?: boolean;
  /** Omite aresta inferior (leito abissal) e impede escape para baixo através de rocha sólida infinita. */
  readonly suppressBottomEdge?: boolean;
  /** Offset vertical padrão do fallback quando apenas um contorno existir (ex.: +2px em icebergs). */
  readonly baselineOffsetY?: number;
}

interface PolyPoint {
  x: number;
  y: number;
}

const COORD_EPSILON = 1e-4;
const THICKNESS_EPSILON = 1e-4;

function sanitizePolyline(
  points: readonly PolygonContourPoint[],
  baseX: number,
  baseY: number,
  preferMinYOnDuplicate: boolean
): PolyPoint[] {
  const finite: PolyPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p || !Number.isFinite(p.offsetX) || !Number.isFinite(p.offsetY)) {
      continue;
    }
    finite.push({ x: baseX + p.offsetX, y: baseY + p.offsetY });
  }
  if (finite.length === 0) return [];

  let needsSort = false;
  for (let i = 1; i < finite.length; i++) {
    if (finite[i].x < finite[i - 1].x) {
      needsSort = true;
      break;
    }
  }
  if (needsSort) {
    finite.sort((a, b) => a.x - b.x);
  }

  const deduped: PolyPoint[] = [finite[0]];
  for (let i = 1; i < finite.length; i++) {
    const curr = finite[i];
    const prev = deduped[deduped.length - 1];
    if (curr.x - prev.x <= COORD_EPSILON) {
      prev.y = preferMinYOnDuplicate ? Math.min(prev.y, curr.y) : Math.max(prev.y, curr.y);
    } else {
      deduped.push(curr);
    }
  }

  return deduped;
}

function samplePolylineYClamped(poly: readonly PolyPoint[], x: number, fallbackY: number): number {
  if (poly.length === 0) return fallbackY;
  if (x <= poly[0].x + COORD_EPSILON) {
    return poly[0].y;
  }
  const lastIdx = poly.length - 1;
  if (x >= poly[lastIdx].x - COORD_EPSILON) {
    return poly[lastIdx].y;
  }

  for (let i = 0; i < lastIdx; i++) {
    const a = poly[i];
    const b = poly[i + 1];
    if (x >= a.x - COORD_EPSILON && x <= b.x + COORD_EPSILON) {
      const span = b.x - a.x;
      if (span <= COORD_EPSILON) return a.y;
      const t = Math.max(0, Math.min(1, (x - a.x) / span));
      return a.y + (b.y - a.y) * t;
    }
  }

  return fallbackY;
}

function pushExternalEdge(
  edges: PolygonExternalEdge[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  normalX: number,
  normalY: number,
  region: PolygonExternalRegion,
  isBreakableSurface: boolean
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= THICKNESS_EPSILON * THICKNESS_EPSILON) return;

  edges.push({
    x0,
    y0,
    x1,
    y1,
    minX: Math.min(x0, x1),
    maxX: Math.max(x0, x1),
    minY: Math.min(y0, y1),
    maxY: Math.max(y0, y1),
    normalX,
    normalY,
    region,
    isBreakableSurface,
  });
}

/**
 * Constrói a geometria convexa completa de um sólido X-monotônico delimitado pelas polilinhas
 * `topContour` (superfície superior) e `bottomContour` (superfície inferior ou base abissal).
 */
export function buildMonotonicSolidPolygonGeometry(
  topContour: readonly PolygonContourPoint[],
  bottomContour: readonly PolygonContourPoint[],
  baseX: number,
  baseY: number,
  options?: SolidPolygonBuildOptions
): SolidPolygonGeometry {
  const safeBaseX = Number.isFinite(baseX) ? baseX : 0;
  const safeBaseY = Number.isFinite(baseY) ? baseY : 0;
  const baselineOffsetY =
    options?.baselineOffsetY !== undefined && Number.isFinite(options.baselineOffsetY)
      ? options.baselineOffsetY
      : 0;
  const waterlineBaselineY = safeBaseY + baselineOffsetY;
  const isBreakableTopSurface = options?.isBreakableTopSurface === true;
  const suppressLeftCap = options?.suppressLeftCap === true;
  const suppressRightCap = options?.suppressRightCap === true;
  const suppressBottomEdge = options?.suppressBottomEdge === true;

  const topPoly = sanitizePolyline(topContour, safeBaseX, safeBaseY, true);
  const botPoly = sanitizePolyline(bottomContour, safeBaseX, safeBaseY, false);

  if (topPoly.length < 2 && botPoly.length < 2) {
    return {
      seaLevelY: safeBaseY,
      bounds: { minX: safeBaseX, minY: safeBaseY, maxX: safeBaseX, maxY: safeBaseY },
      trapezoids: [],
      externalEdges: [],
      minTopY: safeBaseY,
      maxBottomY: safeBaseY,
      isBreakableTopSurface,
      suppressLeftCap,
      suppressRightCap,
      suppressBottomEdge,
    };
  }

  const rawXs: number[] = [];
  for (let i = 0; i < topPoly.length; i++) rawXs.push(topPoly[i].x);
  for (let i = 0; i < botPoly.length; i++) rawXs.push(botPoly[i].x);
  rawXs.sort((a, b) => a - b);

  const xs: number[] = [];
  for (let i = 0; i < rawXs.length; i++) {
    const x = rawXs[i];
    if (xs.length === 0 || x - xs[xs.length - 1] > COORD_EPSILON) {
      xs.push(x);
    }
  }

  if (xs.length < 2) {
    const x = xs[0] ?? safeBaseX;
    return {
      seaLevelY: safeBaseY,
      bounds: { minX: x, minY: safeBaseY, maxX: x, maxY: safeBaseY },
      trapezoids: [],
      externalEdges: [],
      minTopY: safeBaseY,
      maxBottomY: safeBaseY,
      isBreakableTopSurface,
      suppressLeftCap,
      suppressRightCap,
      suppressBottomEdge,
    };
  }

  const rawTopY = new Array<number>(xs.length);
  const rawBotY = new Array<number>(xs.length);
  const topFallbackY = topPoly.length >= 2 ? topPoly[0].y : (botPoly[0]?.y ?? waterlineBaselineY);
  const botFallbackY =
    botPoly.length >= 2 ? botPoly[0].y : (topPoly[topPoly.length - 1]?.y ?? waterlineBaselineY);

  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    const tY = samplePolylineYClamped(topPoly, x, topFallbackY);
    const bY = samplePolylineYClamped(botPoly, x, botFallbackY);
    if (tY <= bY) {
      rawTopY[i] = tY;
      rawBotY[i] = bY;
    } else {
      rawTopY[i] = bY;
      rawBotY[i] = tY;
    }
  }

  const draftSlices: Array<{
    x0: number;
    x1: number;
    topY0: number;
    topY1: number;
    botY0: number;
    botY1: number;
  }> = [];

  for (let i = 0; i < xs.length - 1; i++) {
    const x0 = xs[i];
    const x1 = xs[i + 1];
    if (x1 - x0 <= COORD_EPSILON) continue;

    const topY0 = rawTopY[i];
    const topY1 = rawTopY[i + 1];
    const botY0 = rawBotY[i];
    const botY1 = rawBotY[i + 1];

    const h0 = botY0 - topY0;
    const h1 = botY1 - topY1;
    if (h0 <= THICKNESS_EPSILON && h1 <= THICKNESS_EPSILON) continue;

    draftSlices.push({ x0, x1, topY0, topY1, botY0, botY1 });
  }

  if (draftSlices.length === 0) {
    const minX = xs[0];
    const maxX = xs[xs.length - 1];
    const minY = Math.min(...rawTopY);
    const maxY = Math.max(...rawBotY);
    return {
      seaLevelY: safeBaseY,
      bounds: { minX, minY, maxX, maxY },
      trapezoids: [],
      externalEdges: [],
      minTopY: minY,
      maxBottomY: maxY,
      isBreakableTopSurface,
      suppressLeftCap,
      suppressRightCap,
      suppressBottomEdge,
    };
  }

  const trapezoids: ConvexTrapezoidSlice[] = new Array(draftSlices.length);
  const externalEdges: PolygonExternalEdge[] = [];

  let boundsMinX = Infinity;
  let boundsMaxX = -Infinity;
  let boundsMinY = Infinity;
  let boundsMaxY = -Infinity;

  for (let i = 0; i < draftSlices.length; i++) {
    const s = draftSlices[i];
    const prev = i > 0 ? draftSlices[i - 1] : null;
    const next = i < draftSlices.length - 1 ? draftSlices[i + 1] : null;

    const hasInternalLeft =
      prev !== null &&
      Math.abs(prev.x1 - s.x0) <= COORD_EPSILON &&
      Math.min(prev.botY1, s.botY0) - Math.max(prev.topY1, s.topY0) > THICKNESS_EPSILON;

    const hasInternalRight =
      next !== null &&
      Math.abs(next.x0 - s.x1) <= COORD_EPSILON &&
      Math.min(next.botY0, s.botY1) - Math.max(next.topY0, s.topY1) > THICKNESS_EPSILON;

    const internalEdgeMask =
      (hasInternalLeft ? POLYGON_EDGE_LEFT : 0) | (hasInternalRight ? POLYGON_EDGE_RIGHT : 0);

    const hasExternalLeft =
      !suppressLeftCap && !hasInternalLeft && s.botY0 - s.topY0 > THICKNESS_EPSILON;
    const hasExternalRight =
      !suppressRightCap && !hasInternalRight && s.botY1 - s.topY1 > THICKNESS_EPSILON;

    const externalEdgeMask =
      POLYGON_EDGE_TOP |
      (suppressBottomEdge ? 0 : POLYGON_EDGE_BOTTOM) |
      (hasExternalLeft ? POLYGON_EDGE_LEFT : 0) |
      (hasExternalRight ? POLYGON_EDGE_RIGHT : 0);

    const minY = Math.min(s.topY0, s.topY1);
    const maxY = Math.max(s.botY0, s.botY1);

    boundsMinX = Math.min(boundsMinX, s.x0);
    boundsMaxX = Math.max(boundsMaxX, s.x1);
    boundsMinY = Math.min(boundsMinY, minY);
    boundsMaxY = Math.max(boundsMaxY, maxY);

    trapezoids[i] = {
      index: i,
      x0: s.x0,
      x1: s.x1,
      topY0: s.topY0,
      topY1: s.topY1,
      botY0: s.botY0,
      botY1: s.botY1,
      minY,
      maxY,
      externalEdgeMask,
      internalEdgeMask,
    };

    if (hasExternalLeft) {
      pushExternalEdge(externalEdges, s.x0, s.topY0, s.x0, s.botY0, -1, 0, "left_cap", false);
    }
    if (hasExternalRight) {
      pushExternalEdge(externalEdges, s.x1, s.topY1, s.x1, s.botY1, 1, 0, "right_cap", false);
    }
  }

  // Arestas externas superiores contínuas
  if (topPoly.length >= 2) {
    const firstBotX = draftSlices[0].x0;
    const lastBotX = draftSlices[draftSlices.length - 1].x1;
    if (topPoly[0].x - firstBotX > COORD_EPSILON) {
      const dx = topPoly[0].x - firstBotX;
      pushExternalEdge(
        externalEdges,
        firstBotX,
        topPoly[0].y,
        topPoly[0].x,
        topPoly[0].y,
        0,
        dx > 0 ? -1 : 1,
        "top",
        isBreakableTopSurface
      );
    }

    for (let i = 0; i < topPoly.length - 1; i++) {
      const a = topPoly[i];
      const b = topPoly[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len <= THICKNESS_EPSILON) continue;
      pushExternalEdge(
        externalEdges,
        a.x,
        a.y,
        b.x,
        b.y,
        dy / len,
        -dx / len,
        "top",
        isBreakableTopSurface
      );
    }

    const topLast = topPoly[topPoly.length - 1];
    if (lastBotX - topLast.x > COORD_EPSILON) {
      pushExternalEdge(
        externalEdges,
        topLast.x,
        topLast.y,
        lastBotX,
        topLast.y,
        0,
        -1,
        "top",
        isBreakableTopSurface
      );
    }
  } else {
    for (let i = 0; i < trapezoids.length; i++) {
      const t = trapezoids[i];
      const dx = t.x1 - t.x0;
      const dy = t.topY1 - t.topY0;
      const len = Math.hypot(dx, dy);
      if (len <= THICKNESS_EPSILON) continue;
      pushExternalEdge(
        externalEdges,
        t.x0,
        t.topY0,
        t.x1,
        t.topY1,
        dy / len,
        -dx / len,
        "top",
        false
      );
    }
  }

  // Arestas externas inferiores (omitidas para terrenos/leito estendidos até o abismo)
  if (!suppressBottomEdge) {
    if (botPoly.length >= 2) {
      const firstTopX = draftSlices[0].x0;
      const lastTopX = draftSlices[draftSlices.length - 1].x1;
      if (botPoly[0].x - firstTopX > COORD_EPSILON) {
        pushExternalEdge(
          externalEdges,
          firstTopX,
          botPoly[0].y,
          botPoly[0].x,
          botPoly[0].y,
          0,
          1,
          "bottom",
          false
        );
      }

      for (let i = 0; i < botPoly.length - 1; i++) {
        const a = botPoly[i];
        const b = botPoly[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len <= THICKNESS_EPSILON) continue;
        pushExternalEdge(externalEdges, a.x, a.y, b.x, b.y, -dy / len, dx / len, "bottom", false);
      }

      const botLast = botPoly[botPoly.length - 1];
      if (lastTopX - botLast.x > COORD_EPSILON) {
        pushExternalEdge(
          externalEdges,
          botLast.x,
          botLast.y,
          lastTopX,
          botLast.y,
          0,
          1,
          "bottom",
          false
        );
      }
    } else {
      for (let i = 0; i < trapezoids.length; i++) {
        const t = trapezoids[i];
        const dx = t.x1 - t.x0;
        const dy = t.botY1 - t.botY0;
        const len = Math.hypot(dx, dy);
        if (len <= THICKNESS_EPSILON) continue;
        pushExternalEdge(
          externalEdges,
          t.x0,
          t.botY0,
          t.x1,
          t.botY1,
          -dy / len,
          dx / len,
          "bottom",
          false
        );
      }
    }
  }

  return {
    seaLevelY: safeBaseY,
    bounds: {
      minX: boundsMinX,
      minY: boundsMinY,
      maxX: boundsMaxX,
      maxY: boundsMaxY,
    },
    trapezoids,
    externalEdges,
    minTopY: boundsMinY,
    maxBottomY: boundsMaxY,
    isBreakableTopSurface,
    suppressLeftCap,
    suppressRightCap,
    suppressBottomEdge,
  };
}
