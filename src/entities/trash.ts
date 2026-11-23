import { GAME_CONFIG, TAGS, ACCESSIBILITY_VISUAL_CONFIG } from "../config";
import { accessibilitySystem } from "../systems/accessibilitySystem";
import { getRandomFloat, getRandomInteger } from "../utils/random";
import { getEntityFamilyTicker } from "../systems/entityFamilyTicker";
import {
  registerSonarTarget,
  unregisterSonarTarget,
  type RevealableTarget,
} from "./player/playerSonar";
import {
  resolveInitializedRenderEngine,
  type IGraphicsNode,
  type IRenderEngine,
} from "../engine/contracts/INTERFACE_CONTRACTS";
import { resolveWorldRenderContainer } from "../engine/adapters/RenderEngineAdapter";
import {
  createNativePolygonNode,
  createNativeRectNode,
  NativeVisualObjectAdapter,
  registerNativeSceneUpdate,
} from "../engine/adapters/NativeRenderNodeFactory";

export interface TrashVector2D {
  x: number;
  y: number;
}

export interface TrashGameObject {
  pos: TrashVector2D;
  opacity: number;
  hidden?: boolean;
  paused?: boolean;
  add: (components: unknown[]) => TrashGameObject;
  onUpdate: (cb: () => void) => void;
  reveal?: () => void;
}

export interface TrashEngineContext<TColor = unknown, TVec = TrashVector2D> {
  add: (components: unknown[]) => unknown;
  dt: () => number;
  time?: () => number;
  rect: (w: number, h: number, opt?: { radius?: number }) => unknown;
  circle: (r: number) => unknown;
  pos: (x: number | TrashVector2D, y?: number) => unknown;
  color: (r: number | TColor, g?: number, b?: number) => unknown;
  outline: (w: number, col: TColor) => unknown;
  area: (opt?: { shape?: unknown }) => unknown;
  anchor: (a: "center") => unknown;
  opacity: (o: number) => unknown;
  rotate: (a: number) => unknown;
  rgb: (r: number, g: number, b: number) => TColor;
  vec2: (x: number, y: number) => TVec;
  lerp?: (a: number, b: number, t: number) => number;
  Rect?: new (pos: TVec, w: number, h: number) => unknown;
}

export interface BiomeTrashPalette {
  body: [number, number, number];
  outline: [number, number, number];
  accent: [number, number, number];
  cap?: [number, number, number];
}

export type TrashVariant = 0 | 1 | 2;

const trashTextureCache = new WeakMap<IRenderEngine, Map<string, unknown>>();

export function clearTrashTextureCache(engine?: IRenderEngine): void {
  if (engine) {
    trashTextureCache.delete(engine);
  }
}

function rgbTupleToNumber(rgb: readonly [number, number, number]): number {
  return ((rgb[0] & 0xff) << 16) | ((rgb[1] & 0xff) << 8) | (rgb[2] & 0xff);
}

function blendRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number
): number {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return ((r & 0xff) << 16) | ((g & 0xff) << 8) | (bl & 0xff);
}

function getBiomeCacheKey(posX: number): string {
  if (posX < 5000) return "polar";
  if (posX < 12000) return "pelagic";
  if (posX < 25000) return "urban";
  return "sanctuary";
}

/**
 * Desenha a Garrafa PET 16-bits facetada em coordenadas positivas [0..32, 0..36]:
 * - Tampa destacada, gargalo afunilado, ombros facetados, corpo levemente deformado,
 *   base irregular com lóbulos, rótulo integrado e facetas translúcidas (brilho + sombra).
 */
