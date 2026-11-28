import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  WHALE_PHYSICS_CAPSULE,
  capsuleOverlapsBox,
  computeCapsuleBoxContact,
  createSolidContactManifold,
  createVelocityResolutionResult,
  createWhaleCapsule,
  resolveContactVelocity,
  updateWhaleCapsule,
} from "../../src/systems/whaleCollisionGeometry";
import { setupCollisions } from "../../src/systems/collisions";
import { setupShipNoiseSystem } from "../../src/systems/shipNoiseSystem";
import {
  getEntityFamilyTicker,
  initEntityFamilyTicker,
} from "../../src/systems/entityFamilyTicker";
import {
  initSpatialGrid,
  getSpatialGrid,
  type SpatialAABB,
} from "../../src/systems/spatialHashGrid";
import { SystemRunner } from "../../src/systems/systemRunner";
import { createPlayer } from "../../src/entities/player";
import { audioSystem } from "../../src/systems/audioSystem";
import { GAME_CONFIG, TAGS } from "../../src/config";

const box = (minX: number, minY: number, maxX: number, maxY: number): SpatialAABB => ({
  minX,
  minY,
  maxX,
  maxY,
});

function capsuleAt(x: number, y: number, rotation = 0, facingRight = true) {
  return updateWhaleCapsule(createWhaleCapsule(), x, y, rotation, facingRight);
}

