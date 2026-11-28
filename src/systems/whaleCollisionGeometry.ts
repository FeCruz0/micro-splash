/**
 * Geometria física orientada da baleia-jubarte (TASK-COLLISION-2).
 *
 * Separa explicitamente:
 * - Geometria SÓLIDA (narrow-phase): cápsula orientada ao longo do eixo longitudinal do tronco.
 * - Área de TRIGGERS (coleta, lixo, redes, bolsões de ar): AABB legada projetada de 108×38 px,
 *   preservada integralmente para não alterar regras de interação não sólida.
 * - AABB conservadora (broad-phase): união da AABB da cápsula com a área legada dos triggers.
 *
 * Todas as funções são puras e livres de alocação por chamada (usam buffers fornecidos pelo chamador).
 *
 * Preparação para colisores poligonais (TASK-COLLISION-3):
 * - O contrato `SolidContactManifold` desacopla a geração de normal/profundidade da resolução física.
 * - Futuros trapézios/segmentos X-monotônicos dos icebergs preencherão o mesmo `SolidContactManifold`
 *   (apontando a normal do obstáculo para fora em direção à baleia).
 * - Na decomposição convexa de um mesmo iceberg, arestas internas compartilhadas entre trapézios
 *   adjacentes deverão portar flag de aresta interna (ex.: `internalEdgeMask`) para serem ignoradas
 *   na geração de normais, evitando repulsão artificial nas costuras internas da silhueta.
 */

import type { SpatialAABB } from "./spatialHashGrid";
import type {
  ConvexTrapezoidSlice,
  PolygonExternalEdge,
  SolidPolygonGeometry,
} from "./solidPolygonGeometry";

/**
 * Calibração da cápsula a partir do sprite real `public/sprites/whale.png`
 * (frames de 128×64 px, âncora 0.5/0.5, escala de runtime ≈ 1.0 com variação de ±~10% apenas visual).
 *
 * Perfil medido (frame 0, coordenadas locais relativas ao pivô do sprite, +x = focinho):
 * - Flukes/pedúnculo fino: x ∈ [-59, -26], espessura 10–19 px  → excluídos da cápsula.
 * - Tronco útil: x ∈ [-14, +40], espessura 33 → 23 px (≈ 40 px no pico, incluindo peitoral).
 * - Cabeça afunilando: x ∈ [+40, +57], espessura 23 → 0 px.
 *
 * A cápsula usa raio 15 (diâmetro 30 ≈ espessura do tronco ao longo da região coberta) e segmento
 * longitudinal de x = -12 a x = +34 (centro físico em +11, comprimento total 76 px), cobrindo tórax
 * e cabeça sem incluir as pontas animadas da cauda e das nadadeiras.
 */
export const WHALE_PHYSICS_CAPSULE = {
  RADIUS: 15,
  REAR_ANCHOR_OFFSET: -12,
  FRONT_ANCHOR_OFFSET: 34,
} as const;

/** Semieixos da área legada de triggers (hitbox anterior de 108×38 px), preservada sem alterações. */
export const WHALE_TRIGGER_AREA = {
  HALF_WIDTH: 54,
  HALF_HEIGHT: 19,
} as const;

export interface WhaleCapsule {
  /** Pivô do sprite (posição do GameObject). */
  pivotX: number;
  pivotY: number;
  /** Centro físico (ponto médio do segmento longitudinal). */
  centerX: number;
  centerY: number;
  radius: number;
  /** Versor unitário apontando para o focinho (já considera espelhamento horizontal). */
  headingX: number;
  headingY: number;
  /** Extremidade traseira do segmento. */
  startX: number;
  startY: number;
  /** Extremidade dianteira do segmento. */
  endX: number;
  endY: number;
  /** Semi-extensões da AABB conservadora que contém a cápsula. */
  extentX: number;
  extentY: number;
  /** AABB conservadora que contém integralmente a cápsula. */
  bounds: SpatialAABB;
}

export interface CapsuleTranslation {
  translationX: number;
  translationY: number;
}

export type SolidSurfaceKind = "ice" | "obstacle" | "ship" | "trawler" | "terrain" | "seabed";

export interface SolidContactMetadata {
  obstacleId?: string;
  surfaceKind?: SolidSurfaceKind;
  obstacleVelocityX?: number;
  obstacleVelocityY?: number;
}

/**
 * Contrato tipado e reutilizável para contatos sólidos (AABB, polígonos convexos ou segmentos).
 * Convenção da normal: vetor unitário finito `(normalX, normalY)` apontando DO obstáculo PARA a baleia.
 */
export interface SolidContactManifold {
  hasCollision: boolean;
  obstacleId: string;
  surfaceKind: SolidSurfaceKind;
  normalX: number;
  normalY: number;
  penetrationDepth: number;
  translationX: number;
  translationY: number;
  contactX: number;
  contactY: number;
  segmentPointX: number;
  segmentPointY: number;
  obstacleVelocityX: number;
  obstacleVelocityY: number;
  /** Verdadeiro quando o contato atingiu a superfície superior/emersa quebrável (icebergs procedurais). */
  isTopSurfaceContact: boolean;
}

export interface VelocityResolutionResult {
  wasApproaching: boolean;
  normalVelocity: number;
  tangentialVelocityX: number;
  tangentialVelocityY: number;
  nextVelocityX: number;
  nextVelocityY: number;
}

const DEGREES_TO_RADIANS = Math.PI / 180;
const EXIT_SEARCH_ITERATIONS = 24;
const EXIT_SEARCH_MARGIN = 1e-6;
const DEGENERATE_DISTANCE_SQ_EPSILON = 1e-14;
const CLEARANCE_EPSILON = 1e-6;
const INV_SQRT2 = Math.SQRT1_2;
const CONCAVE_RELAXATION_PASSES = 3;

const segPairScratch = {
  ax: 0,
  ay: 0,
  bx: 0,
  by: 0,
  distSq: Infinity,
};

let activeCollisionSweepResetHandler: (() => void) | null = null;

/** Registra o callback de reset de pose varrida da cena ativa (desacoplado de playerPhysics/presentationMode). */
export function registerCollisionSweepResetCallback(handler: (() => void) | null): void {
  activeCollisionSweepResetHandler = handler;
}