export function drawPetBottleMesh(gfx: IGraphicsNode, palette: BiomeTrashPalette): void {
  const outlineCol = rgbTupleToNumber(palette.outline);
  const bodyCol = rgbTupleToNumber(palette.body);
  const accentCol = rgbTupleToNumber(palette.accent);
  const capCol = rgbTupleToNumber(palette.cap ?? palette.outline);
  const highlightCol = blendRgb(palette.body, [240, 252, 255], 0.55);
  const shadowCol = blendRgb(palette.body, palette.outline, 0.55);

  // Silhueta externa (contorno escuro 16-bit)
  gfx.drawPolygon(
    [
      { x: 12, y: 2 },
      { x: 20, y: 2 },
      { x: 20, y: 8 },
      { x: 24, y: 12 },
      { x: 24, y: 19 },
      { x: 22, y: 23 },
      { x: 24, y: 28 },
      { x: 22, y: 32 },
      { x: 18, y: 31 },
      { x: 16, y: 32 },
      { x: 14, y: 31 },
      { x: 10, y: 32 },
      { x: 8, y: 28 },
      { x: 9, y: 12 },
      { x: 12, y: 8 },
    ],
    { fill: { color: outlineCol, alpha: 1 } }
  );

  // Corpo translúcido principal levemente deformado
  gfx.drawPolygon(
    [
      { x: 14, y: 8 },
      { x: 18, y: 8 },
      { x: 22, y: 13 },
      { x: 22, y: 19 },
      { x: 20, y: 23 },
      { x: 22, y: 28 },
      { x: 20, y: 30 },
      { x: 16, y: 29 },
      { x: 12, y: 30 },
      { x: 10, y: 28 },
      { x: 11, y: 13 },
    ],
    { fill: { color: bodyCol, alpha: 0.92 } }
  );

  // Sombra lateral direita (volume cilíndrico 3D)
  gfx.drawPolygon(
    [
      { x: 18, y: 10 },
      { x: 22, y: 13 },
      { x: 22, y: 19 },
      { x: 20, y: 23 },
      { x: 22, y: 28 },
      { x: 20, y: 30 },
      { x: 17, y: 29 },
      { x: 17, y: 11 },
    ],
    { fill: { color: shadowCol, alpha: 0.65 } }
  );

  // Faceta especular esquerda (plástico translúcido)
  gfx.drawRect(12, 13, 2, 14, { fill: { color: highlightCol, alpha: 0.9 } });
  gfx.drawRect(13, 10, 2, 3, { fill: { color: highlightCol, alpha: 0.8 } });

  // Rótulo integrado acompanhando a deformação do corpo
  gfx.drawPolygon(
    [
      { x: 10, y: 17 },
      { x: 22, y: 17 },
      { x: 20, y: 22 },
      { x: 10, y: 22 },
    ],
    { fill: { color: accentCol, alpha: 0.92 } }
  );
  gfx.drawRect(11, 18, 3, 3, { fill: { color: highlightCol, alpha: 0.7 } });

  // Gargalo e tampa destacada
  gfx.drawRect(13, 4, 6, 4, { fill: { color: capCol, alpha: 1 } });
  gfx.drawRect(14, 4, 2, 2, { fill: { color: highlightCol, alpha: 0.75 } });
  gfx.drawRect(13, 8, 6, 2, { fill: { color: outlineCol, alpha: 0.9 } });
}

/**
 * Desenha a Sacola Plástica 16-bits em coordenadas positivas [0..32, 0..36]:
 * - Duas alças assimétricas formando abertura em U, corpo irregular flexível,
 *   dobras/vincos diagonais e bordas onduladas.
 */
