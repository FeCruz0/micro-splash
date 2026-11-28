import { TAGS, GAME_CONFIG } from "../config";
import { audioSystem } from "./audioSystem";
import { hapticsSystem } from "./hapticsSystem";
import { accessibilitySystem } from "./accessibilitySystem";
import type { PlayerController } from "../entities/player";
import type { GameState } from "./state";
import { getSereneInsightsManager } from "./sereneMigrationInsights";
import { isCompanionCollidable } from "../entities/companion/types";
import { getActiveCompanionWhaleObjects } from "../entities/companion";
import { getSpatialGrid, type SpatialAABB } from "./spatialHashGrid";
import type { SystemRunner } from "./systemRunner";
import {
  WHALE_PHYSICS_CAPSULE,
  computeCapsuleBoxContact,
  computeCapsuleIcebergContact,
  computeCapsuleSolidPolygonContact,
  computeLegacyTriggerBounds,
  createSolidContactManifold,
  createVelocityResolutionResult,
  createWhaleCapsule,
  registerCollisionSweepResetCallback,
  resolveContactVelocity,
  translateWhaleCapsule,
  unionBounds,
  updateWhaleCapsule,
  type SolidContactManifold,
  type SolidSurfaceKind,
  type WhaleCapsule,
} from "./whaleCollisionGeometry";
import type { IcebergCollisionGeometry } from "./ice/proceduralIcebergCollision";
import type { SolidPolygonGeometry } from "./solidPolygonGeometry";

export const SOLID_SOLVER_MAX_ITERATIONS = 6;
export const SOLID_SOLVER_CONVERGENCE_EPSILON = 1e-3;
export const COLLISION_SAFE_SUBSTEP_DISPLACEMENT = WHALE_PHYSICS_CAPSULE.RADIUS * 0.75;
export const COLLISION_MAX_SUBSTEPS = 12;
export const COLLISION_TELEPORT_DISTANCE_THRESHOLD = 200;

const PINCH_NORMAL_DOT_THRESHOLD = -0.7;
const DEFAULT_FIXED_DT = 1 / 60;

export interface CollisionVector2D {
  x: number;
  y: number;
}

export interface CollisionGameObject {
  id?: string;
  tag?: string;
  tags?: string[];
  isStatic?: boolean;
  paused?: boolean;
  hidden?: boolean;
  pos?: { x?: number; y?: number };
  velocity?: { x?: number; y?: number };
  width?: number;
  height?: number;
  bounds?: SpatialAABB;
  collisionGeometry?: SolidPolygonGeometry;
  is?: (tag: string) => boolean;
  destroy?: () => void;
}

export interface AirVentEntity extends CollisionGameObject {
  collectAir?: () => boolean;
}

export interface IceBlockEntity extends CollisionGameObject {
  pos: { y: number; x?: number };
  breakIce?: () => void;
  collisionGeometry?: IcebergCollisionGeometry;
  seaLevelY?: number;
}

export interface CompanionCollisionGameObject extends CollisionGameObject {
  consumeKrill?: (krill: unknown) => void;
  handleIceCollision?: (iceBlock: unknown) => void;
  handleObstacleCollision?: (obstacle: unknown) => void;
  handleNetCollision?: (net: unknown) => void;
}

export interface CollisionsEngineContext {
  destroy?: (obj: CollisionGameObject) => void;
  time?: () => number;
  dt?: () => number;
  shake?: (amount: number) => void;
  onUpdate?: (cb: () => void) => unknown;
  get?: (tag: string) => unknown[];
  onCollide?: (tag1: string, tag2: string, cb: (obj1: unknown, obj2: unknown) => void) => unknown;
}

export interface CollisionStepTelemetry {
  candidatesEvaluated: number;
  activeContactCount: number;
  solverIterations: number;
  substepsExecuted: number;
  toiFraction: number;
  wasTeleportReset: boolean;
  isPinched: boolean;
  hadPostCorrectionRequery: boolean;
  sweepDistance: number;
  lastObstacleId: string;
}

export interface CollisionSystemController {
  runCollisionPhase: (deltaTimeInSeconds?: number) => void;
  resetSweepState: () => void;
  getLastStepTelemetry: () => CollisionStepTelemetry;
  destroy: () => void;
}

type PlayerSpeedParameter = PlayerController extends { setSpeed: (s: infer S) => void }
  ? S
  : unknown;
const createPlayerSpeed = (x: number, y: number): PlayerSpeedParameter =>
  ({ x, y }) as unknown as PlayerSpeedParameter;

export interface SolidPenetrationResult {
  readonly hasCollision: boolean;
  readonly translationX: number;
  readonly translationY: number;
}

/**
 * Pure function that resolves 2D AABB penetration using the Minimum Translation Vector (MTV).
 * Computes the least invasive push-out vector to prevent the entity from clipping into solid obstacles.
 */
export function resolveSolidObstaclePenetration(
  entityBounds: SpatialAABB,
  obstacleBounds: SpatialAABB
): SolidPenetrationResult {
  const overlapHorizontalRight = obstacleBounds.maxX - entityBounds.minX;
  const overlapHorizontalLeft = entityBounds.maxX - obstacleBounds.minX;
  const overlapVerticalBottom = obstacleBounds.maxY - entityBounds.minY;
  const overlapVerticalTop = entityBounds.maxY - obstacleBounds.minY;

  if (
    overlapHorizontalRight <= 0 ||
    overlapHorizontalLeft <= 0 ||
    overlapVerticalBottom <= 0 ||
    overlapVerticalTop <= 0
  ) {
    return { hasCollision: false, translationX: 0, translationY: 0 };
  }

  const minimumOverlapX = Math.min(overlapHorizontalRight, overlapHorizontalLeft);
  const minimumOverlapY = Math.min(overlapVerticalBottom, overlapVerticalTop);

  if (minimumOverlapX < minimumOverlapY) {
    const translationX =
      overlapHorizontalLeft < overlapHorizontalRight
        ? -overlapHorizontalLeft
        : overlapHorizontalRight;
    return { hasCollision: true, translationX, translationY: 0 };
  } else {
    const translationY =
      overlapVerticalTop < overlapVerticalBottom ? -overlapVerticalTop : overlapVerticalBottom;
    return { hasCollision: true, translationX: 0, translationY };
  }
}

