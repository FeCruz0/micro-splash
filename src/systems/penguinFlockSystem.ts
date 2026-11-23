import { GAME_CONFIG } from "../config";
import { audioSystem } from "./audioSystem";
import { getParticlePool } from "./particlePool";
import { getBiomeLifecycleManager } from "./biomeLifecycleManager";
import { getActivePlayerObject } from "../entities/player";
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

export interface PenguinVector2D {
  x: number;
  y: number;
}

export interface PenguinGameObject {
  pos: PenguinVector2D;
  scale: { x: number; y: number } | number | unknown;
  angle?: number;
  opacity?: number;
  hidden?: boolean;
  add: (components: unknown[]) => PenguinGameObject;
  onUpdate?: (cb: () => void) => void;
  destroy?: () => void;
}

export interface PenguinEngineContext<
  TDestroyable = unknown,
  TColor = unknown,
  TVec extends { x: number; y: number } = PenguinVector2D,
> {
  add: (components: unknown[]) => unknown;
  destroy: (obj: TDestroyable) => void;
  dt: () => number;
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
 * Sistema de Colônias Residentes de Pinguins-de-Magalhães (*Spheniscus magellanicus*) em Loop Contínuo.
 *
 * Modela o ecossistema polar antártico (0m a 5.000m) através de bandos autônomos (Fase 9.5):
 * 1. Quatro colônias familiares distribuídas ao longo das fendas glaciais antárticas.
 * 2. Comportamento de Porpoising: os pinguins alternam nado veloz subaquático com saltos rasantes
 *    fora da lâmina d'água para respirar e reduzir o arrasto hidrodinâmico em alta velocidade.
 * 3. Inteligência de Bando (Flocking/Boid): os indivíduos mantêm espaçamento elástico,
 *    curvas em U sincronizadas e emissão de micro-bolhas de mergulho.
 *
 * @param k - Instância do contexto agnóstico do motor.
 */
const penguinTextureCache = new WeakMap<IRenderEngine, unknown>();

/**
 * Desenha o Pinguim-de-Magalhães 16-bits facetado em coordenadas positivas [0..24, 0..16]:
 * - Corpo fusiforme, cabeça e bico âmbar, faixa facial branca, dorso escuro com realce,
 *   ventre branco contrastante, nadadeira lateral e cauda/patas traseiras.
 */
export function drawPenguin16BitMesh(gfx: IGraphicsNode): void {
  // Corpo fusiforme escuro (dorso + cabeça)
  gfx.drawPolygon(
    [
      { x: 3, y: 8 },
      { x: 6, y: 4 },
      { x: 15, y: 3 },
      { x: 20, y: 5 },
      { x: 21, y: 9 },
      { x: 15, y: 12 },
      { x: 6, y: 11 },
    ],
    { fill: { color: 0x0c0e12, alpha: 1 } }
  );
  // Realce dorsal sutil
  gfx.drawRect(7, 4, 10, 2, { fill: { color: 0x262c38, alpha: 0.9 } });

  // Ventre branco brilhante e faixa facial de Magalhães
  gfx.drawPolygon(
    [
      { x: 6, y: 9 },
      { x: 16, y: 8 },
      { x: 19, y: 10 },
      { x: 14, y: 12 },
      { x: 7, y: 11 },
    ],
    { fill: { color: 0xffffff, alpha: 1 } }
  );
  gfx.drawRect(15, 5, 4, 2, { fill: { color: 0xf5faff, alpha: 1 } });
  gfx.drawRect(14, 7, 2, 3, { fill: { color: 0xf5faff, alpha: 1 } });

  // Bico âmbar afilado
  gfx.drawPolygon(
    [
      { x: 20, y: 6 },
      { x: 24, y: 7 },
      { x: 20, y: 9 },
    ],
    { fill: { color: 0xe6a528, alpha: 1 } }
  );

  // Nadadeira lateral hidrodinâmica
  gfx.drawPolygon(
    [
      { x: 10, y: 7 },
      { x: 15, y: 8 },
      { x: 11, y: 13 },
      { x: 8, y: 10 },
    ],
    { fill: { color: 0x1a202c, alpha: 1 } }
  );

  // Patas/cauda traseira
  gfx.drawRect(1, 8, 3, 2, { fill: { color: 0xd7782d, alpha: 1 } });
}

function getOrBakePenguinTexture(engine: IRenderEngine): unknown | null {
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
  const existing = penguinTextureCache.get(engine) as { destroyed?: boolean } | undefined;
  if (existing && !existing.destroyed) return existing;

  try {
    const tempGfx = eng.createGraphics("penguin_16bit_bake");
    drawPenguin16BitMesh(tempGfx);
    const tex = eng.generateTexture(tempGfx, { resolution: 0.5, scaleMode: "nearest" });
    if (typeof tempGfx.destroy === "function") tempGfx.destroy();
    if (tex) {
      penguinTextureCache.set(engine, tex);
      return tex;
    }
  } catch {
    return null;
  }
  return null;
}

export function setupPenguinFlockSystem<
  TDestroyable = unknown,
  TColor = unknown,
  TVec extends { x: number; y: number } = PenguinVector2D,
>(k: IRenderEngine | PenguinEngineContext<TDestroyable, TColor, TVec>) {
  const resolvedNativeRenderEngine = resolveInitializedRenderEngine(k);
  const nativeWorldContainer = resolvedNativeRenderEngine
    ? resolveWorldRenderContainer(resolvedNativeRenderEngine)
    : null;
  const legacyContext = k as PenguinEngineContext<TDestroyable, TColor, TVec>;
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
  const allPenguinBodies: PenguinGameObject[] = [];

  const COLONIES = [
    {
      name: "Colônia da Largada",
      minX: 180,
      maxX: 720,
      initialX: 240,
      initialDir: 1,
      speed: 140,
      count: 4,
      depth: 42,
    },
    {
      name: "Colônia das Fendas Médias",
      minX: 1350,
      maxX: 2050,
      initialX: 1500,
      initialDir: 1,
      speed: 145,
      count: 4,
      depth: 44,
    },
    {
      name: "Colônia das Geleiras",
      minX: 2900,
      maxX: 3700,
      initialX: 3100,
      initialDir: 1,
      speed: 150,
      count: 4,
      depth: 42,
    },
    {
      name: "Colônia da Borda Polar",
      minX: 4400,
      maxX: 5250,
      initialX: 4600,
      initialDir: 1,
      speed: 155,
      count: 5,
      depth: 46,
    },
  ];

  const bakedPenguinTexture =
    resolvedNativeRenderEngine && nativeWorldContainer
      ? getOrBakePenguinTexture(resolvedNativeRenderEngine)
      : null;

  COLONIES.forEach((colony) => {
    const penguins: Array<{
      obj: PenguinGameObject;
      wing: PenguinGameObject;
      baseOffsetX: number;
      baseOffsetY: number;
      swimPhase: number;
      isLeaping: boolean;
      leapProgress: number;
      leapDelay: number;
    }> = [];

    for (let i = 0; i < colony.count; i++) {
      const pOffsetX = -i * 18 - getRandomFloat(0, 5);
      const pOffsetY = (i % 2 === 0 ? -6 : 6) + getRandomFloat(-2, 2);

      let pBody: PenguinGameObject;
      let wing: PenguinGameObject;

      if (resolvedNativeRenderEngine && nativeWorldContainer) {
        if (bakedPenguinTexture) {
          const spriteNode = resolvedNativeRenderEngine.createSprite(
            bakedPenguinTexture,
            "penguin_16bit_sprite"
          );
          spriteNode.setAnchor(0.5, 0.5);
          const penguinAdapter = new NativeVisualObjectAdapter({
            renderNode: spriteNode,
            resolvedNativeRenderEngine,
            options: {
              identifier: "penguin_16bit_sprite",
              positionX: colony.initialX + pOffsetX,
              positionY: GAME_CONFIG.SEA_LEVEL + colony.depth + pOffsetY,
              scaleX: colony.initialDir,
              scaleY: 1,
              zIndex: 13,
              tags: ["penguin"],
            },
            width: 24,
            height: 16,
            isSpriteNode: true,
            updateRegistrar: (callback) =>
              registerNativeSceneUpdate(k, resolvedNativeRenderEngine, callback),
          });
          nativeWorldContainer.addChild(spriteNode);
          pBody = penguinAdapter as unknown as PenguinGameObject;
          wing = { angle: 0 } as unknown as PenguinGameObject;
        } else {
          const penguinContainer = createNativeContainerNode(
            k,
            resolvedNativeRenderEngine,
            nativeWorldContainer,
            {
              identifier: "penguin_body_container",
              positionX: colony.initialX + pOffsetX,
              positionY: GAME_CONFIG.SEA_LEVEL + colony.depth + pOffsetY,
              scaleX: colony.initialDir,
              scaleY: 1,
              zIndex: 13,
              tags: ["penguin"],
            }
          );

          createNativeRectNode(k, resolvedNativeRenderEngine, penguinContainer.renderNode, {
            identifier: "penguin_torso",
            width: 14,
            height: 5,
            cornerRadius: 2,
            fillColor: [12, 14, 18],
            anchor: "center",
          });
          createNativeRectNode(k, resolvedNativeRenderEngine, penguinContainer.renderNode, {
            identifier: "penguin_belly",
            width: 10,
            height: 2.5,
            cornerRadius: 1,
            positionX: -0.5,
            positionY: 1,
            fillColor: [255, 255, 255],
            anchor: "center",
          });
          createNativeCircleNode(k, resolvedNativeRenderEngine, penguinContainer.renderNode, {
            identifier: "penguin_face_stripe",
            radius: 1.2,
            positionX: 3.5,
            positionY: -1.2,
            fillColor: [245, 250, 255],
          });
          createNativeRectNode(k, resolvedNativeRenderEngine, penguinContainer.renderNode, {
            identifier: "penguin_beak",
            width: 3,
            height: 1.5,
            cornerRadius: 0.8,
            positionX: 7.5,
            positionY: 0,
            fillColor: [230, 165, 40],
            anchor: "center",
          });
          const wingNode = createNativePolygonNode(
            k,
            resolvedNativeRenderEngine,
            penguinContainer.renderNode,
            {
              identifier: "penguin_wing",
              points: [
                { x: 0, y: 0 },
                { x: -2.5, y: 4 },
                { x: -5, y: 0.8 },
              ],
              positionX: 0.5,
              positionY: 0.5,
              fillColor: [10, 12, 16],
            }
          );
          createNativeRectNode(k, resolvedNativeRenderEngine, penguinContainer.renderNode, {
            identifier: "penguin_feet",
            width: 2.5,
            height: 1.5,
            positionX: -7,
            positionY: 1.2,
            fillColor: [215, 120, 45],
            anchor: "center",
          });

          pBody = penguinContainer as unknown as PenguinGameObject;
          wing = wingNode as unknown as PenguinGameObject;
        }
      } else {
        // Corpo em torpedo do pinguim (proporção biológica 14x5px para escala com a jubarte de 108px)
        pBody = legacyContext.add([
          legacyContext.rect(14, 5, { radius: 2 }),
          legacyContext.pos(
            colony.initialX + pOffsetX,
            GAME_CONFIG.SEA_LEVEL + colony.depth + pOffsetY
          ),
          legacyContext.color(12, 14, 18), // Dorso preto de alto contraste
          legacyContext.anchor("center"),
          legacyContext.scale(createVector(colony.initialDir, 1)),
          legacyContext.z(13),
          "penguin",
        ]) as PenguinGameObject;

        // Ventre branco brilhante
        pBody.add([
          legacyContext.rect(10, 2.5, { radius: 1 }),
          legacyContext.pos(-0.5, 1),
          legacyContext.color(255, 255, 255),
          legacyContext.anchor("center"),
        ]);

        // Faixa facial branca do Pinguim-de-Magalhães
        pBody.add([
          legacyContext.circle(1.2),
          legacyContext.pos(3.5, -1.2),
          legacyContext.color(245, 250, 255),
        ]);

        // Bico âmbar
        pBody.add([
          legacyContext.rect(3, 1.5, { radius: 0.8 }),
          legacyContext.pos(7.5, 0),
          legacyContext.color(230, 165, 40),
          legacyContext.anchor("center"),
        ]);

        // Asa / Nadadeira
        wing = pBody.add([
          legacyContext.polygon([createVector(0, 0), createVector(-2.5, 4), createVector(-5, 0.8)]),
          legacyContext.pos(0.5, 0.5),
          legacyContext.color(10, 12, 16),
        ]);

        // Patas
        pBody.add([
          legacyContext.rect(2.5, 1.5),
          legacyContext.pos(-7, 1.2),
          legacyContext.color(215, 120, 45),
          legacyContext.anchor("center"),
        ]);
      }

      allPenguinBodies.push(pBody);
      const cullingManager = getSpatialCullingManager();
      cullingManager?.registerEntity(pBody as unknown as CullableTargetObject, () => flockX);

      penguins.push({
        obj: pBody,
        wing,
        baseOffsetX: pOffsetX,
        baseOffsetY: pOffsetY,
        swimPhase: getRandomFloat(0, Math.PI * 2),
        isLeaping: false,
        leapProgress: 0,
        leapDelay: i * 0.12, // cascata de saltos sincronizados
      });
    }

    let flockX = colony.initialX;
    let dir = colony.initialDir;
    let turnState: "cruise" | "turn" = "cruise";
    let turnTimer = 0;
    let turnFromDir = colony.initialDir;
    let targetDir = -colony.initialDir;
    const turnDuration = 1.8;
    const turnRadius = 40;

    const midpoint = (colony.minX + colony.maxX) / 2;
    let leapTriggeredThisLeg = false;
    let soundTimer = 0;

    const updatePenguinColony = (dt: number) => {
      if (!isSystemActive) return;

      const player = getActivePlayerObject();
      const playerX = player ? player.pos.x : 0;
      const isFlockVisible = Math.abs(flockX - playerX) < 1400;

      if (!isFlockVisible) {
        if (turnState === "cruise") {
          flockX += dir * colony.speed * dt;
          if (dir === 1 && flockX >= colony.maxX) {
            flockX = colony.maxX;
            dir = -1;
          } else if (dir === -1 && flockX <= colony.minX) {
            flockX = colony.minX;
            dir = 1;
          }
        }
        penguins.forEach((p) => {
          if (!p.obj.hidden) p.obj.hidden = true;
        });
        return;
      }
      penguins.forEach((p) => {
        if (p.obj.hidden) p.obj.hidden = false;
      });

      // 1. Simulação do Loop Pré-Programado
      if (turnState === "cruise") {
        flockX += dir * colony.speed * dt;

        // Gatilho de salto fora d'água no meio da rota
        if (!leapTriggeredThisLeg) {
          const reachedMidpoint = dir === 1 ? flockX >= midpoint : flockX <= midpoint;
          if (reachedMidpoint) {
            leapTriggeredThisLeg = true;
            penguins.forEach((p) => {
              p.isLeaping = true;
              p.leapProgress = -p.leapDelay; // inicia com leve atraso em cascata
            });

            if (player && soundTimer >= 3.0 && Math.abs(flockX - player.pos.x) < 600) {
              soundTimer = 0;
              audioSystem.playPenguinChirp(flockX, player.pos.x);
            }
          }
        }

        // Checagem determinística das bordas de retorno da colônia
        if (dir === 1 && flockX >= colony.maxX) {
          flockX = colony.maxX;
          turnState = "turn";
          turnTimer = 0;
          turnFromDir = 1;
          targetDir = -1;
        } else if (dir === -1 && flockX <= colony.minX) {
          flockX = colony.minX;
          turnState = "turn";
          turnTimer = 0;
          turnFromDir = -1;
          targetDir = 1;
        }
      } else {
        // Manobra de retorno ágil em U
        turnTimer += dt;
        const p = Math.min(1.0, turnTimer / turnDuration);

        // Deslocamento determinístico durante a curva
        const turnProgressOffset = turnRadius * ((1 - Math.cos(p * Math.PI)) / 2);
        if (turnFromDir === 1) {
          flockX = colony.maxX - turnProgressOffset;
        } else {
          flockX = colony.minX + turnProgressOffset;
        }

        if (p >= 1.0) {
          turnState = "cruise";
          dir = targetDir;
          turnTimer = 0;
          leapTriggeredThisLeg = false;
          flockX = turnFromDir === 1 ? colony.maxX - turnRadius : colony.minX + turnRadius;
        }
      }

      // 2. Interpolação Orgânica da Formação e Rotação
      const p = turnState === "turn" ? Math.min(1.0, turnTimer / turnDuration) : 0;
      const turnYOffset = turnState === "turn" ? Math.sin(p * Math.PI) * 22 : 0;

      // Fator de formação contínuo (zero saltos instantâneos)
      const formationFactor = turnState === "turn" ? turnFromDir * Math.cos(p * Math.PI) : dir;

      // Escala horizontal em perspectiva 3D
      const currentFacing = turnState === "turn" ? (p < 0.5 ? turnFromDir : targetDir) : dir;
      const scaleSquash =
        turnState === "turn" ? Math.max(0.2, Math.abs(Math.cos(p * Math.PI))) : 1.0;
      const effectiveScaleX = currentFacing * scaleSquash;

      // Inclinação suave do corpo na curva
      const turnPitchAngle =
        turnState === "turn" ? currentFacing * Math.sin(p * Math.PI * 2) * 15 : 0;

      soundTimer += dt;

      // 3. Atualização de Cada Pinguim da Colônia
      penguins.forEach((penguin) => {
        penguin.swimPhase += dt * 9;
        penguin.wing.angle = Math.sin(penguin.swimPhase * 1.6) * 22;

        let leapY = 0;
        let leapPitch = 0;

        if (penguin.isLeaping) {
          penguin.leapProgress += dt * 1.7; // salto ágil (~0.58s)
          if (penguin.leapProgress >= 0 && penguin.leapProgress <= 1.0) {
            leapY = -Math.sin(penguin.leapProgress * Math.PI) * 46;
            leapPitch = penguin.leapProgress < 0.5 ? -26 : 26;

            // Respingos na quebra da água
            if (player && Math.abs(penguin.obj.pos.x - player.pos.x) < 700) {
              if (penguin.leapProgress < 0.15 || penguin.leapProgress > 0.85) {
                if (getRandomFloat(0, 1) < 0.3) {
                  const splashPos = createVector(penguin.obj.pos.x, GAME_CONFIG.SEA_LEVEL + 2);
                  const pool = getParticlePool();
                  if (pool) {
                    pool.spawnCircle({
                      pos: splashPos,
                      radius: 1.2,
                      color: resolveRgbColor(220, 240, 255),
                      opacity: 0.8,
                      z: 14,
                      vel: createVector(0, -25),
                      fadeRate: 3.0,
                      maxLife: 0.3,
                    });
                  } else if (resolvedNativeRenderEngine && nativeWorldContainer) {
                    const splash = createNativeCircleNode(
                      k,
                      resolvedNativeRenderEngine,
                      nativeWorldContainer,
                      {
                        identifier: "penguin_splash_drop",
                        radius: 1.2,
                        positionX: splashPos.x,
                        positionY: splashPos.y,
                        fillColor: [220, 240, 255],
                        opacity: 0.8,
                        zIndex: 14,
                      }
                    );
                    splash.onUpdate((stepDelta) => {
                      splash.pos.y -= stepDelta * 25;
                      splash.opacity -= stepDelta * 3.0;
                      if (splash.opacity <= 0) splash.destroy();
                    });
                  } else {
                    const splash = legacyContext.add([
                      legacyContext.circle(1.2),
                      legacyContext.pos(splashPos.x, splashPos.y),
                      legacyContext.color(220, 240, 255),
                      legacyContext.opacity(0.8),
                      legacyContext.z(14),
                    ]) as PenguinGameObject;
                    legacyContext.onUpdate(() => {
                      if (splash.opacity !== undefined) {
                        splash.pos.y -= dt * 25;
                        splash.opacity -= dt * 3.0;
                        if (splash.opacity <= 0)
                          legacyContext.destroy(splash as unknown as TDestroyable);
                      }
                    });
                  }
                }
              }
            }
          } else if (penguin.leapProgress > 1.0) {
            penguin.isLeaping = false;
            penguin.leapProgress = 0;
          }
        }

        // Posicionamento contínuo
        const waveY = Math.sin(penguin.swimPhase) * 4;
        penguin.obj.pos.x = flockX + penguin.baseOffsetX * formationFactor;
        penguin.obj.pos.y =
          GAME_CONFIG.SEA_LEVEL + colony.depth + penguin.baseOffsetY + waveY + leapY + turnYOffset;

        if (
          typeof penguin.obj.scale === "object" &&
          penguin.obj.scale !== null &&
          "x" in penguin.obj.scale
        ) {
          (penguin.obj.scale as { x: number; y: number }).x = effectiveScaleX;
        }

        if (penguin.isLeaping && penguin.leapProgress >= 0) {
          penguin.obj.angle = -dir * leapPitch;
        } else if (turnState === "turn") {
          penguin.obj.angle = turnPitchAngle;
        } else {
          penguin.obj.angle = -dir * (Math.sin(penguin.swimPhase) * 6);
        }

        // Trilha de bolhas subaquáticas
        if (player && Math.abs(penguin.obj.pos.x - player.pos.x) < 900) {
          if (!penguin.isLeaping && getRandomFloat(0, 1) < 0.12) {
            const bubblePos = createVector(
              penguin.obj.pos.x - currentFacing * 12,
              penguin.obj.pos.y + getRandomFloat(-2, 2)
            );
            const pool = getParticlePool();
            if (pool) {
              pool.spawnCircle({
                pos: bubblePos,
                radius: 1.0,
                color: resolveRgbColor(210, 240, 255),
                opacity: 0.65,
                z: 11,
                vel: createVector(-currentFacing * 20, -15),
                fadeRate: 2.5,
                maxLife: 0.35,
              });
            } else if (resolvedNativeRenderEngine && nativeWorldContainer) {
              const bubble = createNativeCircleNode(
                k,
                resolvedNativeRenderEngine,
                nativeWorldContainer,
                {
                  identifier: "penguin_trail_bubble",
                  radius: 1.0,
                  positionX: bubblePos.x,
                  positionY: bubblePos.y,
                  fillColor: [210, 240, 255],
                  opacity: 0.65,
                  zIndex: 11,
                }
              );
              bubble.onUpdate((stepDelta) => {
                bubble.pos.x -= currentFacing * stepDelta * 20;
                bubble.pos.y -= stepDelta * 15;
                bubble.opacity -= stepDelta * 2.5;
                if (bubble.opacity <= 0) bubble.destroy();
              });
            } else {
              const bubble = legacyContext.add([
                legacyContext.circle(1.0),
                legacyContext.pos(bubblePos.x, bubblePos.y),
                legacyContext.color(210, 240, 255),
                legacyContext.opacity(0.65),
                legacyContext.z(11),
              ]) as PenguinGameObject;
              legacyContext.onUpdate(() => {
                if (bubble.opacity !== undefined) {
                  bubble.pos.x -= currentFacing * dt * 20;
                  bubble.pos.y -= dt * 15;
                  bubble.opacity -= dt * 2.5;
                  if (bubble.opacity <= 0) legacyContext.destroy(bubble as unknown as TDestroyable);
                }
              });
            }
          }
        }
      });
    };

    const familyTicker = getEntityFamilyTicker();
    if (familyTicker) {
      familyTicker.registerEntity({
        id: `penguin_colony_${colony.name.replace(/\s+/g, "_")}_${colony.initialX}`,
        family: "penguin",
        getXPosition: () => flockX,
        width: (colony.maxX - colony.minX) / 2,
        update: updatePenguinColony,
      });
    } else if (resolvedNativeRenderEngine) {
      cleanupHandles.push(
        registerNativeSceneUpdate(k, resolvedNativeRenderEngine, updatePenguinColony)
      );
    } else {
      legacyContext.onUpdate(() => {
        updatePenguinColony(getDeltaTime());
      });
    }
  });

  const activate = () => {
    isSystemActive = true;
    allPenguinBodies.forEach((p) => {
      p.hidden = false;
    });
  };

  const deactivate = () => {
    isSystemActive = false;
    allPenguinBodies.forEach((p) => {
      p.hidden = true;
    });
  };

  const destroy = () => {
    for (let index = 0; index < cleanupHandles.length; index++) {
      cleanupHandles[index]();
    }
    cleanupHandles.length = 0;
    for (let index = 0; index < allPenguinBodies.length; index++) {
      allPenguinBodies[index].destroy?.();
    }
  };

  if (resolvedNativeRenderEngine && typeof legacyContext.onSceneLeave === "function") {
    legacyContext.onSceneLeave(destroy);
  }

  const biomeMgr = getBiomeLifecycleManager();
  if (biomeMgr) {
    biomeMgr.registerModule({
      id: "penguin_colonies",
      name: "Colônias de Pinguins (Antártica)",
      minX: 0,
      maxX: 5400,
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
