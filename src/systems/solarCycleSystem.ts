/**
 * Sistema Lógico do Ciclo Solar e Iluminação Submarina Direcional — Micro Splash
 *
 * Módulo de domínio 100% puro e determinístico (zero dependências de PixiJS, DOM, câmera ou viewport).
 * Modela:
 * 1. Estado astronômico estilizado (fase do dia, elevação, direção horizontal e intensidades solar/lunar).
 * 2. Estado de iluminação submarina direcional (refração de Snell, vetor unitário de incidência,
 *    transição suave em vale crepuscular Sol <-> Lua, cores e escalas por bioma).
 * 3. Projeção visual normalizada (coordenadas adimensionais do Sol e da fonte ativa para o céu e superfície).
 */

import { GAME_CONFIG } from "../config";
import { resolveBiomeLightColor } from "../utils/volumetricRayGeometry";

export type DominantCelestialSource = "sun" | "moon" | "twilight_valley";

/**
 * 1. Estado astronômico estilizado (independente de câmera e resolução de tela).
 * Todos os ângulos são expressos em radianos.
 */
export interface AstronomicalSolarState {
  readonly normalizedTimeOfDay: number;
  readonly sunElevationRad: number;
  readonly sunHorizontalDirection: number;
  readonly sunIntensity: number;
  readonly moonElevationRad: number;
  readonly moonHorizontalDirection: number;
  readonly moonIntensity: number;
  readonly dominantSource: DominantCelestialSource;
}

/**
 * 2. Estado de iluminação submarina direcional após refração na interface ar-água.
 * Compatível com o sistema de coordenadas do PixiJS (+X para a direita, +Y para baixo):
 * - refractedIncidenceAngleRad > 0: rotação horária (base do feixe inclina para baixo-esquerda, Δx < 0).
 * - refractedIncidenceAngleRad < 0: rotação anti-horária (base do feixe inclina para baixo-direita, Δx > 0).
 */
export interface UnderwaterDirectionalLightingState {
  readonly refractedIncidenceAngleRad: number;
  readonly incidentVectorX: number;
  readonly incidentVectorY: number;
  readonly rayColor: readonly [number, number, number];
  readonly surfaceGlowColor: readonly [number, number, number];
  readonly effectiveLightFactor: number;
  readonly sunWeight: number;
  readonly moonWeight: number;
  readonly widthScale: number;
  readonly lengthScale: number;
  readonly angleSpreadScale: number;
  readonly swayScale: number;
}

/**
 * 3. Projeção visual normalizada para o céu e a superfície.
 * A posição em pixels na tela deve ser derivada pelos renderizadores a partir destas coordenadas.
 */
export interface CelestialProjectionHints {
  readonly sunNormalizedSkyX: number;
  readonly sunNormalizedSkyY: number;
  readonly activeSourceNormalizedSkyX: number;
  readonly isSunDiskVisible: boolean;
}

export interface SolarCycleSnapshot {
  readonly distanceInMeters: number;
  readonly elapsedSeconds: number;
  readonly astronomical: AstronomicalSolarState;
  readonly lighting: UnderwaterDirectionalLightingState;
  readonly projection: CelestialProjectionHints;
}

export interface MutableAstronomicalSolarState {
  normalizedTimeOfDay: number;
  sunElevationRad: number;
  sunHorizontalDirection: number;
  sunIntensity: number;
  moonElevationRad: number;
  moonHorizontalDirection: number;
  moonIntensity: number;
  dominantSource: DominantCelestialSource;
}

export interface MutableUnderwaterDirectionalLightingState {
  refractedIncidenceAngleRad: number;
  incidentVectorX: number;
  incidentVectorY: number;
  rayColor: [number, number, number];
  surfaceGlowColor: [number, number, number];
  effectiveLightFactor: number;
  sunWeight: number;
  moonWeight: number;
  widthScale: number;
  lengthScale: number;
  angleSpreadScale: number;
  swayScale: number;
}

export interface MutableCelestialProjectionHints {
  sunNormalizedSkyX: number;
  sunNormalizedSkyY: number;
  activeSourceNormalizedSkyX: number;
  isSunDiskVisible: boolean;
}

export interface MutableSolarCycleSnapshot {
  distanceInMeters: number;
  elapsedSeconds: number;
  astronomical: MutableAstronomicalSolarState;
  lighting: MutableUnderwaterDirectionalLightingState;
  projection: MutableCelestialProjectionHints;
}

export interface SolarCycleEvaluationInput {
  readonly distanceInMeters: number;
  readonly elapsedSeconds?: number;
  readonly isReducedMotion?: boolean;
}

