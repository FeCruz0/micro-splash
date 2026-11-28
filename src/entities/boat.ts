import { GAME_CONFIG, TAGS } from "../config";
import { getRandomFloat } from "../utils/random";
import { getParticlePool } from "../systems/particlePool";
import { getEntityFamilyTicker } from "../systems/entityFamilyTicker";
import { getSpatialGrid, type SpatialAABB } from "../systems/spatialHashGrid";
import {
  resolveInitializedRenderEngine,
  type IGraphicsNode,
  type IRenderEngine,
} from "../engine/contracts/INTERFACE_CONTRACTS";
import { resolveWorldRenderContainer } from "../engine/adapters/RenderEngineAdapter";
import {
  createNativeCircleNode,
  createNativePolygonNode,
  createNativeRectNode,
  NativeVisualObjectAdapter,
  registerNativeSceneUpdate,
} from "../engine/adapters/NativeRenderNodeFactory";

export interface BoatVector2D {
  x: number;
  y: number;
}

export interface BoatGameObject {
  id?: string;
  pos: BoatVector2D;
  velocity?: BoatVector2D;
  color?: unknown;
  angle?: number;
  opacity?: number;
  hidden?: boolean;
  add: (components: unknown[]) => BoatGameObject;
  onUpdate: (cb: () => void) => void;
}

/**
 * Deslocamentos do colisor físico sólido da traineira em relação à sua posição lógica `(pos.x, pos.y)`.
 * Casco bakeado (`drawFishingTrawlerMesh` com anchor 0.1, 0.72) cobre x=[posX-7..posX+61], y=[posY-23..posY+1];
 * fallback vetorial cobre x=[posX-4..posX+60], y=[posY-22..posY].
 */
export const FISHING_TRAWLER_COLLIDER_OFFSET = {
  MIN_X: -6,
  MAX_X: 60,
  MIN_Y: -22,
  MAX_Y: 2,
} as const;

export function computeFishingTrawlerColliderBounds(
  positionX: number,
  positionY: number,
  out?: SpatialAABB
): SpatialAABB {
  const minX = positionX + FISHING_TRAWLER_COLLIDER_OFFSET.MIN_X;
  const minY = positionY + FISHING_TRAWLER_COLLIDER_OFFSET.MIN_Y;
  const maxX = positionX + FISHING_TRAWLER_COLLIDER_OFFSET.MAX_X;
  const maxY = positionY + FISHING_TRAWLER_COLLIDER_OFFSET.MAX_Y;
  if (out) {
    out.minX = minX;
    out.minY = minY;
    out.maxX = maxX;
    out.maxY = maxY;
    return out;
  }
  return { minX, minY, maxX, maxY };
}

export interface BoatEngineContext<TColor = unknown> {
  add: (components: unknown[]) => unknown;
  dt: () => number;
  rect: (w: number, h: number, opt?: { radius?: number }) => unknown;
  circle: (r: number) => unknown;
  pos: (x: number, y: number) => unknown;
  color: (r: number | TColor, g?: number, b?: number) => unknown;
  outline: (w: number, col: TColor) => unknown;
  anchor: (a: "botleft" | "center" | "topleft") => unknown;
  z: (v: number) => unknown;
  rotate: (a: number) => unknown;
  opacity: (o: number) => unknown;
  lifespan?: (time: number, opt?: { fade?: number }) => unknown;
  rgb: (r: number, g: number, b: number) => TColor;
  rand: (min: number, max: number) => number;
}

function createBoatColorValue<TColor = unknown>(
  k: BoatEngineContext<TColor>,
  red: number,
  green: number,
  blue: number
): TColor | [number, number, number] {
  return typeof k.rgb === "function" ? k.rgb(red, green, blue) : [red, green, blue];
}

const boatTextureCache = new WeakMap<IRenderEngine, Map<string, unknown>>();

export function clearBoatTextureCache(engine?: IRenderEngine): void {
  if (engine) {
    boatTextureCache.delete(engine);
  }
}

/**
 * Desenha o Barco de Resgate 16-bits facetado em coordenadas positivas [0..112, 0..84]:
 * - Casco branco naval com proa afilada à direita, popa escalonada à esquerda e sombreamento lateral
 * - Faixas diagonais de salvamento integradas ao casco (laranja e azul marinho)
 * - Cabine detalhada com teto sombreado, vigias ciano e mastro vertical
 */
