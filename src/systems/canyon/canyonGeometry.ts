import { GAME_CONFIG, TAGS } from "../../config";
import {
  resolveInitializedRenderEngine,
  type IRenderEngine,
  type Vector2D,
} from "../../engine/contracts/INTERFACE_CONTRACTS";
import { resolveWorldRenderContainer } from "../../engine/adapters/RenderEngineAdapter";
import {
  createNativeCircleNode,
  createNativePolygonNode,
  createNativeRectNode,
  type NativeNodeAnchorAlignment,
} from "../../engine/adapters/NativeRenderNodeFactory";
import type {
  CanyonConfig,
  CanyonGeometryResult,
  CanyonFoamParticle,
  CanyonEngineContext,
  CanyonVector2D,
  CanyonGameObject,
  CanyonOutlinedGameObject,
} from "./canyonTypes";
import { getSpatialCullingManager, type CullableTargetObject } from "../spatialCullingSystem";
import { getSpatialGrid } from "../spatialHashGrid";
import type { SolidPolygonGeometry } from "../solidPolygonGeometry";
import {
  BOQUEIRAO_COLLIDER_IDS,
  BOQUEIRAO_ISLAND_BASELINE_OFFSET_Y,
  BOQUEIRAO_ISLAND_END_X,
  BOQUEIRAO_ISLAND_START_X,
  buildBoqueiraoIslandCliffCollisionGeometry,
  buildBoqueiraoIslandCliffTopProfile,
  buildBoqueiraoSubmarineCollisionGeometry,
  buildBoqueiraoSubmarineTopProfile,
} from "./canyonCollision";

export function setupCanyonGeometry<
  TColor = unknown,
  TVec extends { x: number; y: number } = CanyonVector2D,