function resolveEntityBounds(
  entity: CollisionGameObject,
  spatialGrid: { getBounds: (id: string) => SpatialAABB | undefined }
): SpatialAABB | null {
  if (entity.id) {
    const gridBounds = spatialGrid.getBounds(entity.id);
    if (gridBounds) return gridBounds;
  }
  if (entity.bounds) {
    return entity.bounds;
  }
  if (entity.pos && typeof entity.pos.x === "number" && typeof entity.pos.y === "number") {
    const width = entity.width ?? 40;
    const height = entity.height ?? 40;
    return {
      minX: entity.pos.x,
      minY: entity.pos.y,
      maxX: entity.pos.x + width,
      maxY: entity.pos.y + height,
    };
  }
  return null;
}

let activeSweepResetToken = 0;

function normalizeShortestAngleDeltaDegrees(deltaDeg: number): number {
  let d = deltaDeg % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

function copySolidContactManifold(dst: SolidContactManifold, src: SolidContactManifold): void {
  dst.hasCollision = src.hasCollision;
  dst.obstacleId = src.obstacleId;
  dst.surfaceKind = src.surfaceKind;
  dst.normalX = src.normalX;
  dst.normalY = src.normalY;
  dst.penetrationDepth = src.penetrationDepth;
  dst.translationX = src.translationX;
  dst.translationY = src.translationY;
  dst.contactX = src.contactX;
  dst.contactY = src.contactY;
  dst.segmentPointX = src.segmentPointX;
  dst.segmentPointY = src.segmentPointY;
  dst.obstacleVelocityX = src.obstacleVelocityX;
  dst.obstacleVelocityY = src.obstacleVelocityY;
  dst.isTopSurfaceContact = src.isTopSurfaceContact;
}

function boundsExceedContainer(inner: SpatialAABB, container: SpatialAABB): boolean {
  return (
    inner.minX < container.minX ||
    inner.minY < container.minY ||
    inner.maxX > container.maxX ||
    inner.maxY > container.maxY
  );
}

function expandBoundsToContain(target: SpatialAABB, extra: SpatialAABB): void {
  if (extra.minX < target.minX) target.minX = extra.minX;
  if (extra.minY < target.minY) target.minY = extra.minY;
  if (extra.maxX > target.maxX) target.maxX = extra.maxX;
  if (extra.maxY > target.maxY) target.maxY = extra.maxY;
}

function compareManifoldPriority(
  candidate: SolidContactManifold,
  candidateId: string,
  best: SolidContactManifold,
  bestId: string
): number {
  const depthDiff = candidate.penetrationDepth - best.penetrationDepth;
  if (depthDiff > 1e-4) return 1;
  if (depthDiff < -1e-4) return -1;
  if (candidateId !== bestId) {
    return candidateId < bestId ? 1 : -1;
  }
  if (candidate.normalY !== best.normalY) return candidate.normalY < best.normalY ? 1 : -1;
  if (candidate.normalX !== best.normalX) return candidate.normalX < best.normalX ? 1 : -1;
  if (candidate.contactX !== best.contactX) return candidate.contactX < best.contactX ? 1 : -1;
  if (candidate.contactY !== best.contactY) return candidate.contactY < best.contactY ? 1 : -1;
  return 0;
}

function aabbOverlaps(a: SpatialAABB, b: SpatialAABB): boolean {
  return a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY;
}

/**
 * Determina se o contato com um iceberg procedural configura impacto válido de quebra de gelo:
 * exige contato confirmado na face superior/emersa (excluindo quilhas e paredes laterais íngremes),
 * corpo acima do ponto de impacto e velocidade descendente entrando na superfície.
 */
export function isValidProceduralIceBreak(
  capsule: WhaleCapsule,
  manifold: SolidContactManifold,
  velocityX: number,
  velocityY: number
): boolean {
  if (!manifold.hasCollision || !manifold.isTopSurfaceContact) {
    return false;
  }
  if (manifold.normalY > -0.5) {
    return false;
  }
  if (capsule.centerY > manifold.contactY + 4) {
    return false;
  }
  if (!Number.isFinite(velocityY) || velocityY <= 25) {
    return false;
  }
  const safeVx = Number.isFinite(velocityX) ? velocityX : 0;
  if (velocityY < 45 && Math.abs(safeVx) > 1e-3 && velocityY < Math.abs(safeVx) * 0.25) {
    return false;
  }
  return safeVx * manifold.normalX + velocityY * manifold.normalY < 0;
}

/**
 * Sistema Unificado de Resolução de Colisões via SpatialHashGrid (Fase 59 / Etapa 2.2).
 *
 * Elimina totalmente as varreduras e callbacks legados de k.onCollide, substituindo-os
 * por consultas estritas queryAABB no SpatialHashGrid ao final da fase canônica de colisão.
 */
export function setupCollisions(
  engineContext: CollisionsEngineContext,
  playerController: PlayerController,
  gameState: GameState,
  systemRunner?: SystemRunner
): CollisionSystemController {
  let lastObstacleBumpTime = 0;
  let isSystemActive = true;
  let unregisterSystemRunnerTask: (() => void) | null = null;
  const resetCallbackToken = ++activeSweepResetToken;

  let hasPreviousPose = false;
  let prevPivotX = 0;
  let prevPivotY = 0;
  let prevAngleDeg = 0;
  let prevFacingRight = true;

  const queryBoundingBox: SpatialAABB = {
    minX: 0,
    minY: 0,
    maxX: 0,
    maxY: 0,
  };

  // Área legada de triggers (hitbox anterior 108×38 px) — preservada para coleta/captura/bolsões.
  const triggerBoundingBox: SpatialAABB = {
    minX: 0,
    minY: 0,
    maxX: 0,
    maxY: 0,
  };

  const sweptBounds: SpatialAABB = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const activeQueryBounds: SpatialAABB = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const reQueryBounds: SpatialAABB = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const shiftedBoxScratch: SpatialAABB = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

  // Geometria sólida orientada (narrow-phase) e buffers reutilizados a cada frame (zero alocações).
  const whaleCapsule = createWhaleCapsule();
  const prevWhaleCapsule = createWhaleCapsule();
  const candidateManifold = createSolidContactManifold();
  const bestManifold = createSolidContactManifold();
  const velocityResolution = createVelocityResolutionResult();

  const reusableSolidCandidates: CollisionGameObject[] = [];
  const reusableSolidCandidateSet = new Set<CollisionGameObject>();
  const brokenIceCandidatesSet = new Set<CollisionGameObject>();
  const contactedSolidCandidatesSet = new Set<CollisionGameObject>();
  const iterNormalsX = new Float64Array(SOLID_SOLVER_MAX_ITERATIONS);
  const iterNormalsY = new Float64Array(SOLID_SOLVER_MAX_ITERATIONS);

  const telemetry: CollisionStepTelemetry = {
    candidatesEvaluated: 0,
    activeContactCount: 0,
    solverIterations: 0,
    substepsExecuted: 1,
    toiFraction: 1,
    wasTeleportReset: false,
    isPinched: false,
    hadPostCorrectionRequery: false,
    sweepDistance: 0,
    lastObstacleId: "",
  };

  const resetSweepState = (): void => {
    hasPreviousPose = false;
  };
  registerCollisionSweepResetCallback(resetSweepState);

  const resolveSurfaceKind = (candidate: CollisionGameObject): SolidSurfaceKind => {
    if (
      candidate.tag === "fishing_trawler" ||
      (typeof candidate.is === "function" && candidate.is("fishing_trawler")) ||
      (typeof candidate.id === "string" && candidate.id.startsWith("trawler_"))
    ) {
      return "trawler";
    }
    if (
      candidate.tag === "ship" ||
      (typeof candidate.is === "function" && (candidate.is("ship") || candidate.is("navio"))) ||
      (typeof candidate.id === "string" && candidate.id.startsWith("ship_"))
    ) {
      return "ship";
    }
    if (
      candidate.tag === "ocean_seabed" ||
      (typeof candidate.is === "function" && candidate.is("ocean_seabed")) ||
      (typeof candidate.id === "string" && candidate.id.startsWith("ocean_floor_chunk_"))
    ) {
      return "seabed";
    }
    if (
      candidate.tag === "boqueirao_rock_collider" ||
      candidate.tag === "island_cliff" ||
      (typeof candidate.is === "function" &&
        (candidate.is("boqueirao_rock_collider") || candidate.is("island_cliff"))) ||
      (typeof candidate.id === "string" && candidate.id.startsWith("boqueirao_"))
    ) {
      return "terrain";
    }
    return "obstacle";
  };

  const isSolidCandidateEntity = (candidateEntity: CollisionGameObject): boolean => {
    const isIce =
      (typeof candidateEntity.is === "function" &&
        (candidateEntity.is("ice_block") || candidateEntity.is("ice"))) ||
      candidateEntity.tag === "ice_block" ||
      (typeof candidateEntity.id === "string" && candidateEntity.id.startsWith("ice_block")) ||
      typeof (candidateEntity as IceBlockEntity).breakIce === "function";
    if (isIce) return true;

    return (
      (typeof candidateEntity.is === "function" &&
        (candidateEntity.is(TAGS.OBSTACLE) ||
          candidateEntity.is("ship") ||
          candidateEntity.is("fishing_trawler") ||
          candidateEntity.is("navio") ||
          candidateEntity.is("ocean_seabed") ||
          candidateEntity.is("boqueirao_rock_collider") ||
          candidateEntity.is("island_cliff"))) ||
      candidateEntity.tag === TAGS.OBSTACLE ||
      candidateEntity.tag === "ship" ||
      candidateEntity.tag === "fishing_trawler" ||
      candidateEntity.tag === "ocean_seabed" ||
      candidateEntity.tag === "boqueirao_rock_collider" ||
      candidateEntity.tag === "island_cliff" ||
      (typeof candidateEntity.id === "string" &&
        (candidateEntity.id.startsWith("ocean_floor_chunk_") ||
          candidateEntity.id.startsWith("boqueirao_")))
    );
  };

  const isIceBlockEntity = (candidateEntity: CollisionGameObject): boolean =>
    (typeof candidateEntity.is === "function" &&
      (candidateEntity.is("ice_block") || candidateEntity.is("ice"))) ||
    candidateEntity.tag === "ice_block" ||
    (typeof candidateEntity.id === "string" && candidateEntity.id.startsWith("ice_block")) ||
    typeof (candidateEntity as IceBlockEntity).breakIce === "function";

  const evaluateSolidPolygonWithOffset = (
    geometry: SolidPolygonGeometry | IcebergCollisionGeometry,
    isIceberg: boolean,
    obstacleId: string,
    surfaceKind: SolidSurfaceKind,
    obsVx: number,
    obsVy: number,
    obsOffsetX: number,
    obsOffsetY: number
  ): boolean => {
    const hasOffset = obsOffsetX !== 0 || obsOffsetY !== 0;
    if (hasOffset) {
      translateWhaleCapsule(whaleCapsule, -obsOffsetX, -obsOffsetY);
    }
    const contactFn = isIceberg ? computeCapsuleIcebergContact : computeCapsuleSolidPolygonContact;
    const hit = contactFn(whaleCapsule, geometry, candidateManifold, {
      obstacleId,
      surfaceKind,
      obstacleVelocityX: obsVx,
      obstacleVelocityY: obsVy,
    });
    if (hasOffset) {
      translateWhaleCapsule(whaleCapsule, obsOffsetX, obsOffsetY);
      if (hit) {
        candidateManifold.contactX += obsOffsetX;
        candidateManifold.contactY += obsOffsetY;
        candidateManifold.segmentPointX += obsOffsetX;
        candidateManifold.segmentPointY += obsOffsetY;
      }
    }
    return hit;
  };

  const companionBoundingBox: SpatialAABB = {
    minX: 0,
    minY: 0,
    maxX: 0,
    maxY: 0,
  };

  const reusableCompanionEntities: unknown[] = [];
  const reusableCompanionSeen = new Set<unknown>();

  const runCollisionPhase = (deltaTimeInSeconds?: number): void => {
    if (!isSystemActive || playerController.isFrozen()) return;

    telemetry.candidatesEvaluated = 0;
    telemetry.activeContactCount = 0;
    telemetry.solverIterations = 0;
    telemetry.substepsExecuted = 1;
    telemetry.toiFraction = 1;
    telemetry.wasTeleportReset = false;
    telemetry.isPinched = false;
    telemetry.hadPostCorrectionRequery = false;
    telemetry.sweepDistance = 0;
    telemetry.lastObstacleId = "";

    const spatialGrid = getSpatialGrid();
    if (!spatialGrid) return;

    const playerGameObject = playerController.gameObj;
    if (playerGameObject && playerGameObject.pos) {
      const playerCenterX = playerGameObject.pos.x;
      const playerCenterY = playerGameObject.pos.y;
      const curAngle =
        typeof playerController.getFacingAdjustedAngle === "function"
          ? playerController.getFacingAdjustedAngle()
          : ((playerGameObject as { angle?: number }).angle ?? 0);
      const curFacingRight =
        typeof playerController.isFacingRight === "function"
          ? playerController.isFacingRight()
          : true;

      // 1. Área legada de triggers (usa o ângulo visual, exatamente como antes da TASK-COLLISION-2)
      computeLegacyTriggerBounds(
        triggerBoundingBox,
        playerCenterX,
        playerCenterY,
        (playerGameObject as { angle?: number }).angle ?? 0
      );

      // 2. Geometria sólida atual e anterior (detecção de teletransporte + sweep contínuo)
      updateWhaleCapsule(whaleCapsule, playerCenterX, playerCenterY, curAngle, curFacingRight);

      const initialVelocity = playerController.getSpeed();
      const initialVx = Number.isFinite(initialVelocity.x) ? initialVelocity.x : 0;
      const initialVy = Number.isFinite(initialVelocity.y) ? initialVelocity.y : 0;
      const speedMag = Math.hypot(initialVx, initialVy);

      const hasExplicitDt =
        typeof deltaTimeInSeconds === "number" &&
        Number.isFinite(deltaTimeInSeconds) &&
        deltaTimeInSeconds > 0;
      const contextDt =
        typeof engineContext.dt === "function" ? engineContext.dt() : DEFAULT_FIXED_DT;
      const safeContextDt =
        Number.isFinite(contextDt) && contextDt > 0 ? Math.min(contextDt, 0.5) : DEFAULT_FIXED_DT;
      let sweepDt = hasExplicitDt ? Math.min(deltaTimeInSeconds!, 0.5) : safeContextDt;

      let wasTeleportReset = !hasPreviousPose;
      let startPivotX = playerCenterX;
      let startPivotY = playerCenterY;
      let startAngleDeg = curAngle;
      let capsuleMaxPointDisp = 0;

      if (!wasTeleportReset) {
        updateWhaleCapsule(prevWhaleCapsule, prevPivotX, prevPivotY, prevAngleDeg, curFacingRight);
        const linearDist = Math.hypot(playerCenterX - prevPivotX, playerCenterY - prevPivotY);

        if (!hasExplicitDt && linearDist > 1e-3 && speedMag > 1) {
          sweepDt = Math.min(0.25, linearDist / speedMag);
        }

        const expectedMaxTravel = Math.max(80, (speedMag + 300) * sweepDt * 2.5);
        const isImplausiblyHugeJump =
          linearDist > COLLISION_TELEPORT_DISTANCE_THRESHOLD &&
          (hasExplicitDt ? linearDist > expectedMaxTravel : linearDist > speedMag * 0.25 * 1.5);
        const isSmallTeleportOnTimedStep =
          hasExplicitDt &&
          linearDist > COLLISION_SAFE_SUBSTEP_DISPLACEMENT &&
          linearDist > expectedMaxTravel;

        if (isImplausiblyHugeJump || isSmallTeleportOnTimedStep) {
          wasTeleportReset = true;
        } else {
          startPivotX = prevPivotX;
          startPivotY = prevPivotY;
          startAngleDeg = prevFacingRight === curFacingRight ? prevAngleDeg : curAngle;
          if (prevFacingRight !== curFacingRight) {
            updateWhaleCapsule(
              prevWhaleCapsule,
              startPivotX,
              startPivotY,
              startAngleDeg,
              curFacingRight
            );
          }
          const startTipDisp = Math.hypot(
            whaleCapsule.startX - prevWhaleCapsule.startX,
            whaleCapsule.startY - prevWhaleCapsule.startY
          );
          const endTipDisp = Math.hypot(
            whaleCapsule.endX - prevWhaleCapsule.endX,
            whaleCapsule.endY - prevWhaleCapsule.endY
          );
          capsuleMaxPointDisp = Math.max(linearDist, startTipDisp, endTipDisp);
        }
      }

      if (wasTeleportReset) {
        telemetry.wasTeleportReset = true;
        updateWhaleCapsule(
          prevWhaleCapsule,
          playerCenterX,
          playerCenterY,
          curAngle,
          curFacingRight
        );
      }

      // 3. Broad-phase varrido conservador (contém prevCapsule ∪ curCapsule ∪ triggers + margem móvel)
      unionBounds(sweptBounds, prevWhaleCapsule.bounds, whaleCapsule.bounds);
      const mobilePad = wasTeleportReset ? 0 : Math.min(120, Math.max(16, sweepDt * 600));
      queryBoundingBox.minX = Math.min(triggerBoundingBox.minX, sweptBounds.minX - mobilePad);
      queryBoundingBox.minY = Math.min(triggerBoundingBox.minY, sweptBounds.minY - mobilePad);
      queryBoundingBox.maxX = Math.max(triggerBoundingBox.maxX, sweptBounds.maxX + mobilePad);
      queryBoundingBox.maxY = Math.max(triggerBoundingBox.maxY, sweptBounds.maxY + mobilePad);

      activeQueryBounds.minX = queryBoundingBox.minX;
      activeQueryBounds.minY = queryBoundingBox.minY;
      activeQueryBounds.maxX = queryBoundingBox.maxX;
      activeQueryBounds.maxY = queryBoundingBox.maxY;

      const isBroadPhaseExpanded =
        queryBoundingBox.minX < triggerBoundingBox.minX ||
        queryBoundingBox.minY < triggerBoundingBox.minY ||
        queryBoundingBox.maxX > triggerBoundingBox.maxX ||
        queryBoundingBox.maxY > triggerBoundingBox.maxY;

      /**
       * Garante que triggers continuem ativados exatamente pela área legada, mesmo que a AABB de
       * broad-phase tenha sido expandida pela cápsula ou varredura.
       */
      const isWithinTriggerArea = (candidate: CollisionGameObject): boolean => {
        if (!isBroadPhaseExpanded || !candidate.id) return true;
        const candidateBounds = spatialGrid.getBounds(candidate.id);
        if (!candidateBounds) return true;
        return aabbOverlaps(candidateBounds, triggerBoundingBox);
      };

      const nearbyCollisionEntities = spatialGrid.queryAABB(queryBoundingBox);
      const totalCandidates = nearbyCollisionEntities.length;

      reusableSolidCandidates.length = 0;
      reusableSolidCandidateSet.clear();
      brokenIceCandidatesSet.clear();
      contactedSolidCandidatesSet.clear();

      let maxObsRelSpeed = 0;

      // 4. Passada única de triggers não sólidos + coleta de candidatos sólidos
      for (let candidateIndex = 0; candidateIndex < totalCandidates; candidateIndex++) {
        const candidateEntity = nearbyCollisionEntities[
          candidateIndex
        ] as CollisionGameObject | null;
        if (!candidateEntity) continue;

        // 1. LIXO PLÁSTICO (TAGS.TRASH = "lixo_plastico")
        const isTrashEntity =
          (typeof candidateEntity.is === "function" &&
            (candidateEntity.is(TAGS.TRASH) || candidateEntity.is("trash"))) ||
          candidateEntity.tag === TAGS.TRASH ||
          candidateEntity.tag === "trash" ||
          (typeof candidateEntity.id === "string" && candidateEntity.id.startsWith("trash_"));

        if (isTrashEntity) {
          if (!isWithinTriggerArea(candidateEntity)) continue;
          if (candidateEntity.id) {
            spatialGrid.remove(candidateEntity.id);
          }
          if (typeof engineContext.destroy === "function") {
            engineContext.destroy(candidateEntity);
          }
          if (typeof candidateEntity.destroy === "function") {
            candidateEntity.destroy();
          }

          gameState.addTrash();
          getSereneInsightsManager()?.trigger("ocean_trash_threat");

          audioSystem.playTrashThud(candidateEntity.pos?.x, playerCenterX);
          hapticsSystem.triggerCollision();

          const currentSpeed = playerController.getSpeed();
          playerController.setSpeed(currentSpeed.scale(GAME_CONFIG.TRASH_SLOWDOWN));
          playerController.penalizeTrash();

          accessibilitySystem.triggerShake(
            engineContext as Parameters<typeof accessibilitySystem.triggerShake>[0],
            3
          );
          continue;
        }

        // 2. BOLSÃO DE AR NATURAL (TAGS.AIR_POCKET = "bolsao_ar")
        const isAirPocketEntity =
          (typeof candidateEntity.is === "function" &&
            (candidateEntity.is(TAGS.AIR_POCKET) ||
              candidateEntity.is("air_pocket") ||
              candidateEntity.is("vent"))) ||
          candidateEntity.tag === TAGS.AIR_POCKET ||
          candidateEntity.tag === "air_pocket" ||
          (typeof candidateEntity.id === "string" && candidateEntity.id.startsWith("vent_")) ||
          typeof (candidateEntity as AirVentEntity).collectAir === "function";

        if (isAirPocketEntity) {
          if (!isWithinTriggerArea(candidateEntity)) continue;
          const airVentEntity = candidateEntity as AirVentEntity;
          if (typeof airVentEntity.collectAir === "function" && airVentEntity.collectAir()) {
            audioSystem.playPowerupCollect(airVentEntity.pos?.x, playerCenterX);
            playerController.restoreOxygen(playerController.getMaxOxygen() * 0.35);
            accessibilitySystem.triggerShake(
              engineContext as Parameters<typeof accessibilitySystem.triggerShake>[0],
              1.5
            );
          }
          continue;
        }

        // 3. KRILL NUTRITIVO (TAGS.KRILL = "krill")
        const isKrillEntity =
          (typeof candidateEntity.is === "function" && candidateEntity.is(TAGS.KRILL)) ||
          candidateEntity.tag === TAGS.KRILL ||
          (typeof candidateEntity.id === "string" && candidateEntity.id.startsWith("krill_"));

        if (isKrillEntity) {
          if (!isWithinTriggerArea(candidateEntity)) continue;
          if (candidateEntity.id) {
            spatialGrid.remove(candidateEntity.id);
          }
          if (typeof engineContext.destroy === "function") {
            engineContext.destroy(candidateEntity);
          }
          if (typeof candidateEntity.destroy === "function") {
            candidateEntity.destroy();
          }

          gameState.addKrill();
          getSereneInsightsManager()?.trigger("krill_feeding");

          audioSystem.playKrillGulp(candidateEntity.pos?.x, playerCenterX);
          playerController.consumeKrill();
          continue;
        }

        // 4. REDE FANTASMA (TAGS.NET = "rede_fantasma")
        const isGhostNetEntity =
          (typeof candidateEntity.is === "function" &&
            (candidateEntity.is(TAGS.NET) ||
              candidateEntity.is("net") ||
              candidateEntity.is("ghost_net"))) ||
          candidateEntity.tag === TAGS.NET ||
          candidateEntity.tag === "net" ||
          (typeof candidateEntity.id === "string" && candidateEntity.id.startsWith("net_"));

        if (isGhostNetEntity) {
          if (!isWithinTriggerArea(candidateEntity)) continue;
          if (candidateEntity.id) {
            spatialGrid.remove(candidateEntity.id);
          }
          if (typeof engineContext.destroy === "function") {
            engineContext.destroy(candidateEntity);
          }
          if (typeof candidateEntity.destroy === "function") {
            candidateEntity.destroy();
          }

          getSereneInsightsManager()?.trigger("ghost_net_entanglement");
          audioSystem.playNetTangle(candidateEntity.pos?.x, playerCenterX);
          hapticsSystem.triggerCollision();

          if (!playerController.isTrapped()) {
            playerController.trapInNet(GAME_CONFIG.NET_ESCAPE_COUNT);
            accessibilitySystem.triggerShake(
              engineContext as Parameters<typeof accessibilitySystem.triggerShake>[0],
              5
            );
          } else {
            playerController.addTrapCount(3);
            accessibilitySystem.triggerShake(
              engineContext as Parameters<typeof accessibilitySystem.triggerShake>[0],
              4
            );
          }

          const netOverlay = (playerGameObject ?? playerController.gameObj)?.netOverlaySprite;
          if (netOverlay) {
            netOverlay.visible = true;
            netOverlay.hidden = false;
            netOverlay.opacity = 1.0;
            netOverlay.alpha = 1.0;
            if (typeof netOverlay.setVisible === "function") netOverlay.setVisible(true);
            if (typeof netOverlay.setOpacity === "function") netOverlay.setOpacity(1.0);
          }
          continue;
        }

        if (
          isSolidCandidateEntity(candidateEntity) &&
          !reusableSolidCandidateSet.has(candidateEntity)
        ) {
          reusableSolidCandidateSet.add(candidateEntity);
          reusableSolidCandidates.push(candidateEntity);
          if (!candidateEntity.paused && candidateEntity.velocity) {
            const ovx = Number.isFinite(candidateEntity.velocity.x)
              ? candidateEntity.velocity.x!
              : 0;
            const ovy = Number.isFinite(candidateEntity.velocity.y)
              ? candidateEntity.velocity.y!
              : 0;
            const obsSpd = Math.hypot(ovx, ovy);
            if (obsSpd > maxObsRelSpeed) maxObsRelSpeed = obsSpd;
          }
        }
      }

      // 5. Substepping adaptativo + solver iterativo determinístico multicontato para sólidos
      let pendingStrongImpact = false;
      let hadAnySolidContactThisFrame = false;
      let totalSolverIterations = 0;

      if (reusableSolidCandidates.length > 0) {
        const effectiveSweep = wasTeleportReset
          ? 0
          : capsuleMaxPointDisp + maxObsRelSpeed * sweepDt;
        const substeps = wasTeleportReset
          ? 1
          : Math.min(
              COLLISION_MAX_SUBSTEPS,
              Math.max(1, Math.ceil(effectiveSweep / COLLISION_SAFE_SUBSTEP_DISPLACEMENT))
            );

        telemetry.sweepDistance = effectiveSweep;
        telemetry.substepsExecuted = substeps;

        const substepDt = sweepDt / substeps;
        let simX = startPivotX;
        let simY = startPivotY;
        let simAngle = startAngleDeg;
        let remStepDx = (playerCenterX - startPivotX) / substeps;
        let remStepDy = (playerCenterY - startPivotY) / substeps;
        const stepAngleDelta =
          normalizeShortestAngleDeltaDegrees(curAngle - startAngleDeg) / substeps;
        let hasDeflectedStep = false;

        for (let substepIndex = 1; substepIndex <= substeps; substepIndex++) {
          if (substepIndex === substeps && !hadAnySolidContactThisFrame && !hasDeflectedStep) {
            simX = playerCenterX;
            simY = playerCenterY;
            simAngle = curAngle;
          } else {
            simX += remStepDx;
            simY += remStepDy;
            simAngle += stepAngleDelta;
          }

          updateWhaleCapsule(whaleCapsule, simX, simY, simAngle, curFacingRight);
          const backTime = (1 - substepIndex / substeps) * sweepDt;

          let pinchHitsInSubstep = 0;
          let substepSolvedNormals = 0;

          for (let iter = 0; iter < SOLID_SOLVER_MAX_ITERATIONS; iter++) {
            // Re-consulta pós-correção caso a baleia tenha sido empurrada além da broad-phase inicial
            if (boundsExceedContainer(whaleCapsule.bounds, activeQueryBounds)) {
              reQueryBounds.minX = whaleCapsule.bounds.minX - 4;
              reQueryBounds.minY = whaleCapsule.bounds.minY - 4;
              reQueryBounds.maxX = whaleCapsule.bounds.maxX + 4;
              reQueryBounds.maxY = whaleCapsule.bounds.maxY + 4;
              const extraEntities = spatialGrid.queryAABB(reQueryBounds);
              for (let ei = 0; ei < extraEntities.length; ei++) {
                const extraCandidate = extraEntities[ei] as CollisionGameObject | null;
                if (
                  extraCandidate &&
                  isSolidCandidateEntity(extraCandidate) &&
                  !reusableSolidCandidateSet.has(extraCandidate)
                ) {
                  reusableSolidCandidateSet.add(extraCandidate);
                  reusableSolidCandidates.push(extraCandidate);
                }
              }
              expandBoundsToContain(activeQueryBounds, reQueryBounds);
              telemetry.hadPostCorrectionRequery = true;
            }

            let bestCandidate: CollisionGameObject | null = null;
            bestManifold.hasCollision = false;
            bestManifold.penetrationDepth = 0;

            for (let ci = 0; ci < reusableSolidCandidates.length; ci++) {
              const candidateEntity = reusableSolidCandidates[ci];
              if (brokenIceCandidatesSet.has(candidateEntity)) continue;

              const obsVx = Number.isFinite(candidateEntity.velocity?.x)
                ? candidateEntity.velocity!.x!
                : 0;
              const obsVy = Number.isFinite(candidateEntity.velocity?.y)
                ? candidateEntity.velocity!.y!
                : 0;
              const canInterpolate =
                backTime > 0 && candidateEntity.paused !== true && (obsVx !== 0 || obsVy !== 0);
              const obsOffsetX = canInterpolate ? -obsVx * backTime : 0;
              const obsOffsetY = canInterpolate ? -obsVy * backTime : 0;

              const candidateId = candidateEntity.id ?? "";

              if (isIceBlockEntity(candidateEntity)) {
                const iceBlock = candidateEntity as IceBlockEntity;
                const currentVelocity = playerController.getSpeed();

                if (iceBlock.collisionGeometry) {
                  if (
                    !evaluateSolidPolygonWithOffset(
                      iceBlock.collisionGeometry,
                      true,
                      candidateId,
                      "ice",
                      obsVx,
                      obsVy,
                      obsOffsetX,
                      obsOffsetY
                    )
                  ) {
                    continue;
                  }

                  if (
                    typeof iceBlock.breakIce === "function" &&
                    isValidProceduralIceBreak(
                      whaleCapsule,
                      candidateManifold,
                      currentVelocity.x,
                      currentVelocity.y
                    )
                  ) {
                    hapticsSystem.triggerIceBreach();
                    iceBlock.breakIce();
                    brokenIceCandidatesSet.add(candidateEntity);
                    if (candidateEntity.id) {
                      spatialGrid.remove(candidateEntity.id);
                    }
                    continue;
                  }

                  if (
                    bestCandidate === null ||
                    compareManifoldPriority(
                      candidateManifold,
                      candidateId,
                      bestManifold,
                      bestCandidate.id ?? ""
                    ) > 0
                  ) {
                    bestCandidate = candidateEntity;
                    copySolidContactManifold(bestManifold, candidateManifold);
                  }
                  continue;
                }

                const iceBlockBounds = resolveEntityBounds(candidateEntity, spatialGrid);
                if (!iceBlockBounds) continue;
                shiftedBoxScratch.minX = iceBlockBounds.minX + obsOffsetX;
                shiftedBoxScratch.minY = iceBlockBounds.minY + obsOffsetY;
                shiftedBoxScratch.maxX = iceBlockBounds.maxX + obsOffsetX;
                shiftedBoxScratch.maxY = iceBlockBounds.maxY + obsOffsetY;

                const iceBlockReferenceY =
                  (iceBlock.pos ? iceBlock.pos.y : iceBlockBounds.minY) + obsOffsetY;
                const isBreachingFromAbove =
                  simY <= iceBlockReferenceY + 8 && currentVelocity.y > 0;
                const isLegacyTriggerHit =
                  substeps === 1
                    ? isWithinTriggerArea(candidateEntity)
                    : aabbOverlaps(whaleCapsule.bounds, shiftedBoxScratch);

                if (
                  isBreachingFromAbove &&
                  typeof iceBlock.breakIce === "function" &&
                  isLegacyTriggerHit
                ) {
                  hapticsSystem.triggerIceBreach();
                  iceBlock.breakIce();
                  brokenIceCandidatesSet.add(candidateEntity);
                  if (candidateEntity.id) {
                    spatialGrid.remove(candidateEntity.id);
                  }
                  continue;
                }

                if (
                  computeCapsuleBoxContact(whaleCapsule, shiftedBoxScratch, candidateManifold, {
                    obstacleId: candidateId,
                    surfaceKind: "ice",
                    obstacleVelocityX: obsVx,
                    obstacleVelocityY: obsVy,
                  })
                ) {
                  if (
                    bestCandidate === null ||
                    compareManifoldPriority(
                      candidateManifold,
                      candidateId,
                      bestManifold,
                      bestCandidate.id ?? ""
                    ) > 0
                  ) {
                    bestCandidate = candidateEntity;
                    copySolidContactManifold(bestManifold, candidateManifold);
                  }
                }
                continue;
              }

              // Obstáculo sólido poligonal ou AABB (Boqueirão, fundo oceânico, navios, traineiras)
              const surfaceKind = resolveSurfaceKind(candidateEntity);
              if (candidateEntity.collisionGeometry) {
                if (
                  evaluateSolidPolygonWithOffset(
                    candidateEntity.collisionGeometry,
                    false,
                    candidateId,
                    surfaceKind,
                    obsVx,
                    obsVy,
                    obsOffsetX,
                    obsOffsetY
                  )
                ) {
                  if (
                    bestCandidate === null ||
                    compareManifoldPriority(
                      candidateManifold,
                      candidateId,
                      bestManifold,
                      bestCandidate.id ?? ""
                    ) > 0
                  ) {
                    bestCandidate = candidateEntity;
                    copySolidContactManifold(bestManifold, candidateManifold);
                  }
                }
                continue;
              }

              const obstacleBounds = resolveEntityBounds(candidateEntity, spatialGrid);
              if (!obstacleBounds) continue;
              shiftedBoxScratch.minX = obstacleBounds.minX + obsOffsetX;
              shiftedBoxScratch.minY = obstacleBounds.minY + obsOffsetY;
              shiftedBoxScratch.maxX = obstacleBounds.maxX + obsOffsetX;
              shiftedBoxScratch.maxY = obstacleBounds.maxY + obsOffsetY;

              if (
                computeCapsuleBoxContact(whaleCapsule, shiftedBoxScratch, candidateManifold, {
                  obstacleId: candidateId,
                  surfaceKind,
                  obstacleVelocityX: obsVx,
                  obstacleVelocityY: obsVy,
                })
              ) {
                if (
                  bestCandidate === null ||
                  compareManifoldPriority(
                    candidateManifold,
                    candidateId,
                    bestManifold,
                    bestCandidate.id ?? ""
                  ) > 0
                ) {
                  bestCandidate = candidateEntity;
                  copySolidContactManifold(bestManifold, candidateManifold);
                }
              }
            }

            if (
              bestCandidate === null ||
              !bestManifold.hasCollision ||
              bestManifold.penetrationDepth <= 0
            ) {
              break;
            }

            totalSolverIterations++;

            let isOpposingNormal = false;
            for (let pi = 0; pi < substepSolvedNormals; pi++) {
              const dot =
                iterNormalsX[pi] * bestManifold.normalX + iterNormalsY[pi] * bestManifold.normalY;
              if (dot < PINCH_NORMAL_DOT_THRESHOLD) {
                isOpposingNormal = true;
                break;
              }
            }

            if (isOpposingNormal) {
              telemetry.isPinched = true;
              pinchHitsInSubstep++;
            }

            const positionScale = isOpposingNormal ? 0.5 : 1.0;
            const applyDx = bestManifold.translationX * positionScale;
            const applyDy = bestManifold.translationY * positionScale;

            simX += applyDx;
            simY += applyDy;
            translateWhaleCapsule(whaleCapsule, applyDx, applyDy);

            if (substepSolvedNormals < SOLID_SOLVER_MAX_ITERATIONS) {
              iterNormalsX[substepSolvedNormals] = bestManifold.normalX;
              iterNormalsY[substepSolvedNormals] = bestManifold.normalY;
              substepSolvedNormals++;
            }

            const currentVelocity = playerController.getSpeed();
            resolveContactVelocity(
              currentVelocity.x,
              currentVelocity.y,
              bestManifold,
              velocityResolution
            );

            if (velocityResolution.wasApproaching) {
              if (typeof playerController.setSpeed === "function") {
                playerController.setSpeed(
                  createPlayerSpeed(
                    velocityResolution.nextVelocityX,
                    velocityResolution.nextVelocityY
                  )
                );
              }

              const isContinuousFloorOrTerrain =
                bestManifold.surfaceKind === "seabed" || bestManifold.surfaceKind === "terrain";
              if (!isContinuousFloorOrTerrain || -velocityResolution.normalVelocity > 35) {
                pendingStrongImpact = true;
              }
            }

            // Ajusta o passo restante dos próximos substeps para deslizar na tangente em impactos ativos ou passos extremos
            if (
              velocityResolution.wasApproaching ||
              Math.hypot(remStepDx, remStepDy) > WHALE_PHYSICS_CAPSULE.RADIUS * 0.85
            ) {
              const obsStepDx = bestManifold.obstacleVelocityX * substepDt;
              const obsStepDy = bestManifold.obstacleVelocityY * substepDt;
              const relStepDx = remStepDx - obsStepDx;
              const relStepDy = remStepDy - obsStepDy;
              const stepNormalProj =
                relStepDx * bestManifold.normalX + relStepDy * bestManifold.normalY;
              if (stepNormalProj < 0) {
                remStepDx = relStepDx - stepNormalProj * bestManifold.normalX + obsStepDx;
                remStepDy = relStepDy - stepNormalProj * bestManifold.normalY + obsStepDy;
                hasDeflectedStep = true;
              }
            }

            contactedSolidCandidatesSet.add(bestCandidate);
            hadAnySolidContactThisFrame = true;
            telemetry.lastObstacleId = bestManifold.obstacleId;
            const substepFraction = substepIndex / substeps;
            if (substepFraction < telemetry.toiFraction) {
              telemetry.toiFraction = substepFraction;
            }

            if (
              (iter > 0 && bestManifold.penetrationDepth <= SOLID_SOLVER_CONVERGENCE_EPSILON) ||
              pinchHitsInSubstep >= 2
            ) {
              break;
            }
          }
        }

        playerGameObject.pos.x = simX;
        playerGameObject.pos.y = simY;
        updateWhaleCapsule(whaleCapsule, simX, simY, curAngle, curFacingRight);
      }

      if (pendingStrongImpact) {
        const currentTime =
          typeof engineContext.time === "function"
            ? engineContext.time()
            : performance.now() / 1000;
        if (currentTime - lastObstacleBumpTime > 0.35) {
          lastObstacleBumpTime = currentTime;
          audioSystem.playTrashThud();
          accessibilitySystem.triggerShake(
            engineContext as Parameters<typeof accessibilitySystem.triggerShake>[0],
            2.0
          );
        }
      }

      telemetry.candidatesEvaluated = reusableSolidCandidates.length;
      telemetry.activeContactCount = contactedSolidCandidatesSet.size;
      telemetry.solverIterations = totalSolverIterations;

      prevPivotX = playerGameObject.pos.x;
      prevPivotY = playerGameObject.pos.y;
      prevAngleDeg = curAngle;
      prevFacingRight = curFacingRight;
      hasPreviousPose = true;
    }

    // =========================================================================
    // COLISÕES DA BALEIA-GUIA NPC (Fase 56 & 60 via SpatialHashGrid)
    // =========================================================================
    const contextCompanionEntities =
      typeof engineContext.get === "function" ? engineContext.get("companion_whale") : [];
    const activeNativeCompanions = getActiveCompanionWhaleObjects();

    reusableCompanionEntities.length = 0;
    if (contextCompanionEntities.length === 0) {
      for (let i = 0; i < activeNativeCompanions.length; i++) {
        reusableCompanionEntities.push(activeNativeCompanions[i]);
      }
    } else {
      reusableCompanionSeen.clear();
      for (let i = 0; i < activeNativeCompanions.length; i++) {
        const companion = activeNativeCompanions[i];
        if (!reusableCompanionSeen.has(companion)) {
          reusableCompanionSeen.add(companion);
          reusableCompanionEntities.push(companion);
        }
      }
      for (let i = 0; i < contextCompanionEntities.length; i++) {
        const companion = contextCompanionEntities[i];
        if (!reusableCompanionSeen.has(companion)) {
          reusableCompanionSeen.add(companion);
          reusableCompanionEntities.push(companion);
        }
      }
    }

    for (let cIndex = 0; cIndex < reusableCompanionEntities.length; cIndex++) {
      const companionObject = reusableCompanionEntities[cIndex] as CompanionCollisionGameObject;
      if (
        !companionObject ||
        !companionObject.pos ||
        companionObject.pos.x === undefined ||
        companionObject.pos.y === undefined
      ) {
        continue;
      }

      companionBoundingBox.minX = companionObject.pos.x - 45;
      companionBoundingBox.minY = companionObject.pos.y - 18;
      companionBoundingBox.maxX = companionObject.pos.x + 45;
      companionBoundingBox.maxY = companionObject.pos.y + 18;

      const companionCandidates = spatialGrid.queryAABB(companionBoundingBox);
      for (let candIndex = 0; candIndex < companionCandidates.length; candIndex++) {
        const candidateEntity = companionCandidates[candIndex] as CollisionGameObject | null;
        if (!candidateEntity) continue;

        // Krill
        const isKrill =
          (typeof candidateEntity.is === "function" && candidateEntity.is(TAGS.KRILL)) ||
          candidateEntity.tag === TAGS.KRILL ||
          (typeof candidateEntity.id === "string" && candidateEntity.id.startsWith("krill_"));

        if (isKrill) {
          if (
            isCompanionCollidable(companionObject) &&
            typeof companionObject.consumeKrill === "function"
          ) {
            companionObject.consumeKrill(candidateEntity);
          } else {
            if (candidateEntity.id) {
              spatialGrid.remove(candidateEntity.id);
            }
            if (typeof engineContext.destroy === "function") {
              engineContext.destroy(candidateEntity);
            }
            audioSystem.playKrillGulp(candidateEntity.pos?.x, companionObject.pos.x);
          }
          continue;
        }

        // Ice Block
        const isIce =
          (typeof candidateEntity.is === "function" &&
            (candidateEntity.is("ice_block") || candidateEntity.is("ice"))) ||
          candidateEntity.tag === "ice_block" ||
          (typeof candidateEntity.id === "string" && candidateEntity.id.startsWith("ice_block"));

        if (isIce) {
          if (
            isCompanionCollidable(companionObject) &&
            typeof companionObject.handleIceCollision === "function"
          ) {
            companionObject.handleIceCollision(candidateEntity);
          }
          continue;
        }

        // Obstacle
        const isObstacle =
          (typeof candidateEntity.is === "function" && candidateEntity.is(TAGS.OBSTACLE)) ||
          candidateEntity.tag === TAGS.OBSTACLE;

        if (isObstacle) {
          if (
            isCompanionCollidable(companionObject) &&
            typeof companionObject.handleObstacleCollision === "function"
          ) {
            companionObject.handleObstacleCollision(candidateEntity);
          }
          continue;
        }

        // Net
        const isNet =
          (typeof candidateEntity.is === "function" && candidateEntity.is(TAGS.NET)) ||
          candidateEntity.tag === TAGS.NET ||
          (typeof candidateEntity.id === "string" && candidateEntity.id.startsWith("net_"));

        if (isNet) {
          if (
            isCompanionCollidable(companionObject) &&
            typeof companionObject.handleNetCollision === "function"
          ) {
            companionObject.handleNetCollision(candidateEntity);
          }
          continue;
        }
      }
    }
    reusableCompanionEntities.length = 0;
    reusableCompanionSeen.clear();
  };

  if (systemRunner) {
    unregisterSystemRunnerTask = systemRunner.register(
      "collision",
      (deltaTime) => {
        runCollisionPhase(deltaTime);
      },
      { id: "spatial_hash_grid_collision_resolution", priority: -10 }
    );
  } else if (typeof engineContext.onUpdate === "function") {
    engineContext.onUpdate(() => {
      runCollisionPhase();
    });
  }

  return {
    runCollisionPhase,
    resetSweepState,
    getLastStepTelemetry: () => ({ ...telemetry }),
    destroy: () => {
      isSystemActive = false;
      if (activeSweepResetToken === resetCallbackToken) {
        registerCollisionSweepResetCallback(null);
      }
      if (unregisterSystemRunnerTask) {
        unregisterSystemRunnerTask();
        unregisterSystemRunnerTask = null;
      }
    },
  };
}