export function drawPlasticBagMesh(gfx: IGraphicsNode, palette: BiomeTrashPalette): void {
  const outlineCol = rgbTupleToNumber(palette.outline);
  const bodyCol = rgbTupleToNumber(palette.body);
  const accentCol = rgbTupleToNumber(palette.accent);
  const highlightCol = blendRgb(palette.body, [240, 252, 255], 0.5);
  const shadowCol = blendRgb(palette.body, palette.outline, 0.5);

  // Alça esquerda arqueada (contorno + miolo)
  gfx.drawPolygon(
    [
      { x: 6, y: 12 },
      { x: 7, y: 4 },
      { x: 13, y: 4 },
      { x: 14, y: 11 },
      { x: 11, y: 11 },
      { x: 10, y: 7 },
      { x: 9, y: 12 },
    ],
    { fill: { color: outlineCol, alpha: 1 } }
  );
  gfx.drawPolygon(
    [
      { x: 7, y: 12 },
      { x: 8, y: 5 },
      { x: 12, y: 5 },
      { x: 13, y: 11 },
      { x: 11, y: 11 },
      { x: 10, y: 7 },
      { x: 9, y: 12 },
    ],
    { fill: { color: accentCol, alpha: 0.95 } }
  );

  // Alça direita assimétrica levemente caída
  gfx.drawPolygon(
    [
      { x: 18, y: 11 },
      { x: 20, y: 5 },
      { x: 25, y: 6 },
      { x: 26, y: 13 },
      { x: 23, y: 13 },
      { x: 22, y: 8 },
      { x: 20, y: 12 },
    ],
    { fill: { color: outlineCol, alpha: 1 } }
  );
  gfx.drawPolygon(
    [
      { x: 19, y: 11 },
      { x: 21, y: 6 },
      { x: 24, y: 7 },
      { x: 25, y: 13 },
      { x: 23, y: 13 },
      { x: 22, y: 8 },
      { x: 20, y: 12 },
    ],
    { fill: { color: accentCol, alpha: 0.95 } }
  );

  // Silhueta irregular e ondulada do corpo da sacola
  gfx.drawPolygon(
    [
      { x: 6, y: 11 },
      { x: 13, y: 11 },
      { x: 16, y: 14 },
      { x: 19, y: 11 },
      { x: 26, y: 12 },
      { x: 29, y: 20 },
      { x: 27, y: 29 },
      { x: 22, y: 31 },
      { x: 17, y: 28 },
      { x: 12, y: 32 },
      { x: 5, y: 29 },
      { x: 4, y: 20 },
    ],
    { fill: { color: outlineCol, alpha: 1 } }
  );

  // Preenchimento translúcido do corpo
  gfx.drawPolygon(
    [
      { x: 7, y: 12 },
      { x: 13, y: 12 },
      { x: 16, y: 15 },
      { x: 19, y: 12 },
      { x: 25, y: 13 },
      { x: 27, y: 20 },
      { x: 25, y: 28 },
      { x: 21, y: 29 },
      { x: 17, y: 27 },
      { x: 12, y: 30 },
      { x: 7, y: 28 },
      { x: 6, y: 20 },
    ],
    { fill: { color: bodyCol, alpha: 0.82 } }
  );

  // Dobras e vincos de plástico submerso
  gfx.drawPolygon(
    [
      { x: 18, y: 14 },
      { x: 25, y: 15 },
      { x: 25, y: 28 },
      { x: 19, y: 26 },
    ],
    { fill: { color: shadowCol, alpha: 0.55 } }
  );
  gfx.drawPolygon(
    [
      { x: 8, y: 15 },
      { x: 14, y: 17 },
      { x: 13, y: 27 },
      { x: 8, y: 25 },
    ],
    { fill: { color: highlightCol, alpha: 0.65 } }
  );
  gfx.drawRect(13, 18, 6, 2, { fill: { color: outlineCol, alpha: 0.5 } });
  gfx.drawRect(10, 23, 8, 2, { fill: { color: accentCol, alpha: 0.7 } });
}

/**
 * Desenha o Copo / Embalagem Amassada 16-bits em coordenadas positivas [0..32, 0..36]:
 * - Corpo trapezoidal deformado e inclinado (zero círculo), borda superior irregular,
 *   base estreita, amassados assimétricos, facetas de sombra e reflexos.
 */