/** Reinicia o estado de pose anterior usado na broad-phase varrida após teletransporte ou respawn. */
export function resetActiveCollisionSweepState(): void {
  activeCollisionSweepResetHandler?.();
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

export function createSolidContactManifold(): SolidContactManifold {
  return {
    hasCollision: false,
    obstacleId: "",
    surfaceKind: "obstacle",
    normalX: 0,
    normalY: -1,
    penetrationDepth: 0,
    translationX: 0,
    translationY: 0,
    contactX: 0,
    contactY: 0,
    segmentPointX: 0,
    segmentPointY: 0,
    obstacleVelocityX: 0,
    obstacleVelocityY: 0,
    isTopSurfaceContact: false,
  };
}

export function createVelocityResolutionResult(): VelocityResolutionResult {
  return {
    wasApproaching: false,
    normalVelocity: 0,
    tangentialVelocityX: 0,
    tangentialVelocityY: 0,
    nextVelocityX: 0,
    nextVelocityY: 0,
  };
}

export function createWhaleCapsule(): WhaleCapsule {
  return {
    pivotX: 0,
    pivotY: 0,
    centerX: 0,
    centerY: 0,
    radius: WHALE_PHYSICS_CAPSULE.RADIUS,
    headingX: 1,
    headingY: 0,
    startX: 0,
    startY: 0,
    endX: 0,
    endY: 0,
    extentX: 0,
    extentY: 0,
    bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
  };
}

export function createCapsuleTranslation(): CapsuleTranslation {
  return { translationX: 0, translationY: 0 };
}

/**
 * Recalcula a cápsula orientada. Único ponto de conversão graus → radianos.
 *
 * @param rotationDegrees Rotação visual em graus já ajustada pela direção (mesma convenção de
 *   `PlayerController.getFacingAdjustedAngle`): positivo = focinho para baixo quando virada à direita.
 * @param facingRight Quando falso o sprite está espelhado e o focinho aponta para -x.
 */
export function updateWhaleCapsule(
  capsule: WhaleCapsule,
  pivotX: number,
  pivotY: number,
  rotationDegrees: number,
  facingRight: boolean
): WhaleCapsule {
  const radians = rotationDegrees * DEGREES_TO_RADIANS;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const headingX = facingRight ? cosine : -cosine;
  const headingY = facingRight ? sine : -sine;

  const rear = WHALE_PHYSICS_CAPSULE.REAR_ANCHOR_OFFSET;
  const front = WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET;
  const radius = WHALE_PHYSICS_CAPSULE.RADIUS;

  capsule.pivotX = pivotX;
  capsule.pivotY = pivotY;
  capsule.radius = radius;
  capsule.headingX = headingX;
  capsule.headingY = headingY;
  capsule.startX = pivotX + headingX * rear;
  capsule.startY = pivotY + headingY * rear;
  capsule.endX = pivotX + headingX * front;
  capsule.endY = pivotY + headingY * front;
  capsule.centerX = (capsule.startX + capsule.endX) * 0.5;
  capsule.centerY = (capsule.startY + capsule.endY) * 0.5;
  refreshCapsuleBounds(capsule);
  return capsule;
}

function refreshCapsuleBounds(capsule: WhaleCapsule): void {
  const radius = capsule.radius;
  const minSegmentX = Math.min(capsule.startX, capsule.endX);
  const maxSegmentX = Math.max(capsule.startX, capsule.endX);
  const minSegmentY = Math.min(capsule.startY, capsule.endY);
  const maxSegmentY = Math.max(capsule.startY, capsule.endY);
  capsule.bounds.minX = minSegmentX - radius;
  capsule.bounds.maxX = maxSegmentX + radius;
  capsule.bounds.minY = minSegmentY - radius;
  capsule.bounds.maxY = maxSegmentY + radius;
  capsule.extentX = (capsule.bounds.maxX - capsule.bounds.minX) * 0.5;
  capsule.extentY = (capsule.bounds.maxY - capsule.bounds.minY) * 0.5;
}

/** Desloca a cápsula inteira (após correção de posição) sem recalcular trigonometria. */
export function translateWhaleCapsule(capsule: WhaleCapsule, dx: number, dy: number): void {
  capsule.pivotX += dx;
  capsule.pivotY += dy;
  capsule.centerX += dx;
  capsule.centerY += dy;
  capsule.startX += dx;
  capsule.startY += dy;
  capsule.endX += dx;
  capsule.endY += dy;
  capsule.bounds.minX += dx;
  capsule.bounds.maxX += dx;
  capsule.bounds.minY += dy;
  capsule.bounds.maxY += dy;
}

/**
 * Área legada de triggers: AABB projetada da hitbox anterior de 108×38 px.
 * Matemática idêntica à utilizada antes da TASK-COLLISION-2 (usa o ângulo visual do GameObject).
 */
export function computeLegacyTriggerBounds(
  out: SpatialAABB,
  pivotX: number,
  pivotY: number,
  angleDegrees: number
): SpatialAABB {
  const radians = angleDegrees * DEGREES_TO_RADIANS;
  const absCos = Math.abs(Math.cos(radians));
  const absSin = Math.abs(Math.sin(radians));
  const halfWidth =
    WHALE_TRIGGER_AREA.HALF_WIDTH * absCos + WHALE_TRIGGER_AREA.HALF_HEIGHT * absSin;
  const halfHeight =
    WHALE_TRIGGER_AREA.HALF_WIDTH * absSin + WHALE_TRIGGER_AREA.HALF_HEIGHT * absCos;
  out.minX = pivotX - halfWidth;
  out.minY = pivotY - halfHeight;
  out.maxX = pivotX + halfWidth;
  out.maxY = pivotY + halfHeight;
  return out;
}

/** AABB conservadora de broad-phase = união das áreas de trigger e da cápsula sólida. */
export function unionBounds(
  out: SpatialAABB,
  first: SpatialAABB,
  second: SpatialAABB
): SpatialAABB {
  out.minX = Math.min(first.minX, second.minX);
  out.minY = Math.min(first.minY, second.minY);
  out.maxX = Math.max(first.maxX, second.maxX);
  out.maxY = Math.max(first.maxY, second.maxY);
  return out;
}

function pointBoxDistanceSq(px: number, py: number, box: SpatialAABB): number {
  const dx = px < box.minX ? box.minX - px : px > box.maxX ? px - box.maxX : 0;
  const dy = py < box.minY ? box.minY - py : py > box.maxY ? py - box.maxY : 0;
  return dx * dx + dy * dy;
}

function pointSegmentDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lengthSq = abx * abx + aby * aby;
  let t = 0;
  if (lengthSq > 0) {
    t = ((px - ax) * abx + (py - ay) * aby) / lengthSq;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
  }
  const cx = ax + abx * t - px;
  const cy = ay + aby * t - py;
  return cx * cx + cy * cy;
}