export function drawRescueBoatMesh(gfx: IGraphicsNode): void {
  // Reflexo discreto na água
  gfx.drawRect(14, 77, 82, 4, { fill: { color: 0x0f2744, alpha: 0.35 } });

  // Contorno azul marinho do casco (proa afilada à direita, popa escalonada à esquerda)
  gfx.drawPolygon(
    [
      { x: 8, y: 50 },
      { x: 108, y: 48 },
      { x: 96, y: 76 },
      { x: 14, y: 76 },
      { x: 10, y: 64 },
    ],
    { fill: { color: 0x1e3c6e, alpha: 1 } }
  );

  // Casco branco principal e faceta de sombra inferior
  gfx.drawPolygon(
    [
      { x: 11, y: 52 },
      { x: 104, y: 50 },
      { x: 94, y: 73 },
      { x: 16, y: 73 },
      { x: 12, y: 63 },
    ],
    { fill: { color: 0xf5f8fc, alpha: 1 } }
  );
  gfx.drawPolygon(
    [
      { x: 14, y: 66 },
      { x: 98, y: 65 },
      { x: 94, y: 73 },
      { x: 16, y: 73 },
    ],
    { fill: { color: 0xcbd5e1, alpha: 0.9 } }
  );
  // Borda superior do convés
  gfx.drawRect(11, 51, 90, 3, { fill: { color: 0xffffff, alpha: 1 } });

  // Faixas diagonais de salvamento integradas ao perfil do casco
  gfx.drawPolygon(
    [
      { x: 64, y: 52 },
      { x: 78, y: 52 },
      { x: 72, y: 73 },
      { x: 58, y: 73 },
    ],
    { fill: { color: 0xf97316, alpha: 1 } }
  );
  gfx.drawPolygon(
    [
      { x: 80, y: 52 },
      { x: 86, y: 52 },
      { x: 80, y: 73 },
      { x: 74, y: 73 },
    ],
    { fill: { color: 0x1e40af, alpha: 1 } }
  );

  // Cabine de comando detalhada com teto saliente e vigias
  gfx.drawRect(24, 28, 36, 23, { fill: { color: 0x283750, alpha: 1 } });
  gfx.drawRect(26, 30, 32, 21, { fill: { color: 0xd2dceb, alpha: 1 } });
  gfx.drawRect(26, 30, 10, 21, { fill: { color: 0xa8b8cc, alpha: 1 } });
  gfx.drawRect(22, 25, 40, 5, { fill: { color: 0xeff4f8, alpha: 1 } });
  gfx.drawRect(31, 35, 8, 7, { fill: { color: 0x7dd3fc, alpha: 0.92 } });
  gfx.drawRect(43, 35, 8, 7, { fill: { color: 0x7dd3fc, alpha: 0.92 } });

  // Mastro vertical
  gfx.drawRect(40, 6, 4, 20, { fill: { color: 0x324155, alpha: 1 } });
  gfx.drawRect(41, 7, 2, 18, { fill: { color: 0xa0afc3, alpha: 1 } });
}

/**
 * Desenha a Traineira de Pesca Artesanal 16-bits facetada em coordenadas positivas [0..84, 0..84]:
 * - Proa afilada à esquerda, popa escalonada à direita, borda superior escalonada
 * - Cabine com volume, mastro, lança do guincho, carretel, rede pendente e boias na linha d'água
 */