export function drawCrumpledCupMesh(gfx: IGraphicsNode, palette: BiomeTrashPalette): void {
  const outlineCol = rgbTupleToNumber(palette.outline);
  const bodyCol = rgbTupleToNumber(palette.body);
  const accentCol = rgbTupleToNumber(palette.accent);
  const highlightCol = blendRgb(palette.body, [240, 252, 255], 0.55);
  const shadowCol = blendRgb(palette.body, palette.outline, 0.58);

  // Contorno externo trapezoidal amassado e levemente inclinado
  gfx.drawPolygon(
    [
      { x: 6, y: 8 },
      { x: 24, y: 6 },
      { x: 26, y: 11 },
      { x: 23, y: 16 },
      { x: 20, y: 20 },
      { x: 22, y: 26 },
      { x: 19, y: 30 },
      { x: 11, y: 31 },
      { x: 9, y: 24 },
      { x: 7, y: 17 },
      { x: 5, y: 12 },
    ],
    { fill: { color: outlineCol, alpha: 1 } }
  );

  // Corpo trapezoidal interno com amassado assimétrico à direita
  gfx.drawPolygon(
    [
      { x: 8, y: 10 },
      { x: 23, y: 8 },
      { x: 24, y: 12 },
      { x: 21, y: 16 },
      { x: 18, y: 20 },
      { x: 20, y: 26 },
      { x: 18, y: 28 },
      { x: 12, y: 29 },
      { x: 10, y: 23 },
      { x: 8, y: 16 },
    ],
    { fill: { color: bodyCol, alpha: 0.94 } }
  );

  // Faceta de sombra na lateral direita e dobra do amassado
  gfx.drawPolygon(
    [
      { x: 16, y: 11 },
      { x: 23, y: 10 },
      { x: 21, y: 16 },
      { x: 18, y: 20 },
      { x: 20, y: 26 },
      { x: 18, y: 28 },
      { x: 15, y: 28 },
    ],
    { fill: { color: shadowCol, alpha: 0.7 } }
  );

  // Borda superior irregular (lábio do copo)
  gfx.drawPolygon(
    [
      { x: 7, y: 8 },
      { x: 24, y: 6 },
      { x: 24, y: 10 },
      { x: 7, y: 12 },
    ],
    { fill: { color: accentCol, alpha: 0.95 } }
  );

  // Reflexo esquerdo e vinco do amassado
  gfx.drawRect(10, 14, 2, 10, { fill: { color: highlightCol, alpha: 0.85 } });
  gfx.drawPolygon(
    [
      { x: 12, y: 17 },
      { x: 19, y: 19 },
      { x: 18, y: 22 },
      { x: 11, y: 20 },
    ],
    { fill: { color: outlineCol, alpha: 0.55 } }
  );
}

export function drawTrashVariantMesh(
  gfx: IGraphicsNode,
  variant: TrashVariant,
  palette: BiomeTrashPalette
): void {
  if (variant === 0) {
    drawPetBottleMesh(gfx, palette);
  } else if (variant === 1) {
    drawPlasticBagMesh(gfx, palette);
  } else {
    drawCrumpledCupMesh(gfx, palette);
  }
}