/** Clipping de Liang–Barsky: o segmento (inclusive extremidades) intersecta a AABB? */
function segmentIntersectsBox(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  box: SpatialAABB
): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;

  if (dx === 0) {
    if (ax < box.minX || ax > box.maxX) return false;
  } else {
    let ta = (box.minX - ax) / dx;
    let tb = (box.maxX - ax) / dx;
    if (ta > tb) {
      const swap = ta;
      ta = tb;
      tb = swap;
    }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return false;
  }

  if (dy === 0) {
    if (ay < box.minY || ay > box.maxY) return false;
  } else {
    let ta = (box.minY - ay) / dy;
    let tb = (box.maxY - ay) / dy;
    if (ta > tb) {
      const swap = ta;
      ta = tb;
      tb = swap;
    }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return false;
  }
  return true;
}

/**
 * Distância quadrática exata entre um segmento e uma AABB. Retorna 0 quando há intersecção
 * (inclui contenção completa do segmento); caso contrário o mínimo ocorre entre uma
 * extremidade e a caixa ou entre um canto da caixa e o segmento.
 */
export function segmentBoxDistanceSq(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  box: SpatialAABB
): number {
  if (segmentIntersectsBox(ax, ay, bx, by, box)) return 0;
  let best = pointBoxDistanceSq(ax, ay, box);
  const endDistance = pointBoxDistanceSq(bx, by, box);
  if (endDistance < best) best = endDistance;
  let candidate = pointSegmentDistanceSq(box.minX, box.minY, ax, ay, bx, by);
  if (candidate < best) best = candidate;
  candidate = pointSegmentDistanceSq(box.maxX, box.minY, ax, ay, bx, by);
  if (candidate < best) best = candidate;
  candidate = pointSegmentDistanceSq(box.minX, box.maxY, ax, ay, bx, by);
  if (candidate < best) best = candidate;
  candidate = pointSegmentDistanceSq(box.maxX, box.maxY, ax, ay, bx, by);
  if (candidate < best) best = candidate;
  return best;
}

/**
 * Narrow-phase: a cápsula (opcionalmente deslocada) sobrepõe estritamente a AABB sólida?
 * Tangência exata (distância == raio) NÃO é sobreposição, mantendo a semântica do resolvedor anterior.
 */
export function capsuleOverlapsBox(
  capsule: WhaleCapsule,
  box: SpatialAABB,
  offsetX: number = 0,
  offsetY: number = 0
): boolean {
  const radius = capsule.radius;
  if (
    capsule.bounds.maxX + offsetX <= box.minX ||
    capsule.bounds.minX + offsetX >= box.maxX ||
    capsule.bounds.maxY + offsetY <= box.minY ||
    capsule.bounds.minY + offsetY >= box.maxY
  ) {
    return false;
  }
  return (
    segmentBoxDistanceSq(
      capsule.startX + offsetX,
      capsule.startY + offsetY,
      capsule.endX + offsetX,
      capsule.endY + offsetY,
      box
    ) <
    radius * radius
  );
}

