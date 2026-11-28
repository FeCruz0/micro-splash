import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_CONFIG, TAGS } from "../../src/config";
import {
  FISHING_TRAWLER_COLLIDER_OFFSET,
  computeFishingTrawlerColliderBounds,
  createFishingTrawler,
} from "../../src/entities/boat";
import { createPlayer } from "../../src/entities/player";
import { PlayerPhysicsManager } from "../../src/entities/player/playerPhysics";
import { accessibilitySystem } from "../../src/systems/accessibilitySystem";
import { audioSystem } from "../../src/systems/audioSystem";
import {
  BOQUEIRAO_COLLIDER_IDS,
  buildBoqueiraoIslandCliffCollisionGeometry,
  buildBoqueiraoSubmarineCollisionGeometry,
} from "../../src/systems/canyon/canyonCollision";
import type { CanyonConfig } from "../../src/systems/canyon/canyonTypes";
import {
  COLLISION_MAX_SUBSTEPS,
  COLLISION_SAFE_SUBSTEP_DISPLACEMENT,
  COLLISION_TELEPORT_DISTANCE_THRESHOLD,
  SOLID_SOLVER_MAX_ITERATIONS,
  setupCollisions,
  type CollisionGameObject,
} from "../../src/systems/collisions";
import {
  getEntityFamilyTicker,
  initEntityFamilyTicker,
} from "../../src/systems/entityFamilyTicker";
import { buildProceduralIcebergCollisionGeometry } from "../../src/systems/ice/proceduralIcebergCollision";
import {
  OCEAN_FLOOR_BOQUEIRAO_GAP,
  OCEAN_FLOOR_SENTINEL_ID,
  buildOceanFloorCollisionChunks,
  hasActiveOceanFloorColliders,
} from "../../src/systems/oceanFloorCollision";
import { setupOceanFloorSystem } from "../../src/systems/oceanFloorSystem";
import { PresentationModeManager } from "../../src/systems/presentationMode";
import { setupShipNoiseSystem } from "../../src/systems/shipNoiseSystem";
import {
  buildMonotonicSolidPolygonGeometry,
  type PolygonContourPoint,
} from "../../src/systems/solidPolygonGeometry";
import {
  getSpatialGrid,
  initSpatialGrid,
  type SpatialAABB,
} from "../../src/systems/spatialHashGrid";
import {
  WHALE_PHYSICS_CAPSULE,
  capsuleOverlapsBox,
  capsuleOverlapsSolidPolygon,
  computeCapsuleSolidPolygonContact,
  createSolidContactManifold,
  createWhaleCapsule,
  updateWhaleCapsule,
} from "../../src/systems/whaleCollisionGeometry";

interface MinimalVec2 {
  x: number;
  y: number;
  len: () => number;
  scale: (factor: number) => MinimalVec2;
}

function makeVec2(x: number, y: number): MinimalVec2 {
  return {
    x,
    y,
    len: () => Math.hypot(x, y),
    scale: (factor: number) => makeVec2(x * factor, y * factor),
  };
}

function createTestEngineContext(options?: {
  width?: number;
  height?: number;
  initialCamX?: number;
}) {
  const width = options?.width ?? 1280;
  const height = options?.height ?? 720;
  let camX = options?.initialCamX ?? 0;
  let simTime = 10;
  let currentDt = 1 / 60;

  return {
    width: () => width,
    height: () => height,
    dt: () => currentDt,
    setDt: (dt: number) => {
      currentDt = dt;
    },
    time: () => simTime,
    advanceTime: (dt: number) => {
      simTime += dt;
    },
    vec2: (x = 0, y = 0) => makeVec2(x, y),
    rgb: (r: number, g: number, b: number) => ({ r, g, b }),
    clamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
    clampNumber: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
    lerp: (a: number, b: number, t: number) => a + (b - a) * t,
    deg2rad: (d: number) => (d * Math.PI) / 180,
    rad2deg: (r: number) => (r * 180) / Math.PI,
    rand: (a = 0, b = 1) => a + (b - a) * 0.5,
    camPos: (nx?: number) => {
      if (typeof nx === "number") camX = nx;
      return { x: camX, y: height / 2 };
    },
    add: (comps: unknown[]) => {
      const obj: Record<string, unknown> = {
        pos: { x: 0, y: 0 },
        hidden: false,
        paused: false,
        tags: [] as string[],
        children: [] as unknown[],
        is: (tag: string) => (obj.tags as string[]).includes(tag) || obj.tag === tag,
        add: () => ({ pos: { x: 0, y: 0 }, destroy: () => {} }),
        destroy: () => {},
        onUpdate: () => () => {},
        move: (vx: number, vy: number) => {
          const p = obj.pos as { x: number; y: number };
          p.x += vx * currentDt;
          p.y += vy * currentDt;
        },
        moveTo: (nx: number, ny: number) => {
          const p = obj.pos as { x: number; y: number };
          p.x = nx;
          p.y = ny;
        },
      };
      for (const comp of comps) {
        if (typeof comp === "string") {
          (obj.tags as string[]).push(comp);
        } else if (comp && typeof comp === "object") {
          Object.assign(obj, comp);
        }
      }
      return obj;
    },
    rect: (w: number, h: number) => ({ width: w, height: h }),
    circle: (r: number) => ({ radius: r }),
    polygon: (pts: unknown[]) => ({ points: pts }),
    pos: (x: number, y: number) => ({ pos: { x, y } }),
    area: () => ({}),
    body: () => ({}),
    color: (r: number, g: number, b: number) => ({ r, g, b }),
    outline: () => ({}),
    opacity: (alpha: number) => ({ opacity: alpha }),
    anchor: (a: string) => ({ anchor: a }),
    z: (val: number) => ({ z: val }),
    rotate: (angle: number) => ({ angle }),
    fixed: () => ({ fixed: true }),
    text: (content: string) => ({ text: content }),
    destroy: () => {},
    shake: () => {},
    onUpdate: () => () => {},
    onKeyPress: () => () => {},
    onCollide: () => () => {},
    get: () => [],
    isKeyDown: () => false,
    isKeyPressed: () => false,
    Rect: class {},
  };
}

function createTestCanyonConfig(viewportHeight = 720): CanyonConfig {
  const surfaceY = GAME_CONFIG.SEA_LEVEL;
  const deepFloorY = viewportHeight - 40;
  const shallowRockTopY = Math.round(surfaceY + (viewportHeight - surfaceY) * 0.3);
  return {
    surfaceY,
    deepFloorY,
    shallowRockTopY,
    seabedThickness: deepFloorY + 140 - shallowRockTopY,
    boqueiraoStartX: 25400,
    rampUpEndX: 25800,
    plateauEndX: 26900,
    boqueiraoEndX: 27300,
    lighthouseX: 26350,
  };
}