export interface SolarCycleControllerUpdateOptions {
  readonly isPaused?: boolean;
  readonly isReducedMotion?: boolean;
}

export interface SolarCycleController {
  update(
    deltaTimeInSeconds: number,
    distanceInMeters: number,
    options?: SolarCycleControllerUpdateOptions
  ): Readonly<SolarCycleSnapshot>;
  getSnapshot(): Readonly<SolarCycleSnapshot>;
  setDistance(
    distanceInMeters: number,
    options?: { readonly isReducedMotion?: boolean }
  ): Readonly<SolarCycleSnapshot>;
  reset(initialDistanceInMeters?: number): Readonly<SolarCycleSnapshot>;
}

const WATER_REFRACTIVE_INDEX = 1.333;
const MAX_REFRACTED_SIN = 0.5; // sin(30°) = 0.5 -> limite visual de ±0.5236 rad (±30°)
const MAX_PERSPECTIVE_ROTATION_RAD = 0.62; // ~35.5° teto absoluto com perspectiva + sway
const DEFAULT_PERSPECTIVE_HALF_SPREAD_RAD = 0.24; // ~13.75° de abertura base nas bordas da tela
const MOON_CANONICAL_SKY_X = 0.68;
const MOON_CANONICAL_ELEVATION_RAD = 0.91; // ~52°
const MOON_CANONICAL_HORIZONTAL_DIRECTION = 0.36; // (0.68 - 0.5) * 2
const TEMPORAL_SATURATION_SECONDS = 180;
const TEMPORAL_BREATH_FREQUENCY_RAD = 0.05;

interface BiomeSolarProfileStop {
  readonly transitionOut?: { readonly startDistance: number; readonly endDistance: number };
  readonly normalizedTimeOfDay: number;
  readonly sunElevationRad: number;
  readonly sunHorizontalDirection: number;
  readonly sunNormalizedSkyX: number;
  readonly sunIntensity: number;
  readonly maxElevationDriftRad: number;
  readonly maxDirectionDrift: number;
  readonly maxTimeOfDayDrift: number;
  readonly surfaceGlowColor: readonly [number, number, number];
}

/**
 * Perfis solares canônicos para os 5 biomas da rota migratória (0m a 30.000m),
 * alinhados exatamente às 4 janelas de transição de BIOME_COLOR_STOPS e BIOME_RAY_STOPS.
 */
const BIOME_SOLAR_STOPS: readonly BiomeSolarProfileStop[] = [
  // 1. Antártica (0 - 5.000m, núcleo 0 - 4.200m): manhã polar fria, sol baixo à esquerda-centro
  {
    transitionOut: { startDistance: 4200, endDistance: 5800 },
    normalizedTimeOfDay: 0.34,
    sunElevationRad: 0.42,
    sunHorizontalDirection: -0.36,
    sunNormalizedSkyX: 0.32,
    sunIntensity: 0.58,
    maxElevationDriftRad: -0.05,
    maxDirectionDrift: 0.06,
    maxTimeOfDayDrift: 0.025,
    surfaceGlowColor: [165, 225, 250],
  },
  // 2. Travessia Pelágica (5.000 - 12.000m, núcleo 5.800 - 11.000m): entardecer dourado à direita
  {
    transitionOut: { startDistance: 11000, endDistance: 13000 },
    normalizedTimeOfDay: 0.72,
    sunElevationRad: 0.24,
    sunHorizontalDirection: 0.44,
    sunNormalizedSkyX: 0.72,
    sunIntensity: 0.82,
    maxElevationDriftRad: -0.06,
    maxDirectionDrift: 0.07,
    maxTimeOfDayDrift: 0.03,
    surfaceGlowColor: [250, 195, 130],
  },
  // 3. Costa Urbana (12.000 - 19.000m, núcleo 13.000 - 18.200m): noite urbana, sol abaixo do horizonte
  {
    transitionOut: { startDistance: 18200, endDistance: 20200 },
    normalizedTimeOfDay: 0.0,
    sunElevationRad: -0.28,
    sunHorizontalDirection: 0.0,
    sunNormalizedSkyX: 0.5,
    sunIntensity: 0.0,
    maxElevationDriftRad: 0.0,
    maxDirectionDrift: 0.0,
    maxTimeOfDayDrift: 0.0,
    surfaceGlowColor: [155, 205, 225],
  },
  // 4. Cânions & Ressurgência (19.000 - 25.000m, núcleo 20.200 - 24.200m): alvorada à esquerda
  {
    transitionOut: { startDistance: 24200, endDistance: 25800 },
    normalizedTimeOfDay: 0.27,
    sunElevationRad: 0.3,
    sunHorizontalDirection: -0.48,
    sunNormalizedSkyX: 0.26,
    sunIntensity: 0.76,
    maxElevationDriftRad: 0.06,
    maxDirectionDrift: 0.06,
    maxTimeOfDayDrift: 0.025,
    surfaceGlowColor: [235, 240, 195],
  },
  // 5. Santuário de Arraial (25.000 - 30.000m, núcleo 25.800 - 30.000m): manhã solar alta e radiante
  {
    normalizedTimeOfDay: 0.48,
    sunElevationRad: 0.92,
    sunHorizontalDirection: -0.04,
    sunNormalizedSkyX: 0.48,
    sunIntensity: 1.0,
    maxElevationDriftRad: 0.04,
    maxDirectionDrift: 0.04,
    maxTimeOfDayDrift: 0.02,
    surfaceGlowColor: [195, 250, 245],
  },
];

