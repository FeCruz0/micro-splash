import { GAME_CONFIG, TAGS } from "../config";
import type { PlayerController } from "../entities/player";
import { computeFishingTrawlerColliderBounds, createFishingTrawler } from "../entities/boat";
import { getBiomeLifecycleManager } from "./biomeLifecycleManager";
import { audioSystem } from "./audioSystem";
import { safeShake } from "../utils/camera";
import { getRandomFloat, getRandomInteger } from "../utils/random";
import { getSpatialCullingManager, type CullableTargetObject } from "./spatialCullingSystem";
import { getSpatialGrid } from "./spatialHashGrid";
import { resolveInitializedRenderEngine } from "../engine/contracts/INTERFACE_CONTRACTS";
import type { IGraphicsNode, ISpriteNode } from "../engine/contracts/INTERFACE_CONTRACTS";
import { getParticlePool } from "./particlePool";
import { getEntityFamilyTicker } from "./entityFamilyTicker";
import { resolveWorldRenderContainer } from "../engine/adapters/RenderEngineAdapter";
import {
  NativeVisualObjectAdapter,
  registerNativeSceneUpdate,
} from "../engine/adapters/NativeRenderNodeFactory";

function resolveCameraX(engineOrContext: unknown): number {
  if (
    engineOrContext &&
    typeof engineOrContext === "object" &&
    "getCamera" in engineOrContext &&
    typeof (engineOrContext as { getCamera: () => { getPosition: () => { x: number } } })
      .getCamera === "function"
  ) {
    return (engineOrContext as { getCamera: () => { getPosition: () => { x: number } } })
      .getCamera()
      .getPosition().x;
  }
  if (
    engineOrContext &&
    typeof engineOrContext === "object" &&
    "camPos" in engineOrContext &&
    typeof (engineOrContext as { camPos: () => { x: number } }).camPos === "function"
  ) {
    return (engineOrContext as { camPos: () => { x: number } }).camPos().x;
  }
  return 0;
}

export interface ShipVector2D {
  x: number;
  y: number;
}

export interface ShipGameObject<TColor = unknown> {
  id?: string;
  pos: ShipVector2D;
  velocity?: ShipVector2D;
  hidden?: boolean;
  opacity?: number;
  radius?: number;
  add: (components: unknown[]) => ShipGameObject<TColor>;
  onUpdate: (cb: () => void) => void;
}

export interface ShipNoiseEngineContext<
  TDestroyable = unknown,
  TColor = unknown,
  TVec extends { x: number; y: number } = ShipVector2D,
> {
  add: (components: unknown[]) => unknown;
  destroy: (obj: TDestroyable) => void;
  dt: () => number;
  width?: () => number;
  height: () => number;
  rect: (w: number, h: number, opt?: { radius?: number }) => unknown;
  circle: (r: number) => unknown;
  pos: (x: number, y: number) => unknown;
  color: (r: number | TColor, g?: number, b?: number) => unknown;
  opacity: (o: number) => unknown;
  outline: (w: number, col: TColor) => unknown;
  rotate: (angle: number) => unknown;
  area: () => unknown;
  anchor: (a: "center" | "bot" | "topleft" | "botleft") => unknown;
  z: (v: number) => unknown;
  rand: (min: number, max: number) => number;
  rgb: (r: number, g: number, b: number) => TColor;
  vec2: (x: number, y: number) => TVec;
  clamp: (val: number, min: number, max: number) => number;
  shake?: (amount: number) => void;
}

/**
 * Desenha proceduralmente o Navio Cargueiro 16-bits facetado em coordenadas positivas [0..300, 0..104]:
 * - Proa angulada à direita (x=248..296) e popa escalonada à esquerda (x=6..48)
 * - Casco com volume facetado, linha d'água anti-incrustante e reflexo discreto na Costa Urbana
 * - Ponte de comando multi-nível, chaminé industrial, radar e contêineres empilhados com sombreamento
 */
