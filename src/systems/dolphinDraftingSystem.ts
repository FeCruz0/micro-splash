import { GAME_CONFIG } from "../config";
import { audioSystem } from "./audioSystem";
import type { PlayerController } from "../entities/player";
import { getParticlePool } from "./particlePool";
import { getBiomeLifecycleManager } from "./biomeLifecycleManager";
import { getRandomFloat } from "../utils/random";
import { getSpatialCullingManager, type CullableTargetObject } from "./spatialCullingSystem";
import { getEntityFamilyTicker } from "./entityFamilyTicker";
import {
  resolveInitializedRenderEngine,
  type IGraphicsNode,
  type IRenderEngine,
} from "../engine/contracts/INTERFACE_CONTRACTS";
import { resolveWorldRenderContainer } from "../engine/adapters/RenderEngineAdapter";
import {
  createNativeCircleNode,
  createNativeContainerNode,
  createNativePolygonNode,
  createNativeRectNode,
  NativeVisualObjectAdapter,
  registerNativeSceneUpdate,
} from "../engine/adapters/NativeRenderNodeFactory";

export interface DolphinVector2D {
  x: number;
  y: number;
  dist?: (other: DolphinVector2D) => number;
}

export interface DolphinGameObject {
  pos: DolphinVector2D;
  scale: { x: number; y: number } | number | unknown;
  angle?: number;
  opacity?: number;
  hidden?: boolean;
  add: (components: unknown[]) => DolphinGameObject;
  onUpdate?: (cb: () => void) => void;
  destroy?: () => void;
}

export interface DolphinEngineContext<
  TDestroyable = unknown,
  TColor = unknown,
  TVec extends { x: number; y: number } = DolphinVector2D,
> {
  add: (components: unknown[]) => unknown;
  destroy: (obj: TDestroyable) => void;
  dt: () => number;
  time: () => number;
  onUpdate: (cb: () => void) => void;
  rect: (w: number, h: number, opt?: { radius?: number }) => unknown;
  circle: (r: number) => unknown;
  polygon: (pts: TVec[]) => unknown;
  pos: (x: number, y: number) => unknown;
  color: (r: number | TColor, g?: number, b?: number) => unknown;
  scale: (s: TVec | number) => unknown;
  anchor: (a: "center") => unknown;
  opacity: (o: number) => unknown;
  z: (v: number) => unknown;
  rgb?: (r: number, g: number, b: number) => TColor;
  vec2: (x: number, y: number) => TVec;
  onSceneLeave?: (callback: () => void) => unknown;
}

/**
 * Sistema de Cardumes Residentes de Golfinhos-Rotadores (*Stenella longirostris*) e Vácuo Hidrodinâmico (Drafting).
 *
 * Reproduz o comportamento biológico cooperativo dos cetáceos pelágicos (Fases 9.3 e 15):
 * 1. Distribui três pods familiares permanentes ao longo da Travessia Pelágica (5.400m a 11.200m).
 * 2. Cada cardume navega em patrulha cíclica, executando saltos em arco fora d'água e mergulhos em curva (U-turn).
 * 3. Dinâmica de Vácuo Hidrodinâmico (*Drafting*): ao nadar emparelhado com o cardume (raio < 120px),
 *    a esteira de vórtices gerada pelos golfinhos concede bônus de velocidade (+18%) e reduz o esforço metabólico da jubarte.
 *
 * @param k - Instância do contexto agnóstico do motor.
 * @param playerController - Controlador físico da baleia do jogador.
 */
const dolphinTextureCache = new WeakMap<IRenderEngine, unknown>();

/**
 * Desenha o Golfinho-Rotador 16-bits facetado em coordenadas positivas [0..42, 0..22]:
 * - Rostro alongado, dorso curvo sombreado, nadadeira dorsal falcada,
 *   nadadeira peitoral, pedúnculo estreito, cauda bifurcada e ventre claro.
 */