const BIOME_CORE_BOUNDARIES = [5000, 12000, 19000, 25000] as const;

function sanitizeFiniteNumber(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function lerpNumber(start: number, end: number, t: number): number {
  if (t <= 0) {
    return start;
  }
  if (t >= 1) {
    return end;
  }
  return start + (end - start) * t;
}

function smoothstepRange(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) {
    return x >= edge1 ? 1 : 0;
  }
  const raw = clampNumber((x - edge0) / (edge1 - edge0), 0, 1);
  return raw * raw * (3 - 2 * raw);
}

/**
 * Interpola a fase do ciclo diário [0, 1) pelo menor arco circular para evitar inversão em torno da meia-noite (0.0).
 */
function lerpCircularNormalizedTime(start: number, end: number, t: number): number {
  if (t <= 0) {
    return start;
  }
  if (t >= 1) {
    return end;
  }
  let delta = end - start;
  if (delta > 0.5) {
    delta -= 1.0;
  } else if (delta < -0.5) {
    delta += 1.0;
  }
  const wrapped = (start + delta * t) % 1.0;
  return wrapped < 0 ? wrapped + 1.0 : wrapped;
}

/**
 * Cria um buffer mutável isolado para escrita in-place pelo SolarCycleController.
 */
export function createMutableSolarCycleBuffer(): MutableSolarCycleSnapshot {
  return {
    distanceInMeters: 0,
    elapsedSeconds: 0,
    astronomical: {
      normalizedTimeOfDay: 0.34,
      sunElevationRad: 0.42,
      sunHorizontalDirection: -0.36,
      sunIntensity: 0.58,
      moonElevationRad: MOON_CANONICAL_ELEVATION_RAD,
      moonHorizontalDirection: MOON_CANONICAL_HORIZONTAL_DIRECTION,
      moonIntensity: 0,
      dominantSource: "sun",
    },
    lighting: {
      refractedIncidenceAngleRad: 0,
      incidentVectorX: 0,
      incidentVectorY: 1,
      rayColor: [120, 195, 235],
      surfaceGlowColor: [165, 225, 250],
      effectiveLightFactor: 0.036,
      sunWeight: 1,
      moonWeight: 0,
      widthScale: 0.78,
      lengthScale: 0.86,
      angleSpreadScale: 0.72,
      swayScale: 0.75,
    },
    projection: {
      sunNormalizedSkyX: 0.32,
      sunNormalizedSkyY: 0.45,
      activeSourceNormalizedSkyX: 0.32,
      isSunDiskVisible: true,
    },
  };
}

/**
 * Calcula o ângulo refratado da luz na água (em radianos, na convenção PixiJS +Y para baixo)
 * aplicando uma aproximação estável da Lei de Snell (n_air = 1.0 -> n_water = 1.333).
 *
 * - horizontalDirection < 0 (fonte à esquerda): retorna ângulo negativo (base do feixe inclina para baixo-direita).
 * - horizontalDirection > 0 (fonte à direita): retorna ângulo positivo (base do feixe inclina para baixo-esquerda).
 */
export function calculateRefractedWaterAngleRad(
  horizontalDirection: number,
  elevationRad: number
): number {
  const safeHorizontal = clampNumber(sanitizeFiniteNumber(horizontalDirection, 0), -1, 1);
  const safeElevation = clampNumber(sanitizeFiniteNumber(elevationRad, 0.4), 0.08, Math.PI * 0.5);

  const incidenceAirRad = Math.atan2(safeHorizontal * 0.95, Math.sin(safeElevation));
  const sinWater = clampNumber(
    Math.sin(incidenceAirRad) / WATER_REFRACTIVE_INDEX,
    -MAX_REFRACTED_SIN,
    MAX_REFRACTED_SIN
  );
  return Math.asin(sinWater);
}