function findExitDistance(
  capsule: WhaleCapsule,
  box: SpatialAABB,
  directionX: number,
  directionY: number,
  upperBound: number
): number {
  // O conjunto de deslocamentos sobrepostos ao longo de uma reta é um intervalo (diferença de Minkowski
  // convexa) contendo 0; logo a bisseção entre "sobreposto" e "livre" converge para a saída exata.
  let low = 0;
  let high = upperBound + EXIT_SEARCH_MARGIN;
  for (let iteration = 0; iteration < EXIT_SEARCH_ITERATIONS; iteration++) {
    const middle = (low + high) * 0.5;
    if (capsuleOverlapsBox(capsule, box, directionX * middle, directionY * middle)) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return high;
}

/**
 * Resolve o contato sólido entre a cápsula orientada e uma AABB, calculando normal unitária
 * apontando do obstáculo para a baleia, ponto de contato e profundidade exata de penetração.
 *
 * - Fora de interseção do segmento (`0 < d < R`): usa o par mínimo exato entre segmento convexo e
 *   AABB (incluindo projeções nas 4 quinas), garantindo normal diagonal contínua nas calotas.
 * - Segmento intersectando ou contido na caixa (`d ≈ 0`): escolhe a menor saída válida entre as
 *   4 normais cardeais de face e as 4 diagonais de quina, evitando travamento ou ejeções excessivas.
 * - Tangência exata (`d >= R`) e caixas degeneradas retornam `hasCollision = false`.
 */
export function computeCapsuleBoxContact(
  capsule: WhaleCapsule,
  box: SpatialAABB,
  out: SolidContactManifold,
  metadata?: SolidContactMetadata
): boolean {
  out.hasCollision = false;
  out.obstacleId = metadata?.obstacleId ?? "";
  out.surfaceKind = metadata?.surfaceKind ?? "obstacle";
  out.normalX = 0;
  out.normalY = -1;
  out.penetrationDepth = 0;
  out.translationX = 0;
  out.translationY = 0;
  out.contactX = 0;
  out.contactY = 0;
  out.segmentPointX = 0;
  out.segmentPointY = 0;
  out.obstacleVelocityX =
    metadata?.obstacleVelocityX !== undefined && Number.isFinite(metadata.obstacleVelocityX)
      ? metadata.obstacleVelocityX
      : 0;
  out.obstacleVelocityY =
    metadata?.obstacleVelocityY !== undefined && Number.isFinite(metadata.obstacleVelocityY)
      ? metadata.obstacleVelocityY
      : 0;
  out.isTopSurfaceContact = false;

  if (
    !Number.isFinite(box.minX) ||
    !Number.isFinite(box.minY) ||
    !Number.isFinite(box.maxX) ||
    !Number.isFinite(box.maxY) ||
    box.maxX <= box.minX ||
    box.maxY <= box.minY
  ) {
    return false;
  }

  const radius = capsule.radius;
  if (
    !Number.isFinite(radius) ||
    radius <= 0 ||
    capsule.bounds.maxX <= box.minX ||
    capsule.bounds.minX >= box.maxX ||
    capsule.bounds.maxY <= box.minY ||
    capsule.bounds.minY >= box.maxY
  ) {
    return false;
  }

  const ax = capsule.startX;
  const ay = capsule.startY;
  const bx = capsule.endX;
  const by = capsule.endY;
  const radiusSq = radius * radius;

  if (!segmentIntersectsBox(ax, ay, bx, by, box)) {
    const abx = bx - ax;
    const aby = by - ay;
    const abLenSq = abx * abx + aby * aby;

    let bestSx = 0;
    let bestSy = 0;
    let bestCx = 0;
    let bestCy = 0;
    let bestDistSq = Infinity;

    const considerPair = (sx: number, sy: number, cx: number, cy: number): void => {
      const dx = sx - cx;
      const dy = sy - cy;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestSx = sx;
        bestSy = sy;
        bestCx = cx;
        bestCy = cy;
      }
    };

    const considerBoxCorner = (qx: number, qy: number): void => {
      let t = 0;
      if (abLenSq > 0) {
        t = ((qx - ax) * abx + (qy - ay) * aby) / abLenSq;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
      }
      considerPair(ax + abx * t, ay + aby * t, qx, qy);
    };

    // Extremidades do segmento contra suas projeções na AABB
    considerPair(
      ax,
      ay,
      ax < box.minX ? box.minX : ax > box.maxX ? box.maxX : ax,
      ay < box.minY ? box.minY : ay > box.maxY ? box.maxY : ay
    );
    considerPair(
      bx,
      by,
      bx < box.minX ? box.minX : bx > box.maxX ? box.maxX : bx,
      by < box.minY ? box.minY : by > box.maxY ? box.maxY : by
    );

    // 4 quinas da AABB projetadas no segmento
    considerBoxCorner(box.minX, box.minY);
    considerBoxCorner(box.maxX, box.minY);
    considerBoxCorner(box.minX, box.maxY);
    considerBoxCorner(box.maxX, box.maxY);

    if (bestDistSq >= radiusSq) {
      return false;
    }

    if (bestDistSq > DEGENERATE_DISTANCE_SQ_EPSILON) {
      const distance = Math.sqrt(bestDistSq);
      const normalX = normalizeZero((bestSx - bestCx) / distance);
      const normalY = normalizeZero((bestSy - bestCy) / distance);
      const depth = radius - distance + CLEARANCE_EPSILON;

      out.hasCollision = true;
      out.normalX = normalX;
      out.normalY = normalY;
      out.penetrationDepth = depth;
      out.translationX = normalizeZero(normalX * depth);
      out.translationY = normalizeZero(normalY * depth);
      out.contactX = bestCx;
      out.contactY = bestCy;
      out.segmentPointX = bestSx;
      out.segmentPointY = bestSy;
      return true;
    }
  }

  // Segmento intersecta ou está contido na caixa: calcula saídas exatas nas 4 faces + 4 diagonais de quina.
  let bestNx = 0;
  let bestNy = -1;
  let bestDepth = Infinity;
  let bestAxisPriority = 2; // 0 = vertical, 1 = horizontal, 2 = diagonal

  const considerDirection = (
    nx: number,
    ny: number,
    supportBoxX: number,
    supportBoxY: number,
    axisPriority: number
  ): void => {
    const minSegProj = Math.min(ax * nx + ay * ny, bx * nx + by * ny);
    const boxSupportProj = supportBoxX * nx + supportBoxY * ny;
    const exitDepth = radius + boxSupportProj - minSegProj;
    if (
      exitDepth + CLEARANCE_EPSILON < bestDepth - 1e-9 ||
      (Math.abs(exitDepth + CLEARANCE_EPSILON - bestDepth) <= 1e-9 &&
        axisPriority < bestAxisPriority)
    ) {
      bestDepth = exitDepth + CLEARANCE_EPSILON;
      bestNx = nx;
      bestNy = ny;
      bestAxisPriority = axisPriority;
    }
  };

  // Saídas cardeais pelas faces (prioridade vertical no empate preserva contrato histórico)
  considerDirection(0, -1, box.minX, box.minY, 0); // topo -> empurra para cima
  considerDirection(0, 1, box.maxX, box.maxY, 0); // base -> empurra para baixo
  considerDirection(-1, 0, box.minX, box.minY, 1); // esquerda -> empurra para esquerda
  considerDirection(1, 0, box.maxX, box.maxY, 1); // direita -> empurra para direita

  // Saídas diagonais de quina (para segmentos inclinados rasantes em quinas internas)
  considerDirection(-INV_SQRT2, -INV_SQRT2, box.minX, box.minY, 2);
  considerDirection(INV_SQRT2, -INV_SQRT2, box.maxX, box.minY, 2);
  considerDirection(-INV_SQRT2, INV_SQRT2, box.minX, box.maxY, 2);
  considerDirection(INV_SQRT2, INV_SQRT2, box.maxX, box.maxY, 2);

  // Ponto de contato determinístico na superfície mais próxima ao centro da cápsula
  const segClosestX = capsule.centerX;
  const segClosestY = capsule.centerY;
  const clampedX =
    segClosestX < box.minX ? box.minX : segClosestX > box.maxX ? box.maxX : segClosestX;
  const clampedY =
    segClosestY < box.minY ? box.minY : segClosestY > box.maxY ? box.maxY : segClosestY;

  out.hasCollision = true;
  out.normalX = normalizeZero(bestNx);
  out.normalY = normalizeZero(bestNy);
  out.penetrationDepth = Math.max(0, bestDepth);
  out.translationX = normalizeZero(bestNx * out.penetrationDepth);
  out.translationY = normalizeZero(bestNy * out.penetrationDepth);
  out.contactX = clampedX;
  out.contactY = clampedY;
  out.segmentPointX = segClosestX;
  out.segmentPointY = segClosestY;
  return true;
}

