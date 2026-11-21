/**
 * Sistema de Iluminação Subaquática: God Rays Direcionais & Cáusticos — Micro Splash
 *
 * Integrado ao modelo lógico do ciclo solar (`solarCycleSystem.ts` - TASK-SOLAR-2).
 * Calcula orientação refratada compartilhada, abertura divergente em perspectiva a partir da fonte
 * luminosa ativa (Sol ou Lua), distribuição irregular estratificada sem cruzamento no wrap-around,
 * suporte a movimento reduzido e ciclo de vida idempotente (`destroy()`).
 */

import { GAME_CONFIG } from "../config";
import { getSpatialCullingManager } from "./spatialCullingSystem";
import { accessibilitySystem } from "./accessibilitySystem";
import type { IRenderEngine, IGraphicsNode } from "../engine/contracts/INTERFACE_CONTRACTS";
import { resolveInitializedRenderEngine } from "../engine/contracts/INTERFACE_CONTRACTS";
import { resolveCameraX } from "./cameraSystem";
import { resolveWorldRenderContainer } from "../engine/adapters/RenderEngineAdapter";
import {
  createVolumetricRayProfile,
  getRaySegmentPolygonVertices,
  type RayGeometryProfile,
} from "../utils/volumetricRayGeometry";
import {
  calculatePerspectiveRayRotationRad,
  createMutableSolarCycleBuffer,
  evaluateSolarCycleState,
  type SolarCycleSnapshot,
} from "./solarCycleSystem";

const RAY_COUNT = 15;
const CAUSTIC_SEGMENT_COUNT = 10;
const RAY_WRAP_MARGIN_PX = 90;
const RAY_PARALLAX_DRIFT_FACTOR = 0.28;
const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

// Jitter simétrico determinístico dentro de cada célula estratificada [-0.28, +0.28]
const DETERMINISTIC_CELL_JITTERS: readonly number[] = [
  -0.18, 0.22, -0.09, 0.26, -0.24, 0.14, -0.04, 0.21, -0.26, 0.11, -0.15, 0.25, -0.07, 0.19, -0.21,
];

/**
 * Calcula a largura volumétrica base do feixe solar (Fase 30.4: 8px a 18px).
 */
export function calculateGodRayWidth(rayIndex: number): number {
  return 8 + (rayIndex % 4) * 3.2;
}

export interface GodRayDescriptor {
  readonly index: number;
  readonly normalizedWrapOffset: number;
  readonly pulseSpeed: number;
  readonly pulsePhase: number;
  readonly widthMultiplier: number;
  readonly lengthMultiplier: number;
  readonly opacityMultiplier: number;
  readonly angularJitterRad: number;
}

export interface GodRayFrameTransform {
  readonly worldX: number;
  readonly worldY: number;
  readonly rotationRad: number;
  readonly rotationDeg: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly opacity: number;
}

export interface MutableGodRayFrameTransform {
  worldX: number;
  worldY: number;
  rotationRad: number;
  rotationDeg: number;
  scaleX: number;
  scaleY: number;
  opacity: number;
}

export interface LightRaysSystemOptions {
  readonly getSolarSnapshot?: (cameraXPosition: number) => Readonly<SolarCycleSnapshot>;
  readonly isPaused?: () => boolean;
}

export interface LightRaysSystemHandle {
  destroy(): void;
}

function resolveIsLightRaysPaused(
  engineOrContext: unknown,
  options?: LightRaysSystemOptions
): boolean {
  if (typeof options?.isPaused === "function" && options.isPaused()) {
    return true;
  }
  if (!engineOrContext || typeof engineOrContext !== "object") {
    return false;
  }
  const ctx = engineOrContext as {
    isPaused?: () => boolean;
    lifecycle?: { isClockPaused?: () => boolean };
    debug?: { paused?: boolean };
  };
  if (typeof ctx.isPaused === "function" && ctx.isPaused()) {
    return true;
  }
  if (typeof ctx.lifecycle?.isClockPaused === "function" && ctx.lifecycle.isClockPaused()) {
    return true;
  }
  return ctx.debug?.paused === true;
}

interface CausticData {
  readonly index: number;
}