export interface BlendedCelestialLightingDirections {
  refractedIncidenceAngleRad: number;
  incidentVectorX: number;
  incidentVectorY: number;
  activeSourceNormalizedSkyX: number;
  dominantSource: DominantCelestialSource;
}

const internalWeightsScratch = { sunWeight: 1, moonWeight: 0 };
const internalBlendedDirectionsScratch: BlendedCelestialLightingDirections = {
  refractedIncidenceAngleRad: 0,
  incidentVectorX: 0,
  incidentVectorY: 1,
  activeSourceNormalizedSkyX: 0.32,
  dominantSource: "sun",
};

/**
 * Combina as direções refratadas e posições projetadas do Sol e da Lua usando a estratégia
 * de Vale Crepuscular ("Twilight Valley Handoff").
 * Garante ausência total de divisão por zero, NaN ou salto angular mesmo para fontes em lados opostos.
 */
export function blendCelestialLightingDirections(
  sunRefractedAngleRad: number,
  moonRefractedAngleRad: number,
  sunNormalizedSkyX: number,
  moonNormalizedSkyX: number,
  sunWeight: number,
  moonWeight: number,
  targetBuffer?: BlendedCelestialLightingDirections
): Readonly<BlendedCelestialLightingDirections> {
  const out = targetBuffer ?? {
    refractedIncidenceAngleRad: 0,
    incidentVectorX: 0,
    incidentVectorY: 1,
    activeSourceNormalizedSkyX: 0.5,
    dominantSource: "twilight_valley" as DominantCelestialSource,
  };

  const safeSunWeight = clampNumber(sanitizeFiniteNumber(sunWeight, 0), 0, 1);
  const safeMoonWeight = clampNumber(sanitizeFiniteNumber(moonWeight, 0), 0, 1);
  const safeSunAngle = clampNumber(
    sanitizeFiniteNumber(sunRefractedAngleRad, 0),
    -Math.PI * 0.3,
    Math.PI * 0.3
  );
  const safeMoonAngle = clampNumber(
    sanitizeFiniteNumber(moonRefractedAngleRad, 0),
    -Math.PI * 0.3,
    Math.PI * 0.3
  );
  const safeSunX = clampNumber(sanitizeFiniteNumber(sunNormalizedSkyX, 0.5), 0.08, 0.92);
  const safeMoonX = clampNumber(
    sanitizeFiniteNumber(moonNormalizedSkyX, MOON_CANONICAL_SKY_X),
    0.08,
    0.92
  );

  const totalWeight = safeSunWeight + safeMoonWeight;
  if (totalWeight < 1e-5) {
    out.refractedIncidenceAngleRad = 0;
    out.incidentVectorX = 0;
    out.incidentVectorY = 1;
    out.activeSourceNormalizedSkyX = 0.5;
    out.dominantSource = "twilight_valley";
    return out;
  }

  const directionalityEnvelope = clampNumber(totalWeight, 0, 1);
  const weightedAngle =
    (safeSunWeight * safeSunAngle + safeMoonWeight * safeMoonAngle) / totalWeight;
  const refractedIncidenceAngleRad = clampNumber(
    weightedAngle * directionalityEnvelope,
    -0.5236,
    0.5236
  );

  const weightedOffsetX =
    (safeSunWeight * (safeSunX - 0.5) + safeMoonWeight * (safeMoonX - 0.5)) / totalWeight;
  const activeSourceNormalizedSkyX = clampNumber(
    0.5 + weightedOffsetX * directionalityEnvelope,
    0.12,
    0.88
  );

  const incidentVectorX = -Math.sin(refractedIncidenceAngleRad);
  const incidentVectorY = Math.cos(refractedIncidenceAngleRad);

  const dominantSource: DominantCelestialSource =
    totalWeight < 0.15 ? "twilight_valley" : safeSunWeight >= safeMoonWeight ? "sun" : "moon";

  out.refractedIncidenceAngleRad = refractedIncidenceAngleRad;
  out.incidentVectorX = incidentVectorX;
  out.incidentVectorY = incidentVectorY;
  out.activeSourceNormalizedSkyX = activeSourceNormalizedSkyX;
  out.dominantSource = dominantSource;
  return out;
}

/**
 * Calcula a rotação final em radianos de um feixe individual no PixiJS (+Y para baixo),
 * combinando o ângulo refratado da fonte dominante com a abertura divergente em perspectiva.
 */