describe("TASK-COLLISION-4 — Resolução física por normais de contato, deslizamento tangencial e obstáculos móveis", () => {
  beforeEach(() => {
    initSpatialGrid<any>({ cellSize: 200 });
    initEntityFamilyTicker({ width: () => 1280 });
  });

  describe("1. Verificação complementar da TASK-COLLISION-2 e separação de offset cosmético", () => {
    it("preserva parâmetros da cápsula e garante que syncVisuals(idleDrift) não altera baleia.pos lógico", () => {
      expect(WHALE_PHYSICS_CAPSULE.RADIUS).toBe(15);
      expect(WHALE_PHYSICS_CAPSULE.REAR_ANCHOR_OFFSET).toBe(-12);
      expect(WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET).toBe(34);

      let mockClock = 0.7;
      const makeVec2 = (x: number, y: number): any => ({
        x,
        y,
        scale: (fx: number, fy?: number) => makeVec2(x * fx, y * (fy ?? fx)),
        add: (o: { x: number; y: number }) => makeVec2(x + o.x, y + o.y),
        sub: (o: { x: number; y: number }) => makeVec2(x - o.x, y - o.y),
        len: () => Math.hypot(x, y),
      });
      const k: any = {
        vec2: makeVec2,
        rgb: (r: number, g: number, b: number) => ({ r, g, b }),
        circle: (radius: number) => ({ radius }),
        rect: (w: number, h: number) => ({ w, h }),
        pos: (x: number, y: number) => ({ x, y }),
        color: (r: number, g: number, b: number) => ({ r, g, b }),
        opacity: (val: number) => ({ opacity: val }),
        outline: () => ({}),
        z: (layer: number) => ({ z: layer }),
        scale: (x: number, y?: number) => ({ x, y: y ?? x }),
        anchor: () => ({}),
        rotate: (angle: number) => ({ angle }),
        add: () => ({
          pos: { x: 200, y: 200 },
          scale: { x: 1, y: 1 },
          angle: 0,
          opacity: 1,
          add: () => ({ pos: { x: 0, y: 0 }, opacity: 1, angle: 0, scale: { x: 1, y: 1 } }),
          onUpdate: vi.fn(),
          onDestroy: vi.fn(),
          move: vi.fn(),
          exists: () => true,
        }),
        destroy: vi.fn(),
        dt: () => 0.05,
        time: () => (mockClock += 0.35),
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
      };

      const player = createPlayer({
        engineContext: k,
        initialPositionCoordinateX: 200,
        disableImplicitOnUpdate: true,
      });

      const spriteSetPosSpy = vi.spyOn(player.getSpriteNode?.() as any, "setPosition");
      player.gameObj.pos.x = 200;
      player.gameObj.pos.y = 200;
      player.setSpeed(k.vec2(0, 0));

      // Múltiplas chamadas a syncVisuals (fase "render") não alteram a coordenada lógica pós-colisão
      for (let i = 0; i < 6; i++) {
        player.syncVisuals?.(0.05);
      }

      expect(player.gameObj.pos.x).toBe(200);
      expect(player.gameObj.pos.y).toBe(200);
      // Enquanto o nó visual do sprite aplica o balanço cosmético normalmente
      const lastCall = spriteSetPosSpy.mock.calls[spriteSetPosSpy.mock.calls.length - 1];
      expect(lastCall[0]).not.toBe(200);
    });
  });

  describe("2. Geometria de contato Cápsula × AABB (SolidContactManifold)", () => {
    it("produz normais unitárias finitas e profundidade não-negativa em faces cardeais (0°, +45°, -45°)", () => {
      const m = createSolidContactManifold();

      // Frontal (batendo na face esquerda de [45, 200]×[-50, 50] com focinho em +49)
      expect(computeCapsuleBoxContact(capsuleAt(0, 0, 0), box(45, -50, 200, 50), m)).toBe(true);
      expect(Math.hypot(m.normalX, m.normalY)).toBeCloseTo(1, 9);
      expect(m.normalX).toBeCloseTo(-1, 6);
      expect(m.normalY).toBeCloseTo(0, 6);
      expect(m.penetrationDepth).toBeCloseTo(4, 5);

      // Traseiro (batendo na face direita de [-100, -24]×[-50, 50] com traseira em -27)
      expect(computeCapsuleBoxContact(capsuleAt(0, 0, 0), box(-100, -50, -24, 50), m)).toBe(true);
      expect(m.normalX).toBeCloseTo(1, 6);
      expect(m.normalY).toBeCloseTo(0, 6);
      expect(m.penetrationDepth).toBeCloseTo(3, 5);

      // Inferior (batendo por cima no chão y = 12)
      expect(computeCapsuleBoxContact(capsuleAt(0, 0, 0), box(-100, 12, 100, 100), m)).toBe(true);
      expect(m.normalX).toBeCloseTo(0, 6);
      expect(m.normalY).toBeCloseTo(-1, 6);
      expect(m.penetrationDepth).toBeCloseTo(3, 5);

      // Superior (batendo por baixo no teto y = -12)
      expect(computeCapsuleBoxContact(capsuleAt(0, 0, 0), box(-100, -100, 100, -12), m)).toBe(true);
      expect(m.normalX).toBeCloseTo(0, 6);
      expect(m.normalY).toBeCloseTo(1, 6);
      expect(m.penetrationDepth).toBeCloseTo(3, 5);

      // Orientações +45° e -45°: sempre unitária e elimina completamente a penetração
      for (const rot of [-45, 45]) {
        const c = capsuleAt(0, 0, rot);
        expect(computeCapsuleBoxContact(c, box(22, -60, 120, 60), m)).toBe(true);
        expect(Math.hypot(m.normalX, m.normalY)).toBeCloseTo(1, 9);
        expect(m.penetrationDepth).toBeGreaterThan(0);
        expect(capsuleOverlapsBox(c, box(22, -60, 120, 60), m.translationX, m.translationY)).toBe(
          false
        );
      }
    });

    it("calcula normal oblíqua contínua em contato de quina arredondada", () => {
      const m = createSolidContactManifold();
      // Calota dianteira em (34, 0), quina superior esquerda do obstáculo em (42, 8): d = sqrt(64+64) = 11.31 < 15
      const c = capsuleAt(0, 0, 0);
      const corner = box(42, 8, 200, 200);
      expect(computeCapsuleBoxContact(c, corner, m)).toBe(true);
      expect(m.normalX).toBeCloseTo(-Math.SQRT1_2, 6);
      expect(m.normalY).toBeCloseTo(-Math.SQRT1_2, 6);
      expect(m.penetrationDepth).toBeCloseTo(15 - Math.SQRT2 * 8, 5);
      expect(capsuleOverlapsBox(c, corner, m.translationX, m.translationY)).toBe(false);
    });

    it("rejeita tangência exata e caixas degeneradas sem NaN ou divisão por zero", () => {
      const m = createSolidContactManifold();
      const c = capsuleAt(0, 0, 0);
      expect(computeCapsuleBoxContact(c, box(49, -50, 200, 50), m)).toBe(false);
      expect(computeCapsuleBoxContact(c, box(50, 50, 50, 100), m)).toBe(false);
      expect(computeCapsuleBoxContact(c, box(100, 100, 50, 50), m)).toBe(false);
      expect(computeCapsuleBoxContact(c, box(NaN, 0, 10, 10), m)).toBe(false);
      expect(Number.isFinite(m.normalX) && Number.isFinite(m.normalY)).toBe(true);
      expect(m.penetrationDepth).toBe(0);
    });

    it("trata contenção completa e penetração profunda deterministicamente sem deixar cápsula presa", () => {
      const m = createSolidContactManifold();
      const c = capsuleAt(0, 0, 25);
      const huge = box(-200, -200, 200, 200);
      expect(computeCapsuleBoxContact(c, huge, m)).toBe(true);
      expect(Math.hypot(m.normalX, m.normalY)).toBeCloseTo(1, 9);
      expect(capsuleOverlapsBox(c, huge, m.translationX, m.translationY)).toBe(false);
    });
  });

  describe("3. Resolução da velocidade e deslizamento tangencial", () => {
    it("remove componente normal de aproximação, preserva componente tangencial e preserva afastamento", () => {
      const m = createSolidContactManifold();
      const out = createVelocityResolutionResult();

      // Normal diagonal 45° apontando para (-1/√2, -1/√2)
      m.normalX = -Math.SQRT1_2;
      m.normalY = -Math.SQRT1_2;

      // Aproximação oblíqua: vx = 100, vy = 0 -> normal = (-1/√2, -1/√2), dot = -70.71 < 0
      // Deve deslizar mantendo a tangente pura ao longo de (1/√2, -1/√2): v' = (50, -50), ||v'|| <= ||v||
      resolveContactVelocity(100, 0, m, out);
      expect(out.wasApproaching).toBe(true);
      expect(out.nextVelocityX).toBeCloseTo(50, 6);
      expect(out.nextVelocityY).toBeCloseTo(-50, 6);
      expect(Math.hypot(out.nextVelocityX, out.nextVelocityY)).toBeLessThanOrEqual(100 + 1e-9);

      // Afastamento (vx = -60, vy = -40 -> dot > 0): velocidade preservada integralmente
      resolveContactVelocity(-60, -40, m, out);
      expect(out.wasApproaching).toBe(false);
      expect(out.nextVelocityX).toBe(-60);
      expect(out.nextVelocityY).toBe(-40);
    });

    it("preserva velocidade de entrada sem ganhar energia nem causar jitter em contato prolongado no collision system", () => {
      const thudSpy = vi.spyOn(audioSystem, "playTrashThud").mockImplementation(() => undefined);
      const grid = getSpatialGrid()!;
      grid.insert(
        "floor_rock",
        { id: "floor_rock", tag: TAGS.OBSTACLE, isStatic: true },
        box(0, 312, 1000, 500),
        true
      );

      const speed = { x: 160, y: 80 };
      const controller: any = {
        gameObj: { pos: { x: 300, y: 300 }, angle: 0 },
        isFrozen: () => false,
        getSpeed: () => speed,
        setSpeed: vi.fn((next: { x: number; y: number }) => {
          speed.x = next.x;
          speed.y = next.y;
        }),
        getFacingAdjustedAngle: () => 0,
        isFacingRight: () => true,
      };
      const engine: any = { time: () => 10, shake: vi.fn(), get: () => [], destroy: vi.fn() };
      const runner = new SystemRunner();
      const collisions = setupCollisions(
        engine,
        controller,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );

      // Primeiro contato contra o piso: y sai para 297, vy zera e vx = 160 desliza horizontalmente!
      runner.run(0.016);
      expect(controller.gameObj.pos.y).toBeCloseTo(297, 3);
      expect(speed.x).toBe(160);
      expect(speed.y).toBe(0);
      expect(Math.hypot(speed.x, speed.y)).toBeLessThanOrEqual(Math.hypot(160, 80));

      // Contato prolongado empurrando continuamente para baixo: zero jitter
      const yHistory: number[] = [];
      for (let i = 0; i < 15; i++) {
        speed.y = 40;
        controller.gameObj.pos.y += 2;
        runner.run(0.016);
        yHistory.push(controller.gameObj.pos.y);
      }
      for (const y of yHistory) expect(y).toBeCloseTo(297, 3);

      collisions.destroy();
      thudSpy.mockRestore();
    });

    it("mantém estabilidade em múltiplos contatos simultâneos (quina parede + piso)", () => {
      const thudSpy = vi.spyOn(audioSystem, "playTrashThud").mockImplementation(() => undefined);
      const grid = getSpatialGrid()!;
      grid.insert(
        "wall_r",
        { id: "wall_r", tag: TAGS.OBSTACLE, isStatic: true },
        box(546, 0, 700, 600),
        true
      );
      grid.insert(
        "floor_b",
        { id: "floor_b", tag: TAGS.OBSTACLE, isStatic: true },
        box(0, 312, 700, 600),
        true
      );

      const speed = { x: 100, y: 100 };
      const controller: any = {
        gameObj: { pos: { x: 500, y: 300 }, angle: 0 },
        isFrozen: () => false,
        getSpeed: () => speed,
        setSpeed: vi.fn((next: { x: number; y: number }) => {
          speed.x = next.x;
          speed.y = next.y;
        }),
        getFacingAdjustedAngle: () => 0,
        isFacingRight: () => true,
      };
      const engine: any = { time: () => 20, shake: vi.fn(), get: () => [], destroy: vi.fn() };
      const runner = new SystemRunner();
      const collisions = setupCollisions(
        engine,
        controller,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );

      runner.run(0.016);
      const settledX = controller.gameObj.pos.x;
      const settledY = controller.gameObj.pos.y;
      expect(settledX).toBeLessThanOrEqual(546 - 49 + 1e-3);
      expect(settledY).toBeLessThanOrEqual(312 - 15 + 1e-3);

      // Segundo frame na mesma quina sem movimentos não diverge
      runner.run(0.016);
      expect(controller.gameObj.pos.x).toBeCloseTo(settledX, 4);
      expect(controller.gameObj.pos.y).toBeCloseTo(settledY, 4);

      collisions.destroy();
      thudSpy.mockRestore();
    });
  });

  describe("4. Obstáculos móveis e alinhamento geométrico dos cargueiros (ship_*)", () => {
    it("resolve velocidade relativa corretamente em encontros opostos, mesmo sentido e afastamento", () => {
      const m = createSolidContactManifold();
      const out = createVelocityResolutionResult();

      // Navio movendo para esquerda (vObs = -50), baleia avança para direita (vPlayer = 150) contra face esquerda (n = -1, 0)
      m.normalX = -1;
      m.normalY = 0;
      m.obstacleVelocityX = -50;
      m.obstacleVelocityY = 0;
      resolveContactVelocity(150, 20, m, out);
      expect(out.wasApproaching).toBe(true);
      expect(out.nextVelocityX).toBe(-50); // acompanha a face do navio sem atravessar nem impulsionar além dele
      expect(out.nextVelocityY).toBe(20); // mantém velocidade tangencial vertical intacta

      // Baleia mais rápida no mesmo sentido alcança traseira de navio em +50 (n = -1, 0)
      m.obstacleVelocityX = 50;
      resolveContactVelocity(120, 0, m, out);
      expect(out.wasApproaching).toBe(true);
      expect(out.nextVelocityX).toBe(50);

      // Baleia parada e navio em +55 alcança pela esquerda (face direita do navio empurra baleia para +x: n = +1, 0)
      m.normalX = 1;
      m.normalY = 0;
      m.obstacleVelocityX = 55;
      resolveContactVelocity(0, 0, m, out);
      expect(out.wasApproaching).toBe(true);
      expect(out.nextVelocityX).toBe(55);

      // Afastamento (baleia em -80 para esquerda enquanto navio recua em -50): sem bloqueio
      m.normalX = -1;
      m.obstacleVelocityX = -50;
      resolveContactVelocity(-80, 0, m, out);
      expect(out.wasApproaching).toBe(false);
      expect(out.nextVelocityX).toBe(-80);
    });

    it("mantém colisor ship_* centrado em ship.pos.x ± 140 nas duas direções, sem fallback deslocado", () => {
      const makeVec2 = (x: number, y: number): any => ({ x, y });
      const engine: any = {
        width: () => 1280,
        height: () => 720,
        dt: () => 0.016,
        time: () => 10,
        camPos: () => ({ x: 13200, y: 360 }),
        vec2: makeVec2,
        rgb: () => ({}),
        rect: (w: number, h: number) => ({ w, h }),
        circle: (r: number) => ({ r }),
        pos: (x: number, y: number) => ({ x, y }),
        color: () => ({}),
        opacity: () => ({}),
        outline: () => ({}),
        anchor: () => ({}),
        area: () => ({}),
        z: () => ({}),
        rotate: () => ({}),
        shake: vi.fn(),
        rand: (a: number, b: number) => (a + b) * 0.5,
        clamp: (v: number, a: number, b: number) => Math.max(a, Math.min(b, v)),
        destroy: vi.fn(),
        add: (comps: unknown[]) => {
          const tags = comps.filter((c): c is string => typeof c === "string");
          const obj: any = {
            pos: { x: 13200, y: GAME_CONFIG.SEA_LEVEL },
            tags,
            tag: tags[0],
            is: (t: string) => tags.includes(t),
            children: [],
            add: () => ({ pos: { x: 0, y: 0 }, add: () => ({}) }),
            onUpdate: vi.fn(),
          };
          for (const c of comps) {
            if (c && typeof c === "object" && "x" in c && "y" in c) obj.pos = { ...(c as any) };
          }
          return obj;
        },
        get: () => [],
      };

      const thudSpy = vi.spyOn(audioSystem, "playTrashThud").mockImplementation(() => undefined);
      const speed = { x: 0, y: -80 };
      const controller: any = {
        gameObj: { pos: { x: 13200 - 150, y: GAME_CONFIG.SEA_LEVEL + 50 }, angle: 0 },
        isFrozen: () => false,
        getSpeed: () => speed,
        setSpeed: vi.fn((next: { x: number; y: number }) => {
          speed.x = next.x;
          speed.y = next.y;
        }),
        getFacingAdjustedAngle: () => 0,
        isFacingRight: () => true,
      };

      const shipSystem = setupShipNoiseSystem(engine, controller);
      const grid = getSpatialGrid()!;
      const shipEntity = grid.get("ship_13200") as any;
      expect(shipEntity).toBeDefined();
      expect(shipEntity.id).toBe("ship_13200");
      expect(shipEntity.velocity?.x).toBe(45);

      const runner = new SystemRunner();
      const collisions = setupCollisions(
        engine,
        controller,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );

      // À direita de ship.pos.x + 140 (~13340 + 40 = 13380, antiga região fantasma!) NÃO pode haver colisão!
      controller.gameObj.pos.x = shipEntity.pos.x + 170;
      controller.gameObj.pos.y = GAME_CONFIG.SEA_LEVEL + 10;
      speed.x = 0;
      speed.y = -40;
      runner.run(0.016);
      expect(controller.setSpeed).not.toHaveBeenCalled();

      // À esquerda do centro visual (dentro do casco real [pos.x - 140, pos.x]) DEVE haver colisão!
      controller.gameObj.pos.x = shipEntity.pos.x - 100;
      controller.gameObj.pos.y = GAME_CONFIG.SEA_LEVEL + 20; // encosta na quilha em SEA_LEVEL + 25 (105)
      runner.run(0.016);
      expect(controller.setSpeed).toHaveBeenCalled();
      expect(controller.gameObj.pos.y).toBeGreaterThanOrEqual(
        GAME_CONFIG.SEA_LEVEL + 25 + 15 - 1e-4
      );

      // Inversão de direção do navio ao bater em maxX atualiza velocity.x e bounds no SpatialHashGrid
      const ticker = getEntityFamilyTicker()!;
      for (let i = 0; i < 60; i++) ticker.update(0.5, shipEntity.pos.x);
      expect(shipEntity.velocity.x).toBe(-45);
      const bounds = grid.getBounds("ship_13200")!;
      expect(bounds.minX).toBeCloseTo(shipEntity.pos.x - 140, 3);
      expect(bounds.maxX).toBeCloseTo(shipEntity.pos.x + 140, 3);

      collisions.destroy();
      shipSystem.destroy();
      shipSystem.destroy();
      expect(grid.has("ship_13200")).toBe(false);
      thudSpy.mockRestore();
    });
  });
});