export function drawFishingTrawlerMesh(gfx: IGraphicsNode): void {
  // Reflexo discreto na água
  gfx.drawRect(12, 60, 58, 4, { fill: { color: 0x101c28, alpha: 0.35 } });

  // Rede artesanal pendente na popa (parcialmente submersa)
  gfx.drawPolygon(
    [
      { x: 52, y: 46 },
      { x: 68, y: 46 },
      { x: 74, y: 76 },
      { x: 56, y: 78 },
    ],
    { fill: { color: 0x375046, alpha: 0.78 } }
  );
  gfx.drawPolygon(
    [
      { x: 54, y: 48 },
      { x: 66, y: 48 },
      { x: 71, y: 74 },
      { x: 58, y: 75 },
    ],
    { fill: { color: 0x4b7d5f, alpha: 0.7 } }
  );

  // Contorno externo do casco da traineira (proa afilada à esquerda, borda escalonada)
  gfx.drawPolygon(
    [
      { x: 4, y: 36 },
      { x: 24, y: 36 },
      { x: 26, y: 40 },
      { x: 72, y: 40 },
      { x: 70, y: 60 },
      { x: 16, y: 60 },
      { x: 10, y: 50 },
    ],
    { fill: { color: 0x212f3d, alpha: 1 } }
  );

  // Casco superior (madeira/aço naval escuro) e realce de borda
  gfx.drawPolygon(
    [
      { x: 7, y: 38 },
      { x: 23, y: 38 },
      { x: 25, y: 42 },
      { x: 69, y: 42 },
      { x: 68, y: 53 },
      { x: 13, y: 53 },
    ],
    { fill: { color: 0x34495e, alpha: 1 } }
  );
  gfx.drawRect(7, 38, 16, 3, { fill: { color: 0x4d6b88, alpha: 1 } });
  gfx.drawRect(25, 42, 44, 2, { fill: { color: 0x4d6b88, alpha: 1 } });

  // Faixa anti-incrustante na linha d'água
  gfx.drawPolygon(
    [
      { x: 13, y: 53 },
      { x: 68, y: 53 },
      { x: 67, y: 58 },
      { x: 17, y: 58 },
    ],
    { fill: { color: 0xb43228, alpha: 1 } }
  );

  // Cabine de comando com volume e vigia iluminada
  gfx.drawRect(18, 22, 22, 19, { fill: { color: 0x283746, alpha: 1 } });
  gfx.drawRect(20, 24, 18, 17, { fill: { color: 0xe1e6eb, alpha: 1 } });
  gfx.drawRect(20, 24, 6, 17, { fill: { color: 0xb8c4d0, alpha: 1 } });
  gfx.drawRect(17, 20, 24, 4, { fill: { color: 0xf4f7fa, alpha: 1 } });
  gfx.drawRect(27, 27, 7, 6, { fill: { color: 0x78c8f0, alpha: 0.9 } });

  // Mastro vertical, lança inclinada do guincho e carretel na popa
  gfx.drawRect(40, 10, 4, 32, { fill: { color: 0x323c46, alpha: 1 } });
  gfx.drawRect(41, 11, 2, 30, { fill: { color: 0x828c96, alpha: 1 } });
  gfx.drawPolygon(
    [
      { x: 42, y: 20 },
      { x: 62, y: 34 },
      { x: 60, y: 37 },
      { x: 41, y: 23 },
    ],
    { fill: { color: 0xa0783c, alpha: 1 } }
  );
  // Carretel / guincho
  gfx.drawRect(53, 33, 8, 8, { fill: { color: 0xb4641e, alpha: 1 } });
  gfx.drawRect(55, 35, 4, 4, { fill: { color: 0x3c3c41, alpha: 1 } });

  // Boias flutuadoras na rede pendente
  gfx.drawRect(56, 58, 5, 4, { fill: { color: 0xf58c28, alpha: 1 } });
  gfx.drawRect(66, 62, 5, 4, { fill: { color: 0xf58c28, alpha: 1 } });
  gfx.drawRect(61, 70, 5, 4, { fill: { color: 0xf5be28, alpha: 1 } });
}

function getOrBakeBoatTexture(
  engine: IRenderEngine,
  cacheKey: string,
  drawMesh: (gfx: IGraphicsNode) => void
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

  let cache = boatTextureCache.get(engine);
  if (!cache) {
    cache = new Map<string, unknown>();
    boatTextureCache.set(engine, cache);
  }
  const existing = cache.get(cacheKey) as { destroyed?: boolean } | undefined;
  if (existing && !existing.destroyed) {
    return existing;
  }

  try {
    const tempGfx = eng.createGraphics(`boat_bake_${cacheKey}`);
    drawMesh(tempGfx);
    const tex = eng.generateTexture(tempGfx, {
      resolution: 0.5,
      scaleMode: "nearest",
    });
    if (typeof tempGfx.destroy === "function") {
      tempGfx.destroy();
    }
    if (tex) {
      cache.set(cacheKey, tex);
      return tex;
    }
  } catch {
    return null;
  }
  return null;
}