interface LegacyLightObj {
  pos: { x: number; y: number };
  angle?: number;
  color?: unknown;
  opacity?: number;
  hidden?: boolean;
  destroy?: () => void;
}

interface LegacyRaySegment {
  readonly obj: LegacyLightObj;
  readonly relativeAlpha: number;
}

interface LegacyRayGroup {
  readonly segments: readonly LegacyRaySegment[];
  readonly descriptor: GodRayDescriptor;
}

interface LegacyLightRaysEngineContext {
  width?(): number;
  dt(): number;
  camPos?(): { readonly x: number; readonly y: number };
  vec2?(x: number, y: number): unknown;
  rgb?(r: number, g: number, b: number): unknown;
  polygon(points: readonly unknown[]): unknown;
  rect(width: number, height: number, options?: unknown): unknown;
  pos(x: number, y: number): unknown;
  color(r: number, g: number, b: number): unknown;
  opacity(alpha: number): unknown;
  z(layer: number): unknown;
  add(components: unknown[]): unknown;
  destroy?(target: unknown): void;
  onUpdate(callback: () => void): (() => void) | { cancel: () => void };
}

/**
 * Cria o descritor determinístico estratificado para um feixe submarino.
 * Garante distribuição orgânica sem sobreposição nas bordas de wrap-around.
 */
export function createGodRayDescriptor(
  index: number,
  totalRays: number = RAY_COUNT
): GodRayDescriptor {
  const safeTotal = Math.max(1, totalRays);
  const cellJitter = DETERMINISTIC_CELL_JITTERS[index % DETERMINISTIC_CELL_JITTERS.length];
  const normalizedWrapOffset = (index + 0.5 + cellJitter) / safeTotal;

  return {
    index,
    normalizedWrapOffset,
    pulseSpeed: 0.55 + (index % 5) * 0.18,
    pulsePhase: index * 0.85,
    widthMultiplier: 0.88 + ((index * 7 + 3) % 5) * 0.06,
    lengthMultiplier: 0.86 + ((index * 5 + 1) % 5) * 0.06,
    opacityMultiplier: 0.82 + ((index * 3 + 2) % 5) * 0.08,
    angularJitterRad: (((index * 11 + 5) % 7) - 3) * 0.007,
  };
}

/**
 * Calcula de forma pura a posição, rotação refratada em perspectiva, escala e opacidade
 * de um feixe submarino para o frame atual.
 */