>(
  k: IRenderEngine | CanyonEngineContext<TColor, TVec>,
  config: CanyonConfig
): CanyonGeometryResult<TColor> {
  /* v8 ignore start */
  const resolvedNativeRenderEngine = resolveInitializedRenderEngine(k);
  const nativeWorldContainer = resolvedNativeRenderEngine
    ? resolveWorldRenderContainer(resolvedNativeRenderEngine)
    : null;
  const legacyContext = k as CanyonEngineContext<TColor, TVec> & {
    onSceneLeave?: (callback: () => void) => unknown;
  };
  const createdNativeNodes: Array<{ destroy(): void }> = [];

  const { surfaceY, boqueiraoStartX, rampUpEndX, plateauEndX, boqueiraoEndX, lighthouseX } = config;

  let revealTimer = 0;
  const setRevealTimer = (duration: number) => {
    revealTimer = duration;
  };
  const getRevealTimer = () => revealTimer;

  const cullingManager = getSpatialCullingManager();
  const spatialGrid = getSpatialGrid();
  const registeredColliderIds: string[] = [];
  let isDestroyed = false;

  const registerStaticPolygonCollider = (
    colliderId: string,
    collisionGeometry: SolidPolygonGeometry,
    tags: readonly string[],
    zIndex: number,
    onReveal?: () => void
  ): void => {
    const bounds = collisionGeometry.bounds;
    const width = Math.max(1, bounds.maxX - bounds.minX);
    const height = Math.max(1, bounds.maxY - bounds.minY);
    const tagList = Array.from(new Set(tags));

    if (spatialGrid) {
      const entity = {
        id: colliderId,
        pos: { x: bounds.minX, y: bounds.minY },
        width,
        height,
        isStatic: true,
        tags: tagList,
        tag: tagList[0],
        is: (tagName: string) => tagList.includes(tagName),
        collisionGeometry,
        ...(onReveal ? { reveal: onReveal } : {}),
      };
      spatialGrid.insert(colliderId, entity, bounds, true);
      registeredColliderIds.push(colliderId);
    }

    if (!resolvedNativeRenderEngine && typeof legacyContext.add === "function") {
      const components: unknown[] = [
        legacyContext.rect(width, height),
        legacyContext.pos(bounds.minX, bounds.minY),
        legacyContext.opacity(0),
        legacyContext.z(zIndex),
        ...tagList,
        { id: colliderId, collisionGeometry },
      ];
      if (onReveal) {
        components.push({ reveal: onReveal });
      }
      legacyContext.add(components);
    }
  };

  const destroyCanyonGeometry = (): void => {
    if (isDestroyed) return;
    isDestroyed = true;

    for (let index = 0; index < registeredColliderIds.length; index++) {
      spatialGrid?.remove(registeredColliderIds[index]);
    }
    registeredColliderIds.length = 0;

    for (let index = 0; index < createdNativeNodes.length; index++) {
      createdNativeNodes[index].destroy();
    }
    createdNativeNodes.length = 0;
  };

  const createPolygonEntity = <TReturn = unknown>(params: {
    identifier: string;
    points: readonly Vector2D[];
    positionX: number;
    positionY: number;
    fillColor: [number, number, number];
    outlineColor?: [number, number, number];
    outlineWidth?: number;
    opacity?: number;
    rotationDegrees?: number;
    zIndex?: number;
    tags?: readonly string[];
    onReveal?: () => void;
  }): TReturn => {
    if (resolvedNativeRenderEngine && nativeWorldContainer) {
      const node = createNativePolygonNode(k, resolvedNativeRenderEngine, nativeWorldContainer, {
        identifier: params.identifier,
        points: params.points,
        positionX: params.positionX,
        positionY: params.positionY,
        fillColor: params.fillColor,
        outlineColor: params.outlineColor,
        outlineWidth: params.outlineWidth,
        opacity: params.opacity ?? 1,
        rotationDegrees: params.rotationDegrees ?? 0,
        zIndex: params.zIndex ?? 0,
        tags: params.tags,
        onReveal: params.onReveal,
      });
      createdNativeNodes.push(node);
      return node as unknown as TReturn;
    }

    const legacyPoints = params.points.map((point) => legacyContext.vec2(point.x, point.y));
    const components: unknown[] = [
      legacyContext.polygon(legacyPoints),
      legacyContext.pos(params.positionX, params.positionY),
      legacyContext.color(params.fillColor[0], params.fillColor[1], params.fillColor[2]),
    ];
    if (params.outlineColor && params.outlineWidth) {
      components.push(
        legacyContext.outline(
          params.outlineWidth,
          legacyContext.rgb(params.outlineColor[0], params.outlineColor[1], params.outlineColor[2])
        )
      );
    }
    if (params.opacity !== undefined) {
      components.push(legacyContext.opacity(params.opacity));
    }
    if (params.rotationDegrees !== undefined) {
      components.push(legacyContext.rotate(params.rotationDegrees));
    }
    if (params.zIndex !== undefined) {
      components.push(legacyContext.z(params.zIndex));
    }
    if (params.tags) {
      components.push(...params.tags);
    }
    if (params.onReveal) {
      components.push({ reveal: params.onReveal });
    }
    return legacyContext.add(components) as TReturn;
  };

  const createRectEntity = <TReturn = unknown>(params: {
    identifier: string;
    width: number;
    height: number;
    cornerRadius?: number;
    positionX: number;
    positionY: number;
    fillColor?: [number, number, number];
    outlineColor?: [number, number, number];
    outlineWidth?: number;
    opacity?: number;
    anchor?: NativeNodeAnchorAlignment;
    zIndex?: number;
    tags?: readonly string[];
    onReveal?: () => void;
    colliderKey?: string;
  }): TReturn => {
    if (resolvedNativeRenderEngine && nativeWorldContainer) {
      if (params.opacity === 0 && params.colliderKey && spatialGrid) {
        const tagSet = new Set(params.tags ?? []);
        const colliderEntity = {
          id: params.colliderKey,
          pos: { x: params.positionX, y: params.positionY },
          tags: Array.from(tagSet),
          tag: params.tags?.[0],
          is: (tagName: string) => tagSet.has(tagName),
          ...(params.onReveal ? { reveal: params.onReveal } : {}),
        };
        spatialGrid.insert(
          params.colliderKey,
          colliderEntity,
          {
            minX: params.positionX,
            minY: params.positionY,
            maxX: params.positionX + params.width,
            maxY: params.positionY + params.height,
          },
          true
        );
        return colliderEntity as unknown as TReturn;
      }

      const node = createNativeRectNode(k, resolvedNativeRenderEngine, nativeWorldContainer, {
        identifier: params.identifier,
        width: params.width,
        height: params.height,
        cornerRadius: params.cornerRadius,
        positionX: params.positionX,
        positionY: params.positionY,
        fillColor: params.fillColor,
        outlineColor: params.outlineColor,
        outlineWidth: params.outlineWidth,
        opacity: params.opacity ?? 1,
        anchor: params.anchor,
        zIndex: params.zIndex ?? 0,
        tags: params.tags,
        onReveal: params.onReveal,
      });
      createdNativeNodes.push(node);
      return node as unknown as TReturn;
    }

    const components: unknown[] = [
      legacyContext.rect(
        params.width,
        params.height,
        params.cornerRadius ? { radius: params.cornerRadius } : undefined
      ),
      legacyContext.pos(params.positionX, params.positionY),
    ];
    if (params.fillColor) {
      components.push(
        legacyContext.color(params.fillColor[0], params.fillColor[1], params.fillColor[2])
      );
    }
    if (params.outlineColor && params.outlineWidth) {
      components.push(
        legacyContext.outline(
          params.outlineWidth,
          legacyContext.rgb(params.outlineColor[0], params.outlineColor[1], params.outlineColor[2])
        )
      );
    }
    if (params.opacity !== undefined) {
      components.push(legacyContext.opacity(params.opacity));
    }
    if (params.anchor === "center" || params.anchor === "bot") {
      components.push(legacyContext.anchor(params.anchor));
    }
    if (params.zIndex !== undefined) {
      components.push(legacyContext.z(params.zIndex));
    }
    if (params.tags) {
      components.push(...params.tags);
    }
    if (params.onReveal) {
      components.push({ reveal: params.onReveal });
    }
    return legacyContext.add(components) as TReturn;
  };

  const createCircleEntity = <TReturn = unknown>(params: {
    identifier: string;
    radius: number;
    positionX: number;
    positionY: number;
    fillColor: [number, number, number];
    opacity?: number;
    anchor?: NativeNodeAnchorAlignment;
    zIndex?: number;
    tags?: readonly string[];
  }): TReturn => {
    if (resolvedNativeRenderEngine && nativeWorldContainer) {
      const node = createNativeCircleNode(k, resolvedNativeRenderEngine, nativeWorldContainer, {
        identifier: params.identifier,
        radius: params.radius,
        positionX: params.positionX,
        positionY: params.positionY,
        fillColor: params.fillColor,
        opacity: params.opacity ?? 1,
        anchor: params.anchor,
        zIndex: params.zIndex ?? 0,
        tags: params.tags,
      });
      createdNativeNodes.push(node);
      return node as unknown as TReturn;
    }

    const components: unknown[] = [
      legacyContext.circle(params.radius),
      legacyContext.pos(params.positionX, params.positionY),
      legacyContext.color(params.fillColor[0], params.fillColor[1], params.fillColor[2]),
    ];
    if (params.opacity !== undefined) {
      components.push(legacyContext.opacity(params.opacity));
    }
    if (params.anchor === "center" || params.anchor === "bot") {
      components.push(legacyContext.anchor(params.anchor));
    }
    if (params.zIndex !== undefined) {
      components.push(legacyContext.z(params.zIndex));
    }
    if (params.tags) {
      components.push(...params.tags);
    }
    return legacyContext.add(components) as TReturn;
  };

  if (typeof legacyContext.onSceneLeave === "function") {
    legacyContext.onSceneLeave(destroyCanyonGeometry);
  }

  // =========================================================================
  // 1. FUNDO ROCHOSO DO BOQUEIRÃO (SUBMERSO - FORMAÇÃO ORGÂNICA CONTÍNUA)
  // =========================================================================

  const submarineTopProfile = buildBoqueiraoSubmarineTopProfile(config);
  const submarineGeometry = buildBoqueiraoSubmarineCollisionGeometry(config);
  registerStaticPolygonCollider(
    BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
    submarineGeometry,
    [TAGS.OBSTACLE, "boqueirao_rock_collider"],
    3
  );

  // A. Rampa de Subida Orgânica (25.400m a 25.800m) derivada do contorno único
  const rampUpWidth = rampUpEndX - boqueiraoStartX;
  const rampUpProfile = submarineTopProfile.slice(0, 5);
  const rampUpShape = createPolygonEntity<CanyonOutlinedGameObject<TColor>>({
    identifier: "canyon_ramp_up",
    points: [
      { x: 0, y: 1200 },
      ...rampUpProfile.map((p) => ({ x: p.offsetX - boqueiraoStartX, y: p.offsetY })),
      { x: rampUpWidth, y: 1200 },
    ],
    positionX: boqueiraoStartX,
    positionY: 0,
    fillColor: [127, 140, 141], // 0x7F8C8D (gnaisse)
    outlineColor: [60, 80, 100],
    outlineWidth: 2,
    zIndex: 2,
    tags: [TAGS.OBSTACLE, "boqueirao_rock"],
    onReveal: () => {
      revealTimer = GAME_CONFIG.SONAR_REVEAL_DURATION;
    },
  });
  cullingManager?.registerEntity(
    rampUpShape as unknown as CullableTargetObject,
    () => boqueiraoStartX + rampUpWidth / 2
  );

  // Cobertura vegetal de musgo e algas calcárias na rampa de subida
  createPolygonEntity({
    identifier: "canyon_ramp_up_moss",
    points: [
      ...rampUpProfile.map((p) => ({ x: p.offsetX - boqueiraoStartX, y: p.offsetY })),
      ...rampUpProfile
        .slice()
        .reverse()
        .map((p) => ({ x: p.offsetX - boqueiraoStartX, y: p.offsetY + 8 })),
    ],
    positionX: boqueiraoStartX,
    positionY: 0,
    fillColor: [28, 105, 80],
    zIndex: 3,
  });

  // B. Estreito Submarino em V do Boqueirão (25.800m a 26.900m)
  const plateauWidth = plateauEndX - rampUpEndX;
  const canyonMidX = rampUpEndX + plateauWidth / 2;

  const rightWallOffsetX = plateauWidth - 640;
  const valleyStartX = rampUpEndX + 200;
  const valleyEndX = rampUpEndX + rightWallOffsetX + 440;
  const valleyWidth = Math.max(10, valleyEndX - valleyStartX);

  // Parede Esquerda
  const leftWallShape = createPolygonEntity<CanyonOutlinedGameObject<TColor>>({
    identifier: "canyon_left_wall",
    points: [
      { x: 0, y: 1200 },
      { x: 0, y: 190 },
      { x: 150, y: 340 },
      { x: 200, y: 1200 },
    ],
    positionX: rampUpEndX,
    positionY: 0,
    fillColor: [127, 140, 141],
    outlineColor: [60, 80, 100],
    outlineWidth: 2,
    zIndex: 2,
    tags: [TAGS.OBSTACLE, "boqueirao_rock", "canyon_left_wall"],
    onReveal: () => {
      revealTimer = GAME_CONFIG.SONAR_REVEAL_DURATION;
    },
  });
  cullingManager?.registerEntity(
    leftWallShape as unknown as CullableTargetObject,
    () => rampUpEndX + 100
  );

  // Parede Direita
  const rightWallShape = createPolygonEntity<CanyonOutlinedGameObject<TColor>>({
    identifier: "canyon_right_wall",
    points: [
      { x: 440, y: 1200 },
      { x: 490, y: 340 },
      { x: 640, y: 190 },
      { x: 640, y: 1200 },
    ],
    positionX: rampUpEndX + rightWallOffsetX,
    positionY: 0,
    fillColor: [127, 140, 141],
    outlineColor: [60, 80, 100],
    outlineWidth: 2,
    zIndex: 2,
    tags: [TAGS.OBSTACLE, "boqueirao_rock", "canyon_right_wall"],
    onReveal: () => {
      revealTimer = GAME_CONFIG.SONAR_REVEAL_DURATION;
    },
  });
  cullingManager?.registerEntity(
    rightWallShape as unknown as CullableTargetObject,
    () => rampUpEndX + rightWallOffsetX + 540
  );

  // Fundo do Vale
  const plateauObj = createPolygonEntity<CanyonOutlinedGameObject<TColor>>({
    identifier: "canyon_valley_floor",
    points: [
      { x: -50, y: 340 },
      { x: valleyWidth + 50, y: 340 },
      { x: valleyWidth + 50, y: 1200 },
      { x: -50, y: 1200 },
    ],
    positionX: valleyStartX,
    positionY: 0,
    fillColor: [127, 140, 141],
    outlineColor: [60, 80, 100],
    outlineWidth: 2,
    zIndex: 2,
    tags: [TAGS.OBSTACLE, "boqueirao_rock", "canyon_valley_floor"],
    onReveal: () => {
      revealTimer = GAME_CONFIG.SONAR_REVEAL_DURATION;
    },
  });
  cullingManager?.registerEntity(plateauObj as unknown as CullableTargetObject, () => canyonMidX);

  // 4. Diques de Diabásio Vulcânico (0x2C3E50 e 0x1A252F) cortando o gnaisse dentro das novas paredes
  createPolygonEntity({
    identifier: "canyon_diabase_dike_1",
    points: [
      { x: 30, y: 205 },
      { x: 55, y: 230 },
      { x: 120, y: 335 },
      { x: 95, y: 345 },
    ],
    positionX: rampUpEndX,
    positionY: 0,
    fillColor: [44, 62, 80],
    zIndex: 3,
    tags: ["boqueirao_diabase_dike"],
  });

  createPolygonEntity({
    identifier: "canyon_diabase_dike_2",
    points: [
      { x: 30, y: 240 },
      { x: 55, y: 240 },
      { x: 150, y: 340 },
      { x: 130, y: 340 },
    ],
    positionX: rampUpEndX,
    positionY: 0,
    fillColor: [26, 37, 47],
    zIndex: 3,
    tags: ["boqueirao_diabase_dike"],
  });

  createPolygonEntity({
    identifier: "canyon_diabase_dike_3",
    points: [
      { x: 610, y: 205 },
      { x: 585, y: 230 },
      { x: 520, y: 335 },
      { x: 545, y: 340 },
    ],
    positionX: rampUpEndX + rightWallOffsetX,
    positionY: 0,
    fillColor: [44, 62, 80],
    zIndex: 3,
    tags: ["boqueirao_diabase_dike"],
  });

  createPolygonEntity({
    identifier: "canyon_diabase_dike_4",
    points: [
      { x: 610, y: 240 },
      { x: 585, y: 240 },
      { x: 490, y: 340 },
      { x: 510, y: 340 },
    ],
    positionX: rampUpEndX + rightWallOffsetX,
    positionY: 0,
    fillColor: [26, 37, 47],
    zIndex: 3,
    tags: ["boqueirao_diabase_dike"],
  });

  createPolygonEntity({
    identifier: "canyon_diabase_dike_5",
    points: [
      { x: valleyWidth * 0.42, y: 340 },
      { x: valleyWidth * 0.42 + 25, y: 340 },
      { x: valleyWidth * 0.42 + 20, y: 380 },
      { x: valleyWidth * 0.42 - 5, y: 380 },
    ],
    positionX: valleyStartX,
    positionY: 0,
    fillColor: [26, 37, 47],
    zIndex: 3,
    tags: ["boqueirao_diabase_dike"],
  });

  // 5. Bordas texturizadas com pontilhamento 4x4px nas beiradas inclinadas para quebrar a linha reta do polígono
  const leftEdgeSteps = [
    { x: 35, y: 200 },
    { x: 60, y: 230 },
    { x: 85, y: 260 },
    { x: 110, y: 285 },
    { x: 130, y: 310 },
    { x: 140, y: 325 },
    { x: 146, y: 334 },
  ];
  for (let stepIndex = 0; stepIndex < leftEdgeSteps.length; stepIndex++) {
    const step = leftEdgeSteps[stepIndex];
    createRectEntity({
      identifier: `canyon_left_dither_a_${stepIndex}`,
      width: 4,
      height: 4,
      positionX: rampUpEndX + step.x,
      positionY: step.y,
      fillColor: [44, 62, 80],
      zIndex: 3,
      tags: ["boqueirao_dither"],
    });
    createRectEntity({
      identifier: `canyon_left_dither_b_${stepIndex}`,
      width: 4,
      height: 4,
      positionX: rampUpEndX + step.x - 4,
      positionY: step.y + 4,
      fillColor: [26, 37, 47],
      zIndex: 3,
      tags: ["boqueirao_dither"],
    });
  }

  const rightEdgeSteps = [
    { x: 605, y: 200 },
    { x: 580, y: 230 },
    { x: 555, y: 260 },
    { x: 530, y: 285 },
    { x: 510, y: 310 },
    { x: 500, y: 325 },
    { x: 494, y: 334 },
  ];
  for (let stepIndex = 0; stepIndex < rightEdgeSteps.length; stepIndex++) {
    const step = rightEdgeSteps[stepIndex];
    createRectEntity({
      identifier: `canyon_right_dither_a_${stepIndex}`,
      width: 4,
      height: 4,
      positionX: rampUpEndX + rightWallOffsetX + step.x,
      positionY: step.y,
      fillColor: [44, 62, 80],
      zIndex: 3,
      tags: ["boqueirao_dither"],
    });
    createRectEntity({
      identifier: `canyon_right_dither_b_${stepIndex}`,
      width: 4,
      height: 4,
      positionX: rampUpEndX + rightWallOffsetX + step.x + 4,
      positionY: step.y + 4,
      fillColor: [26, 37, 47],
      zIndex: 3,
      tags: ["boqueirao_dither"],
    });
  }

  // C. Rampa de Descida Orgânica (26.900m a 27.300m) derivada do contorno único
  const rampDownWidth = boqueiraoEndX - plateauEndX;
  const rampDownProfile = submarineTopProfile.slice(7, 12);
  const rampDownShape = createPolygonEntity<CanyonOutlinedGameObject<TColor>>({
    identifier: "canyon_ramp_down",
    points: [
      ...rampDownProfile.map((p) => ({ x: p.offsetX - plateauEndX, y: p.offsetY })),
      { x: rampDownWidth, y: 1200 },
      { x: 0, y: 1200 },
    ],
    positionX: plateauEndX,
    positionY: 0,
    fillColor: [127, 140, 141], // 0x7F8C8D (gnaisse)
    outlineColor: [60, 80, 100],
    outlineWidth: 2,
    zIndex: 2,
    tags: [TAGS.OBSTACLE, "boqueirao_rock"],
    onReveal: () => {
      revealTimer = GAME_CONFIG.SONAR_REVEAL_DURATION;
    },
  });
  cullingManager?.registerEntity(
    rampDownShape as unknown as CullableTargetObject,
    () => plateauEndX + rampDownWidth / 2
  );

  // Cobertura de musgo na rampa de descida
  createPolygonEntity({
    identifier: "canyon_ramp_down_moss",
    points: [
      ...rampDownProfile.map((p) => ({ x: p.offsetX - plateauEndX, y: p.offsetY })),
      ...rampDownProfile
        .slice()
        .reverse()
        .map((p) => ({ x: p.offsetX - plateauEndX, y: p.offsetY + 8 })),
    ],
    positionX: plateauEndX,
    positionY: 0,
    fillColor: [28, 105, 80],
    zIndex: 3,
  });

  // =========================================================================
  // 2. A ILHA DO FAROL (SUPERFÍCIE E CÉU COM CAMADAS DE PROFUNDIDADE)
  // =========================================================================

  const islandStartX = BOQUEIRAO_ISLAND_START_X;
  const islandEndX = BOQUEIRAO_ISLAND_END_X;
  const islandWidth = islandEndX - islandStartX;
  const islandPeakY = surfaceY - 82;
  const islandTopProfile = buildBoqueiraoIslandCliffTopProfile(config);
  const islandCliffGeometry = buildBoqueiraoIslandCliffCollisionGeometry(config);

  // A. Silhueta de Fundo da Cordilheira da Ilha
  createPolygonEntity({
    identifier: "island_mountain_silhouette",
    points: [
      { x: 0, y: surfaceY },
      { x: 180, y: surfaceY - 45 },
      { x: islandWidth * 0.45, y: islandPeakY - 12 },
      { x: islandWidth * 0.6, y: islandPeakY - 8 },
      { x: islandWidth * 0.85, y: surfaceY - 40 },
      { x: islandWidth, y: surfaceY },
      { x: islandWidth, y: surfaceY + 15 },
      { x: 0, y: surfaceY + 15 },
    ],
    positionX: islandStartX - 40,
    positionY: 0,
    fillColor: [28, 38, 52],
    opacity: 0.85,
    zIndex: -6,
  });

  // B. Promontório Rochoso Principal da Ilha do Farol
  const cliffObj = createPolygonEntity<CanyonOutlinedGameObject<TColor>>({
    identifier: "island_cliff_visual",
    points: [
      ...islandTopProfile.map((p) => ({ x: p.offsetX - islandStartX, y: p.offsetY })),
      { x: islandWidth, y: surfaceY + BOQUEIRAO_ISLAND_BASELINE_OFFSET_Y },
      { x: 0, y: surfaceY + BOQUEIRAO_ISLAND_BASELINE_OFFSET_Y },
    ],
    positionX: islandStartX,
    positionY: 0,
    fillColor: [44, 56, 72],
    outlineColor: [30, 38, 50],
    outlineWidth: 3,
    zIndex: -5,
    tags: [TAGS.OBSTACLE, "island_cliff_visual"],
    onReveal: () => {
      revealTimer = GAME_CONFIG.SONAR_REVEAL_DURATION;
    },
  });
  cullingManager?.registerEntity(
    cliffObj as unknown as CullableTargetObject,
    () => islandStartX + islandWidth / 2
  );

  // Cobertura de vegetação de restinga e matas costeiras no topo da ilha
  createPolygonEntity({
    identifier: "island_vegetation_cover",
    points: [
      { x: 210, y: surfaceY - 40 },
      { x: lighthouseX - islandStartX - 90, y: islandPeakY + 14 },
      { x: lighthouseX - islandStartX, y: islandPeakY - 2 },
      { x: lighthouseX - islandStartX + 85, y: islandPeakY + 16 },
      { x: islandWidth - 195, y: surfaceY - 34 },
      { x: islandWidth - 185, y: surfaceY - 28 },
      { x: lighthouseX - islandStartX, y: islandPeakY + 6 },
      { x: 200, y: surfaceY - 34 },
    ],
    positionX: islandStartX,
    positionY: 0,
    fillColor: [36, 90, 58],
    zIndex: -4,
  });

  // Tufos de vegetação de restinga procedural ao longo da encosta da ilha
  const bushDefs = [
    { rx: 150, ry: surfaceY - 34, r: 8 },
    { rx: 280, ry: surfaceY - 46, r: 9 },
    { rx: 420, ry: surfaceY - 58, r: 7 },
    { rx: lighthouseX - islandStartX - 165, ry: islandPeakY + 30, r: 8 },
    { rx: lighthouseX - islandStartX - 82, ry: islandPeakY + 14, r: 6 },
    { rx: lighthouseX - islandStartX + 68, ry: islandPeakY + 18, r: 7 },
    { rx: lighthouseX - islandStartX + 148, ry: islandPeakY + 28, r: 8 },
    { rx: 855, ry: surfaceY - 48, r: 9 },
    { rx: 962, ry: surfaceY - 38, r: 7 },
    { rx: 1058, ry: surfaceY - 28, r: 8 },
  ];
  const bushCols: [number, number, number][] = [
    [40, 100, 55],
    [55, 130, 65],
    [35, 85, 45],
  ];
  for (let b = 0; b < bushDefs.length; b++) {
    const bd = bushDefs[b];
    const c0 = bushCols[b % 3];
    const c1 = bushCols[(b + 1) % 3];
    const c2 = bushCols[(b + 2) % 3];
    createCircleEntity({
      identifier: `island_bush_0_${b}`,
      radius: bd.r,
      positionX: islandStartX + bd.rx,
      positionY: bd.ry,
      fillColor: c0,
      anchor: "center",
      zIndex: -4,
      tags: ["island_bush"],
    });
    createCircleEntity({
      identifier: `island_bush_1_${b}`,
      radius: bd.r - 2,
      positionX: islandStartX + bd.rx - 9,
      positionY: bd.ry + 3,
      fillColor: c1,
      anchor: "center",
      zIndex: -4,
      tags: ["island_bush"],
    });
    createCircleEntity({
      identifier: `island_bush_2_${b}`,
      radius: Math.max(2, bd.r - 3),
      positionX: islandStartX + bd.rx + 8,
      positionY: bd.ry + 2,
      fillColor: c2,
      anchor: "center",
      zIndex: -4,
      tags: ["island_bush"],
    });
  }

  // C. Colisor Físico Sólido Contínuo da Ilha do Farol
  registerStaticPolygonCollider(
    BOQUEIRAO_COLLIDER_IDS.ISLAND_CLIFF,
    islandCliffGeometry,
    [TAGS.OBSTACLE, "island_cliff"],
    10,
    () => {
      revealTimer = GAME_CONFIG.SONAR_REVEAL_DURATION;
    }
  );

  // D. Farol Histórico de Arraial
  const lighthouseBaseY = islandPeakY;

  createRectEntity({
    identifier: "lighthouse_base",
    width: 36,
    height: 14,
    cornerRadius: 2,
    positionX: lighthouseX,
    positionY: lighthouseBaseY,
    fillColor: [58, 66, 78],
    anchor: "bot",
    zIndex: -4,
  });

  createRectEntity({
    identifier: "lighthouse_tower",
    width: 26,
    height: 68,
    cornerRadius: 3,
    positionX: lighthouseX,
    positionY: lighthouseBaseY - 14,
    fillColor: [245, 245, 250],
    anchor: "bot",
    zIndex: -4,
  });

  for (let s = 0; s < 3; s++) {
    createRectEntity({
      identifier: `lighthouse_stripe_${s}`,
      width: 26,
      height: 5,
      positionX: lighthouseX,
      positionY: lighthouseBaseY - 22 - s * 18,
      fillColor: [210, 45, 45],
      anchor: "bot",
      zIndex: -3,
    });
  }

  createRectEntity({
    identifier: "lighthouse_balcony",
    width: 34,
    height: 5,
    cornerRadius: 1,
    positionX: lighthouseX,
    positionY: lighthouseBaseY - 80,
    fillColor: [190, 195, 210],
    outlineColor: [140, 145, 160],
    outlineWidth: 1,
    anchor: "bot",
    zIndex: -3,
  });

  createRectEntity({
    identifier: "lighthouse_cupola",
    width: 22,
    height: 16,
    cornerRadius: 4,
    positionX: lighthouseX,
    positionY: lighthouseBaseY - 82,
    fillColor: [40, 45, 55],
    anchor: "bot",
    zIndex: -3,
  });

  createRectEntity({
    identifier: "lighthouse_lightning_rod",
    width: 2,
    height: 12,
    positionX: lighthouseX,
    positionY: lighthouseBaseY - 100,
    fillColor: [80, 88, 96],
    anchor: "bot",
    zIndex: -3,
  });

  const lanternGlow = createCircleEntity<CanyonGameObject<TColor>>({
    identifier: "lighthouse_lantern_glow",
    radius: 7,
    positionX: lighthouseX,
    positionY: lighthouseBaseY - 90,
    fillColor: [255, 240, 140],
    opacity: 0.9,
    anchor: "center",
    zIndex: -3,
  });

  const lighthouseBeam = createPolygonEntity<CanyonGameObject<TColor>>({
    identifier: "lighthouse_beam",
    points: [
      { x: 0, y: 0 },
      { x: -400, y: -70 },
      { x: -460, y: 50 },
    ],
    positionX: lighthouseX,
    positionY: lighthouseBaseY - 90,
    fillColor: [255, 245, 180],
    opacity: 0.22,
    rotationDegrees: 0,
    zIndex: -3,
    tags: ["lighthouse_beam"],
  });

  // E. Reflexo difuso do farol na superfície da água
  const reflectionSegments: CanyonGameObject<TColor>[] = [];
  for (let r = 0; r < 4; r++) {
    reflectionSegments.push(
      createRectEntity<CanyonGameObject<TColor>>({
        identifier: `lighthouse_reflection_${r}`,
        width: Math.max(1, 6 - r),
        height: Math.max(1, 9 - r * 2),
        positionX: lighthouseX,
        positionY: surfaceY + 12 + r * 14,
        fillColor: [255, 245, 180],
        opacity: 0.1 - r * 0.02,
        anchor: "center",
        zIndex: -2,
        tags: ["lighthouse_reflection"],
      })
    );
  }

  // F. Espuma costeira animada na base da ilha
  const foamParticles: CanyonFoamParticle<TColor>[] = [];
  for (let f = 0; f < 8; f++) {
    const foamBaseX = islandStartX + 60 + Math.round((f * (islandEndX - islandStartX - 120)) / 7);
    foamParticles.push({
      obj: createRectEntity<CanyonGameObject<TColor>>({
        identifier: `island_foam_${f}`,
        width: 10,
        height: 2,
        cornerRadius: 1,
        positionX: foamBaseX,
        positionY: surfaceY + 2,
        fillColor: [240, 250, 255],
        opacity: 0.3,
        zIndex: -2,
        tags: ["island_foam"],
      }),
      baseX: foamBaseX,
      speed: 14 + (f % 3) * 5,
      phase: f * 0.85,
    });
  }

  // G. Veios de estratificação rochosa no promontório
  const strataDefinitions = [
    { yOff: -18, lenFrac: 0.55, op: 0.13 },
    { yOff: -36, lenFrac: 0.44, op: 0.1 },
    { yOff: -52, lenFrac: 0.3, op: 0.08 },
  ];
  for (let strataIndex = 0; strataIndex < strataDefinitions.length; strataIndex++) {
    const sd = strataDefinitions[strataIndex];
    createRectEntity({
      identifier: `island_strata_${strataIndex}`,
      width: Math.round(islandWidth * sd.lenFrac),
      height: 2,
      positionX: islandStartX + 80,
      positionY: surfaceY + sd.yOff,
      fillColor: [68, 86, 108],
      opacity: sd.op,
      zIndex: -4,
      tags: ["island_strata"],
    });
  }

  /* v8 ignore stop */
  return {
    plateauObj,
    rampUpShape,
    rampDownShape,
    cliffObj,
    leftWallShape,
    rightWallShape,
    lighthouseBeam,
    lanternGlow,
    reflectionSegments,
    foamParticles,
    setRevealTimer,
    getRevealTimer,
    destroy: destroyCanyonGeometry,
  };
}