function createNativeBoatVisuals<TColor = unknown>(
  k: BoatEngineContext<TColor>,
  resolvedNativeRenderEngine: IRenderEngine,
  targetPos: BoatVector2D
): {
  boat: NativeVisualObjectAdapter;
  flag: NativeVisualObjectAdapter;
  beacon: NativeVisualObjectAdapter;
} {
  const worldRenderContainer = resolveWorldRenderContainer(resolvedNativeRenderEngine);
  const bakedTexture = getOrBakeBoatTexture(
    resolvedNativeRenderEngine,
    "rescue_boat_v1",
    drawRescueBoatMesh
  );

  if (bakedTexture) {
    const boatSpriteNode = resolvedNativeRenderEngine.createSprite(
      bakedTexture,
      "rescue_boat_sprite"
    );
    boatSpriteNode.setAnchor(0.1, 0.9);
    const boat = new NativeVisualObjectAdapter({
      renderNode: boatSpriteNode,
      resolvedNativeRenderEngine,
      options: {
        identifier: "rescue_boat_hull",
        positionX: targetPos.x - 300,
        positionY: GAME_CONFIG.SEA_LEVEL + 8,
        zIndex: 50,
      },
      width: 94,
      height: 30,
      isSpriteNode: true,
      updateRegistrar: (callback) =>
        registerNativeSceneUpdate(k, resolvedNativeRenderEngine, callback),
    });
    worldRenderContainer.addChild(boatSpriteNode);

    const flag = createNativeRectNode(k, resolvedNativeRenderEngine, boatSpriteNode, {
      identifier: "rescue_boat_flag",
      width: 14,
      height: 9,
      cornerRadius: 1,
      positionX: 33,
      positionY: -68,
      fillColor: [34, 197, 94],
    });
    createNativeRectNode(k, resolvedNativeRenderEngine, flag.getRenderNode(), {
      identifier: "rescue_boat_flag_gold",
      width: 5,
      height: 4,
      positionX: 4,
      positionY: 2.5,
      fillColor: [250, 204, 21],
    });
    const beacon = createNativeCircleNode(k, resolvedNativeRenderEngine, boatSpriteNode, {
      identifier: "rescue_boat_beacon",
      radius: 4.5,
      positionX: 31,
      positionY: -47,
      fillColor: [255, 0, 0],
    });
    return { boat, flag, beacon };
  }

  // Fallback vetorial nativo sem renderer (ex.: harness headless) com casco facetado
  const boat = createNativePolygonNode(k, resolvedNativeRenderEngine, worldRenderContainer, {
    identifier: "rescue_boat_hull",
    points: [
      { x: 0, y: -28 },
      { x: 96, y: -30 },
      { x: 86, y: 0 },
      { x: 4, y: 0 },
    ],
    positionX: targetPos.x - 300,
    positionY: GAME_CONFIG.SEA_LEVEL + 8,
    fillColor: [245, 248, 252],
    outlineColor: [30, 60, 110],
    outlineWidth: 2.5,
    anchor: "botleft",
    zIndex: 50,
  });
  boat.width = 94;
  boat.height = 30;
  const boatRenderNode = boat.getRenderNode();

  // Faixa diagonal de salvamento laranja e azul de contraste
  createNativeRectNode(k, resolvedNativeRenderEngine, boatRenderNode, {
    identifier: "rescue_boat_stripe_orange",
    width: 14,
    height: 26,
    cornerRadius: 2,
    positionX: 60,
    positionY: -28,
    rotationDegrees: -18,
    fillColor: [249, 115, 22],
  });
  createNativeRectNode(k, resolvedNativeRenderEngine, boatRenderNode, {
    identifier: "rescue_boat_stripe_blue",
    width: 5,
    height: 26,
    cornerRadius: 1,
    positionX: 74,
    positionY: -28,
    rotationDegrees: -18,
    fillColor: [30, 64, 175],
  });

  // Cabine do barco de salvamento e vigias turquesa
  const cabin = createNativeRectNode(k, resolvedNativeRenderEngine, boatRenderNode, {
    identifier: "rescue_boat_cabin",
    width: 34,
    height: 22,
    cornerRadius: 3,
    positionX: 18,
    positionY: -30,
    fillColor: [210, 220, 235],
    outlineColor: [40, 55, 80],
    outlineWidth: 2,
  });
  const cabinRenderNode = cabin.getRenderNode();
  createNativeRectNode(k, resolvedNativeRenderEngine, cabinRenderNode, {
    identifier: "rescue_boat_window_left",
    width: 7,
    height: 7,
    cornerRadius: 1,
    positionX: 5,
    positionY: 4,
    fillColor: [125, 211, 252],
    opacity: 0.85,
  });
  createNativeRectNode(k, resolvedNativeRenderEngine, cabinRenderNode, {
    identifier: "rescue_boat_window_right",
    width: 7,
    height: 7,
    cornerRadius: 1,
    positionX: 15,
    positionY: 4,
    fillColor: [125, 211, 252],
    opacity: 0.85,
  });

  // Mastro, flâmula verde com detalhe dourado e sinalizador
  createNativeRectNode(k, resolvedNativeRenderEngine, boatRenderNode, {
    identifier: "rescue_boat_mast",
    width: 3,
    height: 40,
    positionX: 33,
    positionY: -68,
    fillColor: [160, 175, 195],
    outlineColor: [50, 65, 85],
    outlineWidth: 1,
  });
  const flag = createNativeRectNode(k, resolvedNativeRenderEngine, boatRenderNode, {
    identifier: "rescue_boat_flag",
    width: 14,
    height: 9,
    cornerRadius: 1,
    positionX: 36,
    positionY: -68,
    fillColor: [34, 197, 94],
  });
  createNativeRectNode(k, resolvedNativeRenderEngine, boatRenderNode, {
    identifier: "rescue_boat_flag_gold",
    width: 5,
    height: 4,
    positionX: 40,
    positionY: -65.5,
    fillColor: [250, 204, 21],
  });
  const beacon = createNativeCircleNode(k, resolvedNativeRenderEngine, cabinRenderNode, {
    identifier: "rescue_boat_beacon",
    radius: 5,
    positionX: 17,
    positionY: -8,
    fillColor: [255, 0, 0],
  });

  return { boat, flag, beacon };
}