export function computeDirectionalGodRayTransform(
  descriptor: GodRayDescriptor,
  solarSnapshot: Readonly<SolarCycleSnapshot>,
  cameraXPosition: number,
  screenWidth: number,
  elapsedTimeSeconds: number,
  isReducedMotion: boolean = false,
  targetBuffer?: MutableGodRayFrameTransform
): GodRayFrameTransform {
  const safeScreenWidth = Math.max(1, screenWidth);
  const screenLeft = cameraXPosition - safeScreenWidth * 0.5;
  const wrapSpan = safeScreenWidth + RAY_WRAP_MARGIN_PX * 2;
  const { lighting, projection } = solarSnapshot;

  const rawDrift = (cameraXPosition * RAY_PARALLAX_DRIFT_FACTOR) % wrapSpan;
  const positiveDrift = rawDrift < 0 ? rawDrift + wrapSpan : rawDrift;
  const wrappedOffset =
    (descriptor.normalizedWrapOffset * wrapSpan - positiveDrift + wrapSpan) % wrapSpan;

  const effectiveSwayScale = isReducedMotion ? 0 : lighting.swayScale;
  const sway =
    Math.sin(elapsedTimeSeconds * descriptor.pulseSpeed + descriptor.pulsePhase) *
    effectiveSwayScale;
  const angleSwayRad =
    Math.cos(elapsedTimeSeconds * 0.6 + descriptor.pulsePhase) *
    (3.2 * DEG_TO_RAD) *
    effectiveSwayScale;

  const worldX = screenLeft - RAY_WRAP_MARGIN_PX + wrappedOffset + sway * 16;
  const worldY = GAME_CONFIG.SEA_LEVEL;

  const rotationRad = calculatePerspectiveRayRotationRad(
    solarSnapshot,
    worldX,
    screenLeft,
    safeScreenWidth,
    descriptor.angularJitterRad,
    angleSwayRad
  );

  // Envoltória suave nas margens externas (off-screen) para transição de wrap invisível
  const edgeProgress = wrappedOffset / wrapSpan;
  const edgeEnvelope = 0.35 + 0.65 * Math.min(1, edgeProgress / 0.1, (1 - edgeProgress) / 0.1);

  // Modulação suave pela proximidade horizontal à fonte luminosa projetada
  const sourceWorldX = screenLeft + safeScreenWidth * projection.activeSourceNormalizedSkyX;
  const distFromSourceNorm = Math.min(
    1,
    Math.abs(worldX - sourceWorldX) / (safeScreenWidth * 0.75)
  );
  const sourceProximityFactor = 1.1 - distFromSourceNorm * 0.24;

  const pulseFactor = (0.76 + sway * 0.22) * descriptor.opacityMultiplier;
  const rawOpacity =
    pulseFactor * lighting.effectiveLightFactor * edgeEnvelope * sourceProximityFactor;
  const opacity = Math.max(0.01, Math.min(0.072, rawOpacity));
  const rotationDeg = rotationRad * RAD_TO_DEG;
  const scaleX = lighting.widthScale * descriptor.widthMultiplier;
  const scaleY = lighting.lengthScale * descriptor.lengthMultiplier;

  if (targetBuffer) {
    targetBuffer.worldX = worldX;
    targetBuffer.worldY = worldY;
    targetBuffer.rotationRad = rotationRad;
    targetBuffer.rotationDeg = rotationDeg;
    targetBuffer.scaleX = scaleX;
    targetBuffer.scaleY = scaleY;
    targetBuffer.opacity = opacity;
    return targetBuffer;
  }

  return {
    worldX,
    worldY,
    rotationRad,
    rotationDeg,
    scaleX,
    scaleY,
    opacity,
  };
}

function drawVolumetricRay(
  node: IGraphicsNode,
  profile: RayGeometryProfile,
  color: readonly [number, number, number]
): void {
  for (let index = 0; index < profile.segments.length; index++) {
    const segment = profile.segments[index];
    const vertices = getRaySegmentPolygonVertices(segment);
    node.drawPolygon(vertices, {
      fill: {
        color,
        alpha: segment.relativeAlpha,
      },
    });
  }
}

/**
 * Sistema de Iluminação Subaquática: God Rays (Feixes Volumétricos Direcionais) & Cáusticos de Superfície.
 */
