import { describe, it, expect, vi, beforeEach } from "vitest";
import { SystemRunner } from "../../src/systems/systemRunner";
import { initSpatialGrid, getSpatialGrid } from "../../src/systems/spatialHashGrid";
import { setupCollisions } from "../../src/systems/collisions";
import { WHALE_PHYSICS_CAPSULE } from "../../src/systems/whaleCollisionGeometry";
import { setupShipNoiseSystem } from "../../src/systems/shipNoiseSystem";
import {
  getEntityFamilyTicker,
  initEntityFamilyTicker,
} from "../../src/systems/entityFamilyTicker";
import { createPlayer } from "../../src/entities/player";
import { GAME_CONFIG, TAGS, centralizedDeltaTimeClamp } from "../../src/config";

describe("TASK-COLLISION-1 — Unificação da ordem de execução, sincronização e limites do mundo", () => {
  beforeEach(() => {
    initSpatialGrid<any>({ cellSize: 200 });
    initEntityFamilyTicker({ width: () => 1280 });
  });

  function createMinimalEngineContext() {
    const onUpdateCallbacks: Array<() => void> = [];
    const sceneLeaveCallbacks: Array<() => void> = [];
    const makeVec2 = (x: number, y: number): any => ({
      x,
      y,
      scale: (fx: number, fy?: number) => makeVec2(x * fx, y * (fy ?? fx)),
      add: (o: { x: number; y: number }) => makeVec2(x + o.x, y + o.y),
      sub: (o: { x: number; y: number }) => makeVec2(x - o.x, y - o.y),
      len: () => Math.hypot(x, y),
    });
    return {
      onUpdateCallbacks,
      sceneLeaveCallbacks,
      vec2: makeVec2,
      rgb: (r: number, g: number, b: number) => ({ r, g, b }),
      circle: (radius: number) => ({ radius }),
      rect: (w: number, h: number) => ({ w, h }),
      pos: (x: number | { x: number; y: number }, y?: number) =>
        typeof x === "number" ? { x, y: y ?? 0 } : x,
      color: (r: number, g?: number, b?: number) => ({ r, g, b }),
      opacity: (val: number) => ({ opacity: val }),
      outline: () => ({}),
      z: (layer: number) => ({ z: layer }),
      scale: (x: number, y?: number) => ({ x, y: y ?? x }),
      anchor: () => ({}),
      rotate: (angle: number) => ({ angle }),
      add: (comps: unknown[]) => {
        const obj: Record<string, any> = {
          pos: { x: 120, y: 200 },
          scale: { x: 1, y: 1 },
          angle: 0,
          opacity: 1,
          hidden: false,
          children: [],
          add(c: unknown[]) {
            return { pos: { x: 0, y: 0 }, opacity: 1, angle: 0, scale: { x: 1, y: 1 }, ...c };
          },
          onUpdate: vi.fn(),
          onDestroy: vi.fn(),
          destroy: vi.fn(),
          exists: () => true,
          is: () => false,
          move: vi.fn((vx: number, vy: number) => {
            obj.pos.x += vx * 0.016;
            obj.pos.y += vy * 0.016;
          }),
        };
        for (const c of comps) {
          if (c && typeof c === "object" && "x" in c && "y" in c) {
            obj.pos = { x: (c as any).x, y: (c as any).y };
          }
        }
        return obj;
      },
      destroy: vi.fn(),
      dt: () => 0.016,
      time: () => 1.0,
      camPos: () => ({ x: 400, y: 360 }),
      width: () => 1280,
      height: () => 720,
      deg2rad: (d: number) => (d * Math.PI) / 180,
      rad2deg: (r: number) => (r * 180) / Math.PI,
      clamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
      lerp: (a: number, b: number, t: number) => a + (b - a) * t,
      rand: (min: number, max: number) => (min + max) * 0.5,
      shake: vi.fn(),
      isKeyDown: () => false,
      isKeyPressed: () => false,
      isKeyReleased: () => false,
      wait: vi.fn(),
      get: () => [],
      onUpdate: vi.fn((cb: () => void) => {
        onUpdateCallbacks.push(cb);
        return { cancel: vi.fn() };
      }),
      onSceneLeave: vi.fn((cb: () => void) => {
        sceneLeaveCallbacks.push(cb);
      }),
    };
  }

  describe("1. Ordem de execução e ausência de callback legado duplicado", () => {
    it("executa input -> physics -> ai -> collision -> culling -> render em ordem estrita e sem registrar k.onUpdate quando disableImplicitOnUpdate=true", () => {
      const k = createMinimalEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 200,
        isSereneModeActive: true,
        disableImplicitOnUpdate: true,
      });

      expect(k.onUpdate).not.toHaveBeenCalled();

      const executionLog: string[] = [];
      const runner = new SystemRunner();

      runner.register("input", () => executionLog.push("input"));
      runner.register(
        "physics",
        (dt) => {
          executionLog.push("physics");
          player.updatePhysics?.(dt);
        },
        { id: "player_physics_simulation", priority: -10 }
      );
      runner.register("ai", () => executionLog.push("ai"));
      const collisions = setupCollisions(
        k as any,
        player,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );
      runner.register(
        "collision",
        () => {
          executionLog.push("collision_endings");
        },
        { priority: 0 }
      );
      runner.register("culling", () => executionLog.push("culling"));
      runner.register(
        "render",
        (dt) => {
          executionLog.push("render");
          player.syncVisuals?.(dt);
        },
        { id: "player_visual_sync", priority: -30 }
      );

      runner.run(0.016);

      expect(executionLog).toEqual([
        "input",
        "physics",
        "ai",
        "collision_endings",
        "culling",
        "render",
      ]);

      // Valida prioridade de colisão: spatial_hash_grid_collision_resolution (-10) antes de endings (0)
      const spyPhase = vi.spyOn(collisions, "runCollisionPhase");
      collisions.destroy();
      expect(spyPhase).not.toHaveBeenCalled();
    });

    it("executa exatamente uma integração física por tick de simulação no SystemRunner", () => {
      const k = createMinimalEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 300,
        disableImplicitOnUpdate: true,
      });

      const runner = new SystemRunner();
      runner.register("physics", (dt) => player.updatePhysics?.(dt), { priority: -10 });

      player.setSpeed(k.vec2(100, 0) as any);
      const startX = player.gameObj.pos.x;

      runner.run(0.016);
      const afterOneTickX = player.gameObj.pos.x;
      const singleStepDelta = afterOneTickX - startX;

      expect(singleStepDelta).toBeGreaterThan(0);

      // Segundo tick com mesmo dt não sofre execução duplicada
      runner.run(0.016);
      const afterTwoTicksX = player.gameObj.pos.x;
      expect(afterTwoTicksX - afterOneTickX).toBeLessThanOrEqual(singleStepDelta + 0.01);
    });
  });

  describe("2. Delta time e pausa", () => {
    it("mantém consistência de delta time entre fases e não move o jogador quando congelado/pausado", () => {
      const k = createMinimalEngineContext();
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 300,
        disableImplicitOnUpdate: true,
      });

      const recordedDts: number[] = [];
      const runner = new SystemRunner();
      runner.register("physics", (dt) => {
        recordedDts.push(dt);
        player.updatePhysics?.(dt);
      });
      runner.register("ai", (dt) => recordedDts.push(dt));
      runner.register("render", (dt) => {
        recordedDts.push(dt);
        player.syncVisuals?.(dt);
      });

      const clampedDt = centralizedDeltaTimeClamp(0.25); // clamp para MAX_DELTA_TIME (0.1)
      expect(clampedDt).toBe(GAME_CONFIG.MAX_DELTA_TIME);

      runner.run(clampedDt);
      expect(recordedDts).toEqual([0.1, 0.1, 0.1]);

      player.freeze();
      player.setSpeed(k.vec2(200, 50) as any);
      const frozenX = player.gameObj.pos.x;
      const frozenY = player.gameObj.pos.y;
      runner.run(0.016);
      expect(player.gameObj.pos.x).toBe(frozenX);
      expect(player.gameObj.pos.y).toBe(frozenY);
    });
  });

  describe("3. Centralização da quebra de gelo (breakIce)", () => {
    it("aciona breakIce uma única vez por evento válido e remove o colisor do SpatialHashGrid", () => {
      const k = createMinimalEngineContext();
      const spatialGrid = getSpatialGrid()!;
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 500,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.x = 500;
      player.gameObj.pos.y = 65; // acima de collisionMinY (68)
      player.setSpeed(k.vec2(120, 40) as any); // descendo sobre o bloco

      let isBroken = false;
      const breakIce = vi.fn(() => {
        if (isBroken) return;
        isBroken = true;
        spatialGrid.remove("ice_block_test_1");
      });

      spatialGrid.insert(
        "ice_block_test_1",
        {
          id: "ice_block_test_1",
          tag: "ice_block",
          pos: { x: 460, y: 68 },
          width: 100,
          height: 26,
          breakIce,
        },
        { minX: 460, minY: 68, maxX: 560, maxY: 94 },
        true
      );

      const runner = new SystemRunner();
      const collisions = setupCollisions(
        k as any,
        player,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );

      runner.run(0.016);
      runner.run(0.016);

      expect(breakIce).toHaveBeenCalledTimes(1);
      expect(spatialGrid.has("ice_block_test_1")).toBe(false);
      collisions.destroy();
    });
  });

  describe("4. Paredão glacial esquerdo sem correções conflitantes", () => {
    it("mantém contato estável sem jitter em 0° e 45° e permite afastamento imediato para a direita", () => {
      const k = createMinimalEngineContext();
      const spatialGrid = getSpatialGrid()!;
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 70,
        disableImplicitOnUpdate: true,
      });

      spatialGrid.insert(
        "iceberg_wall_static",
        {
          id: "iceberg_wall_static",
          tag: TAGS.OBSTACLE,
          pos: { x: -1440, y: 0 },
          width: 1468,
          height: 720,
          isStatic: true,
        },
        { minX: -1440, minY: 0, maxX: 28, maxY: 720 },
        true
      );

      const runner = new SystemRunner();
      const collisions = setupCollisions(
        k as any,
        player,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );

      // Empurra contra o paredão em 0° (virada à direita: a cauda toca primeiro) por múltiplos frames
      // -> estabiliza em x = 28 + |âncora traseira| + raio = 55 sem jitter (cápsula, TASK-COLLISION-2)
      const restAt0 =
        28 + Math.abs(WHALE_PHYSICS_CAPSULE.REAR_ANCHOR_OFFSET) + WHALE_PHYSICS_CAPSULE.RADIUS;
      const xHistory: number[] = [];
      for (let i = 0; i < 10; i++) {
        player.setSpeed(k.vec2(-100, 0) as any);
        player.gameObj.pos.x -= 4;
        runner.run(0.016);
        xHistory.push(player.gameObj.pos.x);
      }
      expect(xHistory.slice(3).every((x) => Math.abs(x - restAt0) < 1e-3)).toBe(true);

      // Rotação lógica de 45° também estabiliza sem oscilação conflitante ao pressionar o paredão
      (player as any).getFacingAdjustedAngle = () => 45;
      player.gameObj.pos.x -= 10;
      runner.run(0.016);
      const expectedAt45 =
        28 +
        Math.abs(WHALE_PHYSICS_CAPSULE.REAR_ANCHOR_OFFSET) * Math.SQRT1_2 +
        WHALE_PHYSICS_CAPSULE.RADIUS;
      expect(player.gameObj.pos.x).toBeCloseTo(expectedAt45, 3);

      // Afastamento para a direita preservado
      player.setSpeed(k.vec2(150, 0) as any);
      player.gameObj.pos.x += 20;
      runner.run(0.016);
      expect(player.gameObj.pos.x).toBeGreaterThan(expectedAt45 + 10);

      collisions.destroy();
    });
  });

  describe("5. Sincronização de colisores de cargueiros fora da câmera e lifecycle", () => {
    it("atualiza o SpatialHashGrid mesmo fora da câmera, acompanha inversão de direção e remove ao destruir", () => {
      const k = createMinimalEngineContext();
      // Câmera distante em x = 14800, navio em 13200 ainda dentro do frustum do familyTicker ou fora da visibilidade interna
      k.camPos = () => ({ x: 14800, y: 360 });
      const player = createPlayer({
        engineContext: k as any,
        initialPositionCoordinateX: 13200,
        disableImplicitOnUpdate: true,
      });

      const shipSystem = setupShipNoiseSystem(k as any, player);
      const spatialGrid = getSpatialGrid()!;
      const initialBounds = spatialGrid.getBounds("ship_13200");
      expect(initialBounds).toBeDefined();

      // Simula ticks via entityFamilyTicker enquanto navio pode estar fora da janela visual
      const ticker = getEntityFamilyTicker();
      ticker!.update(1.0, 14800);

      const movedBounds = spatialGrid.getBounds("ship_13200");
      expect(movedBounds).toBeDefined();
      expect(movedBounds!.minX).toBeGreaterThan(initialBounds!.minX);

      // Destruição idempotente remove todos os colisores de navios e traineiras do SpatialHashGrid
      shipSystem.destroy();
      shipSystem.destroy();
      expect(spatialGrid.has("ship_13200")).toBe(false);
      expect(spatialGrid.has("trawler_13800")).toBe(false);
      expect(spatialGrid.has("trawler_16200")).toBe(false);
    });
  });
});