export function drawCargoShipMesh(gfx: IGraphicsNode): void {
  // 1. Reflexo discreto na água abaixo da quilha
  gfx.drawRect(22, 97, 250, 5, { fill: { color: 0x0c131d, alpha: 0.35 } });

  // 2. Contorno externo do casco (proa angulada à direita, popa escalonada à esquerda)
  gfx.drawPolygon(
    [
      { x: 6, y: 52 },
      { x: 296, y: 50 },
      { x: 288, y: 74 },
      { x: 272, y: 97 },
      { x: 26, y: 97 },
      { x: 18, y: 88 },
      { x: 8, y: 76 },
    ],
    { fill: { color: 0x161922, alpha: 1 } }
  );

  // 3. Casco superior (aço naval escuro com facetas claras e sombreadas)
  gfx.drawPolygon(
    [
      { x: 9, y: 54 },
      { x: 292, y: 52 },
      { x: 285, y: 77 },
      { x: 12, y: 77 },
    ],
    { fill: { color: 0x3c4150, alpha: 1 } }
  );
  // Realce na borda da amurada / castelo de proa
  gfx.drawRect(10, 54, 280, 4, { fill: { color: 0x5a6275, alpha: 1 } });
  gfx.drawPolygon(
    [
      { x: 248, y: 48 },
      { x: 294, y: 48 },
      { x: 292, y: 54 },
      { x: 248, y: 54 },
    ],
    { fill: { color: 0x697389, alpha: 1 } }
  );
  // Sombra de popa
  gfx.drawRect(10, 58, 36, 19, { fill: { color: 0x2a2e3a, alpha: 1 } });

  // 4. Linha d'água anti-incrustante (vermelho naval com sombra inferior)
  gfx.drawPolygon(
    [
      { x: 12, y: 77 },
      { x: 285, y: 77 },
      { x: 270, y: 95 },
      { x: 27, y: 95 },
      { x: 19, y: 86 },
    ],
    { fill: { color: 0xa02323, alpha: 1 } }
  );
  gfx.drawRect(14, 77, 268, 3, { fill: { color: 0xc43737, alpha: 1 } });
  gfx.drawRect(27, 89, 243, 6, { fill: { color: 0x6b1515, alpha: 0.9 } });

  // Detalhe de âncora na proa e vigias iluminadas
  gfx.drawRect(270, 62, 6, 6, { fill: { color: 0xcfd8dc, alpha: 0.9 } });
  for (let w = 0; w < 9; w++) {
    gfx.drawRect(44 + w * 24, 63, 6, 4, { fill: { color: 0xffe678, alpha: 0.95 } });
  }

  // 5. Popa escalonada, chaminé e ponte de comando (x: 18..86)
  // Chaminé industrial com faixa e topo de fuligem
  gfx.drawRect(22, 16, 20, 38, { fill: { color: 0x161922, alpha: 1 } });
  gfx.drawRect(24, 18, 16, 36, { fill: { color: 0xb43232, alpha: 1 } });
  gfx.drawRect(20, 14, 24, 6, { fill: { color: 0x28282c, alpha: 1 } });
  gfx.drawRect(24, 24, 16, 4, { fill: { color: 0xeb8c34, alpha: 1 } });

  // Superestrutura / Ponte de comando
  gfx.drawRect(44, 26, 40, 28, { fill: { color: 0x161922, alpha: 1 } });
  gfx.drawRect(46, 28, 36, 26, { fill: { color: 0xdce4ec, alpha: 1 } });
  gfx.drawRect(46, 28, 12, 26, { fill: { color: 0xaeb9c7, alpha: 1 } });
  gfx.drawRect(42, 22, 44, 7, { fill: { color: 0xeff4f8, alpha: 1 } });
  // Janelas da ponte de comando
  gfx.drawRect(58, 24, 24, 4, { fill: { color: 0x7dd3fc, alpha: 0.95 } });
  gfx.drawRect(54, 34, 6, 4, { fill: { color: 0xffe678, alpha: 0.9 } });
  gfx.drawRect(66, 34, 6, 4, { fill: { color: 0xffe678, alpha: 0.9 } });
  // Mastro de radar e luz de navegação
  gfx.drawRect(62, 8, 3, 14, { fill: { color: 0x8f9bad, alpha: 1 } });
  gfx.drawRect(56, 12, 15, 2, { fill: { color: 0xcfd8dc, alpha: 1 } });
  gfx.drawRect(62, 6, 3, 3, { fill: { color: 0xef4444, alpha: 1 } });

  // 6. Contêineres empilhados com facetas de luz/sombra e nervuras (x: 92..242)
  const containers: ReadonlyArray<{
    x: number;
    y: number;
    w: number;
    h: number;
    main: number;
    light: number;
    dark: number;
  }> = [
    { x: 94, y: 38, w: 36, h: 16, main: 0x2d5f9b, light: 0x4580c4, dark: 0x1d416d },
    { x: 132, y: 38, w: 38, h: 16, main: 0xc34b2d, light: 0xe0694b, dark: 0x8d321c },
    { x: 172, y: 38, w: 34, h: 16, main: 0x288c78, light: 0x3eb39c, dark: 0x1b6254 },
    { x: 208, y: 38, w: 34, h: 16, main: 0xd49a3a, light: 0xebb556, dark: 0x9b6e22 },
    // Segunda fileira superior
    { x: 104, y: 24, w: 34, h: 14, main: 0xc34b2d, light: 0xe0694b, dark: 0x8d321c },
    { x: 140, y: 24, w: 36, h: 14, main: 0x288c78, light: 0x3eb39c, dark: 0x1b6254 },
    { x: 178, y: 24, w: 32, h: 14, main: 0x2d5f9b, light: 0x4580c4, dark: 0x1d416d },
  ];

  for (const c of containers) {
    gfx.drawRect(c.x - 1, c.y - 1, c.w + 2, c.h + 1, { fill: { color: 0x161922, alpha: 1 } });
    gfx.drawRect(c.x, c.y, c.w, c.h, { fill: { color: c.main, alpha: 1 } });
    gfx.drawRect(c.x, c.y, c.w, 3, { fill: { color: c.light, alpha: 1 } });
    gfx.drawRect(c.x, c.y + 3, 6, c.h - 3, { fill: { color: c.dark, alpha: 0.7 } });
    // Nervura vertical sutil
    gfx.drawRect(c.x + Math.floor(c.w / 2), c.y + 3, 2, c.h - 4, {
      fill: { color: c.dark, alpha: 0.45 },
    });
  }
}