function clampUnit(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Escreve em `segPairScratch` o par mais próximo e distância quadrática exata entre dois segmentos
 * `[ax, ay]..[bx, by]` e `[cx, cy]..[dx, dy]`, sem alocações.
 */
function segmentToSegmentClosestSq(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): number {
  const d1x = bx - ax;
  const d1y = by - ay;
  const d2x = dx - cx;
  const d2y = dy - cy;
  const rx = ax - cx;
  const ry = ay - cy;

  const a = d1x * d1x + d1y * d1y;
  const e = d2x * d2x + d2y * d2y;
  const f = d2x * rx + d2y * ry;

  let s: number;
  let t: number;

  if (a <= DEGENERATE_DISTANCE_SQ_EPSILON && e <= DEGENERATE_DISTANCE_SQ_EPSILON) {
    s = 0;
    t = 0;
  } else if (a <= DEGENERATE_DISTANCE_SQ_EPSILON) {
    s = 0;
    t = clampUnit(f / e);
  } else {
    const c = d1x * rx + d1y * ry;
    if (e <= DEGENERATE_DISTANCE_SQ_EPSILON) {
      t = 0;
      s = clampUnit(-c / a);
    } else {
      const b = d1x * d2x + d1y * d2y;
      const denom = a * e - b * b;
      s = denom > 1e-12 * a * e ? clampUnit((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clampUnit(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clampUnit((b - c) / a);
      }
    }
  }

  const px = ax + d1x * s;
  const py = ay + d1y * s;
  const qx = cx + d2x * t;
  const qy = cy + d2y * t;
  const diffX = px - qx;
  const diffY = py - qy;

  segPairScratch.ax = px;
  segPairScratch.ay = py;
  segPairScratch.bx = qx;
  segPairScratch.by = qy;
  segPairScratch.distSq = diffX * diffX + diffY * diffY;
  return segPairScratch.distSq;
}

/**
 * Testa se o segmento `[ax, ay]..[bx, by]` intersecta (ou está contido em) um trapézio convexo X-monotônico.
 */
export function segmentIntersectsTrapezoid(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  trapezoid: ConvexTrapezoidSlice
): boolean {
  const minSegX = ax < bx ? ax : bx;
  const maxSegX = ax > bx ? ax : bx;
  if (maxSegX < trapezoid.x0 || minSegX > trapezoid.x1) return false;

  const minSegY = ay < by ? ay : by;
  const maxSegY = ay > by ? ay : by;
  if (maxSegY < trapezoid.minY || minSegY > trapezoid.maxY) return false;

  const spanX = trapezoid.x1 - trapezoid.x0;
  if (spanX <= 1e-9) return false;

  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;

  // Clip horizontal: x0 <= ax + t*dx <= x1
  if (Math.abs(dx) <= 1e-12) {
    if (ax < trapezoid.x0 || ax > trapezoid.x1) return false;
  } else {
    let tx0 = (trapezoid.x0 - ax) / dx;
    let tx1 = (trapezoid.x1 - ax) / dx;
    if (tx0 > tx1) {
      const swap = tx0;
      tx0 = tx1;
      tx1 = swap;
    }
    if (tx0 > t0) t0 = tx0;
    if (tx1 < t1) t1 = tx1;
    if (t0 > t1 + 1e-9) return false;
  }

  // Clip linear contra reta superior: y(t) - yTop(x(t)) >= 0
  const slopeTop = (trapezoid.topY1 - trapezoid.topY0) / spanX;
  const topConst = ay - (trapezoid.topY0 + slopeTop * (ax - trapezoid.x0));
  const topCoeff = dy - slopeTop * dx;
  if (Math.abs(topCoeff) <= 1e-12) {
    if (topConst < -1e-9) return false;
  } else {
    const bound = -topConst / topCoeff;
    if (topCoeff > 0) {
      if (bound > t0) t0 = bound;
    } else if (bound < t1) {
      t1 = bound;
    }
    if (t0 > t1 + 1e-9) return false;
  }

  // Clip linear contra reta inferior: yBot(x(t)) - y(t) >= 0
  const slopeBot = (trapezoid.botY1 - trapezoid.botY0) / spanX;
  const botConst = trapezoid.botY0 + slopeBot * (ax - trapezoid.x0) - ay;
  const botCoeff = slopeBot * dx - dy;
  if (Math.abs(botCoeff) <= 1e-12) {
    if (botConst < -1e-9) return false;
  } else {
    const bound = -botConst / botCoeff;
    if (botCoeff > 0) {
      if (bound > t0) t0 = bound;
    } else if (bound < t1) {
      t1 = bound;
    }
    if (t0 > t1 + 1e-9) return false;
  }

  return t0 <= t1 + 1e-9;
}

function segmentIntersectsSolidPolygonGeometry(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  geometry: SolidPolygonGeometry
): boolean {
  const minSegX = ax < bx ? ax : bx;
  const maxSegX = ax > bx ? ax : bx;
  const minSegY = ay < by ? ay : by;
  const maxSegY = ay > by ? ay : by;

  const trapezoids = geometry.trapezoids;
  for (let i = 0; i < trapezoids.length; i++) {
    const t = trapezoids[i];
    if (t.x1 < minSegX) continue;
    if (t.x0 > maxSegX) break;
    if (maxSegY < t.minY || minSegY > t.maxY) continue;
    if (segmentIntersectsTrapezoid(ax, ay, bx, by, t)) {
      return true;
    }
  }
  return false;
}

function segmentCapsuleOverlapsSolidPolygonGeometry(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
  geometry: SolidPolygonGeometry
): boolean {
  const b = geometry.bounds;
  const minX = (ax < bx ? ax : bx) - radius;
  const maxX = (ax > bx ? ax : bx) + radius;
  const minY = (ay < by ? ay : by) - radius;
  const maxY = (ay > by ? ay : by) + radius;
  if (maxX <= b.minX || minX >= b.maxX || maxY <= b.minY || minY >= b.maxY) {
    return false;
  }

  if (segmentIntersectsSolidPolygonGeometry(ax, ay, bx, by, geometry)) {
    return true;
  }

  const radiusSq = radius * radius;
  const edges = geometry.externalEdges;
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (maxX <= e.minX || minX >= e.maxX || maxY <= e.minY || minY >= e.maxY) {
      continue;
    }
    if (segmentToSegmentClosestSq(ax, ay, bx, by, e.x0, e.y0, e.x1, e.y1) < radiusSq) {
      if (
        (geometry.suppressLeftCap &&
          segPairScratch.bx <= b.minX + 1e-6 &&
          segPairScratch.ax < b.minX - 1e-6) ||
        (geometry.suppressRightCap &&
          segPairScratch.bx >= b.maxX - 1e-6 &&
          segPairScratch.ax > b.maxX + 1e-6)
      ) {
        continue;
      }
      return true;
    }
  }
  return false;
}

/**
 * Narrow-phase: testa se a cápsula (opcionalmente deslocada) sobrepõe estritamente um sólido
 * poligonal X-monotônico (iceberg, relevo submarino, rampa rochosa ou fundo oceânico).
 */
export function capsuleOverlapsSolidPolygon(
  capsule: WhaleCapsule,
  geometry: SolidPolygonGeometry,
  offsetX: number = 0,
  offsetY: number = 0
): boolean {
  if (geometry.trapezoids.length === 0 || geometry.externalEdges.length === 0) {
    return false;
  }
  return segmentCapsuleOverlapsSolidPolygonGeometry(
    capsule.startX + offsetX,
    capsule.startY + offsetY,
    capsule.endX + offsetX,
    capsule.endY + offsetY,
    capsule.radius,
    geometry
  );
}

/** Alias preservado para retrocompatibilidade da TASK-COLLISION-3. */
export const capsuleOverlapsIceberg = capsuleOverlapsSolidPolygon;

function bisectSolidPolygonInterval(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
  geometry: SolidPolygonGeometry,
  dirX: number,
  dirY: number,
  lowStart: number,
  highStart: number
): number {
  let low = lowStart;
  let high = highStart;
  for (let iter = 0; iter < EXIT_SEARCH_ITERATIONS; iter++) {
    const mid = (low + high) * 0.5;
    if (
      segmentCapsuleOverlapsSolidPolygonGeometry(
        ax + dirX * mid,
        ay + dirY * mid,
        bx + dirX * mid,
        by + dirY * mid,
        radius,
        geometry
      )
    ) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return high;
}

function findSolidPolygonExitDistance(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
  geometry: SolidPolygonGeometry,
  dirX: number,
  dirY: number,
  upperBound: number,
  isMonotoneRay: boolean
): number {
  const maxLimit = upperBound + EXIT_SEARCH_MARGIN;
  if (isMonotoneRay || maxLimit <= 2.0) {
    return bisectSolidPolygonInterval(ax, ay, bx, by, radius, geometry, dirX, dirY, 0, maxLimit);
  }

  // Em polígonos côncavos (picos duplos/vales em V), a função de sobreposição ao longo de uma reta
  // pode alternar livre/ocupado; localizamos primeiro o menor intervalo livre antes da bisseção.
  const maxProbes = 16;
  const stepSize = Math.max(2.0, Math.min(radius * 0.45, maxLimit / 6));
  const totalProbes = Math.min(maxProbes, Math.max(1, Math.ceil(maxLimit / stepSize)));

  let prevDist = 0;
  for (let p = 1; p <= totalProbes; p++) {
    const probeDist = p === totalProbes ? maxLimit : Math.min(maxLimit, p * stepSize);
    if (
      !segmentCapsuleOverlapsSolidPolygonGeometry(
        ax + dirX * probeDist,
        ay + dirY * probeDist,
        bx + dirX * probeDist,
        by + dirY * probeDist,
        radius,
        geometry
      )
    ) {
      return bisectSolidPolygonInterval(
        ax,
        ay,
        bx,
        by,
        radius,
        geometry,
        dirX,
        dirY,
        prevDist,
        probeDist
      );
    }
    prevDist = probeDist;
    if (probeDist >= maxLimit) break;
  }

  return Infinity;
}

/**
 * Resolve o contato sólido entre a cápsula orientada e um sólido poligonal X-monotônico
 * (icebergs procedurais, rampas do Boqueirão e trechos/relevos do fundo oceânico), ignorando
 * costuras internas e cantos suprimidos de fronteiras contínuas entre trechos adjacentes.
 */
export function computeCapsuleSolidPolygonContact(
  capsule: WhaleCapsule,
  geometry: SolidPolygonGeometry,
  out: SolidContactManifold,
  metadata?: SolidContactMetadata
): boolean {
  out.hasCollision = false;
  out.obstacleId = metadata?.obstacleId ?? "";
  out.surfaceKind = metadata?.surfaceKind ?? "obstacle";
  out.normalX = 0;
  out.normalY = -1;
  out.penetrationDepth = 0;
  out.translationX = 0;
  out.translationY = 0;
  out.contactX = 0;
  out.contactY = 0;
  out.segmentPointX = 0;
  out.segmentPointY = 0;
  out.obstacleVelocityX =
    metadata?.obstacleVelocityX !== undefined && Number.isFinite(metadata.obstacleVelocityX)
      ? metadata.obstacleVelocityX
      : 0;
  out.obstacleVelocityY =
    metadata?.obstacleVelocityY !== undefined && Number.isFinite(metadata.obstacleVelocityY)
      ? metadata.obstacleVelocityY
      : 0;
  out.isTopSurfaceContact = false;

  if (geometry.trapezoids.length === 0 || geometry.externalEdges.length === 0) {
    return false;
  }

  const radius = capsule.radius;
  const gBounds = geometry.bounds;
  if (
    !Number.isFinite(radius) ||
    radius <= 0 ||
    capsule.bounds.maxX <= gBounds.minX ||
    capsule.bounds.minX >= gBounds.maxX ||
    capsule.bounds.maxY <= gBounds.minY ||
    capsule.bounds.minY >= gBounds.maxY
  ) {
    return false;
  }

  const radiusSq = radius * radius;
  const edges = geometry.externalEdges;
  let curAx = capsule.startX;
  let curAy = capsule.startY;
  let curBx = capsule.endX;
  let curBy = capsule.endY;

  let totalDx = 0;
  let totalDy = 0;
  let primaryContactX = 0;
  let primaryContactY = 0;
  let primarySegX = 0;
  let primarySegY = 0;
  let hasPrimaryFeature = false;
  let hitBreakableSurface = false;

  const resolveDeepEscape = (): boolean => {
    let bestNx = 0;
    let bestNy = -1;
    let bestDepth = Infinity;
    let bestEdge: PolygonExternalEdge | null = null;

    const segBoundMinX = curAx < curBx ? curAx : curBx;
    const segBoundMaxX = curAx > curBx ? curAx : curBx;

    const testCandidateDirection = (
      nx: number,
      ny: number,
      edgeRef: PolygonExternalEdge | null
    ): void => {
      const segMinProj = Math.min(curAx * nx + curAy * ny, curBx * nx + curBy * ny);
      const iceMaxProj =
        (nx >= 0 ? gBounds.maxX : gBounds.minX) * nx + (ny >= 0 ? gBounds.maxY : gBounds.minY) * ny;
      const upperBound = Math.max(
        CLEARANCE_EPSILON,
        iceMaxProj - (segMinProj - radius) + EXIT_SEARCH_MARGIN
      );

      if (edgeRef !== null) {
        const edgeOffset = edgeRef.x0 * nx + edgeRef.y0 * ny;
        const dEdge = radius + edgeOffset - segMinProj + CLEARANCE_EPSILON;
        if (
          dEdge > 0 &&
          dEdge < bestDepth &&
          !segmentCapsuleOverlapsSolidPolygonGeometry(
            curAx + nx * dEdge,
            curAy + ny * dEdge,
            curBx + nx * dEdge,
            curBy + ny * dEdge,
            radius,
            geometry
          )
        ) {
          bestDepth = dEdge;
          bestNx = nx;
          bestNy = ny;
          bestEdge = edgeRef;
          return;
        }
      }

      const maxCheckBound = bestDepth < upperBound ? bestDepth : upperBound;
      const isMonotoneSkyRay = edgeRef === null && nx === 0 && ny === -1;

      const dBisect = findSolidPolygonExitDistance(
        curAx,
        curAy,
        curBx,
        curBy,
        radius,
        geometry,
        nx,
        ny,
        maxCheckBound,
        isMonotoneSkyRay
      );
      if (
        dBisect < bestDepth &&
        !segmentCapsuleOverlapsSolidPolygonGeometry(
          curAx + nx * dBisect,
          curAy + ny * dBisect,
          curBx + nx * dBisect,
          curBy + ny * dBisect,
          radius,
          geometry
        )
      ) {
        bestDepth = dBisect;
        bestNx = nx;
        bestNy = ny;
        bestEdge = edgeRef;
      }
    };

    // Avalia saída superior sempre; diagonais e inferior/laterais conforme fronteiras permitidas
    testCandidateDirection(0, -1, null);
    if (!geometry.suppressLeftCap) {
      testCandidateDirection(-INV_SQRT2, -INV_SQRT2, null);
    }
    if (!geometry.suppressRightCap) {
      testCandidateDirection(INV_SQRT2, -INV_SQRT2, null);
    }
    if (!geometry.suppressBottomEdge) {
      testCandidateDirection(0, 1, null);
      if (!geometry.suppressLeftCap) {
        testCandidateDirection(-INV_SQRT2, INV_SQRT2, null);
      }
      if (!geometry.suppressRightCap) {
        testCandidateDirection(INV_SQRT2, INV_SQRT2, null);
      }
    }
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (
        Number.isFinite(bestDepth) &&
        (e.maxX < segBoundMinX - radius - bestDepth || e.minX > segBoundMaxX + radius + bestDepth)
      ) {
        continue;
      }
      testCandidateDirection(e.normalX, e.normalY, e);
    }
    if (!geometry.suppressLeftCap) {
      testCandidateDirection(-1, 0, null);
    }
    if (!geometry.suppressRightCap) {
      testCandidateDirection(1, 0, null);
    }

    if (!Number.isFinite(bestDepth) || bestDepth <= 0) {
      return false;
    }

    const dx = bestNx * bestDepth;
    const dy = bestNy * bestDepth;
    curAx += dx;
    curAy += dy;
    curBx += dx;
    curBy += dy;
    totalDx += dx;
    totalDy += dy;

    if (!hasPrimaryFeature) {
      hasPrimaryFeature = true;
      const midX = (capsule.startX + capsule.endX) * 0.5;
      const midY = (capsule.startY + capsule.endY) * 0.5;
      primarySegX = midX;
      primarySegY = midY;
      const chosenEdge = bestEdge as PolygonExternalEdge | null;
      if (chosenEdge) {
        segmentToSegmentClosestSq(
          midX,
          midY,
          midX,
          midY,
          chosenEdge.x0,
          chosenEdge.y0,
          chosenEdge.x1,
          chosenEdge.y1
        );
        primaryContactX = segPairScratch.bx;
        primaryContactY = segPairScratch.by;
        if (chosenEdge.isBreakableSurface && bestNy <= -0.5) {
          hitBreakableSurface = true;
        }
      } else {
        primaryContactX =
          midX < gBounds.minX ? gBounds.minX : midX > gBounds.maxX ? gBounds.maxX : midX;
        primaryContactY =
          midY < gBounds.minY ? gBounds.minY : midY > gBounds.maxY ? gBounds.maxY : midY;
        if (
          geometry.isBreakableTopSurface &&
          bestNy <= -0.5 &&
          primaryContactY <= geometry.seaLevelY + 2
        ) {
          hitBreakableSurface = true;
        }
      }
    }
    return true;
  };

  for (let pass = 0; pass < CONCAVE_RELAXATION_PASSES; pass++) {
    if (segmentIntersectsSolidPolygonGeometry(curAx, curAy, curBx, curBy, geometry)) {
      if (!resolveDeepEscape() && pass === 0) {
        return false;
      }
      break;
    }

    const segMinX = (curAx < curBx ? curAx : curBx) - radius;
    const segMaxX = (curAx > curBx ? curAx : curBx) + radius;
    const segMinY = (curAy < curBy ? curAy : curBy) - radius;
    const segMaxY = (curAy > curBy ? curAy : curBy) + radius;

    let bestDistSq = Infinity;
    let bestSegX = 0;
    let bestSegY = 0;
    let bestEdgeX = 0;
    let bestEdgeY = 0;
    let bestEdge: PolygonExternalEdge | null = null;

    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (segMaxX <= e.minX || segMinX >= e.maxX || segMaxY <= e.minY || segMinY >= e.maxY) {
        continue;
      }
      const distSq = segmentToSegmentClosestSq(curAx, curAy, curBx, curBy, e.x0, e.y0, e.x1, e.y1);
      // Proteção de Voronoi em fronteira contínua entre trechos adjacentes (costura horizontal/côncava)
      if (
        (geometry.suppressLeftCap &&
          segPairScratch.bx <= gBounds.minX + 1e-6 &&
          segPairScratch.ax < gBounds.minX - 1e-6) ||
        (geometry.suppressRightCap &&
          segPairScratch.bx >= gBounds.maxX - 1e-6 &&
          segPairScratch.ax > gBounds.maxX + 1e-6)
      ) {
        continue;
      }
      const isCloser = distSq < bestDistSq - 1e-9;
      const isTieWithBreakable =
        Math.abs(distSq - bestDistSq) <= 1e-9 &&
        e.isBreakableSurface &&
        bestEdge !== null &&
        !bestEdge.isBreakableSurface;
      if (isCloser || isTieWithBreakable) {
        bestDistSq = distSq;
        bestSegX = segPairScratch.ax;
        bestSegY = segPairScratch.ay;
        bestEdgeX = segPairScratch.bx;
        bestEdgeY = segPairScratch.by;
        bestEdge = e;
      }
    }

    if (bestEdge === null || bestDistSq >= radiusSq) {
      if (pass === 0) {
        return false;
      }
      break;
    }

    let nx = bestEdge.normalX;
    let ny = bestEdge.normalY;
    let depth = radius + CLEARANCE_EPSILON;

    if (bestDistSq > DEGENERATE_DISTANCE_SQ_EPSILON) {
      const dist = Math.sqrt(bestDistSq);
      nx = (bestSegX - bestEdgeX) / dist;
      ny = (bestSegY - bestEdgeY) / dist;
      depth = radius - dist + CLEARANCE_EPSILON;
    }

    const dx = nx * depth;
    const dy = ny * depth;
    curAx += dx;
    curAy += dy;
    curBx += dx;
    curBy += dy;
    totalDx += dx;
    totalDy += dy;

    if (!hasPrimaryFeature) {
      hasPrimaryFeature = true;
      primaryContactX = bestEdgeX;
      primaryContactY = bestEdgeY;
      primarySegX = bestSegX;
      primarySegY = bestSegY;
    }
    if (bestEdge.isBreakableSurface && ny <= -0.5) {
      hitBreakableSurface = true;
    }
  }

  // Salvaguarda para concavidades muito fechadas se ainda houver sobreposição após 3 iterações
  if (segmentCapsuleOverlapsSolidPolygonGeometry(curAx, curAy, curBx, curBy, radius, geometry)) {
    resolveDeepEscape();
  }

  const totalDepth = Math.hypot(totalDx, totalDy);
  if (totalDepth <= 0 || !Number.isFinite(totalDepth)) {
    return false;
  }

  const finalNx = normalizeZero(totalDx / totalDepth);
  const finalNy = normalizeZero(totalDy / totalDepth);

  out.hasCollision = true;
  out.normalX = finalNx;
  out.normalY = finalNy;
  out.penetrationDepth = totalDepth;
  out.translationX = normalizeZero(totalDx);
  out.translationY = normalizeZero(totalDy);
  out.contactX = primaryContactX;
  out.contactY = primaryContactY;
  out.segmentPointX = primarySegX;
  out.segmentPointY = primarySegY;
  out.isTopSurfaceContact = hitBreakableSurface && finalNy <= -0.5;
  return true;
}

/** Alias preservado para retrocompatibilidade da TASK-COLLISION-3. */
export const computeCapsuleIcebergContact = computeCapsuleSolidPolygonContact;

/**
 * Resolve a velocidade da baleia no referencial relativo ao obstáculo móvel ou estático:
 * - `vRel = vPlayer - vObstacle`
 * - Remove a componente normal SOMENTE quando há aproximação (`dot(vRel, n) < 0`)
 * - Preserva integralmente a componente tangencial e o movimento de afastamento (`dot(vRel, n) >= 0`).
 */
export function resolveContactVelocity(
  playerVelocityX: number,
  playerVelocityY: number,
  manifold: SolidContactManifold,
  out: VelocityResolutionResult
): VelocityResolutionResult {
  const obsVx = Number.isFinite(manifold.obstacleVelocityX) ? manifold.obstacleVelocityX : 0;
  const obsVy = Number.isFinite(manifold.obstacleVelocityY) ? manifold.obstacleVelocityY : 0;
  const safeVx = Number.isFinite(playerVelocityX) ? playerVelocityX : 0;
  const safeVy = Number.isFinite(playerVelocityY) ? playerVelocityY : 0;

  const relVx = safeVx - obsVx;
  const relVy = safeVy - obsVy;
  const normalVelocity = relVx * manifold.normalX + relVy * manifold.normalY;

  if (normalVelocity >= 0) {
    out.wasApproaching = false;
    out.normalVelocity = normalizeZero(normalVelocity);
    out.tangentialVelocityX = normalizeZero(relVx - normalVelocity * manifold.normalX);
    out.tangentialVelocityY = normalizeZero(relVy - normalVelocity * manifold.normalY);
    out.nextVelocityX = normalizeZero(safeVx);
    out.nextVelocityY = normalizeZero(safeVy);
    return out;
  }

  const tangentRelVx = relVx - normalVelocity * manifold.normalX;
  const tangentRelVy = relVy - normalVelocity * manifold.normalY;

  out.wasApproaching = true;
  out.normalVelocity = normalizeZero(normalVelocity);
  out.tangentialVelocityX = normalizeZero(tangentRelVx);
  out.tangentialVelocityY = normalizeZero(tangentRelVy);
  out.nextVelocityX = normalizeZero(tangentRelVx + obsVx);
  out.nextVelocityY = normalizeZero(tangentRelVy + obsVy);
  return out;
}

/**
 * Correção mínima ao longo de UM eixo (X ou Y) que separa exatamente a cápsula da AABB sólida.
 * Mantida para compatibilidade de testes legados puramente ortogonais; o resolvedor de produção
 * utiliza exclusivamente `computeCapsuleBoxContact` + `resolveContactVelocity`.
 *
 * @returns false quando não há sobreposição (out zerado).
 */
export function resolveCapsuleBoxPenetration(
  capsule: WhaleCapsule,
  box: SpatialAABB,
  out: CapsuleTranslation
): boolean {
  out.translationX = 0;
  out.translationY = 0;
  if (!capsuleOverlapsBox(capsule, box)) return false;

  const radius = capsule.radius;
  const minSegmentX = Math.min(capsule.startX, capsule.endX);
  const maxSegmentX = Math.max(capsule.startX, capsule.endX);
  const minSegmentY = Math.min(capsule.startY, capsule.endY);
  const maxSegmentY = Math.max(capsule.startY, capsule.endY);

  const pushRight = findExitDistance(capsule, box, 1, 0, box.maxX - minSegmentX + radius);
  const pushLeft = findExitDistance(capsule, box, -1, 0, maxSegmentX + radius - box.minX);
  const pushDown = findExitDistance(capsule, box, 0, 1, box.maxY - minSegmentY + radius);
  const pushUp = findExitDistance(capsule, box, 0, -1, maxSegmentY + radius - box.minY);

  const horizontal = pushLeft < pushRight ? -pushLeft : pushRight;
  const vertical = pushUp < pushDown ? -pushUp : pushDown;

  if (Math.abs(horizontal) < Math.abs(vertical)) {
    out.translationX = horizontal;
  } else {
    out.translationY = vertical;
  }
  return true;
}