/**
 * Cria o barco de resgate da Guarda Marítima / Instituto Baleia Jubarte (Fase 34.3).
 * Conta com mastro vertical, flâmula oscilante, faixa de salvamento laranja,
 * cabine com vigias e esteira de espuma d'água (scia) durante o deslocamento.
 */
export function createRescueBoat<TColor = unknown>(
  k: BoatEngineContext<TColor>,
  targetPos: BoatVector2D
): BoatGameObject {
  const resolvedNativeRenderEngine = resolveInitializedRenderEngine(k);
  let boat: BoatGameObject;
  let flag: { angle?: number };
  let beacon: { color?: unknown };
  let nativeBoatAdapter: NativeVisualObjectAdapter | null = null;

  if (resolvedNativeRenderEngine) {
    const nativeVisuals = createNativeBoatVisuals(k, resolvedNativeRenderEngine, targetPos);
    nativeBoatAdapter = nativeVisuals.boat;
    boat = nativeVisuals.boat as unknown as BoatGameObject;
    flag = nativeVisuals.flag;
    beacon = nativeVisuals.beacon;
  } else {
    // Barco da Guarda Marítima navegando na linha d'água (caminho legado para mocks)
    boat = k.add([
      k.rect(94, 30, { radius: 5 }),
      k.pos(targetPos.x - 300, GAME_CONFIG.SEA_LEVEL + 8),
      k.color(245, 248, 252), // Casco branco naval
      k.outline(2.5, k.rgb(30, 60, 110)), // Borda azul marinho de proteção
      k.anchor("botleft"),
      k.z(50),
    ]) as BoatGameObject;

    boat.add([
      k.rect(14, 26, { radius: 2 }),
      k.pos(60, -28),
      k.color(249, 115, 22),
      ...(typeof k.rotate === "function" ? [k.rotate(-18)] : []),
    ]);

    boat.add([
      k.rect(5, 26, { radius: 1 }),
      k.pos(74, -28),
      k.color(30, 64, 175),
      ...(typeof k.rotate === "function" ? [k.rotate(-18)] : []),
    ]);

    const cabin = boat.add([
      k.rect(34, 22, { radius: 3 }),
      k.pos(18, -30),
      k.color(210, 220, 235),
      k.outline(2, k.rgb(40, 55, 80)),
    ]) as BoatGameObject;

    cabin.add([
      k.rect(7, 7, { radius: 1 }),
      k.pos(5, 4),
      k.color(125, 211, 252),
      ...(typeof k.opacity === "function" ? [k.opacity(0.85)] : []),
    ]);
    cabin.add([
      k.rect(7, 7, { radius: 1 }),
      k.pos(15, 4),
      k.color(125, 211, 252),
      ...(typeof k.opacity === "function" ? [k.opacity(0.85)] : []),
    ]);

    boat.add([
      k.rect(3, 40),
      k.pos(33, -68),
      k.color(160, 175, 195),
      k.outline(1, k.rgb(50, 65, 85)),
    ]);

    const legacyFlag = boat.add([
      k.rect(14, 9, { radius: 1 }),
      k.pos(36, -68),
      k.color(34, 197, 94),
      ...(typeof k.rotate === "function" ? [k.rotate(0)] : []),
    ]) as BoatGameObject;

    boat.add([k.rect(5, 4), k.pos(40, -65.5), k.color(250, 204, 21)]);

    const legacyBeacon = cabin.add([
      k.circle(5),
      k.pos(17, -8),
      k.color(255, 0, 0),
    ]) as BoatGameObject;
    flag = legacyFlag;
    beacon = legacyBeacon;
  }

  let time = 0;
  let wakeTimer = 0;

  const updateRescueBoat = (dt: number) => {
    time += dt;
    wakeTimer += dt;

    // Alternância do sinalizador de socorro
    beacon.color =
      Math.floor(time * 6) % 2 === 0
        ? createBoatColorValue(k, 255, 50, 50)
        : createBoatColorValue(k, 56, 189, 248);

    // Oscilação dinâmica da bandeira ao vento
    flag.angle = Math.sin(time * 10) * 8;

    // Deslocamento até o ponto da baleia desmaiada
    const targetX = targetPos.x - 45;
    const isMoving = boat.pos.x < targetX;

    if (isMoving) {
      boat.pos.x += dt * 125;

      // Geração de esteira de espuma d'água (scia) na popa via ParticlePool (Fase 34.3)
      if (wakeTimer >= 0.07) {
        wakeTimer = 0;
        const pool = getParticlePool();
        if (pool) {
          pool.spawnCircle({
            pos: { x: boat.pos.x - 4, y: boat.pos.y - 6 },
            radius: getRandomFloat(2, 4.5),
            color: { r: 240, g: 248, b: 255 },
            opacity: 0.85,
            z: 48,
            fadeRate: 2.0,
            maxLife: 0.4,
          });
        } else if (resolvedNativeRenderEngine) {
          const wakeNode = createNativeCircleNode(
            k,
            resolvedNativeRenderEngine,
            resolveWorldRenderContainer(resolvedNativeRenderEngine),
            {
              identifier: "rescue_boat_wake_bubble",
              radius: getRandomFloat(2, 4.5),
              positionX: boat.pos.x - 4,
              positionY: boat.pos.y - 6,
              fillColor: [240, 248, 255],
              opacity: 0.85,
              zIndex: 48,
            }
          );
          let wakeLife = 0.4;
          wakeNode.onUpdate((wakeDeltaTime: number) => {
            wakeLife -= wakeDeltaTime;
            wakeNode.opacity = Math.max(0, (wakeLife / 0.4) * 0.85);
            if (wakeLife <= 0) {
              wakeNode.destroy();
            }
          });
        } else {
          k.add([
            k.circle(k.rand(2, 4.5)),
            k.pos(boat.pos.x - 4, boat.pos.y - 6),
            k.color(240, 248, 255),
            ...(typeof k.opacity === "function" ? [k.opacity(0.85)] : []),
            ...(typeof k.lifespan === "function" ? [k.lifespan(0.4, { fade: 0.2 })] : []),
            k.z(48),
          ]);
        }
      }
    } else {
      // Flutuação suave ancorada acima da baleia
      boat.pos.y = GAME_CONFIG.SEA_LEVEL + 8 + Math.sin(time * 2.8) * 2.2;
    }
  };

  const familyTicker = getEntityFamilyTicker();
  if (familyTicker) {
    familyTicker.registerEntity({
      id: `rescue_boat_${Math.round(targetPos.x)}`,
      family: "boat",
      getXPosition: () => boat.pos.x,
      width: 100,
      targetObject: boat,
      update: updateRescueBoat,
    });
  } else if (nativeBoatAdapter) {
    nativeBoatAdapter.onUpdate((deltaTimeInSeconds: number) =>
      updateRescueBoat(deltaTimeInSeconds)
    );
  } else {
    boat.onUpdate(() => updateRescueBoat(k.dt()));
  }

  return boat;
}

