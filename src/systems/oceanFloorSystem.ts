/**
 * Sistema de Topografia e Relevos Submarinos — Micro Splash
 *
 * Refatorado para o Adapter Pattern (PixiJS v8 / Micro Splash Engine).
 * Desacoplado do Kaboom.js, com tipagem estrita de IRenderEngine e IRenderNode.
 */

import { GAME_CONFIG, TAGS } from "../config";
import { getSpatialCullingManager } from "./spatialCullingSystem";
import type {
  IGraphicsNode,
  IRenderEngine,
  Vector2D,
} from "../engine/contracts/INTERFACE_CONTRACTS";
import { resolveInitializedRenderEngine } from "../engine/contracts/INTERFACE_CONTRACTS";
import { resolveWorldRenderContainer } from "../engine/adapters/RenderEngineAdapter";
import { getSpatialGrid } from "./spatialHashGrid";
import { buildOceanFloorCollisionChunks } from "./oceanFloorCollision";
import {
  SUBMARINE_RELIEFS,
  generateReliefCapPolygonPoints,
  generateReliefPolygonPoints,
  type Point2D,
  type SubmarineRelief,
} from "./oceanFloorTopography";

export type { SubmarineRelief, Point2D };
export { SUBMARINE_RELIEFS, generateReliefPolygonPoints, generateReliefCapPolygonPoints };

interface LegacyOceanFloorEngineContext {
  height?(): number;
  dt(): number;
  vec2?(x: number, y: number): unknown;
  rgb?(r: number, g: number, b: number): unknown;
  polygon(points: unknown[]): unknown;
  rect(width: number, height: number, options?: unknown): unknown;
  pos(x: number, y: number): unknown;
  area?(options?: unknown): unknown;
  body?(options?: unknown): unknown;
  color(r: number, g: number, b: number): unknown;
  opacity(alpha: number): unknown;
  outline?(width: number, color: unknown): unknown;
  z(layer: number): unknown;
  add(components: unknown[]): unknown;
  onUpdate(callback: () => void): (() => void) | { cancel: () => void };
  onSceneLeave?(callback: () => void): unknown;
}

export interface OceanFloorSystemHandle {
  destroy: () => void;
}

/**
 * Cria a topografia do leito marinho com colisores contínuos no `SpatialHashGrid` e resposta ao Biosonar.
 */