export function calculatePerspectiveRayRotationRad(
  snapshot: Readonly<SolarCycleSnapshot>,
  rayWorldX: number,
  screenLeft: number,
  screenWidth: number,
  deterministicJitterRad: number = 0,
  swayRad: number = 0
): number {
  const safeWidth = Math.max(1, sanitizeFiniteNumber(screenWidth, 1280));
  const safeScreenLeft = sanitizeFiniteNumber(screenLeft, 0);
  const safeRayX = sanitizeFiniteNumber(rayWorldX, safeScreenLeft + safeWidth * 0.5);
  const safeJitter = sanitizeFiniteNumber(deterministicJitterRad, 0);
  const safeSway = sanitizeFiniteNumber(swayRad, 0);

  const sourceWorldX = safeScreenLeft + safeWidth * snapshot.projection.activeSourceNormalizedSkyX;
  const halfSpan = safeWidth * 0.5;
  const rayRelativeOffset = clampNumber((safeRayX - sourceWorldX) / halfSpan, -1.2, 1.2);

  // Sinal negativo garante divergência no PixiJS (+Y para baixo):
  // - Feixe à esquerda da fonte (rayRelativeOffset < 0) recebe delta > 0 (base desloca para a esquerda, Δx < 0).
  // - Feixe à direita da fonte (rayRelativeOffset > 0) recebe delta < 0 (base desloca para a direita, Δx > 0).
  const perspectiveDeltaRad =
    -rayRelativeOffset * DEFAULT_PERSPECTIVE_HALF_SPREAD_RAD * snapshot.lighting.angleSpreadScale;

  return clampNumber(
    snapshot.lighting.refractedIncidenceAngleRad + perspectiveDeltaRad + safeJitter + safeSway,
    -MAX_PERSPECTIVE_ROTATION_RAD,
    MAX_PERSPECTIVE_ROTATION_RAD
  );
}

/**
 * Resolve os pesos solar e lunar ao longo dos 30.000m utilizando a estratégia de Vale Crepuscular:
 * - Pelágica -> Costa Urbana (11.000m a 13.000m): Sol decai em 11.000..12.000m; Lua sobe em 12.000..13.000m.
 * - Costa Urbana -> Cânions (18.200m a 20.200m): Lua decai em 18.200..19.200m; Sol sobe em 19.200..20.200m.
 */
function resolveSolarAndLunarWeights(clampedDistance: number): {
  readonly sunWeight: number;
  readonly moonWeight: number;
} {
  if (clampedDistance <= 11000) {
    internalWeightsScratch.sunWeight = 1;
    internalWeightsScratch.moonWeight = 0;
  } else if (clampedDistance < 12000) {
    internalWeightsScratch.sunWeight = 1 - smoothstepRange(11000, 12000, clampedDistance);
    internalWeightsScratch.moonWeight = 0;
  } else if (clampedDistance === 12000) {
    internalWeightsScratch.sunWeight = 0;
    internalWeightsScratch.moonWeight = 0;
  } else if (clampedDistance < 13000) {
    internalWeightsScratch.sunWeight = 0;
    internalWeightsScratch.moonWeight = smoothstepRange(12000, 13000, clampedDistance);
  } else if (clampedDistance <= 18200) {
    internalWeightsScratch.sunWeight = 0;
    internalWeightsScratch.moonWeight = 1;
  } else if (clampedDistance < 19200) {
    internalWeightsScratch.sunWeight = 0;
    internalWeightsScratch.moonWeight = 1 - smoothstepRange(18200, 19200, clampedDistance);
  } else if (clampedDistance === 19200) {
    internalWeightsScratch.sunWeight = 0;
    internalWeightsScratch.moonWeight = 0;
  } else if (clampedDistance < 20200) {
    internalWeightsScratch.sunWeight = smoothstepRange(19200, 20200, clampedDistance);
    internalWeightsScratch.moonWeight = 0;
  } else {
    internalWeightsScratch.sunWeight = 1;
    internalWeightsScratch.moonWeight = 0;
  }
  return internalWeightsScratch;
}

/**
 * Avalia de forma pura e determinística o estado completo do ciclo solar e da iluminação submarina.
 *
 * - Quando `targetBuffer` é omitido, aloca e retorna um novo snapshot independente e seguro para retenção.
 * - Quando `targetBuffer` é fornecido (ex.: pelo SolarCycleController), escreve in-place sem alocações.
 */
