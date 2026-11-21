/**
 * Renderizador do Sol em pixel art (disco, contorno, halo e reflexos de superfície) — TASK-SOLAR-3.
 *
 * Não calcula posição solar: projeta no mundo o `SolarCycleSnapshot` recebido (a mesma fonte de verdade
 * usada pelos feixes submarinos). Formas são desenhadas em branco, assimiladas em textura estática
 * (`skyObjectRenderer`) e coloridas via `color` do proxy (tint de sprite), sem reconstruir geometria.
 */

import { GAME_CONFIG } from "../../config";
import type { IRenderEngine } from "../../engine/contracts/INTERFACE_CONTRACTS";
import type { SolarCycleSnapshot } from "../solarCycleSystem";
import { createSkyObject } from "./skyObjectRenderer";
import type { SkyRenderObject, SunSkyElements } from "./skyTypes";

export const SUN_DISK_RADIUS = 11;
export const SUN_RIM_RADIUS = 13;
export const SUN_HALO_RADIUS = 24;
/** Topo útil da faixa de céu (px) onde o centro do Sol pode estar com o disco inteiro visível. */
export const SUN_SKY_TOP_Y = 16;

const SUN_HALO_Z = -9.3;
const SUN_RIM_Z = -9.15;
const SUN_DISK_Z = -9.1;
const SUN_REFLECTION_Z = 2;
const SUN_VISIBILITY_FULL_INTENSITY = 0.45;
const WHITE: [number, number, number] = [255, 255, 255];

/** Reflexos pixelados irregulares: largura e alpha decrescem com a profundidade (atenuação gradual). */
export const SUN_REFLECTION_CONFIGS = [
  { offY: 3, w: 26, baseAlpha: 0.34, offsetX: -3 },
  { offY: 10, w: 17, baseAlpha: 0.26, offsetX: 5 },
  { offY: 18, w: 22, baseAlpha: 0.2, offsetX: -6 },
  { offY: 28, w: 11, baseAlpha: 0.13, offsetX: 4 },
  { offY: 40, w: 7, baseAlpha: 0.07, offsetX: -2 },
] as const;

const REFLECTION_HEIGHT = 2.5;

/**
 * Gera um disco "pixelado" em degraus (origem no canto superior esquerdo: coordenadas ≥ 0).
 */