function createNativeFishingTrawlerVisuals<TColor = unknown>(
  k: BoatEngineContext<TColor>,
  resolvedNativeRenderEngine: IRenderEngine,
  positionX: number,
  baseWaterY: number
): NativeVisualObjectAdapter {
  const worldRenderContainer = resolveWorldRenderContainer(resolvedNativeRenderEngine);
  const bakedTrawlerTexture = getOrBakeBoatTexture(
    resolvedNativeRenderEngine,
    "fishing_trawler_v1",
    drawFishingTrawlerMesh
  );

  if (bakedTrawlerTexture) {
    const trawlerSpriteNode = resolvedNativeRenderEngine.createSprite(
      bakedTrawlerTexture,
      "fishing_trawler_sprite"
    );
    trawlerSpriteNode.setAnchor(0.1, 0.72);
    const trawler = new NativeVisualObjectAdapter({
      renderNode: trawlerSpriteNode,
      resolvedNativeRenderEngine,
      options: {
        identifier: "fishing_trawler_hull",
        positionX,
        positionY: baseWaterY,
        zIndex: -2,
        tags: ["fishing_trawler", TAGS.OBSTACLE, "ship"],
      },
      width: 60,
      height: 20,
      isSpriteNode: true,
      updateRegistrar: (callback) =>
        registerNativeSceneUpdate(k, resolvedNativeRenderEngine, callback),
    });
    worldRenderContainer.addChild(trawlerSpriteNode);
    return trawler;
  }

  // Fallback vetorial nativo sem renderer (harness headless) com proa afilada
  const trawler = createNativePolygonNode(k, resolvedNativeRenderEngine, worldRenderContainer, {
    identifier: "fishing_trawler_hull",
    points: [
      { x: -4, y: -22 },
      { x: 60, y: -18 },
      { x: 58, y: 0 },
      { x: 6, y: 0 },
    ],
    positionX,
    positionY: baseWaterY,
    fillColor: [52, 73, 94],
    outlineColor: [33, 47, 61],
    outlineWidth: 2,
    anchor: "botleft",
    zIndex: -2,
    tags: ["fishing_trawler", TAGS.OBSTACLE, "ship"],
  });
  trawler.width = 60;
  trawler.height = 20;
  const trawlerRenderNode = trawler.getRenderNode();

  // Faixa anti-incrustante e cabine
  createNativeRectNode(k, resolvedNativeRenderEngine, trawlerRenderNode, {
    identifier: "fishing_trawler_waterline",
    width: 60,
    height: 6,
    positionX: 0,
    positionY: -6,
    fillColor: [180, 50, 40],
  });
  createNativeRectNode(k, resolvedNativeRenderEngine, trawlerRenderNode, {
    identifier: "fishing_trawler_cabin",
    width: 20,
    height: 15,
    cornerRadius: 2,
    positionX: 8,
    positionY: -20,
    fillColor: [225, 230, 235],
    outlineColor: [40, 55, 70],
    outlineWidth: 1.5,
  });
  createNativeRectNode(k, resolvedNativeRenderEngine, trawlerRenderNode, {
    identifier: "fishing_trawler_window",
    width: 6,
    height: 6,
    cornerRadius: 1,
    positionX: 12,
    positionY: -17,
    fillColor: [120, 200, 240],
    opacity: 0.85,
  });

  // Mastro, lança do guincho, carretel, rede e boias
  createNativeRectNode(k, resolvedNativeRenderEngine, trawlerRenderNode, {
    identifier: "fishing_trawler_mast",
    width: 2.5,
    height: 28,
    positionX: 28,
    positionY: -48,
    fillColor: [130, 140, 150],
    outlineColor: [50, 60, 70],
    outlineWidth: 1,
  });
  createNativeRectNode(k, resolvedNativeRenderEngine, trawlerRenderNode, {
    identifier: "fishing_trawler_boom",
    width: 2,
    height: 22,
    positionX: 38,
    positionY: -32,
    rotationDegrees: 35,
    fillColor: [160, 120, 60],
  });
  createNativeCircleNode(k, resolvedNativeRenderEngine, trawlerRenderNode, {
    identifier: "fishing_trawler_winch",
    radius: 3.5,
    positionX: 48,
    positionY: -12,
    fillColor: [60, 60, 65],
    outlineColor: [180, 100, 30],
    outlineWidth: 1,
  });
  createNativeRectNode(k, resolvedNativeRenderEngine, trawlerRenderNode, {
    identifier: "fishing_trawler_deployed_net",
    width: 16,
    height: 26,
    cornerRadius: 2,
    positionX: 44,
    positionY: 4,
    rotationDegrees: 12,
    fillColor: [75, 125, 95],
    opacity: 0.65,
    outlineColor: [55, 80, 70],
    outlineWidth: 1.5,
    tags: ["trawler_deployed_net"],
  });
  createNativeCircleNode(k, resolvedNativeRenderEngine, trawlerRenderNode, {
    identifier: "fishing_trawler_float_1",
    radius: 2,
    positionX: 47,
    positionY: 6,
    fillColor: [245, 140, 40],
  });
  createNativeCircleNode(k, resolvedNativeRenderEngine, trawlerRenderNode, {
    identifier: "fishing_trawler_float_2",
    radius: 2,
    positionX: 56,
    positionY: 8,
    fillColor: [245, 140, 40],
  });
  createNativeCircleNode(k, resolvedNativeRenderEngine, trawlerRenderNode, {
    identifier: "fishing_trawler_float_3",
    radius: 2,
    positionX: 52,
    positionY: 18,
    fillColor: [245, 190, 40],
  });

  return trawler;
}