export function setupLightRaysSystem(
  engineOrContext: IRenderEngine | unknown,
  options?: LightRaysSystemOptions
): LightRaysSystemHandle {
  const resolvedRenderEngine = resolveInitializedRenderEngine(engineOrContext);
  const legacyEngineContext = !resolvedRenderEngine
    ? (engineOrContext as LegacyLightRaysEngineContext)
    : undefined;
  const initialScreenWidth = resolvedRenderEngine
    ? resolvedRenderEngine.getDimensions().width
    : typeof legacyEngineContext?.width === "function"
      ? legacyEngineContext.width()
      : 640;

  // Buffer solar prealocado privado desta instância (usado quando nenhum getSolarSnapshot externo é fornecido)
  const localSolarBuffer = createMutableSolarCycleBuffer();

  const resolveCurrentSolarSnapshot = (
    cameraXPosition: number,
    isReducedMotion: boolean
  ): Readonly<SolarCycleSnapshot> => {
    if (options?.getSolarSnapshot) {
      return options.getSolarSnapshot(cameraXPosition);
    }
    return evaluateSolarCycleState(
      {
        distanceInMeters: cameraXPosition,
        elapsedSeconds: 0,
        isReducedMotion,
      },
      localSolarBuffer
    );
  };

  let isSystemVisible = true;
  let isDestroyed = false;

  if (resolvedRenderEngine) {
    const worldContainer = resolveWorldRenderContainer(resolvedRenderEngine);
    const godRays: {
      node: IGraphicsNode;
      profile: RayGeometryProfile;
      descriptor: GodRayDescriptor;
    }[] = [];
    const caustics: { node: IGraphicsNode; data: CausticData }[] = [];

    const initialCameraX = resolveCameraX(resolvedRenderEngine);
    const initialReducedMotion = accessibilitySystem.isReducedMotion();
    const initialSnapshot = resolveCurrentSolarSnapshot(initialCameraX, initialReducedMotion);

    for (let index = 0; index < RAY_COUNT; index++) {
      const baseWidth = calculateGodRayWidth(index);
      const descriptor = createGodRayDescriptor(index, RAY_COUNT);
      const profile = createVolumetricRayProfile(baseWidth);
      const initialTransform = computeDirectionalGodRayTransform(
        descriptor,
        initialSnapshot,
        initialCameraX,
        initialScreenWidth,
        0,
        initialReducedMotion
      );

      const graphicsNode = resolvedRenderEngine.createGraphics("god_ray");
      drawVolumetricRay(graphicsNode, profile, initialSnapshot.lighting.rayColor);
      graphicsNode.setPosition(initialTransform.worldX, initialTransform.worldY);
      graphicsNode.setScale(initialTransform.scaleX, initialTransform.scaleY);
      graphicsNode.setRotation(initialTransform.rotationRad);
      graphicsNode.setOpacity(initialTransform.opacity);
      graphicsNode.setZIndex(6);
      worldContainer.addChild(graphicsNode);

      godRays.push({
        node: graphicsNode,
        profile,
        descriptor,
      });
    }

    const causticWidth = initialScreenWidth / CAUSTIC_SEGMENT_COUNT + 10;
    for (let c = 0; c < CAUSTIC_SEGMENT_COUNT; c++) {
      const g = resolvedRenderEngine.createGraphics("caustic_surface");
      g.drawRoundedRect(0, 0, causticWidth, 4, 2, {
        fill: { color: [220, 245, 255], alpha: 1 },
      });
      g.setPosition(c * (initialScreenWidth / CAUSTIC_SEGMENT_COUNT), GAME_CONFIG.SEA_LEVEL + 2);
      g.setOpacity(0.1);
      g.setZIndex(1);
      worldContainer.addChild(g);

      caustics.push({ node: g, data: { index: c } });
    }

    const cullingManager = getSpatialCullingManager();
    if (cullingManager) {
      cullingManager.registerSubsystem({
        id: "light_rays_system",
        getBounds: () => ({ minX: 0, maxX: 30000 }),
        setVisible: (visible: boolean) => {
          if (isDestroyed) return;
          isSystemVisible = visible;
          for (let index = 0; index < godRays.length; index++) {
            godRays[index].node.setVisible(visible);
          }
          for (let index = 0; index < caustics.length; index++) {
            caustics[index].node.setVisible(visible);
          }
        },
      });
    }

    let time = 0;
    let lastRed = initialSnapshot.lighting.rayColor[0];
    let lastGreen = initialSnapshot.lighting.rayColor[1];
    let lastBlue = initialSnapshot.lighting.rayColor[2];
    let lastCausticScreenWidth = initialScreenWidth;
    const reusableTransformBuffer: MutableGodRayFrameTransform = {
      worldX: 0,
      worldY: GAME_CONFIG.SEA_LEVEL,
      rotationRad: 0,
      rotationDeg: 0,
      scaleX: 1,
      scaleY: 1,
      opacity: 0,
    };

    const unregisterTicker = resolvedRenderEngine.getTicker().add((deltaTimeInSeconds: number) => {
      if (isDestroyed || !isSystemVisible) return;
      const isReducedMotion = accessibilitySystem.isReducedMotion();
      const isPaused = resolveIsLightRaysPaused(engineOrContext, options);
      if (!isReducedMotion && !isPaused) {
        time += deltaTimeInSeconds;
      }

      const currentScreenWidth = resolvedRenderEngine.getDimensions().width || initialScreenWidth;
      const cameraXPosition = resolveCameraX(resolvedRenderEngine);
      const screenLeft = cameraXPosition - currentScreenWidth * 0.5;
      const solarSnapshot = resolveCurrentSolarSnapshot(cameraXPosition, isReducedMotion);
      const { lighting, projection } = solarSnapshot;

      const nextRed = lighting.rayColor[0];
      const nextGreen = lighting.rayColor[1];
      const nextBlue = lighting.rayColor[2];

      // Dirty-check cromático (>= 4 por canal) preserva IGraphicsNode sem reconstruir polígonos a cada frame
      const hasColorChanged =
        Math.abs(nextRed - lastRed) >= 4 ||
        Math.abs(nextGreen - lastGreen) >= 4 ||
        Math.abs(nextBlue - lastBlue) >= 4;
      const hasWidthChanged = currentScreenWidth !== lastCausticScreenWidth;

      if (hasColorChanged || hasWidthChanged) {
        if (hasColorChanged) {
          lastRed = nextRed;
          lastGreen = nextGreen;
          lastBlue = nextBlue;
          for (let index = 0; index < godRays.length; index++) {
            const { node, profile } = godRays[index];
            node.clear();
            drawVolumetricRay(node, profile, lighting.rayColor);
          }
        }
        lastCausticScreenWidth = currentScreenWidth;
        const nextCausticWidth = currentScreenWidth / CAUSTIC_SEGMENT_COUNT + 10;
        for (let index = 0; index < caustics.length; index++) {
          const { node } = caustics[index];
          node.clear();
          node.drawRoundedRect(0, 0, nextCausticWidth, 4, 2, {
            fill: { color: lighting.surfaceGlowColor, alpha: 1 },
          });
        }
      }

      for (let index = 0; index < godRays.length; index++) {
        const { node, descriptor } = godRays[index];
        const transform = computeDirectionalGodRayTransform(
          descriptor,
          solarSnapshot,
          cameraXPosition,
          currentScreenWidth,
          time,
          isReducedMotion,
          reusableTransformBuffer
        );

        node.setPosition(transform.worldX, transform.worldY);
        node.setScale(transform.scaleX, transform.scaleY);
        node.setRotation(transform.rotationRad);
        node.setOpacity(transform.opacity);
      }

      const sourceWorldX = screenLeft + currentScreenWidth * projection.activeSourceNormalizedSkyX;
      for (let index = 0; index < caustics.length; index++) {
        const { node, data } = caustics[index];
        const offsetC = data.index * (currentScreenWidth / CAUSTIC_SEGMENT_COUNT);
        const causticWorldX = screenLeft + offsetC;
        const wave = isReducedMotion ? 0 : Math.sin(time * 2.4 + data.index * 0.7) * 2.5;
        const yPos = GAME_CONFIG.SEA_LEVEL + wave + 2;
        node.setPosition(causticWorldX, yPos);

        const distFromSourceNorm = Math.min(
          1,
          Math.abs(causticWorldX - sourceWorldX) / (currentScreenWidth * 0.75)
        );
        const sourceFocusBoost = 1.15 - distFromSourceNorm * 0.35;
        const shimmer = isReducedMotion ? 0 : Math.sin(time * 2.8 + data.index * 0.9) * 0.04;
        const opacity = (0.08 + shimmer) * (lighting.effectiveLightFactor * 3.5) * sourceFocusBoost;
        node.setOpacity(Math.max(0.01, Math.min(0.08, opacity)));
      }
    });

    return {
      destroy(): void {
        if (isDestroyed) return;
        isDestroyed = true;
        isSystemVisible = false;
        if (typeof unregisterTicker === "function") {
          unregisterTicker();
        }
        for (let index = 0; index < godRays.length; index++) {
          godRays[index].node.destroy();
        }
        for (let index = 0; index < caustics.length; index++) {
          caustics[index].node.destroy();
        }
        godRays.length = 0;
        caustics.length = 0;
      },
    };
  }

  // Modo Legacy Kaboom Bridge
  const legacyCtx = legacyEngineContext as LegacyLightRaysEngineContext;
  const godRays: LegacyRayGroup[] = [];
  const initialCameraX = legacyCtx.camPos ? legacyCtx.camPos().x : 0;
  const initialReducedMotion = accessibilitySystem.isReducedMotion();
  const initialSnapshot = resolveCurrentSolarSnapshot(initialCameraX, initialReducedMotion);

  for (let index = 0; index < RAY_COUNT; index++) {
    const baseWidth = calculateGodRayWidth(index);
    const descriptor = createGodRayDescriptor(index, RAY_COUNT);
    const profile = createVolumetricRayProfile(baseWidth);
    const initialTransform = computeDirectionalGodRayTransform(
      descriptor,
      initialSnapshot,
      initialCameraX,
      initialScreenWidth,
      0,
      initialReducedMotion
    );
    const segmentObjects: LegacyRaySegment[] = [];

    for (let s = 0; s < profile.segments.length; s++) {
      const segment = profile.segments[s];
      const rawVertices = getRaySegmentPolygonVertices(segment);
      const points =
        typeof legacyCtx.vec2 === "function"
          ? rawVertices.map((vertex) => legacyCtx.vec2!(vertex.x, vertex.y))
          : rawVertices;

      const segmentObj = legacyCtx.add([
        legacyCtx.polygon(points),
        legacyCtx.pos(initialTransform.worldX, GAME_CONFIG.SEA_LEVEL),
        legacyCtx.color(
          initialSnapshot.lighting.rayColor[0],
          initialSnapshot.lighting.rayColor[1],
          initialSnapshot.lighting.rayColor[2]
        ),
        legacyCtx.opacity(initialTransform.opacity * segment.relativeAlpha),
        legacyCtx.z(6),
        "god_ray_segment",
      ]) as unknown as LegacyLightObj;

      if (typeof segmentObj.angle === "number") {
        segmentObj.angle = initialTransform.rotationDeg;
      }

      segmentObjects.push({
        obj: segmentObj,
        relativeAlpha: segment.relativeAlpha,
      });
    }

    godRays.push({
      segments: segmentObjects,
      descriptor,
    });
  }

  const caustics: (LegacyLightObj & { readonly index: number })[] = [];
  const causticWidth = initialScreenWidth / CAUSTIC_SEGMENT_COUNT + 10;

  for (let c = 0; c < CAUSTIC_SEGMENT_COUNT; c++) {
    const caustic = legacyCtx.add([
      legacyCtx.rect(causticWidth, 4, { radius: 2 }),
      legacyCtx.pos(c * (initialScreenWidth / CAUSTIC_SEGMENT_COUNT), GAME_CONFIG.SEA_LEVEL + 2),
      legacyCtx.color(220, 245, 255),
      legacyCtx.opacity(0.1),
      legacyCtx.z(1),
      "caustic_surface",
      {
        index: c,
      },
    ]) as unknown as LegacyLightObj & { readonly index: number };
    caustics.push(caustic);
  }

  const cullingManager = getSpatialCullingManager();
  if (cullingManager) {
    cullingManager.registerSubsystem({
      id: "light_rays_system",
      getBounds: () => ({ minX: 0, maxX: 30000 }),
      setVisible: (visible: boolean) => {
        if (isDestroyed) return;
        isSystemVisible = visible;
        for (let index = 0; index < godRays.length; index++) {
          const segments = godRays[index].segments;
          for (let s = 0; s < segments.length; s++) {
            segments[s].obj.hidden = !visible;
          }
        }
        for (let index = 0; index < caustics.length; index++) {
          caustics[index].hidden = !visible;
        }
      },
    });
  }

  let time = 0;
  let lastLegacyRed = -1;
  let lastLegacyGreen = -1;
  let lastLegacyBlue = -1;
  const reusableLegacyTransformBuffer: MutableGodRayFrameTransform = {
    worldX: 0,
    worldY: GAME_CONFIG.SEA_LEVEL,
    rotationRad: 0,
    rotationDeg: 0,
    scaleX: 1,
    scaleY: 1,
    opacity: 0,
  };

  const updateHandle = legacyCtx.onUpdate(() => {
    if (isDestroyed || !isSystemVisible) return;
    const isReducedMotion = accessibilitySystem.isReducedMotion();
    const isPaused = resolveIsLightRaysPaused(engineOrContext, options);
    if (!isReducedMotion && !isPaused) {
      time += legacyCtx.dt();
    }

    const currentScreenWidth =
      typeof legacyCtx.width === "function" ? legacyCtx.width() : initialScreenWidth;
    const cameraXPosition = legacyCtx.camPos ? legacyCtx.camPos().x : 0;
    const screenLeft = cameraXPosition - currentScreenWidth * 0.5;
    const solarSnapshot = resolveCurrentSolarSnapshot(cameraXPosition, isReducedMotion);
    const { lighting, projection } = solarSnapshot;

    const nextRed = lighting.rayColor[0];
    const nextGreen = lighting.rayColor[1];
    const nextBlue = lighting.rayColor[2];
    if (nextRed !== lastLegacyRed || nextGreen !== lastLegacyGreen || nextBlue !== lastLegacyBlue) {
      lastLegacyRed = nextRed;
      lastLegacyGreen = nextGreen;
      lastLegacyBlue = nextBlue;
      const resolvedColor =
        typeof legacyCtx.rgb === "function"
          ? legacyCtx.rgb(nextRed, nextGreen, nextBlue)
          : lighting.rayColor;

      for (let index = 0; index < godRays.length; index++) {
        const segments = godRays[index].segments;
        for (let s = 0; s < segments.length; s++) {
          segments[s].obj.color = resolvedColor;
        }
      }
      for (let index = 0; index < caustics.length; index++) {
        caustics[index].color = resolvedColor;
      }
    }

    for (let index = 0; index < godRays.length; index++) {
      const ray = godRays[index];
      const transform = computeDirectionalGodRayTransform(
        ray.descriptor,
        solarSnapshot,
        cameraXPosition,
        currentScreenWidth,
        time,
        isReducedMotion,
        reusableLegacyTransformBuffer
      );

      const segments = ray.segments;
      for (let s = 0; s < segments.length; s++) {
        const seg = segments[s];
        seg.obj.pos.x = transform.worldX;
        seg.obj.pos.y = transform.worldY;
        seg.obj.angle = transform.rotationDeg;
        seg.obj.opacity = transform.opacity * seg.relativeAlpha;
      }
    }

    const sourceWorldX = screenLeft + currentScreenWidth * projection.activeSourceNormalizedSkyX;
    for (let index = 0; index < caustics.length; index++) {
      const c = caustics[index];
      const offsetC = c.index * (currentScreenWidth / CAUSTIC_SEGMENT_COUNT);
      const causticWorldX = screenLeft + offsetC;
      const wave = isReducedMotion ? 0 : Math.sin(time * 2.4 + c.index * 0.7) * 2.5;
      c.pos.x = causticWorldX;
      c.pos.y = GAME_CONFIG.SEA_LEVEL + wave + 2;

      const distFromSourceNorm = Math.min(
        1,
        Math.abs(causticWorldX - sourceWorldX) / (currentScreenWidth * 0.75)
      );
      const sourceFocusBoost = 1.15 - distFromSourceNorm * 0.35;
      const shimmer = isReducedMotion ? 0 : Math.sin(time * 2.8 + c.index * 0.9) * 0.04;
      c.opacity = Math.max(
        0.01,
        Math.min(0.08, (0.08 + shimmer) * (lighting.effectiveLightFactor * 3.5) * sourceFocusBoost)
      );
    }
  });

  return {
    destroy(): void {
      if (isDestroyed) return;
      isDestroyed = true;
      isSystemVisible = false;
      if (typeof updateHandle === "function") {
        updateHandle();
      } else if (
        updateHandle &&
        typeof updateHandle === "object" &&
        "cancel" in updateHandle &&
        typeof (updateHandle as { cancel: () => void }).cancel === "function"
      ) {
        (updateHandle as { cancel: () => void }).cancel();
      }
      for (let index = 0; index < godRays.length; index++) {
        const segments = godRays[index].segments;
        for (let s = 0; s < segments.length; s++) {
          const obj = segments[s].obj;
          if (typeof obj.destroy === "function") {
            obj.destroy();
          } else if (typeof legacyCtx.destroy === "function") {
            legacyCtx.destroy(obj);
          }
        }
      }
      for (let index = 0; index < caustics.length; index++) {
        const c = caustics[index];
        if (typeof c.destroy === "function") {
          c.destroy();
        } else if (typeof legacyCtx.destroy === "function") {
          legacyCtx.destroy(c);
        }
      }
      godRays.length = 0;
      caustics.length = 0;
    },
  };
}