export function drawDolphin16BitMesh(gfx: IGraphicsNode): void {
  // Corpo fusiforme principal + rostro alongado + pedúnculo caudal
  gfx.drawPolygon(
    [
      { x: 7, y: 10 },
      { x: 16, y: 7 },
      { x: 27, y: 7 },
      { x: 34, y: 10 },
      { x: 40, y: 11 },
      { x: 40, y: 13 },
      { x: 33, y: 13 },
      { x: 27, y: 15 },
      { x: 15, y: 15 },
      { x: 7, y: 13 },
    ],
    { fill: { color: 0x446c94, alpha: 1 } }
  );

  // Realce dorsal hidrodinâmico
  gfx.drawPolygon(
    [
      { x: 13, y: 8 },
      { x: 28, y: 7 },
      { x: 32, y: 9 },
      { x: 14, y: 10 },
    ],
    { fill: { color: 0x5e8ec0, alpha: 0.9 } }
  );

  // Ventre claro contrastante
  gfx.drawPolygon(
    [
      { x: 12, y: 13 },
      { x: 29, y: 12 },
      { x: 32, y: 14 },
      { x: 25, y: 16 },
      { x: 14, y: 15 },
    ],
    { fill: { color: 0xe1eef8, alpha: 1 } }
  );

  // Nadadeira dorsal falcada
  gfx.drawPolygon(
    [
      { x: 17, y: 8 },
      { x: 22, y: 2 },
      { x: 25, y: 2 },
      { x: 23, y: 8 },
    ],
    { fill: { color: 0x34587c, alpha: 1 } }
  );

  // Nadadeira peitoral
  gfx.drawPolygon(
    [
      { x: 22, y: 13 },
      { x: 26, y: 14 },
      { x: 21, y: 19 },
      { x: 19, y: 16 },
    ],
    { fill: { color: 0x34587c, alpha: 1 } }
  );

  // Nadadeira caudal bifurcada (flukes)
  gfx.drawPolygon(
    [
      { x: 8, y: 11 },
      { x: 3, y: 6 },
      { x: 6, y: 11 },
      { x: 2, y: 17 },
      { x: 8, y: 13 },
    ],
    { fill: { color: 0x34587c, alpha: 1 } }
  );
}

function getOrBakeDolphinTexture(engine: IRenderEngine): unknown | null {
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
  const existing = dolphinTextureCache.get(engine) as { destroyed?: boolean } | undefined;
  if (existing && !existing.destroyed) return existing;

  try {
    const tempGfx = eng.createGraphics("dolphin_16bit_bake");
    drawDolphin16BitMesh(tempGfx);
    const tex = eng.generateTexture(tempGfx, { resolution: 0.5, scaleMode: "nearest" });
    if (typeof tempGfx.destroy === "function") tempGfx.destroy();
    if (tex) {
      dolphinTextureCache.set(engine, tex);
      return tex;
    }
  } catch {
    return null;
  }
  return null;
}

export function setupDolphinDraftingSystem<
  TDestroyable = unknown,
  TColor = unknown,
  TVec extends { x: number; y: number } = DolphinVector2D,
