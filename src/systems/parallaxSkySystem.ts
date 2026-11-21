/**
 * Sistema de Ceu em Paralaxe, Atmosfera e Fauna Aerea — Micro Splash
 *
 * Refatorado para o Adapter Pattern (PixiJS v8 / Micro Splash Engine).
 * Desacoplado em submodulos coesos (< 300 linhas):
 * - skyTypes.ts
 * - pixiSkyNodeProxy.ts
 * - cloudLayerRenderer.ts
 * - skyObjectRenderer.ts
 * - celestialBodyRenderer.ts
 * - skyFaunaRenderer.ts
 */

import type { IRenderEngine } from "../engine/contracts/INTERFACE_CONTRACTS";
import { resolveInitializedRenderEngine } from "../engine/contracts/INTERFACE_CONTRACTS";
import { resolveCameraX } from "./cameraSystem";
import type {
  SkyRenderObject,
  CloudData,
  BirdSpecies,
  BirdData,
  StarData,
  ParallaxSkySystem,
  LegacyParallaxSkyEngineContext,
} from "./sky/skyTypes";
import { createCloudObject } from "./sky/cloudLayerRenderer";
import { createCelestialElements, updateCelestialElements } from "./sky/celestialBodyRenderer";
import { createSkyBirds, updateSkyBirds } from "./sky/skyFaunaRenderer";
import { accessibilitySystem } from "./accessibilitySystem";
import {
  createMutableSolarCycleBuffer,
  evaluateSolarCycleState,
  type SolarCycleSnapshot,
} from "./solarCycleSystem";

export type { SkyRenderObject, CloudData, BirdSpecies, BirdData, StarData, ParallaxSkySystem };

export interface ParallaxSkySystemOptions {
  /**
   * Provedor do snapshot solar compartilhado com os feixes submarinos. O snapshot só é válido durante
   * a chamada de atualização corrente (não deve ser retido). Quando ausente, usa-se um buffer privado
   * avaliado pela mesma função pura `evaluateSolarCycleState` (sem relógio próprio).
   */
  readonly getSolarSnapshot?: (cameraXPosition: number) => Readonly<SolarCycleSnapshot>;
  readonly isPaused?: () => boolean;
}