export function evaluateSolarCycleState(
  input: SolarCycleEvaluationInput,
  targetBuffer?: MutableSolarCycleSnapshot
): Readonly<SolarCycleSnapshot> {
  const out = targetBuffer ?? createMutableSolarCycleBuffer();

  const rawDistance = sanitizeFiniteNumber(input?.distanceInMeters, 0);
  const clampedDistance = clampNumber(rawDistance, 0, GAME_CONFIG.ROUTE_TOTAL_DISTANCE);
  const safeElapsedSeconds = Math.max(0, sanitizeFiniteNumber(input?.elapsedSeconds, 0));
  const isReducedMotion = Boolean(input?.isReducedMotion);

  out.distanceInMeters = clampedDistance;
  out.elapsedSeconds = safeElapsedSeconds;

  // 1. Localiza núcleo do bioma e janela de transição espacial
  let coreIndex: number = BIOME_CORE_BOUNDARIES.length;
  for (let i = 0; i < BIOME_CORE_BOUNDARIES.length; i++) {
    if (clampedDistance < BIOME_CORE_BOUNDARIES[i]) {
      coreIndex = i;
      break;
    }
  }

  let sourceStop = BIOME_SOLAR_STOPS[coreIndex];
  let targetStop = sourceStop;
  let transitionFactor = 0;

  for (let i = 0; i < BIOME_SOLAR_STOPS.length - 1; i++) {
    const stop = BIOME_SOLAR_STOPS[i];
    const transition = stop.transitionOut;
    if (
      transition &&
      clampedDistance >= transition.startDistance &&
      clampedDistance <= transition.endDistance
    ) {
      sourceStop = stop;
      targetStop = BIOME_SOLAR_STOPS[i + 1];
      transitionFactor = smoothstepRange(
        transition.startDistance,
        transition.endDistance,
        clampedDistance
      );
      break;
    }
  }

  // 2. Interpolação geográfica base (C¹ contínua nas 4 janelas canônicas)
  const baseTimeOfDay = lerpCircularNormalizedTime(
    sourceStop.normalizedTimeOfDay,
    targetStop.normalizedTimeOfDay,
    transitionFactor
  );
  const baseSunElevationRad = lerpNumber(
    sourceStop.sunElevationRad,
    targetStop.sunElevationRad,
    transitionFactor
  );
  const baseSunDirection = lerpNumber(
    sourceStop.sunHorizontalDirection,
    targetStop.sunHorizontalDirection,
    transitionFactor
  );
  const baseSunSkyX = lerpNumber(
    sourceStop.sunNormalizedSkyX,
    targetStop.sunNormalizedSkyX,
    transitionFactor
  );
  const baseSunIntensity = lerpNumber(
    sourceStop.sunIntensity,
    targetStop.sunIntensity,
    transitionFactor
  );

  const maxElevationDriftRad = lerpNumber(
    sourceStop.maxElevationDriftRad,
    targetStop.maxElevationDriftRad,
    transitionFactor
  );
  const maxDirectionDrift = lerpNumber(
    sourceStop.maxDirectionDrift,
    targetStop.maxDirectionDrift,
    transitionFactor
  );
  const maxTimeOfDayDrift = lerpNumber(
    sourceStop.maxTimeOfDayDrift,
    targetStop.maxTimeOfDayDrift,
    transitionFactor
  );

  // 3. Modulação temporal híbrida (assintótica via tanh + micro-respiração senoidal)
  const temporalProgress = isReducedMotion
    ? 0
    : Math.tanh(safeElapsedSeconds / TEMPORAL_SATURATION_SECONDS);
  const temporalBreath = isReducedMotion
    ? 0
    : Math.sin(safeElapsedSeconds * TEMPORAL_BREATH_FREQUENCY_RAD);

  const { sunWeight, moonWeight } = resolveSolarAndLunarWeights(clampedDistance);

  const effectiveTimeOfDay =
    (baseTimeOfDay +
      (temporalProgress * maxTimeOfDayDrift + temporalBreath * maxTimeOfDayDrift * 0.15) *
        sunWeight +
      1.0) %
    1.0;

  const effectiveSunElevationRad = clampNumber(
    baseSunElevationRad +
      (temporalProgress * maxElevationDriftRad + temporalBreath * 0.012) * sunWeight,
    -0.32,
    1.15
  );

  const effectiveSunDirection = clampNumber(
    baseSunDirection + (temporalProgress * maxDirectionDrift + temporalBreath * 0.015) * sunWeight,
    -0.95,
    0.95
  );

  const effectiveSunSkyX = clampNumber(
    baseSunSkyX + (temporalProgress * maxDirectionDrift * 0.5 + temporalBreath * 0.008) * sunWeight,
    0.12,
    0.88
  );

  const effectiveSunIntensity = clampNumber(baseSunIntensity * sunWeight, 0, 1);
  const effectiveMoonIntensity = clampNumber(moonWeight, 0, 1);

  // 4. Refração ar-água e combinação Sol <-> Lua no Vale Crepuscular
  const sunRefractedAngleRad = calculateRefractedWaterAngleRad(
    effectiveSunDirection,
    Math.max(0.08, effectiveSunElevationRad)
  );
  const moonRefractedAngleRad = calculateRefractedWaterAngleRad(
    MOON_CANONICAL_HORIZONTAL_DIRECTION,
    MOON_CANONICAL_ELEVATION_RAD
  );

  const blendedDirections = blendCelestialLightingDirections(
    sunRefractedAngleRad,
    moonRefractedAngleRad,
    effectiveSunSkyX,
    MOON_CANONICAL_SKY_X,
    sunWeight,
    moonWeight,
    internalBlendedDirectionsScratch
  );

  // 5. Cores e escalas atmosféricas do bioma (cópia por valor para evitar aliasing do buffer global de resolveBiomeLightColor)
  const biomeAtmospheric = resolveBiomeLightColor(clampedDistance);
  out.lighting.rayColor[0] = biomeAtmospheric.rayColor[0];
  out.lighting.rayColor[1] = biomeAtmospheric.rayColor[1];
  out.lighting.rayColor[2] = biomeAtmospheric.rayColor[2];

  out.lighting.surfaceGlowColor[0] = Math.round(
    lerpNumber(sourceStop.surfaceGlowColor[0], targetStop.surfaceGlowColor[0], transitionFactor)
  );
  out.lighting.surfaceGlowColor[1] = Math.round(
    lerpNumber(sourceStop.surfaceGlowColor[1], targetStop.surfaceGlowColor[1], transitionFactor)
  );
  out.lighting.surfaceGlowColor[2] = Math.round(
    lerpNumber(sourceStop.surfaceGlowColor[2], targetStop.surfaceGlowColor[2], transitionFactor)
  );

  const totalWeight = sunWeight + moonWeight;
  const valleyLightMultiplier = 0.5 + 0.5 * clampNumber(totalWeight, 0, 1);
  const breathLightMultiplier = 1 + temporalBreath * 0.03 * sunWeight;
  out.lighting.effectiveLightFactor = clampNumber(
    biomeAtmospheric.lightFactor * valleyLightMultiplier * breathLightMultiplier,
    0.012,
    0.08
  );

  out.lighting.refractedIncidenceAngleRad = blendedDirections.refractedIncidenceAngleRad;
  out.lighting.incidentVectorX = blendedDirections.incidentVectorX;
  out.lighting.incidentVectorY = blendedDirections.incidentVectorY;
  out.lighting.sunWeight = sunWeight;
  out.lighting.moonWeight = moonWeight;
  out.lighting.widthScale = biomeAtmospheric.widthScale;
  out.lighting.lengthScale = biomeAtmospheric.lengthScale;
  out.lighting.angleSpreadScale = biomeAtmospheric.angleSpreadScale;
  out.lighting.swayScale = isReducedMotion ? 0 : biomeAtmospheric.swayScale;

  // 6. Estado astronômico
  out.astronomical.normalizedTimeOfDay = effectiveTimeOfDay;
  out.astronomical.sunElevationRad = effectiveSunElevationRad;
  out.astronomical.sunHorizontalDirection = effectiveSunDirection;
  out.astronomical.sunIntensity = effectiveSunIntensity;
  out.astronomical.moonElevationRad = MOON_CANONICAL_ELEVATION_RAD;
  out.astronomical.moonHorizontalDirection = MOON_CANONICAL_HORIZONTAL_DIRECTION;
  out.astronomical.moonIntensity = effectiveMoonIntensity;
  out.astronomical.dominantSource = blendedDirections.dominantSource;

  // 7. Projeção normalizada do céu (0 = topo da faixa de céu, 1 = linha do mar SEA_LEVEL)
  const clampedElevationRatio = clampNumber((effectiveSunElevationRad - 0.05) / 0.95, 0, 1);
  out.projection.sunNormalizedSkyX = effectiveSunSkyX;
  out.projection.sunNormalizedSkyY = clampNumber(1 - clampedElevationRatio * 0.82, 0.14, 1.0);
  out.projection.activeSourceNormalizedSkyX = blendedDirections.activeSourceNormalizedSkyX;
  out.projection.isSunDiskVisible = effectiveSunIntensity > 0.01;

  return out;
}