function getOrBakeTrashTexture(
  engine: IRenderEngine,
  variant: TrashVariant,
  posX: number,
  isHighContrast: boolean,
  palette: BiomeTrashPalette
): unknown | null {
  const eng = engine as unknown as {
    createGraphics?: (id?: string) => IGraphicsNode;
    generateTexture?: (
      target: unknown,
      options?: { resolution?: number; scaleMode?: "nearest" | "linear" }
    ) => unknown;
  };
  if (typeof eng.createGraphics !== "function" || typeof eng.generateTexture !== "function") {
    return null;
  }

  let engineCache = trashTextureCache.get(engine);
  if (!engineCache) {
    engineCache = new Map<string, unknown>();
    trashTextureCache.set(engine, engineCache);
  }

  const cacheKey = `${variant}_${getBiomeCacheKey(posX)}_${isHighContrast ? 1 : 0}`;
  const cached = engineCache.get(cacheKey) as { destroyed?: boolean } | undefined;
  if (cached && !cached.destroyed) {
    return cached;
  }

  try {
    const tempGfx = eng.createGraphics(`trash_bake_${cacheKey}`);
    drawTrashVariantMesh(tempGfx, variant, palette);
    const baked = eng.generateTexture(tempGfx, {
      resolution: 0.5,
      scaleMode: "nearest",
    });
    if (typeof tempGfx.destroy === "function") {
      tempGfx.destroy();
    }
    if (baked) {
      engineCache.set(cacheKey, baked);
      return baked;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Retorna paleta de cores contextual para resíduos plásticos conforme o bioma (Fase 31.4).
 */
export function getBiomeTrashPalette(posX: number, isHighContrast = false): BiomeTrashPalette {
  if (isHighContrast) {
    return {
      body: [240, 60, 60],
      outline: [255, 240, 50],
      accent: [255, 200, 50],
      cap: [255, 240, 50],
    };
  }

  if (posX < 5000) {
    // 1. Antártica: plástico desbotado acinzentado polar congelado
    return {
      body: [175, 195, 210],
      outline: [120, 140, 160],
      accent: [140, 170, 190],
      cap: [130, 155, 175],
    };
  }
  if (posX < 12000) {
    // 2. Travessia Pelágica: azul oceânico translúcido
    return {
      body: [80, 140, 200],
      outline: [40, 80, 140],
      accent: [100, 160, 220],
      cap: [55, 100, 165],
    };
  }
  if (posX < 25000) {
    // 3. Costa Urbana e Cânions: vermelho saturado e grafite industrial
    return {
      body: [215, 65, 60],
      outline: [80, 80, 85],
      accent: [235, 100, 70],
      cap: [60, 60, 65],
    };
  }
  // 4. Santuário de Arraial: laranja queimado de sol e tons quentes
  return {
    body: [235, 155, 90],
    outline: [180, 105, 55],
    accent: [245, 190, 130],
    cap: [210, 120, 60],
  };
}

interface TrashSubElementEntry {
  readonly node: {
    opacity?: number;
    hidden?: boolean;
    setVisible?: (visible: boolean) => void;
  };
  readonly relativeOpacity: number;
}

/**
 * Regra única e centralizada de visibilidade do lixo pertencente ao radar:
 * - Fora da janela de revelação do sonar (`remainingRevealSeconds <= 0`): opacidade estritamente 0,
 *   tanto no modo padrão quanto no modo Alto Contraste.
 * - Durante a revelação (`remainingRevealSeconds > 0`): opacidade decai suavemente até 0;
 *   no modo Alto Contraste, mantém legibilidade ampliada por mais tempo dentro da janela.
 */
export function resolveTrashVisualOpacity(
  remainingRevealSeconds: number,
  isHighContrast: boolean
): number {
  if (!Number.isFinite(remainingRevealSeconds) || remainingRevealSeconds <= 0) {
    return 0;
  }
  const fadeWindowSeconds = isHighContrast ? 0.75 : 1.5;
  const fadeProgress = Math.min(1, Math.max(0, remainingRevealSeconds / fadeWindowSeconds));
  if (isHighContrast) {
    return Math.min(
      1,
      Math.max(
        fadeProgress,
        ACCESSIBILITY_VISUAL_CONFIG.HIGH_CONTRAST_OPACITY *
          Math.min(1, remainingRevealSeconds / 0.35)
      )
    );
  }
  return fadeProgress;
}

export function createTrash<TColor = unknown, TVec = TrashVector2D>(
  k: TrashEngineContext<TColor, TVec>,
  position: TrashVector2D
): TrashGameObject {
  let revealTimer = 0;
  let revealExpiresAt: number | null = null;
  const isHighContrast = accessibilitySystem.isHighContrast();
  const baseOpacity = ACCESSIBILITY_VISUAL_CONFIG.STANDARD_TRASH_OPACITY;
  const palette = getBiomeTrashPalette(position.x, isHighContrast);

  // 3 tipos procedurais de lixo plástico intercalados
  const trashType = getRandomInteger(0, 2) as TrashVariant;
  // Rotação inicial determinística sutil (-10° a +10°) por posição de spawn
  const baseRotationDegrees =
    ((Math.abs(Math.round(position.x) * 37 + Math.round(position.y) * 13) % 21) - 10) * 1;
  const resolvedNativeRenderEngine = resolveInitializedRenderEngine(k);
  let trash: TrashGameObject;
  let nativeTrashAdapter: NativeVisualObjectAdapter | null = null;
  const trashSubElements: TrashSubElementEntry[] = [];

  const applyTrashVisibility = (effectiveOpacity: number): void => {
    const clampedOpacity = Math.max(0, Math.min(1, effectiveOpacity));
    const isRevealed = clampedOpacity > 0;
    trash.opacity = clampedOpacity;
    if (nativeTrashAdapter) {
      nativeTrashAdapter.hidden = !isRevealed;
    }
    for (let i = 0; i < trashSubElements.length; i++) {
      const entry = trashSubElements[i];
      if (!entry.node) continue;
      entry.node.opacity = isRevealed ? clampedOpacity * entry.relativeOpacity : 0;
      entry.node.hidden = !isRevealed;
      if (typeof entry.node.setVisible === "function") {
        entry.node.setVisible(isRevealed);
      }
    }
  };

  const syncRevealTimerFromClock = (): void => {
    if (revealExpiresAt !== null && typeof k.time === "function") {
      revealTimer = Math.max(0, revealExpiresAt - k.time());
      if (revealTimer <= 0) {
        revealExpiresAt = null;
      }
    }
  };

  const activateReveal = () => {
    revealTimer = GAME_CONFIG.SONAR_REVEAL_DURATION;
    revealExpiresAt =
      typeof k.time === "function" ? k.time() + GAME_CONFIG.SONAR_REVEAL_DURATION : null;
    applyTrashVisibility(
      resolveTrashVisualOpacity(revealTimer, accessibilitySystem.isHighContrast())
    );
  };

  if (resolvedNativeRenderEngine) {
    const worldRenderContainer = resolveWorldRenderContainer(resolvedNativeRenderEngine);
    const variantMeta =
      trashType === 0
        ? { id: "trash_pet_bottle", width: 11, height: 22 }
        : trashType === 1
          ? { id: "trash_plastic_bag", width: 20, height: 17 }
          : { id: "trash_crumpled_cup", width: 18, height: 18 };

    const bakedTexture = getOrBakeTrashTexture(
      resolvedNativeRenderEngine,
      trashType,
      position.x,
      isHighContrast,
      palette
    );

    if (bakedTexture) {
      const spriteNode = resolvedNativeRenderEngine.createSprite(bakedTexture, variantMeta.id);
      spriteNode.setAnchor(0.5, 0.5);
      nativeTrashAdapter = new NativeVisualObjectAdapter({
        renderNode: spriteNode,
        resolvedNativeRenderEngine,
        options: {
          identifier: variantMeta.id,
          positionX: position.x,
          positionY: position.y,
          rotationDegrees: baseRotationDegrees,
          opacity: baseOpacity,
          visible: false,
          anchor: "center",
          tags: [TAGS.TRASH],
          onReveal: activateReveal,
        },
        width: variantMeta.width,
        height: variantMeta.height,
        isSpriteNode: true,
        updateRegistrar: (callback) =>
          registerNativeSceneUpdate(k, resolvedNativeRenderEngine, callback),
      });
      worldRenderContainer.addChild(spriteNode);
    } else {
      // Fallback vetorial nativo sem renderer (ex.: ambiente headless) preservando silhuetas não circulares
      const outlineWidth = isHighContrast ? 2.5 : 1.5;
      const polygonPoints =
        trashType === 0
          ? [
              { x: -4, y: -12 },
              { x: 4, y: -12 },
              { x: 6, y: -5 },
              { x: 5, y: 11 },
              { x: -5, y: 11 },
              { x: -6, y: -5 },
            ]
          : trashType === 1
            ? [
                { x: -9, y: -7 },
                { x: 9, y: -7 },
                { x: 11, y: 7 },
                { x: -11, y: 8 },
              ]
            : [
                { x: -8, y: -9 },
                { x: 9, y: -10 },
                { x: 6, y: 9 },
                { x: -6, y: 9 },
              ];

      nativeTrashAdapter = createNativePolygonNode(
        k,
        resolvedNativeRenderEngine,
        worldRenderContainer,
        {
          identifier: variantMeta.id,
          points: polygonPoints,
          positionX: position.x,
          positionY: position.y,
          rotationDegrees: baseRotationDegrees,
          fillColor: palette.body,
          outlineColor: palette.outline,
          outlineWidth,
          opacity: baseOpacity,
          visible: false,
          anchor: "center",
          tags: [TAGS.TRASH],
          onReveal: activateReveal,
        }
      );
      nativeTrashAdapter.width = variantMeta.width;
      nativeTrashAdapter.height = variantMeta.height;
      const accentAdapter = createNativeRectNode(
        k,
        resolvedNativeRenderEngine,
        nativeTrashAdapter.getRenderNode(),
        {
          identifier: `${variantMeta.id}_accent`,
          width: trashType === 0 ? 6 : 10,
          height: 4,
          positionX: 0,
          positionY: trashType === 0 ? -12 : -4,
          fillColor: palette.accent,
          opacity: 0,
          visible: false,
          anchor: "center",
        }
      );
      trashSubElements.push({ node: accentAdapter, relativeOpacity: 0.85 });
    }

    trash = nativeTrashAdapter as unknown as TrashGameObject;
    registerSonarTarget(trash as unknown as RevealableTarget);
    nativeTrashAdapter.onDestroy(() => {
      unregisterSonarTarget(trash as unknown as RevealableTarget);
    });
  } else if (trashType === 0) {
    // 1. Garrafa PET — corpo vertical com gargalo estreito e tampa calibrada (caminho legado)
    const shapeArea =
      typeof k.Rect === "function" ? { shape: new k.Rect(k.vec2(-5.5, -14), 11, 26) } : undefined;
    trash = k.add([
      k.rect(11, 22, { radius: 3 }),
      k.pos(position),
      k.color(palette.body[0], palette.body[1], palette.body[2]),
      k.outline(
        isHighContrast ? 2.5 : 1.5,
        k.rgb(palette.outline[0], palette.outline[1], palette.outline[2])
      ),
      k.area(shapeArea),
      k.anchor("center"),
      k.rotate(baseRotationDegrees),
      k.opacity(baseOpacity),
      TAGS.TRASH,
      {
        reveal() {
          activateReveal();
        },
      },
    ]) as TrashGameObject;
    const capColor = palette.cap || palette.outline;
    const capObj = trash.add([
      k.rect(6, 4, { radius: 1 }),
      k.pos(0, -13),
      k.color(capColor[0], capColor[1], capColor[2]),
      k.opacity(0),
      k.anchor("center"),
    ]) as unknown as TrashSubElementEntry["node"];
    const labelObj = trash.add([
      k.rect(11, 6),
      k.pos(0, 1),
      k.color(palette.accent[0], palette.accent[1], palette.accent[2]),
      k.opacity(0),
      k.anchor("center"),
    ]) as unknown as TrashSubElementEntry["node"];
    trashSubElements.push(
      { node: capObj, relativeOpacity: 1 },
      { node: labelObj, relativeOpacity: 0.7 }
    );
  } else if (trashType === 1) {
    // 2. Sacola plástica — corpo flutuante com alças superiores (caminho legado)
    const shapeArea =
      typeof k.Rect === "function" ? { shape: new k.Rect(k.vec2(-10, -10), 20, 19) } : undefined;
    trash = k.add([
      k.rect(20, 17, { radius: 6 }),
      k.pos(position),
      k.color(palette.body[0], palette.body[1], palette.body[2]),
      k.outline(
        isHighContrast ? 2.5 : 1.5,
        k.rgb(palette.outline[0], palette.outline[1], palette.outline[2])
      ),
      k.area(shapeArea),
      k.anchor("center"),
      k.rotate(baseRotationDegrees),
      k.opacity(baseOpacity),
      TAGS.TRASH,
      {
        reveal() {
          activateReveal();
        },
      },
    ]) as TrashGameObject;
    const handlesObj = trash.add([
      k.rect(14, 4, { radius: 2 }),
      k.pos(0, -10),
      k.color(palette.accent[0], palette.accent[1], palette.accent[2]),
      k.outline(1, k.rgb(palette.outline[0], palette.outline[1], palette.outline[2])),
      k.opacity(0),
      k.anchor("center"),
    ]) as unknown as TrashSubElementEntry["node"];
    trashSubElements.push({ node: handlesObj, relativeOpacity: 1 });
  } else {
    // 3. Copo/Embalagem amassada — silhueta trapezoidal inclinada (caminho legado, sem círculo)
    const shapeArea =
      typeof k.Rect === "function" ? { shape: new k.Rect(k.vec2(-9, -9), 18, 18) } : undefined;
    trash = k.add([
      k.rect(15, 18, { radius: 2 }),
      k.pos(position),
      k.color(palette.body[0], palette.body[1], palette.body[2]),
      k.outline(
        isHighContrast ? 2.5 : 1.5,
        k.rgb(palette.outline[0], palette.outline[1], palette.outline[2])
      ),
      k.area(shapeArea),
      k.anchor("center"),
      k.rotate(baseRotationDegrees + 12),
      k.opacity(baseOpacity),
      TAGS.TRASH,
      {
        reveal() {
          activateReveal();
        },
      },
    ]) as TrashGameObject;
    const rimObj = trash.add([
      k.rect(17, 4, { radius: 1 }),
      k.pos(0, -9),
      k.color(palette.accent[0], palette.accent[1], palette.accent[2]),
      k.opacity(0),
      k.anchor("center"),
    ]) as unknown as TrashSubElementEntry["node"];
    trashSubElements.push({ node: rimObj, relativeOpacity: 1 });
  }

  // Garante estado inicial 100% invisível no spawn para raiz e toda subárvore
  const trashWithVisibility = trash as unknown as {
    setVisible?: (visible: boolean) => void;
    angle?: number;
  };
  trashWithVisibility.setVisible = (visible: boolean) => {
    trash.hidden = !visible;
    if (visible) {
      syncRevealTimerFromClock();
      applyTrashVisibility(
        resolveTrashVisualOpacity(revealTimer, accessibilitySystem.isHighContrast())
      );
    }
  };
  applyTrashVisibility(0);

  const baseY = position.y;

  // Flutuação suave, leve deriva angular e decaimento de revelação
  let time = getRandomFloat(0, 10);

  const updateTrashItem = (deltaTime: number) => {
    time += deltaTime;
    trash.pos.y = baseY + Math.sin(time * 2.2) * 5;
    if (!accessibilitySystem.isReducedMotion() && typeof trashWithVisibility.angle === "number") {
      trashWithVisibility.angle = baseRotationDegrees + Math.sin(time * 1.4) * 4;
    }

    if (revealExpiresAt !== null && typeof k.time === "function") {
      revealTimer = Math.max(0, revealExpiresAt - k.time());
      if (revealTimer <= 0) {
        revealExpiresAt = null;
      }
    } else if (revealTimer > 0) {
      revealTimer = Math.max(0, revealTimer - deltaTime);
    }

    const effectiveOpacity = resolveTrashVisualOpacity(
      revealTimer,
      accessibilitySystem.isHighContrast()
    );
    applyTrashVisibility(effectiveOpacity);
  };

  const familyTicker = getEntityFamilyTicker();
  if (familyTicker) {
    familyTicker.registerEntity({
      id: `trash_${Math.round(position.x)}_${Math.round(position.y)}_${Math.round(Math.random() * 100000)}`,
      family: "trash",
      getXPosition: () => trash.pos.x,
      width: 25,
      targetObject: trash,
      update: updateTrashItem,
    });
  } else if (nativeTrashAdapter) {
    nativeTrashAdapter.onUpdate((deltaTimeInSeconds: number) => {
      if (nativeTrashAdapter.hidden && revealTimer <= 0) return;
      updateTrashItem(deltaTimeInSeconds);
    });
  } else {
    trash.onUpdate(() => {
      const rawTrash = trash as unknown as { hidden?: boolean; isVisible?: () => boolean };
      const isCulled =
        rawTrash.hidden === true ||
        (typeof rawTrash.isVisible === "function" && !rawTrash.isVisible());
      if (isCulled && revealTimer <= 0) return;
      updateTrashItem(k.dt());
    });
  }

  return trash;
}