function resolveIsParallaxSkyPaused(
  engineOrContext: unknown,
  options?: ParallaxSkySystemOptions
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

/**
 * Sistema de Ceu em Paralaxe, Atmosfera e Fauna Aerea (Fase 29)
 * - Nuvens cumuliformes com morfologia realista em pixel art (29.5)
 * - Lua e coluna de reflexos ondulantes na Costa Urbana (29.2)
 * - Por do sol estratificado em 5 camadas na Travessia Pelagica (29.7)
 * - Aves marinhas autenticas por bioma: Albatroz, Fragata e Garca (29.8)
 * - Sol em pixel art, halo e reflexos projetados do estado solar (TASK-SOLAR-3)
 */
export function setupParallaxSkySystem(
  engineOrContext: IRenderEngine | unknown,
  options?: ParallaxSkySystemOptions
): ParallaxSkySystem {
  const resolvedRenderEngine = resolveInitializedRenderEngine(engineOrContext);
  const legacyEngineContext = !resolvedRenderEngine
    ? (engineOrContext as LegacyParallaxSkyEngineContext)
    : undefined;
  const screenW = resolvedRenderEngine
    ? resolvedRenderEngine.getDimensions().width
    : typeof legacyEngineContext?.width === "function"
      ? legacyEngineContext.width()
      : 640;

  const bakedTextureCache = new Map<string, unknown>();

  // 1. Pôr do sol, estrelas e lua
  const celestial = createCelestialElements(engineOrContext, screenW, bakedTextureCache);

  // 2. Nuvens em paralaxe
  const cloudCount = 7;
  const clouds: CloudData[] = [];

  for (let index = 0; index < cloudCount; index++) {
    const width = 80 + (index % 4) * 35;
    const height = 18 + (index % 3) * 6;
    const baseY = 10 + (index % 4) * 12;
    const parallaxFactor = 0.18 + (index % 3) * 0.1;
    const speed = 6 + (index % 3) * 4;
    const puffs = index % 2 === 0 ? 3 : 4;

    const cloudObj = createCloudObject(engineOrContext, {
      width,
      height,
      baseY,
      puffs,
      textureCache: bakedTextureCache,
    });

    clouds.push({
      obj: cloudObj,
      baseX: index * ((screenW / cloudCount) * 1.3),
      baseY,
      speed,
      parallaxFactor,
      width,
    });
  }

  // 3. Aves marinhas
  const birds = createSkyBirds(engineOrContext, bakedTextureCache);

  let time = 0;
  const localSolarBuffer = createMutableSolarCycleBuffer();

  const stepUpdate = (deltaTime: number): void => {
    const isReducedMotion = accessibilitySystem.isReducedMotion();
    const isPaused = resolveIsParallaxSkyPaused(engineOrContext, options);
    const effectiveDeltaTime = isPaused || isReducedMotion ? 0 : deltaTime;
    time += effectiveDeltaTime;

    const camX = resolveCameraX(resolvedRenderEngine ?? engineOrContext);
    const currentScreenW = resolvedRenderEngine
      ? resolvedRenderEngine.getDimensions().width || screenW
      : typeof legacyEngineContext?.width === "function"
        ? legacyEngineContext.width()
        : screenW;
    const screenLeft = camX - currentScreenW / 2;

    const solarSnapshot = options?.getSolarSnapshot
      ? options.getSolarSnapshot(camX)
      : evaluateSolarCycleState(
          { distanceInMeters: camX, elapsedSeconds: 0, isReducedMotion },
          localSolarBuffer
        );

    // Atualiza corpos celestes (Sol projetado do snapshot; Lua, estrelas e pôr do sol preservados)
    updateCelestialElements(
      celestial,
      camX,
      screenLeft,
      currentScreenW,
      time,
      solarSnapshot,
      isReducedMotion
    );

    // Nuvens em paralaxe
    const wrapWidth = currentScreenW * 1.5;
    const cloudCountLen = clouds.length;
    for (let i = 0; i < cloudCountLen; i++) {
      const c = clouds[i];
      const drift = time * c.speed;
      const effectivePos = (c.baseX + drift + camX * c.parallaxFactor) % wrapWidth;
      c.obj.pos.x = screenLeft - 100 + effectivePos;
    }

    // Aves marinhas
    updateSkyBirds(birds, effectiveDeltaTime, time);
  };

  let unregisterTicker: () => void;

  if (resolvedRenderEngine) {
    unregisterTicker = resolvedRenderEngine.getTicker().add((deltaTime) => {
      stepUpdate(deltaTime);
    });
  } else if (legacyEngineContext) {
    const handle = legacyEngineContext.onUpdate(() => {
      stepUpdate(legacyEngineContext.dt());
    });
    unregisterTicker = () => {
      if (typeof handle === "function") {
        handle();
      } else if (
        handle &&
        typeof handle === "object" &&
        "cancel" in handle &&
        typeof (handle as { cancel: () => void }).cancel === "function"
      ) {
        (handle as { cancel: () => void }).cancel();
      }
    };
  }

  let isDestroyed = false;
  const destroy = (): void => {
    if (isDestroyed) return;
    isDestroyed = true;
    unregisterTicker();
    bakedTextureCache.forEach((tex: unknown) => {
      if (
        tex &&
        typeof (tex as { destroy?: (destroyBase?: boolean) => void }).destroy === "function"
      ) {
        (tex as { destroy: (destroyBase?: boolean) => void }).destroy(true);
      }
    });
    bakedTextureCache.clear();
    celestial.sunsetBands.forEach((sb) => sb.destroy && sb.destroy());
    clouds.forEach((c) => c.obj.destroy && c.obj.destroy());
    celestial.stars.forEach((s) => s.obj.destroy && s.obj.destroy());
    if (celestial.moon.disk.destroy) celestial.moon.disk.destroy();
    if (celestial.moon.halo.destroy) celestial.moon.halo.destroy();
    celestial.moon.reflections.forEach((mr) => mr.destroy && mr.destroy());
    celestial.sun.disk.destroy?.();
    celestial.sun.rim.destroy?.();
    celestial.sun.halo.destroy?.();
    celestial.sun.reflections.forEach((sr) => sr.destroy && sr.destroy());
    birds.forEach((b) => {
      if (b.body.destroy) b.body.destroy();
      if (b.wingLeft.destroy) b.wingLeft.destroy();
      if (b.wingRight.destroy) b.wingRight.destroy();
      if (b.extra && b.extra.destroy) b.extra.destroy();
    });
  };

  return {
    clouds,
    stars: celestial.stars,
    birds,
    moon: celestial.moon,
    sun: celestial.sun,
    sunsetBands: celestial.sunsetBands,
    destroy,
  };
}