/**
 * Cria um controlador de ciclo solar com estado e buffer prealocado isolados por instância.
 * Garante zero alocações por frame durante o loop de atualização e ausência de estado global compartilhado.
 */
export function createSolarCycleController(initialOptions?: {
  readonly initialDistanceInMeters?: number;
  readonly isReducedMotion?: boolean;
}): SolarCycleController {
  const instanceBuffer = createMutableSolarCycleBuffer();
  let currentDistanceInMeters = clampNumber(
    sanitizeFiniteNumber(initialOptions?.initialDistanceInMeters, 0),
    0,
    GAME_CONFIG.ROUTE_TOTAL_DISTANCE
  );
  let accumulatedElapsedSeconds = 0;
  let currentReducedMotion = Boolean(initialOptions?.isReducedMotion);

  evaluateSolarCycleState(
    {
      distanceInMeters: currentDistanceInMeters,
      elapsedSeconds: accumulatedElapsedSeconds,
      isReducedMotion: currentReducedMotion,
    },
    instanceBuffer
  );

  return {
    update(
      deltaTimeInSeconds: number,
      distanceInMeters: number,
      options?: SolarCycleControllerUpdateOptions
    ): Readonly<SolarCycleSnapshot> {
      const isPaused = Boolean(options?.isPaused);
      if (options?.isReducedMotion !== undefined) {
        currentReducedMotion = Boolean(options.isReducedMotion);
      }

      currentDistanceInMeters = clampNumber(
        sanitizeFiniteNumber(distanceInMeters, currentDistanceInMeters),
        0,
        GAME_CONFIG.ROUTE_TOTAL_DISTANCE
      );

      if (!isPaused && !currentReducedMotion) {
        const safeDelta = clampNumber(
          sanitizeFiniteNumber(deltaTimeInSeconds, 0),
          0,
          GAME_CONFIG.MAX_DELTA_TIME
        );
        accumulatedElapsedSeconds += safeDelta;
      }

      return evaluateSolarCycleState(
        {
          distanceInMeters: currentDistanceInMeters,
          elapsedSeconds: accumulatedElapsedSeconds,
          isReducedMotion: currentReducedMotion,
        },
        instanceBuffer
      );
    },

    getSnapshot(): Readonly<SolarCycleSnapshot> {
      return instanceBuffer;
    },

    setDistance(
      distanceInMeters: number,
      options?: { readonly isReducedMotion?: boolean }
    ): Readonly<SolarCycleSnapshot> {
      if (options?.isReducedMotion !== undefined) {
        currentReducedMotion = Boolean(options.isReducedMotion);
      }
      currentDistanceInMeters = clampNumber(
        sanitizeFiniteNumber(distanceInMeters, currentDistanceInMeters),
        0,
        GAME_CONFIG.ROUTE_TOTAL_DISTANCE
      );
      return evaluateSolarCycleState(
        {
          distanceInMeters: currentDistanceInMeters,
          elapsedSeconds: accumulatedElapsedSeconds,
          isReducedMotion: currentReducedMotion,
        },
        instanceBuffer
      );
    },

    reset(initialDistanceInMeters: number = 0): Readonly<SolarCycleSnapshot> {
      currentDistanceInMeters = clampNumber(
        sanitizeFiniteNumber(initialDistanceInMeters, 0),
        0,
        GAME_CONFIG.ROUTE_TOTAL_DISTANCE
      );
      accumulatedElapsedSeconds = 0;
      return evaluateSolarCycleState(
        {
          distanceInMeters: currentDistanceInMeters,
          elapsedSeconds: 0,
          isReducedMotion: currentReducedMotion,
        },
        instanceBuffer
      );
    },
  };
}