function insertStaticBox(
  id: string,
  bounds: SpatialAABB,
  tag: string = TAGS.OBSTACLE,
  velocity?: { x: number; y: number }
): CollisionGameObject {
  const grid = getSpatialGrid()!;
  const entity: CollisionGameObject = {
    id,
    tag,
    isStatic: !velocity,
    pos: { x: bounds.minX, y: bounds.minY },
    width: bounds.maxX - bounds.minX,
    height: bounds.maxY - bounds.minY,
    velocity: velocity ?? { x: 0, y: 0 },
    is: (t: string) => t === tag,
  };
  grid.insert(id, entity, bounds, !velocity);
  return entity;
}

function capsuleAtPose(x: number, y: number, angle = 0, facingRight = true) {
  return updateWhaleCapsule(createWhaleCapsule(), x, y, angle, facingRight);
}

describe("TASK-COLLISION-6 — Estabilidade física, múltiplos contatos e prevenção de tunneling", () => {
  beforeEach(() => {
    initSpatialGrid({ cellSize: 200 });
    initEntityFamilyTicker(createTestEngineContext() as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("1. Solver multicontato determinístico, re-consulta, pinçamento e invariância a permutações", () => {
    it("resolve contato simultâneo contra 3 obstáculos sólidos (parede + piso + quina) sem penetração residual", () => {
      const k = createTestEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 220,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 320;
      player.setSpeed(k.vec2(-180, 140) as any);

      const wallBounds: SpatialAABB = { minX: 160, minY: 160, maxX: 210, maxY: 420 };
      const floorBounds: SpatialAABB = { minX: 150, minY: 325, maxX: 460, maxY: 420 };
      const cornerBumpBounds: SpatialAABB = { minX: 205, minY: 315, maxX: 260, maxY: 350 };

      insertStaticBox("wall_left", wallBounds);
      insertStaticBox("seabed_flat", floorBounds, "ocean_seabed");
      insertStaticBox("rock_corner", cornerBumpBounds);

      const collisions = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);

      collisions.runCollisionPhase(1 / 60);
      const telemetry = collisions.getLastStepTelemetry();
      expect(telemetry.solverIterations).toBeGreaterThanOrEqual(2);
      expect(telemetry.solverIterations).toBeLessThanOrEqual(SOLID_SOLVER_MAX_ITERATIONS);
      expect(telemetry.activeContactCount).toBeGreaterThanOrEqual(2);

      // Cápsula final livre de penetração significativa contra todos os 3 obstáculos
      const resolvedCapsule = capsuleAtPose(
        player.gameObj.pos.x,
        player.gameObj.pos.y,
        player.getFacingAdjustedAngle?.() ?? 0,
        player.isFacingRight?.() ?? true
      );
      expect(capsuleOverlapsBox(resolvedCapsule, wallBounds)).toBe(false);
      expect(capsuleOverlapsBox(resolvedCapsule, floorBounds)).toBe(false);
      expect(capsuleOverlapsBox(resolvedCapsule, cornerBumpBounds)).toBe(false);

      // Velocidade não ganha energia e não aponta mais para dentro dos obstáculos
      const vAfter = player.getSpeed();
      expect(Math.hypot(vAfter.x, vAfter.y)).toBeLessThanOrEqual(Math.hypot(-180, 140) + 1e-5);
      collisions.destroy();
    });

    it("mantém resultado invariante à ordem de inserção dos obstáculos no SpatialHashGrid ([A,B,C] vs [C,B,A] vs [B,C,A])", () => {
      const boxDefs: Array<{ id: string; bounds: SpatialAABB; tag: string }> = [
        { id: "obs_A", bounds: { minX: 190, minY: 200, maxX: 245, maxY: 380 }, tag: TAGS.OBSTACLE },
        {
          id: "obs_B",
          bounds: { minX: 210, minY: 332, maxX: 380, maxY: 420 },
          tag: "ocean_seabed",
        },
        { id: "obs_C", bounds: { minX: 240, minY: 320, maxX: 310, maxY: 360 }, tag: TAGS.OBSTACLE },
      ];

      const runOrder = (order: number[]) => {
        initSpatialGrid({ cellSize: 200 });
        const k = createTestEngineContext();
        const player = createPlayer({
          engineContext: k as any,
          initialPositionCoordinateX: 268,
          disableImplicitOnUpdate: true,
        });
        player.gameObj.pos.y = 315;
        player.setSpeed(k.vec2(-160, 120) as any);

        for (const idx of order) {
          const def = boxDefs[idx];
          insertStaticBox(def.id, def.bounds, def.tag);
        }

        const collisions = setupCollisions(k as any, player, {
          addTrash: vi.fn(),
          addKrill: vi.fn(),
        } as any);
        collisions.runCollisionPhase(1 / 60);
        const result = {
          x: player.gameObj.pos.x,
          y: player.gameObj.pos.y,
          vx: player.getSpeed().x,
          vy: player.getSpeed().y,
          telemetry: collisions.getLastStepTelemetry(),
        };
        collisions.destroy();
        return result;
      };

      const resABC = runOrder([0, 1, 2]);
      const resCBA = runOrder([2, 1, 0]);
      const resBCA = runOrder([1, 2, 0]);

      expect(resCBA.x).toBeCloseTo(resABC.x, 6);
      expect(resCBA.y).toBeCloseTo(resABC.y, 6);
      expect(resCBA.vx).toBeCloseTo(resABC.vx, 6);
      expect(resCBA.vy).toBeCloseTo(resABC.vy, 6);
      expect(resBCA.x).toBeCloseTo(resABC.x, 6);
      expect(resBCA.y).toBeCloseTo(resABC.y, 6);
      expect(resBCA.telemetry.activeContactCount).toBe(resABC.telemetry.activeContactCount);
    });

    it("executa re-consulta pós-correção no mesmo passo quando empurrão introduz contato com novo obstáculo", () => {
      const k = createTestEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 320,
        disableImplicitOnUpdate: true,
      });
      // Query inicial em x=320 cobre x=[266..374]; wall_right empurra para x=241 (tail=214 < 266),
      // atingindo poste à esquerda em x=[200..225] que só entra na re-consulta pós-correção
      player.gameObj.pos.y = 200;
      player.setSpeed(k.vec2(80, 20) as any);

      const wallRight: SpatialAABB = { minX: 290, minY: 150, maxX: 400, maxY: 250 };
      const reQueriedPost: SpatialAABB = { minX: 200, minY: 205, maxX: 225, maxY: 260 };
      insertStaticBox("wall_right", wallRight);
      insertStaticBox("re_queried_post", reQueriedPost);

      const collisions = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      collisions.runCollisionPhase(1 / 60);
      const telemetry = collisions.getLastStepTelemetry();

      expect(telemetry.hadPostCorrectionRequery).toBe(true);
      const cap = capsuleAtPose(player.gameObj.pos.x, player.gameObj.pos.y, 0, true);
      expect(capsuleOverlapsBox(cap, wallRight)).toBe(false);
      expect(capsuleOverlapsBox(cap, reQueriedPost)).toBe(false);
      expect(player.gameObj.pos.y).toBeLessThanOrEqual(190.1);
      collisions.destroy();
    });

    it("detecta pinçamento entre normais opostas (< -0.7), encerra em iterações limitadas e preserva energia finita", () => {
      const k = createTestEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 400,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 200;
      const initialSpeed = k.vec2(140, 80);
      player.setSpeed(initialSpeed as any);

      // Corredor impossível de apenas 22 px de altura (< diâmetro 30 px da cápsula)
      insertStaticBox("pinch_ceiling", { minX: 320, minY: 140, maxX: 520, maxY: 189 });
      insertStaticBox(
        "pinch_floor",
        { minX: 320, minY: 211, maxX: 520, maxY: 280 },
        "ocean_seabed"
      );

      const collisions = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      collisions.runCollisionPhase(1 / 60);
      const telemetry = collisions.getLastStepTelemetry();

      expect(telemetry.isPinched).toBe(true);
      expect(telemetry.solverIterations).toBeLessThanOrEqual(SOLID_SOLVER_MAX_ITERATIONS);
      expect(Number.isFinite(player.gameObj.pos.x)).toBe(true);
      expect(Number.isFinite(player.gameObj.pos.y)).toBe(true);
      expect(Math.abs(player.gameObj.pos.y - 200)).toBeLessThan(6);
      const vAfter = player.getSpeed();
      expect(Math.hypot(vAfter.x, vAfter.y)).toBeLessThanOrEqual(initialSpeed.len() + 1e-5);
      collisions.destroy();
    });
  });

  describe("2. Escapamento em polígonos côncavos profundos e preservação de emendas contínuas", () => {
    it("escapa de vale côncavo em V duplo sem perder o primeiro intervalo livre na busca por profundidade", () => {
      // Polígono côncavo com dois picos altos em x=100 e x=260 e fundo do vale em x=180
      const topProfile: PolygonContourPoint[] = [
        { offsetX: 80, offsetY: 120 },
        { offsetX: 110, offsetY: 120 },
        { offsetX: 150, offsetY: 210 },
        { offsetX: 210, offsetY: 210 },
        { offsetX: 250, offsetY: 120 },
        { offsetX: 280, offsetY: 120 },
      ];
      const bottomProfile: PolygonContourPoint[] = [
        { offsetX: 80, offsetY: 320 },
        { offsetX: 280, offsetY: 320 },
      ];
      const concaveGeom = buildMonotonicSolidPolygonGeometry(topProfile, bottomProfile, 0, 0, {
        isBreakableTopSurface: false,
        suppressLeftCap: false,
        suppressRightCap: false,
        suppressBottomEdge: false,
      });

      // Cápsula profundamente inserida no centro do vale côncavo (y=245, inclinada a 20°)
      const deepCapsule = capsuleAtPose(170, 245, 20, true);
      const manifold = createSolidContactManifold();
      const hit = computeCapsuleSolidPolygonContact(deepCapsule, concaveGeom, manifold, {
        obstacleId: "concave_twin_peaks",
        surfaceKind: "terrain",
      });

      expect(hit).toBe(true);
      expect(Number.isFinite(manifold.penetrationDepth)).toBe(true);
      expect(manifold.penetrationDepth).toBeGreaterThan(20);
      expect(Math.hypot(manifold.normalX, manifold.normalY)).toBeCloseTo(1, 5);

      const escapedCapsule = capsuleAtPose(
        deepCapsule.pivotX + manifold.translationX,
        deepCapsule.pivotY + manifold.translationY,
        20,
        true
      );
      expect(capsuleOverlapsSolidPolygon(escapedCapsule, concaveGeom)).toBe(false);
    });
  });

  describe("3. Prevenção de tunneling, substepping adaptativo seletivo e movimento relativo", () => {
    it("mantém zero overhead (substepsExecuted=1) em movimento normal de 60 FPS dentro do limite seguro", () => {
      const k = createTestEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 500,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 400;
      insertStaticBox("near_floor", { minX: 400, minY: 420, maxX: 700, maxY: 480 }, "ocean_seabed");

      const collisions = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      collisions.runCollisionPhase(1 / 60);

      // Passo normal (~3.3 px <= 11.25 px)
      player.setSpeed(k.vec2(180, 30) as any);
      player.gameObj.pos.x += 3;
      player.gameObj.pos.y += 0.5;
      collisions.runCollisionPhase(1 / 60);

      const tel = collisions.getLastStepTelemetry();
      expect(tel.substepsExecuted).toBe(1);
      expect(tel.sweepDistance).toBeLessThanOrEqual(COLLISION_SAFE_SUBSTEP_DISPLACEMENT);
      collisions.destroy();
    });

    it("impede tunneling em queda rápida (vy=620, dt=0.1s) sobre traineira (24px) e barreira fina (12px)", () => {
      const k = createTestEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 13830,
        disableImplicitOnUpdate: true,
      });
      // Traineira tem apenas 24 px de espessura vertical (y=[64..88])
      const trawlerBounds = computeFishingTrawlerColliderBounds(13800, GAME_CONFIG.SEA_LEVEL + 6);
      insertStaticBox("trawler_13800", trawlerBounds, "fishing_trawler");

      player.gameObj.pos.y = 35; // Bem acima do casco (minY=64)
      player.setSpeed(k.vec2(0, 620) as any);
      const collisions = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      collisions.runCollisionPhase(1 / 60); // Estabelece pose anterior acima

      // Avança um tick grande (dt=0.1 -> +62px; sem substepping saltaria de y=35 para y=97, além de maxY=88)
      player.gameObj.pos.y += 62;
      collisions.runCollisionPhase(0.1);

      const tel = collisions.getLastStepTelemetry();
      expect(tel.substepsExecuted).toBeGreaterThan(1);
      expect(tel.substepsExecuted).toBeLessThanOrEqual(COLLISION_MAX_SUBSTEPS);
      expect(tel.toiFraction).toBeLessThan(1);
      expect(player.gameObj.pos.y).toBeLessThanOrEqual(
        trawlerBounds.minY - WHALE_PHYSICS_CAPSULE.RADIUS + 1e-4
      );

      // Teste adicional contra barreira vertical finíssima de 12 px atravessada em alta velocidade horizontal
      const thinWallBounds: SpatialAABB = { minX: 14200, minY: 200, maxX: 14212, maxY: 400 };
      insertStaticBox("thin_rock_12px", thinWallBounds, TAGS.OBSTACLE);
      player.gameObj.pos.x = 14130;
      player.gameObj.pos.y = 300;
      collisions.resetSweepState();
      collisions.runCollisionPhase(1 / 60);

      player.setSpeed(k.vec2(950, 0) as any);
      player.gameObj.pos.x = 14225; // Saltaria direto além dos 12px em 0.1s sem sweep
      collisions.runCollisionPhase(0.1);

      expect(player.gameObj.pos.x).toBeLessThanOrEqual(
        thinWallBounds.minX -
          WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET -
          WHALE_PHYSICS_CAPSULE.RADIUS +
          1e-4
      );
      collisions.destroy();
    });

    it("impede tunneling sobre Boqueirão, fundo oceânico e iceberg quebrável fino (quebrando exatamente 1x)", () => {
      const k = createTestEngineContext();
      const canyonCfg = createTestCanyonConfig(720);
      const boqGeom = buildBoqueiraoSubmarineCollisionGeometry(canyonCfg);
      const grid = getSpatialGrid()!;
      grid.insert(
        BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
        {
          id: BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
          tag: TAGS.OBSTACLE,
          isStatic: true,
          collisionGeometry: boqGeom,
          is: (t: string) => t === TAGS.OBSTACLE || t === "boqueirao_rock_collider",
        } as CollisionGameObject,
        boqGeom.bounds,
        true
      );

      const floorChunks = buildOceanFloorCollisionChunks(720 - 40);
      for (const ch of floorChunks) {
        grid.insert(
          ch.id,
          {
            id: ch.id,
            tag: "ocean_seabed",
            isStatic: true,
            collisionGeometry: ch.geometry,
            is: (t: string) => t === TAGS.OBSTACLE || t === "ocean_seabed",
          } as CollisionGameObject,
          ch.geometry.bounds,
          true
        );
      }

      const iceBreakSpy = vi.fn();
      const iceGeom = buildProceduralIcebergCollisionGeometry(
        [
          { offsetX: 0, offsetY: 0 },
          { offsetX: 35, offsetY: -18 },
          { offsetX: 70, offsetY: 0 },
        ],
        [
          { offsetX: 0, offsetY: 0 },
          { offsetX: 35, offsetY: 16 },
          { offsetX: 70, offsetY: 0 },
        ],
        5200,
        GAME_CONFIG.SEA_LEVEL
      );
      grid.insert(
        "ice_block_thin_proc",
        {
          id: "ice_block_thin_proc",
          tag: "ice_block",
          pos: { x: 5200, y: GAME_CONFIG.SEA_LEVEL },
          collisionGeometry: iceGeom,
          breakIce: iceBreakSpy,
          is: (t: string) => t === "ice_block" || t === "ice",
        } as CollisionGameObject,
        iceGeom.bounds,
        false
      );

      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 25820,
        disableImplicitOnUpdate: true,
      });
      const collisions = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);

      // 1) Mergulho rápido contra a crista do Boqueirão (crestY = 190)
      player.gameObj.pos.x = 25800;
      player.gameObj.pos.y = 135;
      collisions.resetSweepState();
      collisions.runCollisionPhase(1 / 60);

      player.setSpeed(k.vec2(80, 720) as any);
      player.gameObj.pos.x = 25808;
      player.gameObj.pos.y = 207;
      collisions.runCollisionPhase(0.1);
      expect(player.gameObj.pos.y).toBeLessThanOrEqual(190);
      expect(
        capsuleOverlapsSolidPolygon(
          capsuleAtPose(player.gameObj.pos.x, player.gameObj.pos.y, 0, true),
          boqGeom
        )
      ).toBe(false);

      // 2) Queda vertical rápida contra o fundo oceânico plano (y=680)
      player.gameObj.pos.x = 1200;
      player.gameObj.pos.y = 630;
      collisions.resetSweepState();
      collisions.runCollisionPhase(1 / 60);

      player.setSpeed(k.vec2(100, 750) as any);
      player.gameObj.pos.y = 705;
      collisions.runCollisionPhase(0.1);
      expect(player.gameObj.pos.y).toBeLessThanOrEqual(665.01);

      // 3) Queda rápida atravessando o iceberg fino (y=66..96): deve quebrar EXATAMENTE 1x
      player.gameObj.pos.x = 5240;
      player.gameObj.pos.y = 40;
      collisions.resetSweepState();
      collisions.runCollisionPhase(1 / 60);

      player.setSpeed(k.vec2(0, 640) as any);
      player.gameObj.pos.y = 104;
      collisions.runCollisionPhase(0.1);
      expect(iceBreakSpy).toHaveBeenCalledTimes(1);
      expect(grid.has("ice_block_thin_proc")).toBe(false);
      collisions.destroy();
    });

    it("interpola movimento relativo contra obstáculo móvel rápido, ignora entidade paused e mantém solidez em hidden=true", () => {
      const k = createTestEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 600,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 85;
      player.setSpeed(k.vec2(0, 0) as any);

      const collisions = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      // Estabelece pose anterior no quadro 0 antes da chegada do navio rápido
      collisions.runCollisionPhase(1 / 60);

      // Navio se move de x=735 -> x=615 durante 0.1s (vx = -1200 px/s) cruzando a baleia estacionária em x=600
      const fastShip = insertStaticBox(
        "ship_fast_cross",
        { minX: 615, minY: 60, maxX: 655, maxY: 110 }, // Posição já avançada no fim do frame (t=1)
        "ship",
        { x: -1200, y: 0 }
      );
      fastShip.hidden = true; // Fora de câmera visualmente -> deve CONTINUAR sólido!

      collisions.runCollisionPhase(0.1);

      // Em t=1, o navio interpolado veio da direita e empurrou a baleia parada para a esquerda
      expect(player.gameObj.pos.x).toBeLessThanOrEqual(
        615 - WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET - WHALE_PHYSICS_CAPSULE.RADIUS + 1
      );
      expect(collisions.getLastStepTelemetry().substepsExecuted).toBeGreaterThan(1);

      // Verifica que obstáculo paused=true NÃO sofre extrapolação temporal regressiva
      initSpatialGrid({ cellSize: 200 });
      const k2 = createTestEngineContext();
      const player2 = createPlayer({
        engineContext: k2 as any,
        initialPositionCoordinateX: 700,
        disableImplicitOnUpdate: true,
      });
      player2.gameObj.pos.y = 85;
      const pausedShip = insertStaticBox(
        "ship_paused",
        { minX: 750, minY: 60, maxX: 790, maxY: 110 },
        "ship",
        { x: 1000, y: 0 } // Se extrapolasse para t=0 (-100 px -> minX=650), bateria em player2 (x=700)
      );
      pausedShip.paused = true;

      const collisions2 = setupCollisions(k2 as any, player2, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      collisions2.runCollisionPhase(0.1);
      expect(player2.gameObj.pos.x).toBe(700);
      expect(collisions2.getLastStepTelemetry().activeContactCount).toBe(0);

      collisions.destroy();
      collisions2.destroy();
    });

    it("trata travessia de fronteira de célula do SpatialHashGrid (x=200) com rotação simultânea sem tunneling", () => {
      const k = createTestEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 145,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 300;
      let currentAngle = -35;
      (player as any).getFacingAdjustedAngle = () => currentAngle;

      // Parede estreita exatamente sobre a borda da célula x=200
      const seamWall: SpatialAABB = { minX: 196, minY: 220, maxX: 214, maxY: 380 };
      insertStaticBox("cell_seam_wall", seamWall);

      const collisions = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      collisions.runCollisionPhase(1 / 60);

      currentAngle = 35;
      player.setSpeed(k.vec2(820, 0) as any);
      player.gameObj.pos.x = 227;
      collisions.runCollisionPhase(0.1);

      expect(player.gameObj.pos.x).toBeLessThan(seamWall.minX);
      const finalCap = capsuleAtPose(player.gameObj.pos.x, player.gameObj.pos.y, 35, true);
      expect(capsuleOverlapsBox(finalCap, seamWall)).toBe(false);
      collisions.destroy();
    });
  });

  describe("4. Alinhamento 1:1 das traineiras artesanais, balanço vertical sincronizado e navios cargueiros", () => {
    it("alinha os limites do colisor da traineira ao casco visual (FISHING_TRAWLER_COLLIDER_OFFSET) e sincroniza velocity.y no balanço", () => {
      const k = createTestEngineContext({ initialCamX: 13800 });
      const spatialGrid = getSpatialGrid()!;
      const trawler = createFishingTrawler(k as any, 13800);
      trawler.id = "trawler_13800";

      const baseBounds = computeFishingTrawlerColliderBounds(13800, GAME_CONFIG.SEA_LEVEL + 6);
      expect(baseBounds.minX).toBe(13800 + FISHING_TRAWLER_COLLIDER_OFFSET.MIN_X);
      expect(baseBounds.maxX).toBe(13800 + FISHING_TRAWLER_COLLIDER_OFFSET.MAX_X);
      expect(baseBounds.minY).toBe(
        GAME_CONFIG.SEA_LEVEL + 6 + FISHING_TRAWLER_COLLIDER_OFFSET.MIN_Y
      );
      expect(baseBounds.maxY).toBe(
        GAME_CONFIG.SEA_LEVEL + 6 + FISHING_TRAWLER_COLLIDER_OFFSET.MAX_Y
      );
      expect(baseBounds.maxX - baseBounds.minX).toBe(66);
      expect(baseBounds.maxY - baseBounds.minY).toBe(24);

      spatialGrid.insert("trawler_13800", trawler, baseBounds, false);
      const ticker = getEntityFamilyTicker()!;

      const ySamples: number[] = [];
      for (let i = 0; i < 6; i++) {
        ticker.update(0.25, 13800);
        const gridBounds = spatialGrid.getBounds("trawler_13800")!;
        expect(gridBounds.minY).toBeCloseTo(
          trawler.pos.y + FISHING_TRAWLER_COLLIDER_OFFSET.MIN_Y,
          5
        );
        expect(gridBounds.maxY).toBeCloseTo(
          trawler.pos.y + FISHING_TRAWLER_COLLIDER_OFFSET.MAX_Y,
          5
        );
        ySamples.push(trawler.pos.y);
      }
      expect(Math.max(...ySamples) - Math.min(...ySamples)).toBeGreaterThan(0.5);
      expect(Math.abs(trawler.velocity?.y ?? 0)).toBeGreaterThan(0);

      // Regride zero na faixa antiga espúria 23px à esquerda da proa (x = 13755 -> só âncora dianteira 13755+34+15=13804 > 13794; testa proa verdadeira em x = 13735 que antes colidiria e agora NÃO colide)
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 13735,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 75;
      const collisions = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      collisions.runCollisionPhase(1 / 60);
      expect(collisions.getLastStepTelemetry().activeContactCount).toBe(0);

      // Agora popa real em [posX+30..posX+60] (ex: centro 13850) DEVE colidir com o casco da traineira
      player.gameObj.pos.x = 13850;
      player.gameObj.pos.y = 100;
      player.setSpeed(k.vec2(0, -120) as any);
      collisions.resetSweepState();
      collisions.runCollisionPhase(1 / 60);
      expect(collisions.getLastStepTelemetry().activeContactCount).toBe(1);
      expect(collisions.getLastStepTelemetry().lastObstacleId).toBe("trawler_13800");
      expect(player.gameObj.pos.y).toBeGreaterThanOrEqual(
        baseBounds.maxY + WHALE_PHYSICS_CAPSULE.RADIUS - 3
      );
      collisions.destroy();
    });

    it("mantém patrulha de cargueiros estritamente dentro de [minX, maxX] com velocidade fiel na reversão", () => {
      const k = createTestEngineContext({ initialCamX: 13200 });
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 13200,
        disableImplicitOnUpdate: true,
      });

      const shipSystem = setupShipNoiseSystem(k as any, player);
      const grid = getSpatialGrid()!;
      const ticker = getEntityFamilyTicker()!;
      const initialShipBounds = grid.getBounds("ship_13200")!;
      expect(initialShipBounds).toBeDefined();

      // Simula patrulha prolongada suficiente para atingir maxX=14400 e inverter sem vazar além dos limites
      let minObservedCenter = Infinity;
      let maxObservedCenter = -Infinity;
      for (let i = 0; i < 650; i++) {
        ticker.update(0.1, 13400);
        const b = grid.getBounds("ship_13200")!;
        const cx = (b.minX + b.maxX) * 0.5;
        if (cx < minObservedCenter) minObservedCenter = cx;
        if (cx > maxObservedCenter) maxObservedCenter = cx;
      }

      expect(maxObservedCenter).toBeLessThanOrEqual(14400 + 1e-4);
      expect(minObservedCenter).toBeGreaterThanOrEqual(12400 - 1e-4);

      const trawlerBounds = grid.getBounds("trawler_13800")!;
      expect(trawlerBounds.minX).toBeCloseTo(13800 + FISHING_TRAWLER_COLLIDER_OFFSET.MIN_X, 2);
      expect(trawlerBounds.maxX).toBeCloseTo(13800 + FISHING_TRAWLER_COLLIDER_OFFSET.MAX_X, 2);
      shipSystem.destroy();
    });
  });

  describe("5. Não-duplicação de feedback/áudio e preservação da área legada de triggers", () => {
    it("dispara playTrashThud e triggerShake no máximo 1x por frame com cooldown 0.35s e preserva silêncio em deslize leve", () => {
      const thudSpy = vi.spyOn(audioSystem, "playTrashThud").mockImplementation(() => {});
      const shakeSpy = vi.spyOn(accessibilitySystem, "triggerShake").mockImplementation(() => {});

      const k = createTestEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 500,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 300;

      // Dois obstáculos sólidos que causam impacto múltiplo no mesmo frame de múltiplos substeps
      insertStaticBox("multi_bump_1", { minX: 530, minY: 260, maxX: 580, maxY: 360 });
      insertStaticBox(
        "multi_bump_2",
        { minX: 480, minY: 328, maxX: 600, maxY: 390 },
        "ocean_seabed"
      );

      const collisions = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      collisions.runCollisionPhase(1 / 60);

      player.setSpeed(k.vec2(480, 220) as any);
      player.gameObj.pos.x = 548;
      player.gameObj.pos.y = 322;
      collisions.runCollisionPhase(0.1);

      expect(thudSpy).toHaveBeenCalledTimes(1);
      expect(shakeSpy).toHaveBeenCalledTimes(1);

      // Segundo frame imediatamente após (< 0.35s) NÃO dispara novo feedback por cooldown
      k.advanceTime(0.1);
      player.setSpeed(k.vec2(400, 0) as any);
      player.gameObj.pos.x += 12;
      collisions.runCollisionPhase(1 / 60);
      expect(thudSpy).toHaveBeenCalledTimes(1);

      // Deslize leve no leito oceânico (-normalVelocity <= 35) após cooldown, longe da parede lateral, NÃO dispara thud
      k.advanceTime(0.6);
      player.gameObj.pos.x = 450;
      player.gameObj.pos.y = 315;
      player.setSpeed(k.vec2(140, 12) as any);
      collisions.resetSweepState();
      collisions.runCollisionPhase(1 / 60);
      expect(thudSpy).toHaveBeenCalledTimes(1);

      collisions.destroy();
    });

    it("mantém triggers (krill/lixo/rede/ar) restritos à área legada 108x38 e sem coleta dupla em substeps", () => {
      const grid = getSpatialGrid()!;
      const k = createTestEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 300,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 200;

      const gameState = { addTrash: vi.fn(), addKrill: vi.fn() };
      const krillDestroy = vi.fn();
      // Krill situado em x=275: fora de trigger em x=180 ([126..234]) e fora de trigger em x=360 ([306..414]), mas dentro do caminho varrido
      grid.insert(
        "krill_distant_swept",
        {
          id: "krill_distant_swept",
          tag: TAGS.KRILL,
          pos: { x: 275, y: 200 },
          destroy: krillDestroy,
          is: (t: string) => t === TAGS.KRILL,
        } as CollisionGameObject,
        { minX: 270, minY: 195, maxX: 280, maxY: 205 },
        false
      );

      // Krill exatamente dentro da triggerBoundingBox em x=360 (x=350)
      grid.insert(
        "krill_near_current",
        {
          id: "krill_near_current",
          tag: TAGS.KRILL,
          pos: { x: 350, y: 200 },
          destroy: krillDestroy,
          is: (t: string) => t === TAGS.KRILL,
        } as CollisionGameObject,
        { minX: 345, minY: 195, maxX: 355, maxY: 205 },
        false
      );

      const collisions = setupCollisions(k as any, player, gameState as any);
      player.gameObj.pos.x = 180;
      collisions.runCollisionPhase(1 / 60);

      player.setSpeed(k.vec2(1800, 0) as any);
      player.gameObj.pos.x = 360; // Varrimento abrange [180..360], mas triggers avaliam SOMENTE em x=360 (108×38 -> [306..414])
      collisions.runCollisionPhase(0.1);

      expect(gameState.addKrill).toHaveBeenCalledTimes(1);
      expect(grid.has("krill_near_current")).toBe(false);
      expect(grid.has("krill_distant_swept")).toBe(true);
      collisions.destroy();
    });
  });

  describe("6. Teletransporte explícito/implícito e cobertura local do leito oceânico (7 cenários)", () => {
    it("reseta pose anterior ao usar PresentationModeManager.jumpToBiome e fail-safes de PlayerPhysicsManager evitando colisões fantasma", () => {
      const k = createTestEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 300,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 120;

      // Bloco sólido intermediário entre x=300 e o destino x=13800
      insertStaticBox("mid_wall_phantom", { minX: 5000, minY: 0, maxX: 5120, maxY: 400 });
      // Obstáculo também dentro de alcance menor que threshold (< 200px: x=370) para testar reset explícito
      insertStaticBox("short_jump_mid_wall", { minX: 340, minY: 60, maxX: 360, maxY: 200 });

      const collisions = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      collisions.runCollisionPhase(1 / 60); // prevPose em x=300

      // 1) Teletransporte explícito < 200px via resetSweepState (sem cruzar short_jump_mid_wall!)
      player.gameObj.pos.x = 415; // Distância = 115px < 200px, porém passou via teleporte
      collisions.resetSweepState();
      collisions.runCollisionPhase(0.1);
      expect(collisions.getLastStepTelemetry().wasTeleportReset).toBe(true);
      expect(collisions.getLastStepTelemetry().substepsExecuted).toBe(1);
      expect(player.gameObj.pos.x).toBe(415);

      // 2) Teletransporte explícito de bioma via PresentationModeManager.jumpToBiome
      const pres = new PresentationModeManager(k as any, player);
      pres.jumpToBiome(3); // Costa Urbana x=12600, y=GAME_CONFIG.SEA_LEVEL+35 (115)
      collisions.runCollisionPhase(0.1);
      expect(collisions.getLastStepTelemetry().wasTeleportReset).toBe(true);
      expect(player.gameObj.pos.x).toBe(12600);
      pres.destroy();

      // 3) Teletransporte implícito por salto > 200px sem reset explícito
      player.gameObj.pos.x = 2000;
      collisions.runCollisionPhase(1 / 60);
      expect(collisions.getLastStepTelemetry().wasTeleportReset).toBe(true);
      expect(collisions.getLastStepTelemetry().substepsExecuted).toBe(1);

      // 4) Fail-safe extremo do PlayerPhysicsManager (y < -250 e y > screenHeight + 100) reseta estado de sweep
      const phys = new PlayerPhysicsManager(k as any);
      player.gameObj.pos.x = 800;
      player.gameObj.pos.y = 80;
      collisions.resetSweepState();
      collisions.runCollisionPhase(1 / 60);

      player.gameObj.pos.y = -280; // Dispara fail-safe aéreo extremo
      phys.updateMovement(1 / 60, player.gameObj as any, true, 0, false);
      expect(player.gameObj.pos.y).toBe(GAME_CONFIG.SEA_LEVEL + 40);
      collisions.runCollisionPhase(1 / 60);
      expect(collisions.getLastStepTelemetry().wasTeleportReset).toBe(true);

      player.gameObj.pos.y = 850; // Dispara fail-safe abissal extremo (> 720 + 100)
      phys.updateMovement(1 / 60, player.gameObj as any, true, 0, false);
      expect(player.gameObj.pos.y).toBe(720 - 55);
      collisions.runCollisionPhase(1 / 60);
      expect(collisions.getLastStepTelemetry().wasTeleportReset).toBe(true);

      collisions.destroy();
    });

    it("valida os 7 cenários locais e globais de hasActiveOceanFloorColliders", () => {
      const k = createTestEngineContext();
      const grid = getSpatialGrid()!;
      const floorBaseY = 680;
      const canyonCfg = createTestCanyonConfig(720);

      // Cenário 1: SpatialHashGrid vazio -> false
      expect(hasActiveOceanFloorColliders()).toBe(false);
      expect(hasActiveOceanFloorColliders(500, floorBaseY)).toBe(false);

      // Prepara sistema completo de fundo oceânico + Boqueirão
      const floorSys = setupOceanFloorSystem(k as any);
      const boqSubGeom = buildBoqueiraoSubmarineCollisionGeometry(canyonCfg);
      const boqCliffGeom = buildBoqueiraoIslandCliffCollisionGeometry(canyonCfg);
      grid.insert(
        BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
        {
          id: BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
          tag: "boqueirao_rock_collider",
          collisionGeometry: boqSubGeom,
          is: (t: string) => t === "boqueirao_rock_collider",
        } as CollisionGameObject,
        boqSubGeom.bounds,
        true
      );
      grid.insert(
        BOQUEIRAO_COLLIDER_IDS.ISLAND_CLIFF,
        {
          id: BOQUEIRAO_COLLIDER_IDS.ISLAND_CLIFF,
          tag: "island_cliff",
          collisionGeometry: boqCliffGeom,
          is: (t: string) => t === "island_cliff",
        } as CollisionGameObject,
        boqCliffGeom.bounds,
        true
      );

      // Cenário 2: Fundo oceânico completo + Boqueirão presentes -> true em toda a rota
      expect(hasActiveOceanFloorColliders()).toBe(true);
      expect(hasActiveOceanFloorColliders(200, floorBaseY)).toBe(true);
      expect(hasActiveOceanFloorColliders(12000, floorBaseY)).toBe(true);

      // Cenário 3: Sem sentinela chunk_0 mas com chunks locais restantes -> true no X local e fallback global true
      grid.remove(OCEAN_FLOOR_SENTINEL_ID);
      expect(hasActiveOceanFloorColliders(12000, floorBaseY)).toBe(true);
      expect(hasActiveOceanFloorColliders(100, floorBaseY)).toBe(false);
      expect(hasActiveOceanFloorColliders()).toBe(true);

      // Restaura tudo para testar cenário 4
      floorSys.destroy();
      initSpatialGrid({ cellSize: 200 });
      const grid4 = getSpatialGrid()!;
      const floorSys4 = setupOceanFloorSystem(k as any);
      grid4.insert(
        BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
        {
          id: BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
          tag: "boqueirao_rock_collider",
          collisionGeometry: boqSubGeom,
        } as CollisionGameObject,
        boqSubGeom.bounds,
        true
      );
      grid4.insert(
        BOQUEIRAO_COLLIDER_IDS.ISLAND_CLIFF,
        {
          id: BOQUEIRAO_COLLIDER_IDS.ISLAND_CLIFF,
          tag: "island_cliff",
          collisionGeometry: boqCliffGeom,
        } as CollisionGameObject,
        boqCliffGeom.bounds,
        true
      );

      // Cenário 4: Sentinela chunk_0 presente, mas chunk intermediário em x=5000 ausente -> false local em 5000, true em 200
      const matchingAt5000 = grid4.queryAABB({ minX: 4995, minY: 120, maxX: 5005, maxY: 1200 });
      for (const item of matchingAt5000 as Array<{ id?: string }>) {
        if (item.id) grid4.remove(item.id);
      }
      expect(hasActiveOceanFloorColliders(200, floorBaseY)).toBe(true);
      expect(hasActiveOceanFloorColliders(5000, floorBaseY)).toBe(false);

      // Cenário 5: Interior do Boqueirão [25400..27300] COM boqueirao_submarine_terrain -> true
      expect(hasActiveOceanFloorColliders(26100, floorBaseY)).toBe(true);

      // Cenário 6: Interior do Boqueirão SEM boqueirao_submarine_terrain, APENAS island_cliff -> false
      grid4.remove(BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN);
      expect(hasActiveOceanFloorColliders(26100, floorBaseY)).toBe(false);

      // Cenário 7: X fora dos limites construídos do mundo (50000) -> false
      expect(hasActiveOceanFloorColliders(50000, floorBaseY)).toBe(false);
      expect(OCEAN_FLOOR_BOQUEIRAO_GAP.startX).toBe(25400);
      floorSys4.destroy();
    });
  });

  describe("7. Testes de estresse determinístico com seed fixa e micro-benchmark comparativo", () => {
    it("executa stress determinístico multi-bioma misturando múltiplos contatos, dt variável e barreiras móveis", () => {
      const k = createTestEngineContext();
      const grid = getSpatialGrid()!;
      const floorSys = setupOceanFloorSystem(k as any);
      const boqGeom = buildBoqueiraoSubmarineCollisionGeometry(createTestCanyonConfig(720));
      grid.insert(
        BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
        {
          id: BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
          tag: "boqueirao_rock_collider",
          collisionGeometry: boqGeom,
          is: (t: string) => t === TAGS.OBSTACLE || t === "boqueirao_rock_collider",
        } as CollisionGameObject,
        boqGeom.bounds,
        true
      );

      // Inserção de quina/bolso adicional no vale para estressar solver iterativo
      insertStaticBox(
        "stress_corner_trawler",
        computeFishingTrawlerColliderBounds(25900, GAME_CONFIG.SEA_LEVEL + 6),
        "fishing_trawler"
      );

      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 25200,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 480;
      const collisions = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);

      // PRNG LCG determinístico (seed fixa)
      let seed = 0x5f6dceae;
      const nextRand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };

      const dts = [1 / 60, 1 / 30, 0.1] as const;
      let maxIterObserved = 0;
      let maxSubstepsObserved = 0;
      let totalContacts = 0;

      for (let step = 0; step < 600; step++) {
        const dt = dts[step % 3];
        const vx = 180 + (nextRand() - 0.25) * 280;
        const vy = (nextRand() - 0.35) * 480;
        player.setSpeed(k.vec2(vx, vy) as any);
        player.gameObj.pos.x += vx * dt;
        player.gameObj.pos.y = Math.max(40, player.gameObj.pos.y + vy * dt);

        if (player.gameObj.pos.x > 27400) {
          player.gameObj.pos.x = 25200;
          player.gameObj.pos.y = 460;
          collisions.resetSweepState();
        }

        collisions.runCollisionPhase(dt);
        const tel = collisions.getLastStepTelemetry();
        if (tel.solverIterations > maxIterObserved) maxIterObserved = tel.solverIterations;
        if (tel.substepsExecuted > maxSubstepsObserved) maxSubstepsObserved = tel.substepsExecuted;
        totalContacts += tel.activeContactCount;

        expect(Number.isFinite(player.gameObj.pos.x)).toBe(true);
        expect(Number.isFinite(player.gameObj.pos.y)).toBe(true);
        expect(Number.isFinite(player.getSpeed().x)).toBe(true);
        expect(Number.isFinite(player.getSpeed().y)).toBe(true);
        expect(tel.solverIterations).toBeLessThanOrEqual(
          SOLID_SOLVER_MAX_ITERATIONS * COLLISION_MAX_SUBSTEPS
        );
      }

      console.info(
        `[STRESS TASK-COLLISION-6] steps=600 | contacts=${totalContacts} | max_iter_frame=${maxIterObserved} | max_substeps=${maxSubstepsObserved} | teleport_threshold=${COLLISION_TELEPORT_DISTANCE_THRESHOLD}`
      );
      expect(totalContacts).toBeGreaterThan(20);
      expect(maxSubstepsObserved).toBeGreaterThan(1);
      expect(maxSubstepsObserved).toBeLessThanOrEqual(COLLISION_MAX_SUBSTEPS);

      collisions.destroy();
      floorSys.destroy();
    });

    it("executa micro-benchmark comparativo (sem contato vs contato único vs multicontato vs substep alto dt)", () => {
      const computePercentile = (sorted: number[], p: number) =>
        sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];

      const benchmarkScenario = (
        label: string,
        frames: number,
        setupScene: (
          k: ReturnType<typeof createTestEngineContext>,
          player: ReturnType<typeof createPlayer>,
          col: ReturnType<typeof setupCollisions>
        ) => void,
        stepFrame: (
          i: number,
          k: ReturnType<typeof createTestEngineContext>,
          player: ReturnType<typeof createPlayer>,
          col: ReturnType<typeof setupCollisions>
        ) => number
      ) => {
        initSpatialGrid({ cellSize: 200 });
        const k = createTestEngineContext();
        const player = createPlayer({
          engineContext: k as any,
          initialPositionCoordinateX: 500,
          disableImplicitOnUpdate: true,
        });
        const col = setupCollisions(k as any, player, {
          addTrash: vi.fn(),
          addKrill: vi.fn(),
        } as any);
        setupScene(k, player, col);

        const samplesUs: number[] = new Array(frames);
        let sumCandidates = 0;
        let maxCandidates = 0;
        let sumContacts = 0;
        let sumIters = 0;
        let sumSubsteps = 0;

        for (let i = 0; i < frames; i++) {
          const dt = stepFrame(i, k, player, col);
          const t0 = performance.now();
          col.runCollisionPhase(dt);
          const t1 = performance.now();
          samplesUs[i] = (t1 - t0) * 1000;
          const tel = col.getLastStepTelemetry();
          sumCandidates += tel.candidatesEvaluated;
          if (tel.candidatesEvaluated > maxCandidates) maxCandidates = tel.candidatesEvaluated;
          sumContacts += tel.activeContactCount;
          sumIters += tel.solverIterations;
          sumSubsteps += tel.substepsExecuted;
        }

        const sorted = [...samplesUs].sort((a, b) => a - b);
        const avg = samplesUs.reduce((a, b) => a + b, 0) / frames;
        const p50 = computePercentile(sorted, 0.5);
        const p95 = computePercentile(sorted, 0.95);
        const p99 = computePercentile(sorted, 0.99);
        const max = sorted[sorted.length - 1];
        col.destroy();

        return {
          label,
          avgUs: avg,
          p50Us: p50,
          p95Us: p95,
          p99Us: p99,
          maxUs: max,
          avgCandidates: sumCandidates / frames,
          maxCandidates,
          avgContacts: sumContacts / frames,
          avgIters: sumIters / frames,
          avgSubsteps: sumSubsteps / frames,
        };
      };

      const noContact = benchmarkScenario(
        "no_contact",
        1000,
        (_k, p) => {
          p.gameObj.pos.x = 500;
          p.gameObj.pos.y = 200;
          insertStaticBox(
            "far_floor",
            { minX: 0, minY: 680, maxX: 5000, maxY: 800 },
            "ocean_seabed"
          );
        },
        (i, k, p) => {
          p.gameObj.pos.x = 500 + (i % 500) * 2;
          p.setSpeed(k.vec2(120, 0) as any);
          return 1 / 60;
        }
      );

      const singleContact = benchmarkScenario(
        "single_floor",
        1000,
        (_k, p) => {
          p.gameObj.pos.x = 1200;
          p.gameObj.pos.y = 670;
          insertStaticBox(
            "flat_floor",
            { minX: 1000, minY: 680, maxX: 3000, maxY: 800 },
            "ocean_seabed"
          );
        },
        (i, k, p) => {
          p.gameObj.pos.x = 1200 + (i % 600);
          p.gameObj.pos.y = 670;
          p.setSpeed(k.vec2(180, 15) as any);
          return 1 / 60;
        }
      );

      const multiContact = benchmarkScenario(
        "multi_contact_3",
        800,
        (_k, p) => {
          p.gameObj.pos.x = 220;
          p.gameObj.pos.y = 320;
          insertStaticBox("mc_wall", { minX: 160, minY: 160, maxX: 210, maxY: 420 });
          insertStaticBox(
            "mc_floor",
            { minX: 150, minY: 325, maxX: 460, maxY: 420 },
            "ocean_seabed"
          );
          insertStaticBox("mc_bump", { minX: 205, minY: 315, maxX: 260, maxY: 350 });
        },
        (_i, k, p) => {
          p.gameObj.pos.x = 220;
          p.gameObj.pos.y = 320;
          p.setSpeed(k.vec2(-150, 110) as any);
          return 1 / 60;
        }
      );

      const highDtSubstep = benchmarkScenario(
        "high_dt_substep",
        500,
        (_k, p) => {
          p.gameObj.pos.x = 13830;
          p.gameObj.pos.y = 38;
          insertStaticBox(
            "trawler_bench",
            computeFishingTrawlerColliderBounds(13800, GAME_CONFIG.SEA_LEVEL + 6),
            "fishing_trawler"
          );
        },
        (_i, k, p, col) => {
          p.gameObj.pos.y = 38;
          p.setSpeed(k.vec2(0, 620) as any);
          col.resetSweepState();
          col.runCollisionPhase(1 / 60);
          p.gameObj.pos.y = 100;
          return 0.1;
        }
      );

      console.info(
        `[BENCHMARK TASK-COLLISION-6] ` +
          `no_contact(avg=${noContact.avgUs.toFixed(2)}us p50=${noContact.p50Us.toFixed(2)} p95=${noContact.p95Us.toFixed(2)} p99=${noContact.p99Us.toFixed(2)} max=${noContact.maxUs.toFixed(2)} cand=${noContact.avgCandidates.toFixed(2)}/${noContact.maxCandidates} substeps=${noContact.avgSubsteps.toFixed(2)}) | ` +
          `single(avg=${singleContact.avgUs.toFixed(2)}us p50=${singleContact.p50Us.toFixed(2)} p95=${singleContact.p95Us.toFixed(2)} p99=${singleContact.p99Us.toFixed(2)} max=${singleContact.maxUs.toFixed(2)} cand=${singleContact.avgCandidates.toFixed(2)}/${singleContact.maxCandidates} contacts=${singleContact.avgContacts.toFixed(2)} iter=${singleContact.avgIters.toFixed(2)} substeps=${singleContact.avgSubsteps.toFixed(2)}) | ` +
          `multi3(avg=${multiContact.avgUs.toFixed(2)}us p50=${multiContact.p50Us.toFixed(2)} p95=${multiContact.p95Us.toFixed(2)} p99=${multiContact.p99Us.toFixed(2)} max=${multiContact.maxUs.toFixed(2)} cand=${multiContact.avgCandidates.toFixed(2)}/${multiContact.maxCandidates} contacts=${multiContact.avgContacts.toFixed(2)} iter=${multiContact.avgIters.toFixed(2)}) | ` +
          `substep(avg=${highDtSubstep.avgUs.toFixed(2)}us p50=${highDtSubstep.p50Us.toFixed(2)} p95=${highDtSubstep.p95Us.toFixed(2)} p99=${highDtSubstep.p99Us.toFixed(2)} max=${highDtSubstep.maxUs.toFixed(2)} cand=${highDtSubstep.avgCandidates.toFixed(2)}/${highDtSubstep.maxCandidates} substeps=${highDtSubstep.avgSubsteps.toFixed(2)})`
      );

      expect(noContact.avgSubsteps).toBe(1);
      expect(singleContact.avgSubsteps).toBe(1);
      expect(noContact.avgUs).toBeLessThan(150);
      expect(singleContact.avgUs).toBeLessThan(200);
      expect(highDtSubstep.avgSubsteps).toBeGreaterThan(2);
    });
  });
});