export function setupShipNoiseSystem<
  TDestroyable = unknown,
  TColor = unknown,
  TVec extends { x: number; y: number } = ShipVector2D,
>(k: ShipNoiseEngineContext<TDestroyable, TColor, TVec>, playerController: PlayerController) {
  let isSystemActive = true;
  const allShipBodies: ShipGameObject<TColor>[] = [];
  const nativeShipAdapters: NativeVisualObjectAdapter[] = [];
  const cullingManager = getSpatialCullingManager();
  const spatialGrid = getSpatialGrid();
  const engineContext = resolveInitializedRenderEngine(k);

  // Pre-bake de texturas de navio cargueiro e anel de ruído exclusivamente no carregamento (SKILL.md / Seção 3)
  let bakedCargoShipTexture: unknown = null;
  let bakedNoiseRingTexture: unknown = null;
  const pooledNoiseRings: Array<{
    sprite: ISpriteNode;
    active: boolean;
    scale: number;
    opacity: number;
    x: number;
    y: number;
  }> = [];

  if (
    engineContext &&
    typeof engineContext.generateTexture === "function" &&
    typeof engineContext.createGraphics === "function" &&
    typeof engineContext.createSprite === "function"
  ) {
    try {
      const tempShip = engineContext.createGraphics("cargo_ship_bake");
      drawCargoShipMesh(tempShip);

      bakedCargoShipTexture = engineContext.generateTexture(tempShip, {
        resolution: 0.5,
        scaleMode: "nearest",
      });
      tempShip.destroy();

      const tempRing = engineContext.createGraphics("noise_ring_bake");
      tempRing.drawCircle(0, 0, 32, { fill: { color: [255, 80, 50], alpha: 0.8 } });
      bakedNoiseRingTexture = engineContext.generateTexture(tempRing, {
        resolution: 0.5,
        scaleMode: "nearest",
      });
      tempRing.destroy();

      if (bakedNoiseRingTexture) {
        const worldContainer = resolveWorldRenderContainer(engineContext);
        for (let r = 0; r < 8; r++) {
          const spr = engineContext.createSprite(bakedNoiseRingTexture, "pooled_noise_ring");
          spr.setAnchor(0.5, 0.5);
          spr.setVisible(false);
          spr.setOpacity(0);
          spr.setZIndex(8);
          worldContainer.addChild(spr);
          pooledNoiseRings.push({
            sprite: spr,
            active: false,
            scale: 0.2,
            opacity: 0,
            x: -9999,
            y: -9999,
          });
        }
      }
    } catch {
      bakedCargoShipTexture = null;
      bakedNoiseRingTexture = null;
    }
  }

  // Traineiras de pesca artesanal estacionadas com redes na Costa Urbana (Fase 35.5)
  const registeredGridColliderIds: string[] = [];
  const unregisterShipTasks: Array<() => void> = [];
  const fishingTrawlerPositions = [13800, 16200];
  fishingTrawlerPositions.forEach((positionX) => {
    const trawler = createFishingTrawler(k, positionX) as ShipGameObject<TColor>;
    const trawlerId = `trawler_${positionX}`;
    trawler.id = trawlerId;
    trawler.velocity = { x: 0, y: 0 };
    allShipBodies.push(trawler);
    cullingManager?.registerEntity(trawler as unknown as CullableTargetObject, () => positionX);
    if (spatialGrid) {
      spatialGrid.insert(
        trawlerId,
        trawler,
        computeFishingTrawlerColliderBounds(positionX, trawler.pos.y)
      );
      registeredGridColliderIds.push(trawlerId);
    }
  });

  const ships = [
    { minX: 12400, maxX: 14400, initialXPosition: 13200, speed: 45, movementDirection: 1 },
    { minX: 14700, maxX: 16700, initialXPosition: 15500, speed: 50, movementDirection: -1 },
    { minX: 17000, maxX: 18900, initialXPosition: 17800, speed: 55, movementDirection: 1 },
  ];

  ships.forEach((shipData) => {
    let ship: ShipGameObject<TColor>;
    let nativeShipAdapter: NativeVisualObjectAdapter | null = null;

    if (
      engineContext &&
      bakedCargoShipTexture &&
      typeof engineContext.createSprite === "function"
    ) {
      // Caminho nativo PixiJS v8: Sprite único com textura pré-bakeada compartilhada (zero casco duplicado)
      const worldContainer = resolveWorldRenderContainer(engineContext);
      const shipSpriteNode = engineContext.createSprite(
        bakedCargoShipTexture,
        `cargo_ship_${shipData.initialXPosition}`
      );
      shipSpriteNode.setAnchor(0.5, 0.78);
      nativeShipAdapter = new NativeVisualObjectAdapter({
        renderNode: shipSpriteNode,
        resolvedNativeRenderEngine: engineContext,
        options: {
          identifier: `cargo_ship_${shipData.initialXPosition}`,
          positionX: shipData.initialXPosition,
          positionY: GAME_CONFIG.SEA_LEVEL,
          scaleX: shipData.movementDirection,
          scaleY: 1,
          opacity: 1,
          zIndex: -2,
          visible: true,
          tags: [TAGS.OBSTACLE, "ship", "cargo_ship"],
        },
        width: 280,
        height: 50,
        isSpriteNode: true,
        updateRegistrar: (callback) => registerNativeSceneUpdate(k, engineContext, callback),
      });
      worldContainer.addChild(shipSpriteNode);
      nativeShipAdapters.push(nativeShipAdapter);
      ship = nativeShipAdapter as unknown as ShipGameObject<TColor>;
    } else {
      // Casco do Navio Cargueiro (Caminho legado para mocks sem renderer)
      const shipComponents: unknown[] = [
        k.rect(280, 50, { radius: 12 }),
        k.pos(shipData.initialXPosition, GAME_CONFIG.SEA_LEVEL),
        k.color(60, 65, 80),
        k.opacity(0.88),
        k.anchor("center"),
        k.z(-2),
        TAGS.OBSTACLE,
        "ship",
        "cargo_ship",
      ];
      if (k.outline) {
        shipComponents.push(k.outline(2.5, k.rgb(180, 50, 50)));
      }

      ship = k.add(shipComponents) as ShipGameObject<TColor>;

      // Linha de flutuação (faixa vermelha na metade inferior do casco)
      ship.add([k.rect(280, 14), k.pos(0, 16), k.color(160, 35, 35), k.anchor("center"), k.z(-2)]);

      // Janelas de convés (9 vigias industriais)
      for (let w = 0; w < 9; w++) {
        ship.add([
          k.rect(6, 4, { radius: 1 }),
          k.pos(-100 + w * 25, -10),
          k.color(255, 230, 120),
          k.opacity(0.9),
          k.anchor("center"),
          k.z(-2),
        ]);
      }

      // Chaminé monumental (corpo 35×45px + anel de topo escuro 42×10px)
      ship.add([k.rect(35, 45), k.pos(65, -45), k.color(180, 50, 50), k.anchor("center"), k.z(-2)]);
      ship.add([k.rect(42, 10), k.pos(65, -67), k.color(40, 40, 44), k.anchor("center"), k.z(-2)]);
    }

    const shipColliderId = `ship_${shipData.initialXPosition}`;
    const shipVelocity: ShipVector2D = {
      x: shipData.speed * shipData.movementDirection,
      y: 0,
    };
    ship.id = shipColliderId;
    ship.velocity = shipVelocity;

    allShipBodies.push(ship);
    cullingManager?.registerEntity(ship as unknown as CullableTargetObject, () => ship.pos.x);
    if (spatialGrid) {
      spatialGrid.insert(shipColliderId, ship, {
        minX: shipData.initialXPosition - 140,
        minY: GAME_CONFIG.SEA_LEVEL - 25,
        maxX: shipData.initialXPosition + 140,
        maxY: GAME_CONFIG.SEA_LEVEL + 25,
      });
      registeredGridColliderIds.push(shipColliderId);
    }

    let noiseTimer = 0;
    let trashEjectTimer = getRandomFloat(3.0, 7.0);
    let lastSyncedGridX = shipData.initialXPosition;
    let lastSyncedGridY = GAME_CONFIG.SEA_LEVEL;

    const familyTicker = getEntityFamilyTicker();
    const updateCargoShip = (deltaTime: number) => {
      if (!isSystemActive) {
        shipVelocity.x = 0;
        return;
      }

      // Movimento de patrulha (ida e volta pelo setor com clampeamento estrito nos limites)
      const previousX = ship.pos.x;
      let nextX = previousX + shipData.speed * shipData.movementDirection * deltaTime;
      if (nextX >= shipData.maxX) {
        nextX = shipData.maxX;
        shipData.movementDirection = -1;
      } else if (nextX <= shipData.minX) {
        nextX = shipData.minX;
        shipData.movementDirection = 1;
      }
      ship.pos.x = nextX;
      shipVelocity.x =
        deltaTime > 1e-4
          ? (nextX - previousX) / deltaTime
          : shipData.speed * shipData.movementDirection;

      // Orienta a proa na direção de patrulha sem alterar rota ou colisões
      if (nativeShipAdapter) {
        nativeShipAdapter.scale.x = shipData.movementDirection;
      }

      // Sincroniza o colisor no SpatialHashGrid sempre que a posição lógica mudar,
      // independentemente da visibilidade na câmera (TASK-COLLISION-1)
      if (spatialGrid && (ship.pos.x !== lastSyncedGridX || ship.pos.y !== lastSyncedGridY)) {
        spatialGrid.update(shipColliderId, {
          minX: ship.pos.x - 140,
          minY: ship.pos.y - 25,
          maxX: ship.pos.x + 140,
          maxY: ship.pos.y + 25,
        });
        lastSyncedGridX = ship.pos.x;
        lastSyncedGridY = ship.pos.y;
      }

      // Culling Lógico por Distância da Câmera (Active Simulation Window: camX - screenWidth - 600 .. camX + screenWidth + 600)
      const camX = resolveCameraX(k);
      const screenWidth = typeof k.width === "function" ? k.width() : 1280;
      const minActiveX = camX - screenWidth - 600;
      const maxActiveX = camX + screenWidth + 600;
      const shipWidth = 320; // Margem segura cobrindo casco e esteira

      const isVisible =
        ship.pos.x + shipWidth >= minActiveX && ship.pos.x - shipWidth <= maxActiveX;

      if (!isVisible) {
        ship.hidden = true;
        return;
      }
      ship.hidden = false;

      // 1. Emissão periódica de ondas acústicas de ruído (ruído submarino)
      noiseTimer += deltaTime;
      if (noiseTimer >= 2.5) {
        noiseTimer = 0;

        const distToPlayer = Math.abs(ship.pos.x - playerController.gameObj.pos.x);
        if (distToPlayer <= 1400) {
          audioSystem.playShipHorn(ship.pos.x, playerController.gameObj.pos.x);

          // Animação de onda acústica via Sprite em pool pre-baked (SKILL.md / Seção 3)
          if (pooledNoiseRings.length > 0) {
            const availableRing = pooledNoiseRings.find((r) => !r.active);
            if (availableRing) {
              availableRing.active = true;
              availableRing.scale = 0.25;
              availableRing.opacity = 0.65;
              availableRing.x = ship.pos.x;
              availableRing.y = ship.pos.y + 20;
              availableRing.sprite.setPosition(availableRing.x, availableRing.y);
              availableRing.sprite.setScale(0.25, 0.25);
              availableRing.sprite.setOpacity(0.65);
              availableRing.sprite.setVisible(true);
            }
          } else {
            const particlePool = getParticlePool();
            if (particlePool) {
              particlePool.spawnCircle({
                pos: { x: ship.pos.x, y: ship.pos.y + 20 },
                radius: 20,
                color: typeof k.rgb === "function" ? k.rgb(255, 80, 50) : { r: 255, g: 80, b: 50 },
                opacity: 0.6,
                growthRate: 120,
                fadeRate: 0.25,
                maxLife: 2.5,
                z: 8,
              });
            } else {
              const noiseRing = k.add([
                k.circle(20),
                k.pos(ship.pos.x, ship.pos.y + 20),
                k.color(255, 80, 50),
                k.opacity(0.6),
                k.anchor("center"),
                k.z(8),
                "noise_ring",
              ]) as ShipGameObject<TColor>;

              let ringRadius = 20;

              noiseRing.onUpdate(() => {
                ringRadius += k.dt() * 120;
                noiseRing.radius = ringRadius;
                if (noiseRing.opacity !== undefined) {
                  noiseRing.opacity -= k.dt() * 0.25;

                  const playerP = playerController.gameObj.pos;
                  const dist = Math.hypot(noiseRing.pos.x - playerP.x, noiseRing.pos.y - playerP.y);
                  if (dist <= ringRadius && noiseRing.opacity > 0.2) {
                    safeShake(k, 1.5);
                    const speed = playerController.getSpeed();
                    const downwardForce = 400 * k.dt();

                    playerController.setSpeed(
                      k.vec2(
                        speed.x + getRandomFloat(-10, 10),
                        k.clamp(speed.y + downwardForce, -300, 300)
                      ) as unknown as Parameters<PlayerController["setSpeed"]>[0]
                    );
                  }

                  if (noiseRing.opacity <= 0) {
                    k.destroy(noiseRing as unknown as TDestroyable);
                  }
                }
              });
            }
          }
        }
      }

      // Atualização dos anéis de ruído acústico no pool de sprites (sem redraw de geometria)
      const totalRings = pooledNoiseRings.length;
      for (let r = 0; r < totalRings; r++) {
        const ring = pooledNoiseRings[r];
        if (!ring.active) continue;

        ring.scale += deltaTime * 3.5;
        ring.opacity -= deltaTime * 0.25;
        ring.sprite.setScale(ring.scale, ring.scale);
        ring.sprite.setOpacity(Math.max(0, ring.opacity));

        const effectiveRadius = ring.scale * 32;
        const playerPos = playerController.gameObj.pos;
        const dist = Math.hypot(ring.x - playerPos.x, ring.y - playerPos.y);

        if (dist <= effectiveRadius && ring.opacity > 0.2) {
          safeShake(k, 1.5);
          const speed = playerController.getSpeed();
          const downwardForce = 400 * deltaTime;
          playerController.setSpeed(
            k.vec2(
              speed.x + getRandomFloat(-10, 10),
              k.clamp(speed.y + downwardForce, -300, 300)
            ) as unknown as Parameters<PlayerController["setSpeed"]>[0]
          );
        }

        if (ring.opacity <= 0) {
          ring.active = false;
          ring.sprite.setVisible(false);
        }
      }

      // 2. Descarte ativo de resíduos industriais pela esteira da popa (Fase 9.2)
      trashEjectTimer += deltaTime;
      const playerPos = playerController.gameObj.pos;
      const distToPlayer = Math.hypot(playerPos.x - ship.pos.x, playerPos.y - ship.pos.y);

      if (trashEjectTimer >= 8.5 && distToPlayer < 1600) {
        trashEjectTimer = 0;

        const ejectX = ship.pos.x - shipData.movementDirection * 130;
        const ejectY = ship.pos.y + 24;
        const trashType = getRandomInteger(0, 2);

        let trashItem: ShipGameObject<TColor>;
        let sinkSpeed = getRandomFloat(28, 42);
        const swaySpeed = getRandomFloat(1.5, 2.5);
        const swayAmp = getRandomFloat(10, 18);
        let trashAgeInSeconds = 0;

        if (trashType === 0) {
          // Tambor de óleo corrosivo / resíduo químico
          const trashComponents: unknown[] = [
            k.rect(18, 24, { radius: 3 }),
            k.pos(ejectX, ejectY),
            k.color(150, 70, 40),
            k.area(),
            k.anchor("center"),
            k.z(14),
            TAGS.TRASH,
            "ship_ejected_trash",
          ];
          if (k.outline) {
            trashComponents.push(k.outline(1.5, k.rgb(40, 20, 15)));
          }
          trashItem = k.add(trashComponents) as ShipGameObject<TColor>;
          trashItem.add([k.rect(18, 6), k.pos(0, 0), k.color(240, 200, 30), k.anchor("center")]);
          sinkSpeed = 36;
        } else if (trashType === 1) {
          // Engradado de madeira industrial
          const trashComponents: unknown[] = [
            k.rect(22, 18, { radius: 2 }),
            k.pos(ejectX, ejectY),
            k.color(120, 85, 55),
            k.area(),
            k.anchor("center"),
            k.z(14),
            TAGS.TRASH,
            "ship_ejected_trash",
          ];
          if (k.outline) {
            trashComponents.push(k.outline(1.5, k.rgb(60, 40, 25)));
          }
          trashItem = k.add(trashComponents) as ShipGameObject<TColor>;
          sinkSpeed = 22;
        } else {
          // Saco plástico de resíduo
          const trashComponents: unknown[] = [
            k.rect(20, 15, { radius: 5 }),
            k.pos(ejectX, ejectY),
            k.color(55, 65, 75),
            k.area(),
            k.anchor("center"),
            k.z(14),
            TAGS.TRASH,
            "ship_ejected_trash",
          ];
          if (k.outline) {
            trashComponents.push(k.outline(1.5, k.rgb(25, 30, 40)));
          }
          trashItem = k.add(trashComponents) as ShipGameObject<TColor>;
          sinkSpeed = 26;
        }

        const startX = ejectX;
        let isTrashDestroyed = false;
        const updateEjectedTrash = (trashDeltaTime: number) => {
          if (isTrashDestroyed) return;
          trashAgeInSeconds += trashDeltaTime;
          trashItem.pos.y += sinkSpeed * trashDeltaTime;
          trashItem.pos.x = startX + Math.sin(trashAgeInSeconds * swaySpeed) * swayAmp;

          // Destrói se afundar até o leito ou ficar muito para trás
          const screenHeight = typeof k.height === "function" ? k.height() : 720;
          if (
            trashItem.pos.y > screenHeight - 40 ||
            trashItem.pos.x < playerController.gameObj.pos.x - 1200
          ) {
            isTrashDestroyed = true;
            k.destroy(trashItem as unknown as TDestroyable);
          }
        };

        if (familyTicker) {
          familyTicker.registerEntity({
            id: `ship_trash_${Date.now()}_${Math.random()}`,
            family: "trash",
            getXPosition: () => trashItem.pos.x,
            width: 25,
            targetObject: trashItem,
            isDestroyed: () => isTrashDestroyed,
            update: updateEjectedTrash,
          });
        } else {
          trashItem.onUpdate(() => {
            updateEjectedTrash(k.dt());
          });
        }
      }
    };

    if (familyTicker) {
      const unregisterShip = familyTicker.registerEntity({
        id: `cargo_ship_${shipData.initialXPosition}`,
        family: "ship",
        getXPosition: () => ship.pos.x,
        width: 320,
        targetObject: ship,
        update: updateCargoShip,
      });
      unregisterShipTasks.push(unregisterShip);
    } else {
      ship.onUpdate(() => {
        updateCargoShip(k.dt());
      });
    }
  });

  const activate = () => {
    isSystemActive = true;
    allShipBodies.forEach((shipBody) => {
      shipBody.hidden = false;
    });
  };

  const deactivate = () => {
    isSystemActive = false;
    allShipBodies.forEach((shipBody) => {
      shipBody.hidden = true;
      if (shipBody.velocity) {
        shipBody.velocity.x = 0;
        shipBody.velocity.y = 0;
      }
    });
  };

  const biomeMgr = getBiomeLifecycleManager();
  if (biomeMgr) {
    biomeMgr.registerModule({
      id: "cargo_ships",
      name: "Navios Cargueiros & Ruído (Costa Urbana)",
      minX: 11200,
      maxX: 19600,
      activate,
      deactivate,
      isActive: () => isSystemActive,
    });
  }

  const destroy = () => {
    deactivate();
    for (let i = 0; i < unregisterShipTasks.length; i++) {
      unregisterShipTasks[i]();
    }
    unregisterShipTasks.length = 0;
    if (spatialGrid) {
      for (let i = 0; i < registeredGridColliderIds.length; i++) {
        spatialGrid.remove(registeredGridColliderIds[i]);
      }
    }
    registeredGridColliderIds.length = 0;
    for (let i = 0; i < nativeShipAdapters.length; i++) {
      nativeShipAdapters[i].destroy();
    }
    nativeShipAdapters.length = 0;
    for (let r = 0; r < pooledNoiseRings.length; r++) {
      pooledNoiseRings[r].active = false;
      pooledNoiseRings[r].sprite.destroy();
    }
    pooledNoiseRings.length = 0;
    if (
      bakedCargoShipTexture &&
      typeof (bakedCargoShipTexture as { destroy?: (b?: boolean) => void }).destroy === "function"
    ) {
      (bakedCargoShipTexture as { destroy: (b?: boolean) => void }).destroy(true);
      bakedCargoShipTexture = null;
    }
    if (
      bakedNoiseRingTexture &&
      typeof (bakedNoiseRingTexture as { destroy?: (b?: boolean) => void }).destroy === "function"
    ) {
      (bakedNoiseRingTexture as { destroy: (b?: boolean) => void }).destroy(true);
      bakedNoiseRingTexture = null;
    }
  };

  return {
    activate,
    deactivate,
    isActive: () => isSystemActive,
    destroy,
  };
}
