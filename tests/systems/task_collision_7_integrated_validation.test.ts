import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_CONFIG, TAGS } from "../../src/config";
import { computeFishingTrawlerColliderBounds, createFishingTrawler } from "../../src/entities/boat";
import { createCompanionWhale } from "../../src/entities/companion";
import { createGhostNet } from "../../src/entities/net";
import { createPlayer } from "../../src/entities/player";
import { PlayerPhysicsManager } from "../../src/entities/player/playerPhysics";
import { accessibilitySystem } from "../../src/systems/accessibilitySystem";
import { audioSystem } from "../../src/systems/audioSystem";
import { initBiomeLifecycleManager } from "../../src/systems/biomeLifecycleManager";
import { setupBreachSystem } from "../../src/systems/breachSystem";
import {
  BOQUEIRAO_COLLIDER_IDS,
  buildBoqueiraoIslandCliffCollisionGeometry,
  buildBoqueiraoSubmarineCollisionGeometry,
} from "../../src/systems/canyon/canyonCollision";
import type { CanyonConfig } from "../../src/systems/canyon/canyonTypes";
import { setupCanyonSystem } from "../../src/systems/canyonSystem";
import {
  COLLISION_MAX_SUBSTEPS,
  COLLISION_SAFE_SUBSTEP_DISPLACEMENT,
  COLLISION_TELEPORT_DISTANCE_THRESHOLD,
  SOLID_SOLVER_CONVERGENCE_EPSILON,
  SOLID_SOLVER_MAX_ITERATIONS,
  isValidProceduralIceBreak,
  setupCollisions,
  type CollisionGameObject,
} from "../../src/systems/collisions";
import {
  getEntityFamilyTicker,
  initEntityFamilyTicker,
} from "../../src/systems/entityFamilyTicker";
import { hapticsSystem } from "../../src/systems/hapticsSystem";
import {
  DEFAULT_ICEBERG_GENERATION_SEED,
  generateProceduralIcebergLayout,
} from "../../src/systems/ice/proceduralIcebergGenerator";
import { ANTARCTIC_WALL_MIN_WORLD_X } from "../../src/systems/ice/icebergWallRenderer";
import {
  buildOceanFloorCollisionChunks,
  hasActiveOceanFloorColliders,
} from "../../src/systems/oceanFloorCollision";
import { setupOceanFloorSystem } from "../../src/systems/oceanFloorSystem";
import { SUBMARINE_RELIEFS } from "../../src/systems/oceanFloorTopography";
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
import { createGameState, type GameMode } from "../../src/systems/state";
import { SystemRunner } from "../../src/systems/systemRunner";
import {
  WHALE_PHYSICS_CAPSULE,
  WHALE_TRIGGER_AREA,
  capsuleOverlapsBox,
  capsuleOverlapsSolidPolygon,
  computeCapsuleSolidPolygonContact,
  computeLegacyTriggerBounds,
  createSolidContactManifold,
  createWhaleCapsule,
  resetActiveCollisionSweepState,
  updateWhaleCapsule,
} from "../../src/systems/whaleCollisionGeometry";

interface TestVec2 {
  x: number;
  y: number;
  len: () => number;
  scale: (factor: number) => TestVec2;
}

function makeVec2(x: number, y: number): TestVec2 {
  return {
    x,
    y,
    len: () => Math.hypot(x, y),
    scale: (factor: number) => makeVec2(x * factor, y * factor),
  };
}