export function setupOceanFloorSystem(
  engineOrContext: IRenderEngine | unknown
): OceanFloorSystemHandle {
  const resolvedRenderEngine = resolveInitializedRenderEngine(engineOrContext);
  const legacyEngineContext = !resolvedRenderEngine
    ? (engineOrContext as LegacyOceanFloorEngineContext)
    : undefined;
  const sceneLifecycleContext = engineOrContext as
    { onSceneLeave?: (callback: () => void) => unknown } | undefined;
  const screenH = resolvedRenderEngine
    ? resolvedRenderEngine.getDimensions().height
    : typeof legacyEngineContext?.height === "function"
      ? legacyEngineContext.height()
      : 360;

  const floorBaseY = screenH - 40;
  const cullingManager = getSpatialCullingManager();
  const spatialGrid = getSpatialGrid();
  const createdNodes: IGraphicsNode[] = [];
  const registeredChunkIds: string[] = [];
  let isDestroyed = false;

  if (spatialGrid) {
    const floorChunks = buildOceanFloorCollisionChunks(floorBaseY);
    for (let i = 0; i < floorChunks.length; i++) {
      const chunk = floorChunks[i];
      const bounds = chunk.geometry.bounds;
      spatialGrid.insert(
        chunk.id,
        {
          id: chunk.id,
          tag: "ocean_seabed",
          tags: [TAGS.OBSTACLE, "ocean_seabed"],
          pos: { x: bounds.minX, y: bounds.minY },
          width: bounds.maxX - bounds.minX,
          height: bounds.maxY - bounds.minY,
          isStatic: true,
          is: (tagName: string) => tagName === TAGS.OBSTACLE || tagName === "ocean_seabed",
          collisionGeometry: chunk.geometry,
        },
        bounds,
        true
      );
      registeredChunkIds.push(chunk.id);
    }
  }

  SUBMARINE_RELIEFS.forEach((relief) => {
    let revealTimer = 0;
    const peakY = floorBaseY - relief.height;

    // Paleta de cores geológica por bioma
    let bodyColor: [number, number, number] = [20, 36, 52];
    let capColor: [number, number, number] = [35, 65, 85];
    let outlineColor: [number, number, number] = [40, 60, 80];

    if (relief.type === "moraine") {
      bodyColor = [25, 42, 60];
      capColor = [55, 95, 125];
      outlineColor = [65, 110, 145];
    } else if (relief.type === "seamount") {
      bodyColor = [16, 26, 42];
      capColor = [32, 54, 82];
      outlineColor = [38, 64, 96];
    } else if (relief.type === "sandbar") {
      bodyColor = [18, 28, 44];
      capColor = [48, 68, 88];
      outlineColor = [42, 60, 78];
    } else if (relief.type === "canyon_ridge") {
      bodyColor = [22, 34, 48];
      capColor = [32, 78, 82];
      outlineColor = [45, 90, 95];
    } else if (relief.type === "reef_shoal") {
      bodyColor = [12, 48, 76];
      capColor = [24, 105, 120];
      outlineColor = [35, 130, 150];
    }

    const bodyPoints: Vector2D[] = generateReliefPolygonPoints(relief, floorBaseY);
    const capPoints: Vector2D[] = generateReliefCapPolygonPoints(relief, floorBaseY);

    if (resolvedRenderEngine) {
      type CullingTarget = Parameters<NonNullable<typeof cullingManager>["registerEntity"]>[0];

      // Relevo Geológico Unificado em nó único consolidado
      const reliefGfx = resolvedRenderEngine.createGraphics(`ocean_relief_${relief.startX}`);

      // 1. Corpo Geológico Poligonal do Relevo
      reliefGfx.drawPolygon(bodyPoints, {
        fill: { color: bodyColor },
        stroke: { color: outlineColor, width: 2 },
      });

      // 2. Camada de Cobertura Superficial
      reliefGfx.drawPolygon(capPoints, {
        fill: { color: capColor },
      });

      // 3. Detalhes Geológicos em coordenadas locais relativas
      for (let d = 0; d < 3; d++) {
        const localX = relief.width * (0.32 + d * 0.16);
        const localY = peakY + 12 + d * 6;
        reliefGfx.drawRoundedRect(localX, localY, 14 + d * 6, 2.5, 1, {
          fill: {
            color: [
              Math.min(255, capColor[0] * 1.3),
              Math.min(255, capColor[1] * 1.3),
              Math.min(255, capColor[2] * 1.3),
            ],
            alpha: 0.6,
          },
        });
      }

      reliefGfx.setPosition(relief.startX, 0);
      reliefGfx.setZIndex(1);
      if (typeof reliefGfx.freeze === "function") {
        reliefGfx.freeze(true);
      }
      resolveWorldRenderContainer(resolvedRenderEngine).addChild(reliefGfx);
      createdNodes.push(reliefGfx);
      cullingManager?.registerEntity(
        reliefGfx as unknown as CullingTarget,
        () => relief.startX,
        relief.width
      );
    } else {
      // Legacy Kaboom engine
      const legacyCtx = legacyEngineContext as LegacyOceanFloorEngineContext;

      const kBodyPoints = bodyPoints.map((pt) =>
        typeof legacyCtx.vec2 === "function" ? legacyCtx.vec2(pt.x, pt.y) : pt
      );
      const kCapPoints = capPoints.map((pt) =>
        typeof legacyCtx.vec2 === "function" ? legacyCtx.vec2(pt.x, pt.y) : pt
      );

      const legacyOutlineColor =
        typeof legacyCtx.rgb === "function"
          ? legacyCtx.rgb(outlineColor[0], outlineColor[1], outlineColor[2])
          : outlineColor;

      type CullingTarget = Parameters<NonNullable<typeof cullingManager>["registerEntity"]>[0];

      const shapeObj = legacyCtx.add([
        legacyCtx.polygon(kBodyPoints),
        legacyCtx.pos(relief.startX, 0),
        legacyCtx.color(bodyColor[0], bodyColor[1], bodyColor[2]),
        typeof legacyCtx.outline === "function" ? legacyCtx.outline(2, legacyOutlineColor) : null,
        legacyCtx.z(1),
        TAGS.OBSTACLE,
        "ocean_relief",
        {
          reliefData: relief,
          reveal() {
            revealTimer = GAME_CONFIG.SONAR_REVEAL_DURATION;
          },
        },
      ]) as {
        hidden?: boolean;
        outline?: { color: unknown; width: number };
        onUpdate(cb: () => void): void;
      };

      cullingManager?.registerEntity(
        shapeObj as unknown as CullingTarget,
        () => relief.startX + relief.width / 2
      );

      // Colisor Físico Sólido
      legacyCtx.add([
        legacyCtx.rect(relief.width * 0.65, relief.height + 40),
        legacyCtx.pos(relief.startX + relief.width * 0.175, peakY),
        typeof legacyCtx.area === "function" ? legacyCtx.area() : null,
        typeof legacyCtx.body === "function" ? legacyCtx.body({ isStatic: true }) : null,
        legacyCtx.opacity(0),
        legacyCtx.z(2),
        TAGS.OBSTACLE,
        "ocean_relief_collider",
      ]);

      const capObj = legacyCtx.add([
        legacyCtx.polygon(kCapPoints),
        legacyCtx.pos(relief.startX, 0),
        legacyCtx.color(capColor[0], capColor[1], capColor[2]),
        legacyCtx.z(2),
      ]);
      cullingManager?.registerEntity(
        capObj as unknown as CullingTarget,
        () => relief.startX + relief.width / 2
      );

      for (let d = 0; d < 3; d++) {
        const dx = relief.startX + relief.width * (0.32 + d * 0.16);
        const dy = peakY + 12 + d * 6;
        const detailObj = legacyCtx.add([
          legacyCtx.rect(14 + d * 6, 2.5, { radius: 1 }),
          legacyCtx.pos(dx, dy),
          legacyCtx.color(
            Math.min(255, capColor[0] * 1.3),
            Math.min(255, capColor[1] * 1.3),
            Math.min(255, capColor[2] * 1.3)
          ),
          legacyCtx.opacity(0.6),
          legacyCtx.z(2),
        ]);
        cullingManager?.registerEntity(detailObj as unknown as CullingTarget, () => dx);
      }

      if (shapeObj && typeof shapeObj.onUpdate === "function") {
        shapeObj.onUpdate(() => {
          if (shapeObj.hidden && revealTimer <= 0) return;

          if (revealTimer > 0) {
            revealTimer -= legacyCtx.dt();
            const flashIntensity = Math.min(1, revealTimer / 1.5);
            if (shapeObj.outline) {
              shapeObj.outline.width = 1.5 + flashIntensity * 2;
            }
          } else if (shapeObj.outline) {
            shapeObj.outline.width = 1.5;
          }
        });
      }
    }
  });

  const destroyOceanFloorSystem = (): void => {
    if (isDestroyed) return;
    isDestroyed = true;

    for (let i = 0; i < registeredChunkIds.length; i++) {
      spatialGrid?.remove(registeredChunkIds[i]);
    }
    registeredChunkIds.length = 0;

    for (let i = 0; i < createdNodes.length; i++) {
      createdNodes[i].destroy();
    }
    createdNodes.length = 0;
  };

  if (sceneLifecycleContext && typeof sceneLifecycleContext.onSceneLeave === "function") {
    sceneLifecycleContext.onSceneLeave(destroyOceanFloorSystem);
  }

  return {
    destroy: destroyOceanFloorSystem,
  };
}