export function createSteppedDiscPoints(radius: number): { x: number; y: number }[] {
  const near = Math.round(radius * 0.36);
  const far = Math.round(radius * 0.72);
  const c = radius;
  const offsets: ReadonlyArray<readonly [number, number]> = [
    [-near, -radius],
    [near, -radius],
    [near, -far],
    [far, -far],
    [far, -near],
    [radius, -near],
    [radius, near],
    [far, near],
    [far, far],
    [near, far],
    [near, radius],
    [-near, radius],
    [-near, far],
    [-far, far],
    [-far, near],
    [-radius, near],
    [-radius, -near],
    [-far, -near],
    [-far, -far],
    [-near, -far],
  ];
  return offsets.map(([dx, dy]) => ({ x: c + dx, y: c + dy }));
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Visibilidade do Sol [0, 1] derivada da intensidade lógica (0 na noite urbana).
 */
export function resolveSunVisibility(snapshot: Readonly<SolarCycleSnapshot>): number {
  if (!snapshot.projection.isSunDiskVisible) {
    return 0;
  }
  return clampNumber(snapshot.astronomical.sunIntensity / SUN_VISIBILITY_FULL_INTENSITY, 0, 1);
}

/**
 * Projeta o centro do Sol no `worldContainer` a partir das coordenadas normalizadas do céu.
 * x = screenLeft + largura * sunNormalizedSkyX (mesma convenção usada pela fonte dos feixes);
 * y = faixa [SUN_SKY_TOP_Y, SEA_LEVEL]. Escreve em `target` (zero alocações).
 */
export function projectSunToWorld(
  snapshot: Readonly<SolarCycleSnapshot>,
  screenLeft: number,
  screenWidth: number,
  target: { x: number; y: number }
): void {
  const normalizedY = clampNumber(snapshot.projection.sunNormalizedSkyY, 0, 1);
  target.x = screenLeft + screenWidth * snapshot.projection.sunNormalizedSkyX;
  target.y = SUN_SKY_TOP_Y + normalizedY * (GAME_CONFIG.SEA_LEVEL - SUN_SKY_TOP_Y);
}

export function createSunElements(
  engineOrContext: IRenderEngine | unknown,
  textureCache: Map<string, unknown>
): SunSkyElements {
  const halo = createSkyObject(engineOrContext, {
    tag: "sky_sun_halo",
    type: "polygon",
    x: 0,
    y: 0,
    points: createSteppedDiscPoints(SUN_HALO_RADIUS),
    color: WHITE,
    opacity: 0,
    zIndex: SUN_HALO_Z,
    textureCache,
  });

  const rim = createSkyObject(engineOrContext, {
    tag: "sky_sun_rim",
    type: "polygon",
    x: 0,
    y: 0,
    points: createSteppedDiscPoints(SUN_RIM_RADIUS),
    color: WHITE,
    opacity: 0,
    zIndex: SUN_RIM_Z,
    textureCache,
  });

  const disk = createSkyObject(engineOrContext, {
    tag: "sky_sun_disk",
    type: "polygon",
    x: 0,
    y: 0,
    points: createSteppedDiscPoints(SUN_DISK_RADIUS),
    color: WHITE,
    opacity: 0,
    zIndex: SUN_DISK_Z,
    textureCache,
  });

  const reflections: SkyRenderObject[] = SUN_REFLECTION_CONFIGS.map((config) =>
    createSkyObject(engineOrContext, {
      tag: "sky_sun_reflection",
      type: "rect",
      x: 0,
      y: GAME_CONFIG.SEA_LEVEL + config.offY,
      width: config.w,
      height: REFLECTION_HEIGHT,
      color: WHITE,
      opacity: 0,
      zIndex: SUN_REFLECTION_Z,
      textureCache,
    })
  );

  return {
    disk,
    rim,
    halo,
    reflections,
    colorState: {
      red: -1,
      green: -1,
      blue: -1,
      diskRgb: [255, 255, 255],
      rimRgb: [255, 255, 255],
      haloRgb: [255, 255, 255],
    },
    projection: { x: 0, y: 0 },
  };
}

function applySunTint(sun: SunSkyElements, red: number, green: number, blue: number): void {
  const state = sun.colorState;
  if (
    Math.abs(red - state.red) < 2 &&
    Math.abs(green - state.green) < 2 &&
    Math.abs(blue - state.blue) < 2
  ) {
    return;
  }
  state.red = red;
  state.green = green;
  state.blue = blue;

  // Disco mais claro que o halo; contorno mais escuro para leitura nítida (pixel art).
  state.haloRgb[0] = red;
  state.haloRgb[1] = green;
  state.haloRgb[2] = blue;
  state.diskRgb[0] = Math.round(red + (255 - red) * 0.55);
  state.diskRgb[1] = Math.round(green + (255 - green) * 0.55);
  state.diskRgb[2] = Math.round(blue + (255 - blue) * 0.55);
  state.rimRgb[0] = Math.round(red * 0.82);
  state.rimRgb[1] = Math.round(green * 0.82);
  state.rimRgb[2] = Math.round(blue * 0.82);

  sun.disk.color = state.diskRgb;
  sun.rim.color = state.rimRgb;
  sun.halo.color = state.haloRgb;
  for (let i = 0; i < sun.reflections.length; i++) {
    sun.reflections[i].color = state.diskRgb;
  }
}

/**
 * Atualiza o Sol a partir do snapshot solar. Sem Sol (visibilidade 0) todos os nós ficam transparentes.
 * Reflexos seguem o eixo solar; mais fortes com o Sol baixo (glint rasante).
 */
export function updateSunElements(
  sun: SunSkyElements,
  snapshot: Readonly<SolarCycleSnapshot>,
  screenLeft: number,
  screenWidth: number,
  time: number,
  isReducedMotion: boolean
): void {
  const visibility = resolveSunVisibility(snapshot);
  if (visibility <= 0) {
    sun.disk.opacity = 0;
    sun.rim.opacity = 0;
    sun.halo.opacity = 0;
    for (let i = 0; i < sun.reflections.length; i++) {
      sun.reflections[i].opacity = 0;
    }
    return;
  }

  projectSunToWorld(snapshot, screenLeft, screenWidth, sun.projection);
  const centerX = sun.projection.x;
  const centerY = sun.projection.y;

  const glow = snapshot.lighting.surfaceGlowColor;
  applySunTint(sun, glow[0], glow[1], glow[2]);

  sun.halo.pos.x = centerX - SUN_HALO_RADIUS;
  sun.halo.pos.y = centerY - SUN_HALO_RADIUS;
  sun.rim.pos.x = centerX - SUN_RIM_RADIUS;
  sun.rim.pos.y = centerY - SUN_RIM_RADIUS;
  sun.disk.pos.x = centerX - SUN_DISK_RADIUS;
  sun.disk.pos.y = centerY - SUN_DISK_RADIUS;

  const intensity = clampNumber(snapshot.astronomical.sunIntensity, 0, 1);
  const pulse = isReducedMotion ? 0 : Math.sin(time * 0.9) * 0.02;
  sun.halo.opacity = visibility * (0.14 + intensity * 0.14 + pulse);
  sun.rim.opacity = visibility * 0.9;
  sun.disk.opacity = visibility * 0.96;

  const elevationRatio = clampNumber((snapshot.astronomical.sunElevationRad - 0.05) / 0.95, 0, 1);
  const glintGain = 0.8 + 0.4 * (1 - elevationRatio);
  for (let i = 0; i < sun.reflections.length; i++) {
    const config = SUN_REFLECTION_CONFIGS[i];
    const sway = isReducedMotion ? 0 : Math.sin(time * 2.6 + i * 0.9) * (2 + i * 1.6);
    sun.reflections[i].pos.x = centerX + config.offsetX + sway - config.w / 2;
    sun.reflections[i].opacity = visibility * config.baseAlpha * glintGain;
  }
}