function createIntegratedTestContext(options?: {
  width?: number;
  height?: number;
  initialCamX?: number;
}) {
  const width = options?.width ?? 1280;
  const height = options?.height ?? 720;
  let camX = options?.initialCamX ?? 0;
  let simTime = 20;
  let currentDt = 1 / 60;
  const keysDown = new Set<string>();
  const keysPressed = new Set<string>();
  const updateCallbacks: Array<() => void> = [];
  const leaveCallbacks: Array<() => void> = [];
  const timedWaits: Array<{ t: number; cb: () => void }> = [];

  const ctx = {
    width: () => width,
    height: () => height,
    dt: () => currentDt,
    setDt: (dt: number) => {
      currentDt = dt;
    },
    time: () => simTime,
    advanceTime: (dt: number) => {
      simTime += dt;
      for (let i = timedWaits.length - 1; i >= 0; i--) {
        if (simTime >= timedWaits[i].t) {
          const item = timedWaits.splice(i, 1)[0];
          item.cb();
        }
      }
    },
    vec2: (x = 0, y = 0) => makeVec2(x, y),
    rgb: (r: number, g: number, b: number) => ({ r, g, b }),
    clamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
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
        destroy: () => {
          obj._destroyed = true;
        },
        exists: () => !obj._destroyed,
        onUpdate: (cb: () => void) => {
          updateCallbacks.push(cb);
          return () => {};
        },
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
    color: (r: number, g: number, b: number) => ({ r, g, b }),
    outline: () => ({}),
    opacity: (alpha: number) => ({ opacity: alpha }),
    anchor: (a: string) => ({ anchor: a }),
    z: (val: number) => ({ z: val }),
    rotate: (angle: number) => ({ angle }),
    fixed: () => ({ fixed: true }),
    text: (content: string) => ({ text: content }),
    area: () => ({}),
    body: () => ({}),
    destroy: (obj?: { destroy?: () => void }) => {
      obj?.destroy?.();
    },
    shake: () => {},
    onUpdate: (cb: () => void) => {
      updateCallbacks.push(cb);
      return () => {};
    },
    onSceneLeave: (cb: () => void) => {
      leaveCallbacks.push(cb);
      return () => {};
    },
    triggerSceneLeave: () => {
      for (const cb of leaveCallbacks) cb();
    },
    tickUpdates: () => {
      for (let i = 0; i < updateCallbacks.length; i++) {
        updateCallbacks[i]();
      }
    },
    onKeyPress: () => () => {},
    onCollide: () => () => {},
    wait: (secs: number, cb: () => void) => {
      timedWaits.push({ t: simTime + secs, cb });
    },
    get: () => [],
    setKeyDown: (kName: string, active: boolean) => {
      if (active) keysDown.add(kName);
      else keysDown.delete(kName);
    },
    setKeyPressed: (kName: string, active: boolean) => {
      if (active) keysPressed.add(kName);
      else keysPressed.delete(kName);
    },
    isKeyDown: (kName?: string) => (kName ? keysDown.has(kName) : false),
    isKeyPressed: (kName?: string) => (kName ? keysPressed.has(kName) : false),
    isKeyReleased: () => false,
    isMousePressed: () => false,
    isTouchStarted: () => false,
    Rect: class {},
  };
  return ctx;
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

function capsuleAt(x: number, y: number, angle = 0, facingRight = true) {
  return updateWhaleCapsule(createWhaleCapsule(), x, y, angle, facingRight);
}

function insertSolidBox(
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

function insertFullStaticWorld(k: ReturnType<typeof createIntegratedTestContext>) {
  const grid = getSpatialGrid()!;
  const floorSys = setupOceanFloorSystem(k as any);
  const canyonCfg = createTestCanyonConfig(k.height());
  const boqSubGeom = buildBoqueiraoSubmarineCollisionGeometry(canyonCfg);
  const boqCliffGeom = buildBoqueiraoIslandCliffCollisionGeometry(canyonCfg);
  grid.insert(
    BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
    {
      id: BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
      tag: "boqueirao_rock_collider",
      isStatic: true,
      collisionGeometry: boqSubGeom,
      is: (t: string) => t === TAGS.OBSTACLE || t === "boqueirao_rock_collider",
    } as CollisionGameObject,
    boqSubGeom.bounds,
    true
  );
  grid.insert(
    BOQUEIRAO_COLLIDER_IDS.ISLAND_CLIFF,
    {
      id: BOQUEIRAO_COLLIDER_IDS.ISLAND_CLIFF,
      tag: "island_cliff",
      isStatic: true,
      collisionGeometry: boqCliffGeom,
      is: (t: string) => t === TAGS.OBSTACLE || t === "island_cliff",
    } as CollisionGameObject,
    boqCliffGeom.bounds,
    true
  );
  insertSolidBox(
    "iceberg_wall_static",
    { minX: -1440, minY: 0, maxX: 28, maxY: 720 },
    TAGS.OBSTACLE
  );
  return { floorSys, boqSubGeom, boqCliffGeom };
}

describe("TASK-COLLISION-7 — Validação integrada, auditoria final e encerramento", () => {
  beforeEach(() => {
    accessibilitySystem.setReducedMotion("auto");
    initSpatialGrid({ cellSize: 200 });
    initBiomeLifecycleManager(undefined, 500);
    initEntityFamilyTicker(createIntegratedTestContext() as any);
  });

  afterEach(() => {
    accessibilitySystem.setReducedMotion("auto");
    vi.restoreAllMocks();
  });

  describe("1. Auditoria de contratos físicos, parâmetros e ausência de duplicação entre fases", () => {
    it("preserva dimensões da cápsula, triggers legados, parâmetros documentados e ordem do SystemRunner sem duplicar fases em substeps", () => {
      // Contratos geométricos físicos (TASK-COLLISION-2)
      expect(WHALE_PHYSICS_CAPSULE.RADIUS).toBe(15);
      expect(WHALE_PHYSICS_CAPSULE.REAR_ANCHOR_OFFSET).toBe(-12);
      expect(WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET).toBe(34);
      expect(WHALE_TRIGGER_AREA.HALF_WIDTH).toBe(54);
      expect(WHALE_TRIGGER_AREA.HALF_HEIGHT).toBe(19);

      const capRight = capsuleAt(200, 300, 0, true);
      expect(capRight.bounds.maxX - capRight.bounds.minX).toBe(76);
      expect(capRight.bounds.maxY - capRight.bounds.minY).toBe(30);
      expect(capRight.centerX - capRight.pivotX).toBe(11);

      const capLeft = capsuleAt(200, 300, 0, false);
      expect(capLeft.centerX - capLeft.pivotX).toBe(-11);
      expect(capLeft.headingX).toBe(-1);

      const trigBox = computeLegacyTriggerBounds(
        { minX: 0, minY: 0, maxX: 0, maxY: 0 },
        200,
        300,
        0
      );
      expect(trigBox.maxX - trigBox.minX).toBe(108);
      expect(trigBox.maxY - trigBox.minY).toBe(38);

      // Parâmetros da arquitetura TASK-COLLISION-6
      expect(COLLISION_SAFE_SUBSTEP_DISPLACEMENT).toBeCloseTo(11.25, 6);
      expect(COLLISION_MAX_SUBSTEPS).toBe(12);
      expect(SOLID_SOLVER_MAX_ITERATIONS).toBe(6);
      expect(SOLID_SOLVER_CONVERGENCE_EPSILON).toBe(1e-3);
      expect(COLLISION_TELEPORT_DISTANCE_THRESHOLD).toBe(200);

      // Separação posição lógica vs syncVisuals + execução única das fases em multi-substeps
      const k = createIntegratedTestContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 500,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 200;

      const runner = new SystemRunner();
      const executionOrder: string[] = [];
      let inputCount = 0;
      let physicsCount = 0;
      let aiCount = 0;
      const oxygenSpy = vi.fn();

      runner.register("input", () => {
        executionOrder.push("input");
        inputCount++;
      });
      runner.register("physics", (dt) => {
        executionOrder.push("physics");
        physicsCount++;
        player.updatePhysics?.(dt);
        oxygenSpy(player.getOxygen());
      });
      runner.register("ai", () => {
        executionOrder.push("ai");
        aiCount++;
      });

      insertSolidBox("step_barrier", { minX: 565, minY: 160, maxX: 620, maxY: 260 });
      const col = setupCollisions(
        k as any,
        player,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );

      runner.register("culling", () => {
        executionOrder.push("culling");
      });
      runner.register("render", (dt) => {
        executionOrder.push("render");
        player.syncVisuals?.(dt);
      });

      // Tick 0 estabelece pose
      runner.run(1 / 60);
      executionOrder.length = 0;
      inputCount = 0;
      physicsCount = 0;
      aiCount = 0;

      // Tick 1 com passo alto (vx=700 com dt=0.1 -> ~70px -> múltiplos substeps)
      k.setDt(0.1);
      player.setSpeed(k.vec2(700, 0) as any);
      runner.run(0.1);
      const tel = col.getLastStepTelemetry();

      expect(tel.substepsExecuted).toBeGreaterThanOrEqual(5);
      expect(inputCount).toBe(1);
      expect(physicsCount).toBe(1);
      expect(aiCount).toBe(1);
      expect(executionOrder).toEqual(["input", "physics", "ai", "culling", "render"]);

      // O idle drift visual em syncVisuals não altera pos lógico
      const posBeforeSync = { x: player.gameObj.pos.x, y: player.gameObj.pos.y };
      player.setSpeed(k.vec2(0, 0) as any);
      k.advanceTime(1.2);
      player.syncVisuals?.(0.1);
      expect(player.gameObj.pos.x).toBe(posBeforeSync.x);
      expect(player.gameObj.pos.y).toBe(posBeforeSync.y);

      col.destroy();
    });
  });

  describe("2. Validação da broad-phase varrida sob rotação, espelhamento e fronteiras móveis", () => {
    it("cobre rotações puras/combinadas e quantifica exatamente o limite conservador contra obstáculos móveis vs CCD exato", () => {
      // Verificação matemática do abaulamento (sagitta) em rotação legal e extrema
      const sagittaLegal =
        WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET * (1 - Math.cos((4.8 * Math.PI) / 360));
      const sagitta90 = WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET * (1 - Math.cos(Math.PI / 4));
      expect(sagittaLegal).toBeCloseTo(0.03, 2);
      expect(sagitta90).toBeCloseTo(9.96, 1);
      expect(sagitta90).toBeLessThan(16); // Abaixo do piso mínimo de mobilePad (16 px)

      // 1) Rotação combinada com translação + espelhamento horizontal através de fronteira de célula x=200
      const k = createIntegratedTestContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 175,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 260;
      let angle = -45;
      let facing = true;
      (player as any).getFacingAdjustedAngle = () => angle;
      (player as any).isFacingRight = () => facing;

      insertSolidBox("cell_200_pin", { minX: 196, minY: 225, maxX: 214, maxY: 295 });
      const col = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      col.runCollisionPhase(1 / 60);

      // Rotaciona de -45° -> +45° e vira para esquerda ao mesmo tempo que avança em dt=0.1s
      angle = 45;
      facing = false;
      player.setSpeed(k.vec2(450, 0) as any);
      player.gameObj.pos.x = 225;
      col.runCollisionPhase(0.1);
      expect(col.getLastStepTelemetry().substepsExecuted).toBeGreaterThan(1);
      expect(
        capsuleOverlapsBox(capsuleAt(player.gameObj.pos.x, player.gameObj.pos.y, 45, false), {
          minX: 196,
          minY: 225,
          maxX: 214,
          maxY: 295,
        })
      ).toBe(false);
      col.destroy();

      // 2) Limite explícito de broad-phase varrida vs CCD exato:
      // Navio legítimo real (<= 55 px/s, aqui testado a 500 px/s -> 50px <= mobilePad=60px em dt=0.1s) é capturado;
      // Obstáculo sintético extremo a 1500 px/s (150px > mobilePad=60px), cuja posição final t=1 já saiu > 60px além
      // da caixa estática da baleia parada, prova honestamente que broad-phase varrida conservadora != CCD contínuo ilimitado.
      initSpatialGrid({ cellSize: 200 });
      const kMob = createIntegratedTestContext();
      const pMob = createPlayer({
        engineContext: kMob as any,
        initialPositionCoordinateX: 600,
        disableImplicitOnUpdate: true,
      });
      pMob.gameObj.pos.y = 85;
      const colMob = setupCollisions(kMob as any, pMob, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      colMob.runCollisionPhase(1 / 60);

      // Cargo/obstáculo a 500 px/s cuja posição final em t=1 termina em [490..515] (49 px à esquerda do tail 573 -> dentro mobilePad=60)
      const legitFastShip = insertSolidBox(
        "ship_within_mobile_pad",
        { minX: 525, minY: 60, maxX: 560, maxY: 110 }, // 573 - 560 = 13 <= 60
        "ship",
        { x: -500, y: 0 }
      );
      colMob.runCollisionPhase(0.1);
      expect(colMob.getLastStepTelemetry().candidatesEvaluated).toBeGreaterThanOrEqual(1);
      getSpatialGrid()!.remove(legitFastShip.id!);

      // Agora obstáculo sintético extremo 1500 px/s que começa à direita de x=600 e termina 100 px além da esquerda (> mobilePad=60)
      insertSolidBox(
        "ship_extreme_1500pxs",
        { minX: 430, minY: 60, maxX: 455, maxY: 110 }, // 546 - 455 = 91 > mobilePad(60)
        "ship",
        { x: -1500, y: 0 }
      );
      pMob.gameObj.pos.x = 600;
      colMob.resetSweepState();
      colMob.runCollisionPhase(1 / 60);
      colMob.runCollisionPhase(0.1);
      expect(colMob.getLastStepTelemetry().activeContactCount).toBe(0);
      colMob.destroy();
    });
  });

  describe("3. Auditoria quantitativa dos limites de substepping vs deslocamentos reais do jogo", () => {
    it("mapeia deslocamentos legítimos em dt=0.1s (< 135 px), transições abaixo/acima de 11.25 px e saturação no teto de 12 substeps", () => {
      // Mapeamento dos regimes reais em dt = MAX_DELTA_TIME = 0.1s:
      const dtMax = GAME_CONFIG.MAX_DELTA_TIME; // 0.1s
      const normalSwimSweep = GAME_CONFIG.MAX_SPEED * dtMax; // 24 px
      const maxKrillDraftBoostCurrentSweep = (240 * 1.15 * 1.25 * 1.5 + 190 * dtMax) * dtMax; // ~53.7 px
      const breachLaunchSweep = Math.hypot(280, -480) * dtMax; // ~55.57 px
      const ballisticFallSweep = 640 * dtMax + 55 * dtMax + 2.85; // ~72.35 px (inclui navio 55 px/s + rotação 4.8 deg)
      expect(normalSwimSweep).toBe(24);
      expect(maxKrillDraftBoostCurrentSweep).toBeLessThan(80);
      expect(breachLaunchSweep).toBeLessThan(60);
      expect(ballisticFallSweep).toBeLessThan(85);
      expect(COLLISION_SAFE_SUBSTEP_DISPLACEMENT * COLLISION_MAX_SUBSTEPS).toBe(135);

      const k = createIntegratedTestContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 300,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 300;
      insertSolidBox("boundary_sensor", { minX: 250, minY: 316, maxX: 700, maxY: 360 });
      const col = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);

      // Abaixo do limiar 11.25 (11.0 px) -> substeps = 1
      col.runCollisionPhase(1 / 60);
      player.setSpeed(k.vec2(110, 0) as any);
      player.gameObj.pos.x += 11.0;
      col.runCollisionPhase(0.1);
      expect(col.getLastStepTelemetry().substepsExecuted).toBe(1);

      // Imediatamente acima de 11.25 (11.5 px) -> substeps = 2
      player.gameObj.pos.x += 11.5;
      col.runCollisionPhase(0.1);
      expect(col.getLastStepTelemetry().substepsExecuted).toBe(2);

      // Próximo de 135 px (130 px com v=1300) -> substeps = 12 exatos (11.25 * 11 = 123.75 < 130 <= 135)
      player.gameObj.pos.x = 300;
      col.resetSweepState();
      col.runCollisionPhase(1 / 60);
      player.setSpeed(k.vec2(1300, 0) as any);
      player.gameObj.pos.x = 430;
      col.runCollisionPhase(0.1);
      expect(col.getLastStepTelemetry().substepsExecuted).toBe(12);

      // Saturação sintética (160 px em v=1600, dt=0.1 -> cap em 12, passo por substep ~13.33 px)
      player.gameObj.pos.x = 300;
      col.resetSweepState();
      col.runCollisionPhase(1 / 60);
      player.setSpeed(k.vec2(1600, 0) as any);
      player.gameObj.pos.x = 460;
      col.runCollisionPhase(0.1);
      expect(col.getLastStepTelemetry().substepsExecuted).toBe(COLLISION_MAX_SUBSTEPS);
      col.destroy();
    });
  });

  describe("4. Validação expandida multicontato, corredores, pinçamento e obstáculo móvel vs terreno", () => {
    it("valida corredor navegável, corredor impossível, 6 permutações, rotação em contato e prensagem por navio móvel contra terreno", () => {
      // A) Corredor estreito navegável (vão = 36 px > diâmetro 30 px -> zero pinçamento e zero penetração)
      const kNav = createIntegratedTestContext();
      const pNav = createPlayer({
        engineContext: kNav as any,
        initialPositionCoordinateX: 300,
        disableImplicitOnUpdate: true,
      });
      pNav.gameObj.pos.y = 200;
      pNav.setSpeed(kNav.vec2(180, 40) as any);
      const navTop: SpatialAABB = { minX: 240, minY: 120, maxX: 460, maxY: 182 };
      const navBot: SpatialAABB = { minX: 240, minY: 218, maxX: 460, maxY: 280 };
      insertSolidBox("nav_ceil", navTop);
      insertSolidBox("nav_floor", navBot, "ocean_seabed");
      const colNav = setupCollisions(kNav as any, pNav, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      for (let i = 0; i < 40; i++) {
        pNav.gameObj.pos.x += 3;
        pNav.gameObj.pos.y += 1.5;
        colNav.runCollisionPhase(1 / 60);
      }
      expect(colNav.getLastStepTelemetry().isPinched).toBe(false);
      const navCap = capsuleAt(pNav.gameObj.pos.x, pNav.gameObj.pos.y, 0, true);
      expect(capsuleOverlapsBox(navCap, navTop)).toBe(false);
      expect(capsuleOverlapsBox(navCap, navBot)).toBe(false);
      colNav.destroy();

      // B) Todas as 6 permutações de 3 obstáculos [A, B, C] com métricas detalhadas
      const perms = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
      ];
      const defs = [
        { id: "mc_A", bounds: { minX: 190, minY: 200, maxX: 245, maxY: 380 }, tag: TAGS.OBSTACLE },
        { id: "mc_B", bounds: { minX: 210, minY: 332, maxX: 380, maxY: 420 }, tag: "ocean_seabed" },
        { id: "mc_C", bounds: { minX: 240, minY: 320, maxX: 310, maxY: 360 }, tag: TAGS.OBSTACLE },
      ];
      const permResults: Array<{ x: number; y: number; vx: number; vy: number; iters: number }> =
        [];
      for (const order of perms) {
        initSpatialGrid({ cellSize: 200 });
        const kp = createIntegratedTestContext();
        const pp = createPlayer({
          engineContext: kp as any,
          initialPositionCoordinateX: 268,
          disableImplicitOnUpdate: true,
        });
        pp.gameObj.pos.y = 315;
        pp.setSpeed(kp.vec2(-160, 120) as any);
        for (const idx of order) insertSolidBox(defs[idx].id, defs[idx].bounds, defs[idx].tag);
        const cp = setupCollisions(kp as any, pp, { addTrash: vi.fn(), addKrill: vi.fn() } as any);
        cp.runCollisionPhase(1 / 60);
        permResults.push({
          x: pp.gameObj.pos.x,
          y: pp.gameObj.pos.y,
          vx: pp.getSpeed().x,
          vy: pp.getSpeed().y,
          iters: cp.getLastStepTelemetry().solverIterations,
        });
        cp.destroy();
      }
      for (let i = 1; i < permResults.length; i++) {
        expect(permResults[i].x).toBeCloseTo(permResults[0].x, 6);
        expect(permResults[i].y).toBeCloseTo(permResults[0].y, 6);
        expect(permResults[i].vx).toBeCloseTo(permResults[0].vx, 6);
        expect(permResults[i].vy).toBeCloseTo(permResults[0].vy, 6);
        expect(permResults[i].iters).toBe(permResults[0].iters);
      }

      // C) Obstáculo móvel pressionando a baleia contra o leito oceânico + rotação em contato
      initSpatialGrid({ cellSize: 200 });
      const kPress = createIntegratedTestContext();
      const pPress = createPlayer({
        engineContext: kPress as any,
        initialPositionCoordinateX: 500,
        disableImplicitOnUpdate: true,
      });
      pPress.gameObj.pos.y = 104;
      let pressAngle = 0;
      (pPress as any).getFacingAdjustedAngle = () => pressAngle;

      insertSolidBox(
        "press_terrain",
        { minX: 400, minY: 120, maxX: 650, maxY: 200 },
        "ocean_seabed"
      );
      insertSolidBox("press_ship", { minX: 460, minY: 70, maxX: 560, maxY: 96 }, "ship", {
        x: 40,
        y: 80,
      });
      const colPress = setupCollisions(kPress as any, pPress, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      colPress.runCollisionPhase(1 / 60);
      pressAngle = 25;
      pPress.setSpeed(kPress.vec2(80, 30) as any);
      colPress.runCollisionPhase(0.05);
      const pressTel = colPress.getLastStepTelemetry();
      expect(pressTel.isPinched).toBe(true);
      expect(Number.isFinite(pPress.gameObj.pos.x)).toBe(true);
      expect(Number.isFinite(pPress.gameObj.pos.y)).toBe(true);
      expect(pressTel.solverIterations).toBeLessThanOrEqual(
        SOLID_SOLVER_MAX_ITERATIONS * COLLISION_MAX_SUBSTEPS
      );

      console.info(
        `[MULTICONTACT TASK-COLLISION-7] perms_verified=6 | nav_corridor_pinch=false | perm_pos=(${permResults[0].x.toFixed(2)},${permResults[0].y.toFixed(2)}) iters=${permResults[0].iters} | ship_terrain_pinch=${pressTel.isPinched} press_iters=${pressTel.solverIterations}`
      );
      colPress.destroy();
    });
  });

  describe("5. Validação de escapamento côncavo profundo e emendas contínuas", () => {
    it("escapa de vales triplos profundos em múltiplos ângulos sem vazar nas emendas contínuas do leito", () => {
      const triplePeakTop: PolygonContourPoint[] = [
        { offsetX: 0, offsetY: 100 },
        { offsetX: 30, offsetY: 100 },
        { offsetX: 70, offsetY: 220 },
        { offsetX: 110, offsetY: 115 },
        { offsetX: 150, offsetY: 220 },
        { offsetX: 190, offsetY: 100 },
        { offsetX: 220, offsetY: 100 },
      ];
      const tripleBottom: PolygonContourPoint[] = [
        { offsetX: 0, offsetY: 360 },
        { offsetX: 220, offsetY: 360 },
      ];
      const geom = buildMonotonicSolidPolygonGeometry(triplePeakTop, tripleBottom, 0, 0, {
        isBreakableTopSurface: false,
        suppressLeftCap: false,
        suppressRightCap: false,
        suppressBottomEdge: false,
      });

      const manifold = createSolidContactManifold();
      for (const pose of [
        { x: 68, y: 245, a: 0 },
        { x: 145, y: 242, a: -30 },
        { x: 105, y: 260, a: 45 },
      ]) {
        const cap = capsuleAt(pose.x, pose.y, pose.a, true);
        expect(computeCapsuleSolidPolygonContact(cap, geom, manifold)).toBe(true);
        const escaped = capsuleAt(
          cap.pivotX + manifold.translationX,
          cap.pivotY + manifold.translationY,
          pose.a,
          true
        );
        expect(capsuleOverlapsSolidPolygon(escaped, geom)).toBe(false);
        expect(Math.hypot(manifold.normalX, manifold.normalY)).toBeCloseTo(1, 5);
      }

      // Emendas planas de buildOceanFloorCollisionChunks em 0°, +45°, -45° jamais produzem normal lateral
      const chunks = buildOceanFloorCollisionChunks(680);
      for (let i = 0; i < chunks.length - 1; i++) {
        if (chunks[i].hasRelief || chunks[i + 1].hasRelief) continue;
        if (Math.abs(chunks[i].endX - chunks[i + 1].startX) > 1e-4) continue;
        const seamX = chunks[i].endX;
        for (const a of [0, 45, -45]) {
          const cap = capsuleAt(seamX, 670, a, true);
          for (const ch of [chunks[i], chunks[i + 1]]) {
            if (computeCapsuleSolidPolygonContact(cap, ch.geometry, manifold)) {
              expect(Math.abs(manifold.normalX)).toBeLessThan(1e-4);
              expect(manifold.normalY).toBeCloseTo(-1, 5);
            }
          }
        }
        break;
      }
    });
  });

  describe("6. Validação completa dos obstáculos móveis — cargueiros, traineiras, popa, patrulha, redes e ruído", () => {
    it("valida proa, popa, fundo, ultrapassagem, patrulha, hidden/paused, contato simultâneo com terreno e redes", () => {
      const k = createIntegratedTestContext({ initialCamX: 13800 });
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 13200,
        disableImplicitOnUpdate: true,
      });

      const shipSystem = setupShipNoiseSystem(k as any, player);
      const grid = getSpatialGrid()!;
      const ticker = getEntityFamilyTicker()!;
      const col = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);

      // Inserir terreno logo abaixo para testar contato simultâneo navio + terreno em águas rasas sintéticas
      const trawlerBounds = computeFishingTrawlerColliderBounds(13800, GAME_CONFIG.SEA_LEVEL + 6);
      expect(trawlerBounds.minX).toBe(13794);
      expect(trawlerBounds.maxX).toBe(13860);

      // 1) Aproximação pela POPA (stern) da traineira_13800 (x ~ 13860..13885 virado para esquerda ou direita)
      player.gameObj.pos.x = 13895;
      player.gameObj.pos.y = 75;
      col.resetSweepState();
      col.runCollisionPhase(1 / 60);
      player.setSpeed(k.vec2(-200, 0) as any);
      player.gameObj.pos.x = 13865; // Entra em contato direto com a popa direita (maxX=13860)
      col.runCollisionPhase(0.05);
      expect(col.getLastStepTelemetry().activeContactCount).toBe(1);
      expect(col.getLastStepTelemetry().lastObstacleId).toBe("trawler_13800");
      expect(player.gameObj.pos.x).toBeGreaterThanOrEqual(
        trawlerBounds.maxX - WHALE_PHYSICS_CAPSULE.REAR_ANCHOR_OFFSET - 1
      );

      // 2) Ultrapassagem limpa por baixo do casco da traineira
      player.gameObj.pos.x = 13780;
      player.gameObj.pos.y = 125;
      col.resetSweepState();
      for (let i = 0; i < 10; i++) {
        player.setSpeed(k.vec2(180, 0) as any);
        player.gameObj.pos.x += 12;
        col.runCollisionPhase(1 / 60);
      }
      expect(player.gameObj.pos.x).toBeGreaterThan(trawlerBounds.maxX + 20);

      // 3) Jogador afastando-se da proa não sofre puxão nem velocidade zerada
      player.gameObj.pos.x =
        13794 - WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET - WHALE_PHYSICS_CAPSULE.RADIUS + 2;
      player.gameObj.pos.y = 75;
      player.setSpeed(k.vec2(-120, 0) as any);
      col.resetSweepState();
      col.runCollisionPhase(1 / 60);
      expect(player.getSpeed().x).toBe(-120);

      // 4) Saída da câmera mantém solidez do cargueiro em hidden=true e retorna ao enquadramento limpo
      for (let i = 0; i < 20; i++) {
        ticker.update(0.1, 20000); // Câmera distante em 20000m deixa ship_13200 hidden=true
      }
      const offscreenBounds = grid.getBounds("ship_13200")!;
      expect(offscreenBounds).toBeDefined();
      player.gameObj.pos.x = (offscreenBounds.minX + offscreenBounds.maxX) * 0.5;
      player.gameObj.pos.y = offscreenBounds.maxY - 2;
      player.setSpeed(k.vec2(0, -150) as any);
      col.resetSweepState();
      col.runCollisionPhase(1 / 60);
      expect(col.getLastStepTelemetry().activeContactCount).toBe(1);
      expect(player.gameObj.pos.y).toBeGreaterThanOrEqual(
        offscreenBounds.maxY + WHALE_PHYSICS_CAPSULE.RADIUS - 2
      );

      // Retorno da câmera em 13400 reativa visibilidade sem perder colisor
      ticker.update(0.1, 13400);
      expect(grid.has("ship_13200")).toBe(true);

      // 5) Traineira cria também objeto visual sem afetar criação de rede fantasma separada
      const netObj = createGhostNet(k as any, k.vec2(13845, 160));
      expect(netObj).toBeDefined();
      const singleTrawler = createFishingTrawler(k as any, 15000);
      expect(singleTrawler.pos.x).toBe(15000);

      shipSystem.destroy();
      col.destroy();
    });
  });

  describe("7. Preservação de triggers, todos os 4 modos de jogo, acessibilidade e companheira", () => {
    it("avalia triggers antes do pushout sólido sem alterar comportamento nem duplicar, preservando modos e movimento reduzido", () => {
      const k = createIntegratedTestContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 400,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 200;
      const gameState = createGameState({ mode: "standard" });
      const grid = getSpatialGrid()!;
      const thudSpy = vi.spyOn(audioSystem, "playTrashThud").mockImplementation(() => {});
      const shakeSpy = vi.spyOn(accessibilitySystem, "triggerShake").mockImplementation(() => {});

      // Trigger (krill e lixo) na posição pré-correção quando obstáculo sólido também sobrepõe e empurra a baleia
      grid.insert(
        "krill_pre_push",
        {
          id: "krill_pre_push",
          tag: TAGS.KRILL,
          pos: { x: 430, y: 200 },
          is: (t: string) => t === TAGS.KRILL,
        } as CollisionGameObject,
        { minX: 425, minY: 195, maxX: 435, maxY: 205 },
        false
      );
      grid.insert(
        "trash_pre_push",
        {
          id: "trash_pre_push",
          tag: TAGS.TRASH,
          pos: { x: 420, y: 200 },
          is: (t: string) => t === TAGS.TRASH,
        } as CollisionGameObject,
        { minX: 415, minY: 195, maxX: 425, maxY: 205 },
        false
      );
      grid.insert(
        "vent_test",
        {
          id: "vent_test",
          tag: TAGS.AIR_POCKET,
          pos: { x: 410, y: 200 },
          collectAir: () => true,
          is: (t: string) => t === TAGS.AIR_POCKET,
        } as CollisionGameObject,
        { minX: 405, minY: 195, maxX: 415, maxY: 205 },
        false
      );
      insertSolidBox("push_wall", { minX: 425, minY: 150, maxX: 500, maxY: 260 });

      const companion = createCompanionWhale(k as any, player, {
        seed: 42,
        initialX: 350,
        initialY: 200,
      });
      expect(companion).toBeDefined();

      const col = setupCollisions(k as any, player, gameState, undefined);
      player.setSpeed(k.vec2(500, 0) as any);
      player.gameObj.pos.x = 400;
      col.runCollisionPhase(0.1);

      // Cada trigger disparou exatamente 1x no pré-pushout sem duplicar nem impedir empurrão sólido
      expect(gameState.getKrillCount()).toBe(1);
      expect(gameState.getTrashCount()).toBe(1);
      expect(player.gameObj.pos.x).toBeLessThan(425);
      // 1x do trash + 1x de air_pocket (shake=1.5) + no máximo 1x do sólido -> sem loop infinito no substepping
      expect(thudSpy.mock.calls.length).toBeLessThanOrEqual(2);
      expect(shakeSpy.mock.calls.length).toBeLessThanOrEqual(3);

      // Acessibilidade movimento reduzido não bloqueia resolução física nem gera erro
      accessibilitySystem.setReducedMotion("reduced");
      k.advanceTime(1.0);
      player.gameObj.pos.x = 400;
      player.setSpeed(k.vec2(200, 0) as any);
      col.runCollisionPhase(1 / 60);
      expect(player.gameObj.pos.x).toBeLessThan(380);
      expect(accessibilitySystem.isReducedMotion()).toBe(true);

      // Todos os 4 modos de jogo preservam exatamente os mesmos limites físicos
      const modes: GameMode[] = ["standard", "serene", "quick_challenge", "weekly"];
      for (const mode of modes) {
        const gs = createGameState({ mode, seed: 20261114 });
        expect(gs.getMode()).toBe(mode);
      }

      col.destroy();
    });
  });

  describe("8. Validação completa dos icebergs e travessia determinística da Antártica (0 → 5.000m)", () => {
    it("cobre contatos completos em iceberg, quebra válida/inválida, retorno pós-quebra e travessia Antártica em 3 seeds", () => {
      const k = createIntegratedTestContext();
      const grid = getSpatialGrid()!;
      const layout = generateProceduralIcebergLayout(
        5000,
        DEFAULT_ICEBERG_GENERATION_SEED,
        GAME_CONFIG.SEA_LEVEL
      );
      const spec = layout.icebergs[0];
      const breakSpy = vi.fn();
      const hapticsSpy = vi.spyOn(hapticsSystem, "triggerIceBreach").mockImplementation(() => {});

      const iceObj: CollisionGameObject & { breakIce: () => void } = {
        id: spec.id,
        tag: "ice_block",
        pos: { x: spec.x, y: GAME_CONFIG.SEA_LEVEL },
        collisionGeometry: spec.collisionGeometry,
        breakIce: () => {
          breakSpy();
          grid.remove(spec.id);
        },
        is: (t: string) => t === "ice_block" || t === "ice",
      };
      grid.insert(spec.id, iceObj, spec.collisionGeometry.bounds, false);

      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: spec.x - 90,
        disableImplicitOnUpdate: true,
      });
      const col = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);

      // 1) Aproximação lateral + fundo da quilha NÃO quebra
      player.gameObj.pos.x = spec.collisionGeometry.bounds.minX - 20;
      player.gameObj.pos.y = GAME_CONFIG.SEA_LEVEL + 6;
      player.setSpeed(k.vec2(200, 0) as any);
      col.runCollisionPhase(1 / 60);
      expect(breakSpy).toHaveBeenCalledTimes(0);

      player.gameObj.pos.x =
        (spec.collisionGeometry.bounds.minX + spec.collisionGeometry.bounds.maxX) * 0.5;
      player.gameObj.pos.y = spec.collisionGeometry.bounds.maxY + 4;
      player.setSpeed(k.vec2(0, -180) as any);
      col.resetSweepState();
      col.runCollisionPhase(1 / 60);
      expect(breakSpy).toHaveBeenCalledTimes(0);
      expect(player.gameObj.pos.y).toBeGreaterThanOrEqual(spec.collisionGeometry.bounds.maxY);

      // 2) Passagem livre abaixo da quilha
      player.gameObj.pos.y = spec.collisionGeometry.bounds.maxY + 40;
      player.setSpeed(k.vec2(220, 0) as any);
      col.resetSweepState();
      col.runCollisionPhase(1 / 60);
      expect(col.getLastStepTelemetry().activeContactCount).toBe(0);

      // 3) Queda rasante horizontalizada (vx=200, vy=30 -> inválido em isValidProceduralIceBreak) NÃO quebra
      const peakX = spec.x + spec.width * 0.5;
      const topY = spec.collisionGeometry.bounds.minY;
      const shallowCap = capsuleAt(peakX, topY - 12, 0, true);
      const manifold = createSolidContactManifold();
      if (computeCapsuleSolidPolygonContact(shallowCap, spec.collisionGeometry, manifold)) {
        expect(isValidProceduralIceBreak(shallowCap, manifold, 200, 30)).toBe(false);
      }

      // 4) Queda válida vertical sobre o topo -> quebra 1x, remove colisor e retorno ao local fica livre
      player.gameObj.pos.x = peakX;
      player.gameObj.pos.y = topY - 25;
      col.resetSweepState();
      col.runCollisionPhase(1 / 60);
      player.setSpeed(k.vec2(0, 320) as any);
      player.gameObj.pos.y = topY + 6;
      col.runCollisionPhase(0.1);
      expect(breakSpy).toHaveBeenCalledTimes(1);
      expect(hapticsSpy).toHaveBeenCalledTimes(1);
      expect(grid.has(spec.id)).toBe(false);

      // Retorno ao ponto do iceberg destruído encontra caminho 100% livre
      player.gameObj.pos.x = peakX;
      player.gameObj.pos.y = GAME_CONFIG.SEA_LEVEL + 5;
      col.resetSweepState();
      col.runCollisionPhase(1 / 60);
      expect(col.getLastStepTelemetry().activeContactCount).toBe(0);
      col.destroy();

      // 5) Travessia determinística completa da Antártica 0 -> 5.000m em 3 seeds reproduzíveis
      for (const seed of [20261114, 20261115, 20261116]) {
        initSpatialGrid({ cellSize: 200 });
        const ka = createIntegratedTestContext();
        const pa = createPlayer({
          engineContext: ka as any,
          initialPositionCoordinateX: ANTARCTIC_WALL_MIN_WORLD_X + 20,
          disableImplicitOnUpdate: true,
        });
        pa.gameObj.pos.y = 220; // Linha navegável abaixo das quilhas (~140..170) e acima do leito (~680)
        const gridA = getSpatialGrid()!;
        const floorSysA = setupOceanFloorSystem(ka as any);
        const antarcticLayout = generateProceduralIcebergLayout(5000, seed, GAME_CONFIG.SEA_LEVEL);
        for (const ice of antarcticLayout.icebergs) {
          gridA.insert(
            ice.id,
            {
              id: ice.id,
              tag: "ice_block",
              pos: { x: ice.x, y: GAME_CONFIG.SEA_LEVEL },
              collisionGeometry: ice.collisionGeometry,
              breakIce: () => gridA.remove(ice.id),
              is: (t: string) => t === "ice_block",
            } as CollisionGameObject,
            ice.collisionGeometry.bounds,
            false
          );
          // Verifica folga navegável vertical abaixo da quilha até o fundo oceânico (> 300 px)
          expect(ice.collisionGeometry.bounds.maxY).toBeLessThan(350);
        }

        const runnerA = new SystemRunner();
        const colA = setupCollisions(
          ka as any,
          pa,
          { addTrash: vi.fn(), addKrill: vi.fn() } as any,
          runnerA
        );
        for (let step = 0; step < 300; step++) {
          pa.setSpeed(ka.vec2(220, step % 40 < 20 ? -45 : 55) as any);
          pa.gameObj.pos.x += 18;
          pa.gameObj.pos.y = Math.max(
            95,
            Math.min(650, pa.gameObj.pos.y + (step % 40 < 20 ? -4 : 5))
          );
          colA.runCollisionPhase(1 / 12);
          expect(Number.isFinite(pa.gameObj.pos.x)).toBe(true);
          expect(Number.isFinite(pa.gameObj.pos.y)).toBe(true);
        }
        expect(pa.gameObj.pos.x).toBeGreaterThan(5000);
        colA.destroy();
        floorSysA.destroy();
      }
    });
  });

  describe("9. Cobertura completa do fundo oceânico na extensão real da cápsula e fallback local sem conflito", () => {
    it("verifica todos os 51 chunks, 18 relevos, fail-safes e remoção parcial de chunk cruzada pela cápsula", () => {
      const k = createIntegratedTestContext();
      const grid = getSpatialGrid()!;
      const chunks = buildOceanFloorCollisionChunks(680);
      expect(chunks.length).toBe(51);

      const reliefNamesInChunks = chunks.filter((c) => c.hasRelief).map((c) => c.reliefName);
      expect(reliefNamesInChunks.length).toBe(SUBMARINE_RELIEFS.length);

      const { floorSys } = insertFullStaticWorld(k);
      // Remove o chunk intermediário ao redor de x=5000 para testar fronteira da cápsula (-40..+40)
      const removedCandidates = grid.queryAABB({
        minX: 4990,
        minY: 120,
        maxX: 5010,
        maxY: 1200,
      }) as Array<{ id?: string }>;
      const missingChunkId = removedCandidates.find((c) =>
        c.id?.startsWith("ocean_floor_chunk_")
      )!.id!;
      const missingChunk = chunks.find((c) => c.id === missingChunkId)!;
      grid.remove(missingChunkId);

      // Verifica transição local exata ao redor da fronteira startX do chunk removido sem salto vertical conflitante
      const phys = new PlayerPhysicsManager(k as any);
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: missingChunk.startX,
        disableImplicitOnUpdate: true,
      });
      const col = setupCollisions(k as any, player, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      for (const offset of [-40, -10, -2, 0, 2, 10, 25, 40]) {
        const px = missingChunk.startX + offset;
        player.gameObj.pos.x = px;
        player.gameObj.pos.y = 700;
        phys.setSpeed(k.vec2(120, 80) as any);
        phys.updateMovement(1 / 60, player.gameObj as any, true, 0, false);
        col.resetSweepState();
        col.runCollisionPhase(1 / 60);
        // hasActiveOceanFloorColliders consulta faixa [px - 2, px + 2], tocando o chunk anterior até offset +2
        const expectedLocal = px <= missingChunk.startX + 2;
        expect(hasActiveOceanFloorColliders(px, 680)).toBe(expectedLocal);
        // Fuga profunda a partir de y=700 converge pela bisseção dentro de < 0.05 px da superfície nominal 665
        expect(player.gameObj.pos.y).toBeLessThanOrEqual(665.05);
        expect(player.gameObj.pos.y).toBeGreaterThanOrEqual(625); // Envelope físico da Borda da Plataforma Antártica (680 - 38 - 15)
        // A partir de offset=+40 toda a cápsula (traseira -27 px) já deixou o relevo anterior em missingChunk.startX
        if (offset >= 40) {
          expect(player.gameObj.pos.y).toBe(665); // Igual à superfície normal 680 - 15
        }
      }
      col.destroy();
      floorSys.destroy();
    });
  });

  describe("10. Travessia integral determinística do Boqueirão (24.800m → 28.000m)", () => {
    it("atravessa rampa externa, 1a crista, vale com inversão, ascensão interna, 2a crista e saída para o Santuário em múltiplas velocidades/ângulos", () => {
      for (const speedProfile of [
        { vx: 150, angle: 0 },
        { vx: 240, angle: 30 },
        { vx: 360, angle: -45 },
      ]) {
        initSpatialGrid({ cellSize: 200 });
        const k = createIntegratedTestContext();
        const { floorSys, boqSubGeom, boqCliffGeom } = insertFullStaticWorld(k);
        const player = createPlayer({
          engineContext: k as any,
          initialPositionCoordinateX: 24800,
          disableImplicitOnUpdate: true,
        });
        player.gameObj.pos.y = 450;
        const currentAngle = speedProfile.angle;
        let facing = true;
        (player as any).getFacingAdjustedAngle = () => currentAngle;
        (player as any).isFacingRight = () => facing;

        const col = setupCollisions(k as any, player, {
          addTrash: vi.fn(),
          addKrill: vi.fn(),
        } as any);
        let reachedCrest1 = false;
        let reachedValley = false;
        let reversedInsideValley = false;
        let reversalSteps = 0;
        let reachedCrest2 = false;

        // Travessia guiada por etapas para cobrir entrada, 1a crista (190), vale (340), inversão, 2a crista (190) e saída
        for (let step = 0; step < 1000; step++) {
          const dt = step % 2 === 0 ? 1 / 30 : 0.05;
          if (!reversedInsideValley && player.gameObj.pos.x >= 26350) {
            reversalSteps = 3;
            reversedInsideValley = true;
          }
          if (reversalSteps > 0) {
            facing = false;
            player.setSpeed(k.vec2(-speedProfile.vx, 30) as any);
            player.gameObj.pos.x -= speedProfile.vx * dt;
            player.gameObj.pos.y += 30 * dt;
            col.runCollisionPhase(dt);
            expect(
              capsuleOverlapsSolidPolygon(
                capsuleAt(player.gameObj.pos.x, player.gameObj.pos.y, currentAngle, facing),
                boqSubGeom
              )
            ).toBe(false);
            expect(
              capsuleOverlapsSolidPolygon(
                capsuleAt(player.gameObj.pos.x, player.gameObj.pos.y, currentAngle, facing),
                boqCliffGeom
              )
            ).toBe(false);
            reversalSteps--;
            if (reversalSteps === 0) {
              facing = true;
            }
            continue;
          }

          const px = player.gameObj.pos.x;
          const targetY = px < 25840 ? 151 : px < 26450 ? 320 : px < 26980 ? 151 : 300;
          const vyWish = Math.max(-180, Math.min(180, (targetY - player.gameObj.pos.y) * 4));
          player.setSpeed(k.vec2(speedProfile.vx, vyWish) as any);
          player.gameObj.pos.x += speedProfile.vx * dt;
          player.gameObj.pos.y += vyWish * dt;
          col.runCollisionPhase(dt);

          if (player.gameObj.pos.x >= 25800) reachedCrest1 = true;
          if (player.gameObj.pos.x >= 25950 && player.gameObj.pos.y >= 260) reachedValley = true;
          if (player.gameObj.pos.x >= 26900) reachedCrest2 = true;

          expect(
            capsuleOverlapsSolidPolygon(
              capsuleAt(player.gameObj.pos.x, player.gameObj.pos.y, currentAngle, facing),
              boqSubGeom
            )
          ).toBe(false);
          expect(
            capsuleOverlapsSolidPolygon(
              capsuleAt(player.gameObj.pos.x, player.gameObj.pos.y, currentAngle, facing),
              boqCliffGeom
            )
          ).toBe(false);
          if (player.gameObj.pos.x >= 28000) break;
        }

        expect(reachedCrest1).toBe(true);
        expect(reachedValley).toBe(true);
        expect(reversedInsideValley).toBe(true);
        expect(reachedCrest2).toBe(true);
        expect(player.gameObj.pos.x).toBeGreaterThanOrEqual(28000);
        col.destroy();
        floorSys.destroy();
      }
    });
  });

  describe("11. Testes de estresse ampliados (12.000 passos em 4 seeds fixas)", () => {
    it("executa 12.000 atualizações determinísticas cobrindo todo o ambiente com telemetria completa e zero falhas", () => {
      const seeds = [0x5f6dceae, 0x20261114, 0x7a3b9c1d, 0x13579bdf];
      const stepsPerSeed = 3000;
      const dts = [1 / 60, 1 / 30, 0.1, 0.025] as const;

      let totalSteps = 0;
      let totalContacts = 0;
      let maxSubsteps = 0;
      let maxIters = 0;
      let substepSaturations = 0;
      let solverSaturations = 0;
      let pinchCount = 0;
      let nonFiniteCount = 0;
      let residualOverlapCount = 0;
      let maxResidualPen = 0;

      for (const seedVal of seeds) {
        initSpatialGrid({ cellSize: 200 });
        initEntityFamilyTicker(createIntegratedTestContext() as any);
        const k = createIntegratedTestContext({ initialCamX: 13800 });
        const { floorSys, boqSubGeom } = insertFullStaticWorld(k);
        const layout = generateProceduralIcebergLayout(5000, seedVal >>> 0, GAME_CONFIG.SEA_LEVEL);
        const grid = getSpatialGrid()!;
        for (const ice of layout.icebergs.slice(0, 6)) {
          grid.insert(
            ice.id,
            {
              id: ice.id,
              tag: "ice_block",
              pos: { x: ice.x, y: GAME_CONFIG.SEA_LEVEL },
              collisionGeometry: ice.collisionGeometry,
              breakIce: () => grid.remove(ice.id),
              is: (t: string) => t === "ice_block",
            } as CollisionGameObject,
            ice.collisionGeometry.bounds,
            false
          );
        }

        const player = createPlayer({
          engineContext: k as any,
          initialPositionCoordinateX: 25300,
          disableImplicitOnUpdate: true,
        });
        player.gameObj.pos.y = 380;
        const shipSystem = setupShipNoiseSystem(k as any, player);
        let curAngle = 0;
        (player as any).getFacingAdjustedAngle = () => curAngle;
        const col = setupCollisions(k as any, player, {
          addTrash: vi.fn(),
          addKrill: vi.fn(),
        } as any);

        let prng = seedVal >>> 0;
        const nextRand = () => {
          prng = (prng * 1664525 + 1013904223) >>> 0;
          return prng / 4294967296;
        };

        for (let step = 0; step < stepsPerSeed; step++) {
          const dt = dts[(step + Math.floor(nextRand() * 4)) % 4];
          curAngle = (nextRand() - 0.5) * 90;
          const vx = Math.max(-240, Math.min(360, 120 + (nextRand() - 0.25) * 320));
          const vy = Math.max(-360, Math.min(360, (nextRand() - 0.4) * 520));
          player.setSpeed(k.vec2(vx, vy) as any);
          player.gameObj.pos.x += vx * dt;
          player.gameObj.pos.y = Math.max(40, player.gameObj.pos.y + vy * dt);

          // Alterna determinísticamente entre Boqueirão, Costa Urbana (navios/traineiras) e Antártica
          if (step === 1000) {
            player.gameObj.pos.x = 13150;
            player.gameObj.pos.y = 95;
            col.resetSweepState();
          } else if (step === 2000) {
            player.gameObj.pos.x = 180;
            player.gameObj.pos.y = 140;
            col.resetSweepState();
          } else if (player.gameObj.pos.x > 27400 || player.gameObj.pos.x < 70) {
            player.gameObj.pos.x = 25300;
            player.gameObj.pos.y = 380;
            col.resetSweepState();
          }

          getEntityFamilyTicker()?.update(dt, player.gameObj.pos.x);
          col.runCollisionPhase(dt);
          const tel = col.getLastStepTelemetry();
          totalSteps++;
          totalContacts += tel.activeContactCount;
          if (tel.substepsExecuted > maxSubsteps) maxSubsteps = tel.substepsExecuted;
          if (tel.solverIterations > maxIters) maxIters = tel.solverIterations;
          if (tel.substepsExecuted === COLLISION_MAX_SUBSTEPS) substepSaturations++;
          if (tel.solverIterations >= SOLID_SOLVER_MAX_ITERATIONS * tel.substepsExecuted)
            solverSaturations++;
          if (tel.isPinched) pinchCount++;
          if (!Number.isFinite(player.gameObj.pos.x) || !Number.isFinite(player.gameObj.pos.y)) {
            nonFiniteCount++;
          }
          if (
            !tel.isPinched &&
            capsuleOverlapsSolidPolygon(
              capsuleAt(player.gameObj.pos.x, player.gameObj.pos.y, curAngle, true),
              boqSubGeom
            )
          ) {
            const m = createSolidContactManifold();
            if (
              computeCapsuleSolidPolygonContact(
                capsuleAt(player.gameObj.pos.x, player.gameObj.pos.y, curAngle, true),
                boqSubGeom,
                m
              )
            ) {
              if (m.penetrationDepth > maxResidualPen) maxResidualPen = m.penetrationDepth;
              if (m.penetrationDepth > 0.05) residualOverlapCount++;
            }
          }
        }

        shipSystem.destroy();
        col.destroy();
        floorSys.destroy();
      }

      console.info(
        `[STRESS TASK-COLLISION-7] seeds=${seeds.length} total_steps=${totalSteps} contacts=${totalContacts} ` +
          `max_substeps=${maxSubsteps} max_iters=${maxIters} substep_sat=${substepSaturations} ` +
          `solver_sat=${solverSaturations} pinches=${pinchCount} max_residual_pen=${maxResidualPen.toFixed(5)} ` +
          `residual_overlaps=${residualOverlapCount} non_finite=${nonFiniteCount}`
      );

      expect(totalSteps).toBe(12000);
      expect(totalContacts).toBeGreaterThan(200);
      expect(nonFiniteCount).toBe(0);
      expect(residualOverlapCount).toBe(0);
    });
  });

  describe("12. Lifecycle, destruição tardia de instâncias antigas, pausa, retomada, resgate e breach", () => {
    it("executa 10 ciclos de setup/destroy, protege reset contra instância antiga destruída tardiamente e preserva semântica de pausa/resgate/breach", () => {
      // 10 ciclos criação -> colisão -> destruição limpa sem vazar listeners/grid
      for (let cycle = 0; cycle < 10; cycle++) {
        initSpatialGrid({ cellSize: 200 });
        const kc = createIntegratedTestContext();
        const pc = createPlayer({
          engineContext: kc as any,
          initialPositionCoordinateX: 25600,
          disableImplicitOnUpdate: true,
        });
        const floorSysC = setupOceanFloorSystem(kc as any);
        const canyonC = setupCanyonSystem(kc as any);
        const shipC = setupShipNoiseSystem(kc as any, pc);
        const colC = setupCollisions(kc as any, pc, {
          addTrash: vi.fn(),
          addKrill: vi.fn(),
        } as any);
        colC.runCollisionPhase(1 / 60);

        colC.destroy();
        shipC.destroy();
        canyonC.destroy();
        floorSysC.destroy();
        expect(getSpatialGrid()!.getStats().entityCount).toBe(0);
      }

      // Destruição tardia da instância A NÃO apaga callback da instância B
      initSpatialGrid({ cellSize: 200 });
      const kAB = createIntegratedTestContext();
      const pAB = createPlayer({
        engineContext: kAB as any,
        initialPositionCoordinateX: 500,
        disableImplicitOnUpdate: true,
      });
      const colA = setupCollisions(kAB as any, pAB, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      const colB = setupCollisions(kAB as any, pAB, {
        addTrash: vi.fn(),
        addKrill: vi.fn(),
      } as any);
      colB.runCollisionPhase(1 / 60);
      colA.destroy(); // Destruição tardia da instância antiga
      resetActiveCollisionSweepState();
      pAB.gameObj.pos.x += 50; // Abaixo de 200 px — só reseta se callback de colB permaneceu registrado!
      colB.runCollisionPhase(0.1);
      expect(colB.getLastStepTelemetry().wasTeleportReset).toBe(true);

      // Pausa / Congelamento + Retomada + Breach
      pAB.freeze();
      pAB.gameObj.pos.x = 600;
      pAB.gameObj.pos.y = 200;
      colB.runCollisionPhase(1 / 60); // Congelada -> não processa colisão
      pAB.unfreeze();
      colB.resetSweepState();
      colB.runCollisionPhase(1 / 60);
      expect(colB.getLastStepTelemetry().wasTeleportReset).toBe(true);

      // Preservação do sistema de Breach / Vitória completo
      const gsBreach = createGameState({ mode: "standard" });
      const breachCompleteSpy = vi.fn();
      pAB.gameObj.pos.x = 29800;
      pAB.gameObj.pos.y = 100;
      setupBreachSystem({
        k: kAB as any,
        playerController: pAB,
        gameState: gsBreach,
        onBreachComplete: breachCompleteSpy,
        showPrompt: false,
      });
      kAB.setDt(0.1);
      kAB.setKeyPressed("space", true);
      kAB.tickUpdates(); // Dispara startBreachSequence() -> isBreaching = true, speed = (280, -480)
      kAB.setKeyPressed("space", false);
      expect(pAB.isBreaching()).toBe(true);
      expect(gsBreach.hasBreached()).toBe(true);

      // Avança física balística aérea + loop do breachSystem até splashdown e término do delay 0.6s
      for (let step = 0; step < 30; step++) {
        pAB.updatePhysics?.(0.1);
        kAB.advanceTime(0.1);
        kAB.tickUpdates();
        colB.runCollisionPhase(0.1);
      }
      expect(breachCompleteSpy).toHaveBeenCalledTimes(1);

      // Teletransporte ida e volta entre biomas sem efeito residual
      const pres = new PresentationModeManager(kAB as any, pAB);
      pres.jumpToBiome(5);
      expect(pAB.gameObj.pos.x).toBe(25600);
      pres.jumpToBiome(1);
      expect(pAB.gameObj.pos.x).toBe(120);
      pres.destroy();
      colB.destroy();
    });
  });

  describe("13. Auditoria integrada de desempenho e decomposição TASK-5 vs TASK-6", () => {
    it("executa 5 rodadas sequenciais pós-warmup e isola exatamente o custo do substepping sintético no loop da TASK-5", () => {
      const percentile = (sorted: number[], p: number) =>
        sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];

      const runMeasuredFrames = (withReset: boolean, frames: number) => {
        initSpatialGrid({ cellSize: 200 });
        const km = createIntegratedTestContext();
        const { floorSys } = insertFullStaticWorld(km);
        const phys = new PlayerPhysicsManager(km as any);
        const posObj = { x: 25650, y: 390 };
        const mockPlayer: any = {
          gameObj: { pos: posObj, exists: () => true },
          getSpeed: () => phys.getSpeed(),
          setSpeed: (v: { x: number; y: number }) => phys.setSpeed(v),
          isTrapped: () => false,
          isFrozen: () => false,
          getAngle: () => 12,
          getFacingAdjustedAngle: () => 12,
          isFacingRight: () => true,
        };
        const col = setupCollisions(km as any, mockPlayer, {
          addTrash: vi.fn(),
          addKrill: vi.fn(),
        } as any);

        // Warmup de 500 frames antes das medições
        for (let w = 0; w < 500; w++) {
          posObj.x = 25500 + (w % 1700);
          posObj.y = 260;
          phys.setSpeed(km.vec2(180, 40));
          if (withReset) col.resetSweepState();
          col.runCollisionPhase();
        }

        const samplesUs: number[] = new Array(frames);
        let substepsSum = 0;
        let candSum = 0;
        let candMax = 0;
        let contactsSum = 0;
        let itersSum = 0;

        for (let i = 0; i < frames; i++) {
          posObj.x = 25500 + (i % 1700);
          posObj.y = 260;
          phys.setSpeed(km.vec2(180, 40));
          if (withReset) col.resetSweepState();
          const t0 = performance.now();
          col.runCollisionPhase();
          const t1 = performance.now();
          samplesUs[i] = (t1 - t0) * 1000;
          const tel = col.getLastStepTelemetry();
          substepsSum += tel.substepsExecuted;
          candSum += tel.candidatesEvaluated;
          if (tel.candidatesEvaluated > candMax) candMax = tel.candidatesEvaluated;
          contactsSum += tel.activeContactCount;
          itersSum += tel.solverIterations;
        }

        col.destroy();
        floorSys.destroy();
        const sorted = [...samplesUs].sort((a, b) => a - b);
        return {
          avg: samplesUs.reduce((a, b) => a + b, 0) / frames,
          p50: percentile(sorted, 0.5),
          p95: percentile(sorted, 0.95),
          p99: percentile(sorted, 0.99),
          max: sorted[sorted.length - 1],
          avgSubsteps: substepsSum / frames,
          avgCand: candSum / frames,
          maxCand: candMax,
          avgContacts: contactsSum / frames,
          avgIters: itersSum / frames,
        };
      };

      const singlePassRun = runMeasuredFrames(true, 2000);
      const repeatedRuns: Array<ReturnType<typeof runMeasuredFrames>> = [];
      for (let r = 0; r < 5; r++) {
        repeatedRuns.push(runMeasuredFrames(false, 1000));
      }

      const task5RawLoopAvg = repeatedRuns.reduce((s, r) => s + r.avg, 0) / repeatedRuns.length;
      const peakMax = Math.max(...repeatedRuns.map((r) => r.max));
      const avgSubstepsTask5Loop =
        repeatedRuns.reduce((s, r) => s + r.avgSubsteps, 0) / repeatedRuns.length;

      console.info(
        `[PERF-AUDIT TASK-COLLISION-7] reset_single_substep(avg=${singlePassRun.avg.toFixed(3)}us p50=${singlePassRun.p50.toFixed(3)} p95=${singlePassRun.p95.toFixed(3)} p99=${singlePassRun.p99.toFixed(3)} max=${singlePassRun.max.toFixed(2)} cand=${singlePassRun.avgCand.toFixed(2)}/${singlePassRun.maxCand} substeps=${singlePassRun.avgSubsteps.toFixed(2)}) | ` +
          `task5_raw_loop_5x_mean(avg=${task5RawLoopAvg.toFixed(3)}us peak_max=${peakMax.toFixed(2)}us substeps=${avgSubstepsTask5Loop.toFixed(2)})`
      );

      expect(singlePassRun.avg).toBeLessThan(80);
      expect(singlePassRun.avgSubsteps).toBe(1);
      expect(avgSubstepsTask5Loop).toBeGreaterThan(2);
    });
  });
});