/**
 * Cria um barco de pesca artesanal / traineira estacionada no bioma da Costa Urbana (Fase 35.5).
 * Dimensão compacta de 60×20px, cabine de comando, mastro com guincho e rede visível
 * sendo lançada na popa, conferindo contexto narrativo à presença das redes fantasmas no setor.
 */
export function createFishingTrawler<TColor = unknown>(
  k: BoatEngineContext<TColor>,
  positionX: number
): BoatGameObject {
  const baseWaterY = GAME_CONFIG.SEA_LEVEL + 6;
  const resolvedNativeRenderEngine = resolveInitializedRenderEngine(k);
  let trawler: BoatGameObject;
  let nativeTrawlerAdapter: NativeVisualObjectAdapter | null = null;

  if (resolvedNativeRenderEngine) {
    nativeTrawlerAdapter = createNativeFishingTrawlerVisuals(
      k,
      resolvedNativeRenderEngine,
      positionX,
      baseWaterY
    );
    trawler = nativeTrawlerAdapter as unknown as BoatGameObject;
  } else {
    // Casco rústico de traineira pesqueira (caminho legado)
    trawler = k.add([
      k.rect(60, 20, { radius: 4 }),
      k.pos(positionX, baseWaterY),
      k.color(52, 73, 94),
      k.outline(2, k.rgb(33, 47, 61)),
      k.anchor("botleft"),
      k.z(-2),
      "fishing_trawler",
      TAGS.OBSTACLE,
      "ship",
    ]) as BoatGameObject;

    trawler.add([k.rect(60, 6), k.pos(0, -6), k.color(180, 50, 40)]);
    trawler.add([
      k.rect(20, 15, { radius: 2 }),
      k.pos(8, -20),
      k.color(225, 230, 235),
      k.outline(1.5, k.rgb(40, 55, 70)),
    ]);
    trawler.add([
      k.rect(6, 6, { radius: 1 }),
      k.pos(12, -17),
      k.color(120, 200, 240),
      k.opacity(0.85),
    ]);
    trawler.add([
      k.rect(2.5, 28),
      k.pos(28, -48),
      k.color(130, 140, 150),
      k.outline(1, k.rgb(50, 60, 70)),
    ]);
    trawler.add([
      k.rect(2, 22),
      k.pos(38, -32),
      k.color(160, 120, 60),
      ...(typeof k.rotate === "function" ? [k.rotate(35)] : []),
    ]);
    trawler.add([
      k.circle(3.5),
      k.pos(48, -12),
      k.color(60, 60, 65),
      k.outline(1, k.rgb(180, 100, 30)),
    ]);
    trawler.add([
      k.rect(16, 26, { radius: 2 }),
      k.pos(44, 4),
      k.color(75, 125, 95),
      k.opacity(0.65),
      k.outline(1.5, k.rgb(55, 80, 70)),
      ...(typeof k.rotate === "function" ? [k.rotate(12)] : []),
      "trawler_deployed_net",
    ]);
    trawler.add([k.circle(2), k.pos(47, 6), k.color(245, 140, 40)]);
    trawler.add([k.circle(2), k.pos(56, 8), k.color(245, 140, 40)]);
    trawler.add([k.circle(2), k.pos(52, 18), k.color(245, 190, 40)]);
  }

  let oscillationTime = getRandomFloat(0, Math.PI * 2);
  const reusableTrawlerBounds: SpatialAABB = computeFishingTrawlerColliderBounds(
    positionX,
    baseWaterY
  );
  if (!trawler.velocity) {
    trawler.velocity = { x: 0, y: 0 };
  }

  const updateFishingTrawler = (deltaTime: number) => {
    const previousY = trawler.pos.y;
    oscillationTime += deltaTime * 2.2;
    // Balanço marítimo suave na superfície sincronizado com o colisor e velocidade vertical
    const nextY = baseWaterY + Math.sin(oscillationTime) * 1.8;
    trawler.pos.y = nextY;

    if (trawler.velocity) {
      trawler.velocity.x = 0;
      trawler.velocity.y =
        deltaTime > 1e-4 ? (nextY - previousY) / deltaTime : Math.cos(oscillationTime) * 1.8 * 2.2;
    }

    const trawlerId = trawler.id;
    if (trawlerId) {
      const grid = getSpatialGrid();
      if (grid && grid.has(trawlerId)) {
        computeFishingTrawlerColliderBounds(trawler.pos.x, nextY, reusableTrawlerBounds);
        grid.update(trawlerId, reusableTrawlerBounds);
      }
    }
  };

  const familyTicker = getEntityFamilyTicker();
  if (familyTicker) {
    familyTicker.registerEntity({
      id: `trawler_${Math.round(positionX)}`,
      family: "boat",
      getXPosition: () => trawler.pos.x,
      width: 65,
      targetObject: trawler,
      update: updateFishingTrawler,
    });
  } else if (nativeTrawlerAdapter) {
    nativeTrawlerAdapter.onUpdate((deltaTimeInSeconds: number) => {
      if (nativeTrawlerAdapter.hidden) return;
      updateFishingTrawler(deltaTimeInSeconds);
    });
  } else {
    trawler.onUpdate(() => {
      if (trawler.hidden) return;
      updateFishingTrawler(k.dt());
    });
  }

  return trawler;
}