>(
  k: IRenderEngine | DolphinEngineContext<TDestroyable, TColor, TVec>,
  playerController: PlayerController
) {
  const resolvedNativeRenderEngine = resolveInitializedRenderEngine(k);
  const nativeWorldContainer = resolvedNativeRenderEngine
    ? resolveWorldRenderContainer(resolvedNativeRenderEngine)
    : null;
  const legacyContext = k as DolphinEngineContext<TDestroyable, TColor, TVec>;
  const cleanupHandles: Array<() => void> = [];

  const getDeltaTime = (): number => {
    if (typeof legacyContext.dt === "function") {
      return legacyContext.dt();
    }
    return resolvedNativeRenderEngine
      ? resolvedNativeRenderEngine.getTicker().getDeltaTime()
      : 0.016;
  };

  const createVector = (x: number, y: number): TVec => {
    if (typeof legacyContext.vec2 === "function") {
      return legacyContext.vec2(x, y);
    }
    return { x, y } as TVec;
  };

  const resolveRgbColor = (red: number, green: number, blue: number): unknown => {
    return typeof legacyContext.rgb === "function"
      ? legacyContext.rgb(red, green, blue)
      : { r: red, g: green, b: blue };
  };

  let isSystemActive = true;
  const allDolphinBodies: DolphinGameObject[] = [];

  const POD_ROUTES = [
    {
      name: "Cardume dos Recifes",
      minX: 5400,
      maxX: 6500,
      initialX: 5650,
      initialDir: 1,
      baseSpeed: 130,
      depth: 85,
    },
    {
      name: "Cardume do Alto Mar",
      minX: 7600,
      maxX: 8800,
      initialX: 7850,
      initialDir: 1,
      baseSpeed: 135,
      depth: 90,
    },
    {
      name: "Cardume das Fossas Pelágicas",
      minX: 10000,
      maxX: 11200,
      initialX: 10250,
      initialDir: 1,
      baseSpeed: 140,
      depth: 95,
    },
  ];

  const podDraftingStatus = [false, false, false];

  const bakedDolphinTexture =
    resolvedNativeRenderEngine && nativeWorldContainer
      ? getOrBakeDolphinTexture(resolvedNativeRenderEngine)
      : null;

  POD_ROUTES.forEach((route, podIndex) => {
    const dolphins: Array<{
      obj: DolphinGameObject;
      tail: DolphinGameObject;
      offset: { x: number; y: number };
      index: number;
    }> = [];
    const offsets = [
      { x: 0, y: 0 },
      { x: -36, y: -14 },
      { x: -44, y: 15 },
      { x: -76, y: 3 },
    ];

    offsets.forEach((off, i) => {
      let dolphin: DolphinGameObject;
      let tail: DolphinGameObject;

      if (resolvedNativeRenderEngine && nativeWorldContainer) {
        if (bakedDolphinTexture) {
          const spriteNode = resolvedNativeRenderEngine.createSprite(
            bakedDolphinTexture,
            "dolphin_16bit_sprite"
          );
          spriteNode.setAnchor(0.5, 0.5);
          const dolphinAdapter = new NativeVisualObjectAdapter({
            renderNode: spriteNode,
            resolvedNativeRenderEngine,
            options: {
              identifier: "dolphin_16bit_sprite",
              positionX: route.initialX + off.x,
              positionY: GAME_CONFIG.SEA_LEVEL + route.depth + off.y,
              scaleX: route.initialDir,
              scaleY: 1,
              zIndex: 11,
              tags: ["dolphin"],
            },
            width: 42,
            height: 22,
            isSpriteNode: true,
            updateRegistrar: (callback) =>
              registerNativeSceneUpdate(k, resolvedNativeRenderEngine, callback),
          });
          nativeWorldContainer.addChild(spriteNode);
          dolphin = dolphinAdapter as unknown as DolphinGameObject;
          tail = { angle: 0 } as unknown as DolphinGameObject;
        } else {
          const dolphinContainer = createNativeContainerNode(
            k,
            resolvedNativeRenderEngine,
            nativeWorldContainer,
            {
              identifier: "dolphin_body_container",
              positionX: route.initialX + off.x,
              positionY: GAME_CONFIG.SEA_LEVEL + route.depth + off.y,
              scaleX: route.initialDir,
              scaleY: 1,
              zIndex: 11,
              tags: ["dolphin"],
            }
          );

          createNativeRectNode(k, resolvedNativeRenderEngine, dolphinContainer.renderNode, {
            identifier: "dolphin_fusiform_body",
            width: 28,
            height: 9,
            cornerRadius: 4,
            fillColor: [68, 108, 148],
            anchor: "center",
          });
          createNativeRectNode(k, resolvedNativeRenderEngine, dolphinContainer.renderNode, {
            identifier: "dolphin_belly",
            width: 20,
            height: 3.2,
            cornerRadius: 1.5,
            positionX: -1,
            positionY: 2.5,
            fillColor: [225, 238, 248],
            anchor: "center",
          });
          createNativeRectNode(k, resolvedNativeRenderEngine, dolphinContainer.renderNode, {
            identifier: "dolphin_rostrum",
            width: 5.5,
            height: 2.5,
            cornerRadius: 1,
            positionX: 15.5,
            positionY: 0.8,
            fillColor: [68, 108, 148],
            anchor: "center",
          });
          createNativePolygonNode(k, resolvedNativeRenderEngine, dolphinContainer.renderNode, {
            identifier: "dolphin_dorsal_fin",
            points: [
              { x: 0, y: 0 },
              { x: -5, y: -6 },
              { x: -9, y: 0 },
            ],
            positionX: 1,
            positionY: -4.5,
            fillColor: [52, 88, 124],
          });
          createNativePolygonNode(k, resolvedNativeRenderEngine, dolphinContainer.renderNode, {
            identifier: "dolphin_pectoral_fin",
            points: [
              { x: 0, y: 0 },
              { x: -4, y: 5 },
              { x: -7, y: 1.5 },
            ],
            positionX: 5,
            positionY: 3,
            fillColor: [52, 88, 124],
          });
          const tailNode = createNativePolygonNode(
            k,
            resolvedNativeRenderEngine,
            dolphinContainer.renderNode,
            {
              identifier: "dolphin_tail_flukes",
              points: [
                { x: 0, y: 0 },
                { x: -5, y: -5 },
                { x: -5, y: 5 },
              ],
              positionX: -14,
              positionY: 0,
              fillColor: [52, 88, 124],
            }
          );

          dolphin = dolphinContainer as unknown as DolphinGameObject;
          tail = tailNode as unknown as DolphinGameObject;
        }
      } else {
        // Corpo fusiforme do golfinho (proporção biológica 28x9px em relação à jubarte de 108px)
        dolphin = legacyContext.add([
          legacyContext.rect(28, 9, { radius: 4 }),
          legacyContext.pos(route.initialX + off.x, GAME_CONFIG.SEA_LEVEL + route.depth + off.y),
          legacyContext.color(68, 108, 148),
          legacyContext.anchor("center"),
          legacyContext.scale(createVector(route.initialDir, 1)),
          legacyContext.z(11),
          "dolphin",
        ]) as DolphinGameObject;

        // Ventre claro
        dolphin.add([
          legacyContext.rect(20, 3.2, { radius: 1.5 }),
          legacyContext.pos(-1, 2.5),
          legacyContext.color(225, 238, 248),
          legacyContext.anchor("center"),
        ]);

        // Bico / Rostro
        dolphin.add([
          legacyContext.rect(5.5, 2.5, { radius: 1 }),
          legacyContext.pos(15.5, 0.8),
          legacyContext.color(68, 108, 148),
          legacyContext.anchor("center"),
        ]);

        // Nadadeira dorsal curvada falcada
        dolphin.add([
          legacyContext.polygon([createVector(0, 0), createVector(-5, -6), createVector(-9, 0)]),
          legacyContext.pos(1, -4.5),
          legacyContext.color(52, 88, 124),
        ]);

        // Nadadeira peitoral
        dolphin.add([
          legacyContext.polygon([createVector(0, 0), createVector(-4, 5), createVector(-7, 1.5)]),
          legacyContext.pos(5, 3),
          legacyContext.color(52, 88, 124),
        ]);

        // Cauda / Flukes
        tail = dolphin.add([
          legacyContext.polygon([createVector(0, 0), createVector(-5, -5), createVector(-5, 5)]),
          legacyContext.pos(-14, 0),
          legacyContext.color(52, 88, 124),
        ]);
      }

      allDolphinBodies.push(dolphin);
      const cullingManager = getSpatialCullingManager();
      cullingManager?.registerEntity(dolphin as unknown as CullableTargetObject, () => podX);

      dolphins.push({ obj: dolphin, tail, offset: off, index: i });
    });

    let podX = route.initialX;
    let dir = route.initialDir;
    let turnState: "cruise" | "turn" = "cruise";
    let turnTimer = 0;
    let turnFromDir = route.initialDir;
    let targetDir = -route.initialDir;
    const turnDuration = 2.0;
    const turnRadius = 50;

    // Salto no ponto médio do percurso
    const midpoint = (route.minX + route.maxX) / 2;
    let leapTriggeredThisLeg = false;
    let isLeaping = false;
    let leapTime = 0;
    const leapDuration = 1.35;
    let clickSoundTimer = 0;
    let podElapsedTime = 0;

    const updateDolphinPod = (dt: number) => {
      if (!isSystemActive) return;
      podElapsedTime += dt;

      const player = playerController.gameObj;
      const playerX = player ? player.pos.x : 0;
      const isPodVisible = Math.abs(podX - playerX) < 1400;

      if (!isPodVisible) {
        if (turnState === "cruise") {
          podX += dir * route.baseSpeed * dt;
          if (dir === 1 && podX >= route.maxX) {
            podX = route.maxX;
            dir = -1;
          } else if (dir === -1 && podX <= route.minX) {
            podX = route.minX;
            dir = 1;
          }
        }
        dolphins.forEach((d) => {
          if (!d.obj.hidden) d.obj.hidden = true;
        });
        return;
      }
      dolphins.forEach((d) => {
        if (d.obj.hidden) d.obj.hidden = false;
      });

      // 1. Simulação do Loop Pré-Programado
      if (turnState === "cruise") {
        podX += dir * route.baseSpeed * dt;

        // Gatilho de salto acrobático exatamente no ponto médio da rota (longe das viradas)
        if (!isLeaping && !leapTriggeredThisLeg) {
          const reachedMidpoint = dir === 1 ? podX >= midpoint : podX <= midpoint;
          if (reachedMidpoint) {
            isLeaping = true;
            leapTime = 0;
            leapTriggeredThisLeg = true;
          }
        }

        // Checagem determinística das bordas da rota de ida e volta
        if (dir === 1 && podX >= route.maxX) {
          podX = route.maxX;
          turnState = "turn";
          turnTimer = 0;
          turnFromDir = 1;
          targetDir = -1;
          isLeaping = false;
        } else if (dir === -1 && podX <= route.minX) {
          podX = route.minX;
          turnState = "turn";
          turnTimer = 0;
          turnFromDir = -1;
          targetDir = 1;
          isLeaping = false;
        }
      } else {
        // Manobra de Virada em U Suave
        turnTimer += dt;
        const p = Math.min(1.0, turnTimer / turnDuration);

        // Deslocamento determinístico durante a curva (arco para o interior do setor)
        const turnProgressOffset = turnRadius * ((1 - Math.cos(p * Math.PI)) / 2);
        if (turnFromDir === 1) {
          podX = route.maxX - turnProgressOffset;
        } else {
          podX = route.minX + turnProgressOffset;
        }

        if (p >= 1.0) {
          turnState = "cruise";
          dir = targetDir;
          turnTimer = 0;
          leapTriggeredThisLeg = false;
          podX = turnFromDir === 1 ? route.maxX - turnRadius : route.minX + turnRadius;
        }
      }

      // 2. Interpolação Matemática da Formação e Perspectiva
      const p = turnState === "turn" ? Math.min(1.0, turnTimer / turnDuration) : 0;
      const turnYOffset = turnState === "turn" ? Math.sin(p * Math.PI) * 45 : 0;

      // Fator de formação contínuo: interpola de turnFromDir a targetDir via cosseno
      const formationFactor = turnState === "turn" ? turnFromDir * Math.cos(p * Math.PI) : dir;

      // Escala horizontal em perspectiva 3D
      const currentFacing = turnState === "turn" ? (p < 0.5 ? turnFromDir : targetDir) : dir;
      const scaleSquash =
        turnState === "turn" ? Math.max(0.18, Math.abs(Math.cos(p * Math.PI))) : 1.0;
      const effectiveScaleX = currentFacing * scaleSquash;

      // Inclinação suave do corpo na curva
      const turnPitchAngle =
        turnState === "turn" ? currentFacing * Math.sin(p * Math.PI * 2) * 16 : 0;

      let leapYOffset = 0;
      let leapPitch = 0;

      if (isLeaping) {
        leapTime += dt;
        const leapProgress = leapTime / leapDuration;

        if (leapProgress <= 1.0) {
          leapYOffset = -Math.sin(leapProgress * Math.PI) * 110;
          leapPitch = leapProgress < 0.5 ? -24 : 26;

          // Respingo na água visível se o jogador estiver por perto
          if (player && Math.abs(podX - player.pos.x) < 800) {
            if (leapProgress < 0.12 || leapProgress > 0.88) {
              if (getRandomFloat(0, 1) < 0.3) {
                const splashPos = createVector(
                  podX + getRandomFloat(-20, 20),
                  GAME_CONFIG.SEA_LEVEL + 3
                );
                const pool = getParticlePool();
                if (pool) {
                  pool.spawnCircle({
                    pos: splashPos,
                    radius: 1.8,
                    color: resolveRgbColor(210, 240, 255),
                    opacity: 0.85,
                    z: 14,
                    vel: createVector(0, -25),
                    fadeRate: 3.5,
                    maxLife: 0.3,
                  });
                } else if (resolvedNativeRenderEngine && nativeWorldContainer) {
                  const splash = createNativeCircleNode(
                    k,
                    resolvedNativeRenderEngine,
                    nativeWorldContainer,
                    {
                      identifier: "dolphin_splash_drop",
                      radius: 1.8,
                      positionX: splashPos.x,
                      positionY: splashPos.y,
                      fillColor: [210, 240, 255],
                      opacity: 0.85,
                      zIndex: 14,
                    }
                  );
                  splash.onUpdate((stepDelta) => {
                    splash.pos.y -= stepDelta * 25;
                    splash.opacity -= stepDelta * 3.5;
                    if (splash.opacity <= 0) splash.destroy();
                  });
                } else {
                  const splash = legacyContext.add([
                    legacyContext.circle(1.8),
                    legacyContext.pos(splashPos.x, splashPos.y),
                    legacyContext.color(210, 240, 255),
                    legacyContext.opacity(0.85),
                    legacyContext.z(14),
                  ]) as DolphinGameObject;
                  splash.onUpdate = (cb: () => void) => {
                    cb();
                  };
                  legacyContext.onUpdate(() => {
                    if (splash.opacity !== undefined) {
                      splash.pos.y -= dt * 25;
                      splash.opacity -= dt * 3.5;
                      if (splash.opacity <= 0)
                        legacyContext.destroy(splash as unknown as TDestroyable);
                    }
                  });
                }
              }
            }
          }
        } else {
          isLeaping = false;
          leapTime = 0;
        }
      }

      // 3. Atualização Contínua de Posição de Cada Golfinho
      const time = typeof legacyContext.time === "function" ? legacyContext.time() : podElapsedTime;

      dolphins.forEach((d, i) => {
        const swimWave = Math.sin(time * 6 + i * 1.2) * 7;
        const targetY =
          GAME_CONFIG.SEA_LEVEL + route.depth + d.offset.y + swimWave + leapYOffset + turnYOffset;

        d.obj.pos.x = podX + d.offset.x * formationFactor;
        d.obj.pos.y = targetY;
        if (typeof d.obj.scale === "object" && d.obj.scale !== null && "x" in d.obj.scale) {
          (d.obj.scale as { x: number; y: number }).x = effectiveScaleX;
        }
        d.tail.angle = Math.sin(time * 8 + i * 1.2) * 16;

        if (isLeaping) {
          d.obj.angle = -dir * leapPitch;
        } else if (turnState === "turn") {
          d.obj.angle = turnPitchAngle;
        } else {
          d.obj.angle = -dir * (Math.cos(time * 6 + i * 1.2) * 7);
        }
      });

      // 4. Detecção de Vácuo Hidrodinâmico (Drafting) Bidirecional
      if (!player) return;

      const leadDolphin = dolphins[0].obj;
      const dx = player.pos.x - leadDolphin.pos.x;
      const dy = player.pos.y - leadDolphin.pos.y;
      const distToPod =
        typeof player.pos.dist === "function"
          ? player.pos.dist(leadDolphin.pos)
          : Math.hypot(dx, dy);

      const isAlignedWithPod =
        dir === 1
          ? player.pos.x <= leadDolphin.pos.x + 85 && player.pos.x >= leadDolphin.pos.x - 180
          : player.pos.x >= leadDolphin.pos.x - 85 && player.pos.x <= leadDolphin.pos.x + 180;

      const isEligibleForDrafting = distToPod < 165 && isAlignedWithPod && turnState === "cruise";

      podDraftingStatus[podIndex] = isEligibleForDrafting;

      if (isEligibleForDrafting) {
        playerController.setDrafting(true);

        clickSoundTimer += dt;
        if (clickSoundTimer >= 3.2) {
          clickSoundTimer = 0;
          audioSystem.playDolphinClicks(podX, player.pos.x);
        }
      } else {
        if (!podDraftingStatus[0] && !podDraftingStatus[1] && !podDraftingStatus[2]) {
          playerController.setDrafting(false);
        }
      }
    };

    const familyTicker = getEntityFamilyTicker();
    if (familyTicker) {
      familyTicker.registerEntity({
        id: `dolphin_pod_${route.name.replace(/\s+/g, "_")}_${route.initialX}`,
        family: "dolphin",
        getXPosition: () => podX,
        width: (route.maxX - route.minX) / 2,
        update: updateDolphinPod,
      });
    } else if (resolvedNativeRenderEngine) {
      cleanupHandles.push(
        registerNativeSceneUpdate(k, resolvedNativeRenderEngine, updateDolphinPod)
      );
    } else {
      legacyContext.onUpdate(() => {
        updateDolphinPod(getDeltaTime());
      });
    }
  });

  const activate = () => {
    isSystemActive = true;
    allDolphinBodies.forEach((d) => {
      d.hidden = false;
    });
  };

  const deactivate = () => {
    isSystemActive = false;
    playerController.setDrafting(false);
    allDolphinBodies.forEach((d) => {
      d.hidden = true;
    });
  };

  const destroy = () => {
    for (let index = 0; index < cleanupHandles.length; index++) {
      cleanupHandles[index]();
    }
    cleanupHandles.length = 0;
    for (let index = 0; index < allDolphinBodies.length; index++) {
      allDolphinBodies[index].destroy?.();
    }
  };

  if (resolvedNativeRenderEngine && typeof legacyContext.onSceneLeave === "function") {
    legacyContext.onSceneLeave(destroy);
  }

  const biomeMgr = getBiomeLifecycleManager();
  if (biomeMgr) {
    biomeMgr.registerModule({
      id: "dolphin_pods",
      name: "Cardumes de Golfinhos (Travessia Pelágica)",
      minX: 4800,
      maxX: 11800,
      activate,
      deactivate,
      isActive: () => isSystemActive,
    });
  }

  return {
    activate,
    deactivate,
    destroy,
    isActive: () => isSystemActive,
  };
}