/**
 * Cria um provedor de snapshot solar compartilhável entre consumidores da mesma cena
 * (céu e feixes submarinos). Mantém um único buffer privado por instância, reavaliado apenas quando a
 * distância (ou a preferência de movimento reduzido) muda, sem relógio próprio (`elapsedSeconds = 0`).
 *
 * Contrato de validade: o snapshot retornado é uma visão do buffer da instância; deve ser lido de forma
 * síncrona durante a atualização do consumidor e não deve ser retido entre quadros.
 * A evolução temporal híbrida é responsabilidade do `SolarCycleController` (TASK-SOLAR-4).
 */
export function createSharedSolarSnapshotProvider(
  getIsReducedMotion?: () => boolean
): (distanceInMeters: number) => Readonly<SolarCycleSnapshot> {
  const sharedBuffer = createMutableSolarCycleBuffer();
  let lastDistance = Number.NaN;
  let lastReducedMotion: boolean | undefined;
  let hasEvaluated = false;

  return (distanceInMeters: number): Readonly<SolarCycleSnapshot> => {
    const isReducedMotion = getIsReducedMotion ? Boolean(getIsReducedMotion()) : false;
    if (
      !hasEvaluated ||
      !Object.is(distanceInMeters, lastDistance) ||
      isReducedMotion !== lastReducedMotion
    ) {
      evaluateSolarCycleState(
        { distanceInMeters, elapsedSeconds: 0, isReducedMotion },
        sharedBuffer
      );
      lastDistance = distanceInMeters;
      lastReducedMotion = isReducedMotion;
      hasEvaluated = true;
    }
    return sharedBuffer;
  };
}
