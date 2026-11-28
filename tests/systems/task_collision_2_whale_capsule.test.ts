import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  WHALE_PHYSICS_CAPSULE,
  WHALE_TRIGGER_AREA,
  capsuleOverlapsBox,
  computeLegacyTriggerBounds,
  createCapsuleTranslation,
  createWhaleCapsule,
  resolveCapsuleBoxPenetration,
  translateWhaleCapsule,
  unionBounds,
  updateWhaleCapsule,
} from "../../src/systems/whaleCollisionGeometry";
import { resolveSolidObstaclePenetration, setupCollisions } from "../../src/systems/collisions";
import {
  initSpatialGrid,
  getSpatialGrid,
  type SpatialAABB,
} from "../../src/systems/spatialHashGrid";
import { SystemRunner } from "../../src/systems/systemRunner";
import { audioSystem } from "../../src/systems/audioSystem";
import { TAGS } from "../../src/config";

const box = (minX: number, minY: number, maxX: number, maxY: number): SpatialAABB => ({
  minX,
  minY,
  maxX,
  maxY,
});

function capsuleAt(x: number, y: number, rotation: number, facingRight = true) {
  return updateWhaleCapsule(createWhaleCapsule(), x, y, rotation, facingRight);
}

describe("TASK-COLLISION-2 — Geometria orientada da hitbox física da baleia", () => {
  describe("1. Representação da cápsula orientada", () => {
    it("0°, virada à direita: segmento horizontal à frente do pivô e AABB coerente", () => {
      const capsule = capsuleAt(100, 200, 0);
      expect(capsule.headingX).toBeCloseTo(1, 12);
      expect(capsule.headingY).toBeCloseTo(0, 12);
      expect(capsule.startX).toBeCloseTo(100 + WHALE_PHYSICS_CAPSULE.REAR_ANCHOR_OFFSET, 9);
      expect(capsule.endX).toBeCloseTo(100 + WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET, 9);
      expect(capsule.startY).toBeCloseTo(200, 9);
      expect(capsule.centerX).toBeCloseTo((capsule.startX + capsule.endX) / 2, 9);
      expect(capsule.radius).toBe(WHALE_PHYSICS_CAPSULE.RADIUS);
      expect(capsule.bounds.minX).toBeCloseTo(capsule.startX - capsule.radius, 9);
      expect(capsule.bounds.maxX).toBeCloseTo(capsule.endX + capsule.radius, 9);
      expect(capsule.bounds.minY).toBeCloseTo(200 - capsule.radius, 9);
      expect(capsule.bounds.maxY).toBeCloseTo(200 + capsule.radius, 9);
      expect(capsule.extentX).toBeCloseTo((capsule.bounds.maxX - capsule.bounds.minX) / 2, 9);
      expect(capsule.extentY).toBeCloseTo(capsule.radius, 9);
    });

    it("+45° e -45° (virada à direita): focinho para baixo/cima respectivamente", () => {
      const down = capsuleAt(0, 0, 45);
      expect(down.headingX).toBeCloseTo(Math.SQRT1_2, 12);
      expect(down.headingY).toBeCloseTo(Math.SQRT1_2, 12);
      expect(down.endY).toBeGreaterThan(0);
      expect(down.startY).toBeLessThan(0);

      const up = capsuleAt(0, 0, -45);
      expect(up.headingY).toBeCloseTo(-Math.SQRT1_2, 12);
      expect(up.endY).toBeLessThan(0);
      expect(up.endX).toBeGreaterThan(0);
    });

    it("espelhamento: virada à esquerda o focinho aponta para -x e o deslocamento do centro é espelhado", () => {
      const right = capsuleAt(0, 0, 0, true);
      const left = capsuleAt(0, 0, 0, false);
      expect(left.headingX).toBeCloseTo(-1, 12);
      expect(left.endX).toBeCloseTo(-right.endX, 9);
      expect(left.startX).toBeCloseTo(-right.startX, 9);
      expect(left.centerX).toBeCloseTo(-right.centerX, 9);
      expect(left.centerX).toBeLessThan(0);

      // Rotação visual +30° virada à esquerda equivale a focinho para cima e para a esquerda
      const leftUp = capsuleAt(0, 0, 30, false);
      expect(leftUp.headingX).toBeLessThan(0);
      expect(leftUp.headingY).toBeLessThan(0);
      expect(leftUp.endY).toBeLessThan(0);
    });

    it("orientações intermediárias preservam o comprimento do segmento e do versor", () => {
      const expectedLength =
        WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET - WHALE_PHYSICS_CAPSULE.REAR_ANCHOR_OFFSET;
      for (let angle = -90; angle <= 90; angle += 13) {
        for (const facingRight of [true, false]) {
          const capsule = capsuleAt(50, 60, angle, facingRight);
          expect(Math.hypot(capsule.headingX, capsule.headingY)).toBeCloseTo(1, 12);
          expect(
            Math.hypot(capsule.endX - capsule.startX, capsule.endY - capsule.startY)
          ).toBeCloseTo(expectedLength, 9);
        }
      }
    });

    it("a AABB conservadora contém integralmente a cápsula e é justa nos extremos", () => {
      for (let angle = -180; angle <= 180; angle += 7) {
        for (const facingRight of [true, false]) {
          const capsule = capsuleAt(30, -20, angle, facingRight);
          let sampleMinX = Infinity;
          let sampleMaxX = -Infinity;
          let sampleMinY = Infinity;
          let sampleMaxY = -Infinity;
          for (let t = 0; t <= 1.0001; t += 0.1) {
            const sx = capsule.startX + (capsule.endX - capsule.startX) * t;
            const sy = capsule.startY + (capsule.endY - capsule.startY) * t;
            for (let phi = 0; phi < 360; phi += 15) {
              const px = sx + capsule.radius * Math.cos((phi * Math.PI) / 180);
              const py = sy + capsule.radius * Math.sin((phi * Math.PI) / 180);
              sampleMinX = Math.min(sampleMinX, px);
              sampleMaxX = Math.max(sampleMaxX, px);
              sampleMinY = Math.min(sampleMinY, py);
              sampleMaxY = Math.max(sampleMaxY, py);
              expect(px).toBeGreaterThanOrEqual(capsule.bounds.minX - 1e-9);
              expect(px).toBeLessThanOrEqual(capsule.bounds.maxX + 1e-9);
              expect(py).toBeGreaterThanOrEqual(capsule.bounds.minY - 1e-9);
              expect(py).toBeLessThanOrEqual(capsule.bounds.maxY + 1e-9);
            }
          }
          expect(capsule.bounds.minX).toBeCloseTo(sampleMinX, 9);
          expect(capsule.bounds.maxX).toBeCloseTo(sampleMaxX, 9);
          expect(capsule.bounds.minY).toBeCloseTo(sampleMinY, 9);
          expect(capsule.bounds.maxY).toBeCloseTo(sampleMaxY, 9);
        }
      }
    });

    it("a AABB da cápsula está contida na área legada de triggers (108×38) em todas as orientações", () => {
      const legacy = box(0, 0, 0, 0);
      for (let angle = 0; angle < 360; angle += 5) {
        for (const facingRight of [true, false]) {
          const capsule = capsuleAt(10, 20, angle, facingRight);
          computeLegacyTriggerBounds(legacy, 10, 20, angle);
          expect(capsule.bounds.minX).toBeGreaterThanOrEqual(legacy.minX - 1e-9);
          expect(capsule.bounds.maxX).toBeLessThanOrEqual(legacy.maxX + 1e-9);
          expect(capsule.bounds.minY).toBeGreaterThanOrEqual(legacy.minY - 1e-9);
          expect(capsule.bounds.maxY).toBeLessThanOrEqual(legacy.maxY + 1e-9);
        }
      }
    });

    it("área legada de triggers mantém exatamente a matemática anterior (54/19 projetados)", () => {
      const legacy = computeLegacyTriggerBounds(box(0, 0, 0, 0), 100, 100, 45);
      const half =
        WHALE_TRIGGER_AREA.HALF_WIDTH * Math.SQRT1_2 +
        WHALE_TRIGGER_AREA.HALF_HEIGHT * Math.SQRT1_2;
      expect(legacy.minX).toBeCloseTo(100 - half, 9);
      expect(legacy.maxY).toBeCloseTo(100 + half, 9);
      const flat = computeLegacyTriggerBounds(box(0, 0, 0, 0), 0, 0, 0);
      expect(flat).toEqual(box(-54, -19, 54, 19));
    });

    it("translateWhaleCapsule desloca todos os pontos e a AABB sem recalcular a orientação", () => {
      const capsule = capsuleAt(0, 0, 30);
      const before = { ...capsule, bounds: { ...capsule.bounds } };
      translateWhaleCapsule(capsule, 7, -3);
      expect(capsule.pivotX).toBeCloseTo(before.pivotX + 7, 12);
      expect(capsule.endY).toBeCloseTo(before.endY - 3, 12);
      expect(capsule.bounds.minX).toBeCloseTo(before.bounds.minX + 7, 12);
      expect(capsule.headingX).toBe(before.headingX);
    });

    it("unionBounds contém ambas as regiões", () => {
      const merged = unionBounds(box(0, 0, 0, 0), box(-10, -5, 10, 5), box(-4, -20, 30, 2));
      expect(merged).toEqual(box(-10, -20, 30, 5));
    });
  });

  describe("2. Interseções cápsula × AABB sólida (pivô na origem, 0°, virada à direita)", () => {
    const capsule = capsuleAt(0, 0, 0);
    const frontTip = WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET + WHALE_PHYSICS_CAPSULE.RADIUS;
    const rearTip = WHALE_PHYSICS_CAPSULE.REAR_ANCHOR_OFFSET - WHALE_PHYSICS_CAPSULE.RADIUS;
    const radius = WHALE_PHYSICS_CAPSULE.RADIUS;

    it("contato frontal e tangência (tangência exata não é sobreposição)", () => {
      expect(capsuleOverlapsBox(capsule, box(frontTip - 1, -50, frontTip + 40, 50))).toBe(true);
      expect(capsuleOverlapsBox(capsule, box(frontTip, -50, frontTip + 40, 50))).toBe(false);
      expect(capsuleOverlapsBox(capsule, box(frontTip + 1, -50, frontTip + 40, 50))).toBe(false);
    });

    it("contato traseiro (lateral oposta)", () => {
      expect(capsuleOverlapsBox(capsule, box(-80, -50, rearTip + 0.5, 50))).toBe(true);
      expect(capsuleOverlapsBox(capsule, box(-80, -50, rearTip, 50))).toBe(false);
    });

    it("contato superior e inferior", () => {
      expect(capsuleOverlapsBox(capsule, box(-20, -60, 20, -radius + 0.1))).toBe(true);
      expect(capsuleOverlapsBox(capsule, box(-20, -60, 20, -radius))).toBe(false);
      expect(capsuleOverlapsBox(capsule, box(-20, radius - 0.1, 20, 60))).toBe(true);
      expect(capsuleOverlapsBox(capsule, box(-20, radius, 20, 60))).toBe(false);
    });

    it("contato em quina: a calota arredondada evita colisão fantasma no canto da AABB", () => {
      // Centro da calota dianteira em (34, 0); tangência diagonal em (34 + r/√2, r/√2)
      expect(capsuleOverlapsBox(capsule, box(44.5, 10.5, 90, 90))).toBe(true);
      expect(capsuleOverlapsBox(capsule, box(44.7, 10.7, 90, 90))).toBe(false);
      expect(capsuleOverlapsBox(capsule, box(44.7, -90, 90, -10.7))).toBe(false);
    });

    it("sobreposição parcial, contenção completa (ambos os sentidos) e ausência de contato", () => {
      expect(capsuleOverlapsBox(capsule, box(10, 5, 80, 60))).toBe(true);
      expect(capsuleOverlapsBox(capsule, box(-500, -500, 500, 500))).toBe(true);
      expect(capsuleOverlapsBox(capsule, box(0, -1, 2, 1))).toBe(true);
      expect(capsuleOverlapsBox(capsule, box(200, 200, 300, 300))).toBe(false);
    });

    it("a 45°: canto da AABB projetada legada não colide mais com a cápsula", () => {
      const diagonal = capsuleAt(0, 0, 45);
      const legacy = computeLegacyTriggerBounds(box(0, 0, 0, 0), 0, 0, 45);
      const cornerBox = box(30, -60, 60, -30);
      const overlapsLegacy =
        cornerBox.maxX >= legacy.minX &&
        cornerBox.minX <= legacy.maxX &&
        cornerBox.maxY >= legacy.minY &&
        cornerBox.minY <= legacy.maxY;
      expect(overlapsLegacy).toBe(true);
      expect(capsuleOverlapsBox(diagonal, cornerBox)).toBe(false);
      expect(capsuleOverlapsBox(diagonal, box(-60, 30, -30, 60))).toBe(false);
      // Mas o eixo diagonal real continua sólido
      expect(capsuleOverlapsBox(diagonal, box(20, 20, 70, 70))).toBe(true);
    });
  });

  describe("3. Correção de penetração (resolvedor ortogonal preservado)", () => {
    it("contato frontal: correção exata, mínima e menor que a da AABB legada", () => {
      const capsule = capsuleAt(0, 0, 0);
      const wall = box(46, -100, 200, 100);
      const out = createCapsuleTranslation();
      expect(resolveCapsuleBoxPenetration(capsule, wall, out)).toBe(true);
      expect(out.translationY).toBe(0);
      expect(out.translationX).toBeCloseTo(-3, 4);

      const legacy = computeLegacyTriggerBounds(box(0, 0, 0, 0), 0, 0, 0);
      const legacyPenetration = resolveSolidObstaclePenetration(legacy, wall);
      expect(Math.abs(out.translationX)).toBeLessThan(Math.abs(legacyPenetration.translationX));

      translateWhaleCapsule(capsule, out.translationX, out.translationY);
      expect(capsuleOverlapsBox(capsule, wall)).toBe(false);
    });

    it("sem sobreposição retorna falso e zera a saída", () => {
      const out = { translationX: 9, translationY: 9 };
      expect(resolveCapsuleBoxPenetration(capsuleAt(0, 0, 0), box(300, 300, 400, 400), out)).toBe(
        false
      );
      expect(out).toEqual({ translationX: 0, translationY: 0 });
    });

    it("separa exatamente e é mínima em várias orientações, espelhamentos e obstáculos", () => {
      const obstacles = [
        box(40, -200, 300, 200),
        box(-300, -200, -20, 200),
        box(-200, 12, 200, 300),
        box(-200, -300, 200, -10),
        box(30, 25, 90, 90),
      ];
      const out = createCapsuleTranslation();
      for (let angle = -60; angle <= 60; angle += 20) {
        for (const facingRight of [true, false]) {
          for (const obstacle of obstacles) {
            const capsule = capsuleAt(0, 0, angle, facingRight);
            if (!capsuleOverlapsBox(capsule, obstacle)) continue;
            expect(resolveCapsuleBoxPenetration(capsule, obstacle, out)).toBe(true);
            const dx = out.translationX;
            const dy = out.translationY;
            expect(dx === 0 || dy === 0).toBe(true);
            expect(capsuleOverlapsBox(capsule, obstacle, dx, dy)).toBe(false);
            if (Math.abs(dx) + Math.abs(dy) > 0.05) {
              expect(capsuleOverlapsBox(capsule, obstacle, dx * 0.999, dy * 0.999)).toBe(true);
            }
          }
        }
      }
    });

    it("empurrar contra a mesma parede repetidamente não acumula correção (estabilidade)", () => {
      const wall = box(-1440, 0, 28, 720);
      const out = createCapsuleTranslation();
      const capsule = capsuleAt(60, 300, 0, false);
      let pivotX = 60;
      const history: number[] = [];
      for (let frame = 0; frame < 8; frame++) {
        pivotX -= 6;
        updateWhaleCapsule(capsule, pivotX, 300, 0, false);
        if (resolveCapsuleBoxPenetration(capsule, wall, out)) pivotX += out.translationX;
        history.push(pivotX);
      }
      const rest = 28 + WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET + WHALE_PHYSICS_CAPSULE.RADIUS;
      for (let i = 3; i < history.length; i++) {
        expect(history[i]).toBeCloseTo(rest, 4);
      }
    });
  });

  describe("4. Integração com setupCollisions (broad-phase, triggers e resolvedor existente)", () => {
    interface ControllerOptions {
      x: number;
      y: number;
      logicalAngle?: number;
      facingRight?: boolean;
      visualAngle?: number;
    }

    function createController(options: ControllerOptions) {
      const state = {
        speed: { x: 100, y: 10 },
        logicalAngle: options.logicalAngle ?? 0,
        facingRight: options.facingRight ?? true,
      };
      const controller = {
        gameObj: {
          pos: { x: options.x, y: options.y },
          angle: options.visualAngle ?? 0,
        },
        state,
        isFrozen: vi.fn(() => false),
        isTrapped: vi.fn(() => false),
        trapInNet: vi.fn(),
        addTrapCount: vi.fn(),
        getSpeed: vi.fn(() => ({
          x: state.speed.x,
          y: state.speed.y,
          scale: (factor: number) => ({ x: state.speed.x * factor, y: state.speed.y * factor }),
        })),
        setSpeed: vi.fn((next: { x: number; y: number }) => {
          state.speed.x = next.x;
          state.speed.y = next.y;
        }),
        penalizeTrash: vi.fn(),
        restoreOxygen: vi.fn(),
        getMaxOxygen: vi.fn(() => 100),
        consumeKrill: vi.fn(),
        getFacingAdjustedAngle: vi.fn(() => state.logicalAngle),
        isFacingRight: vi.fn(() => state.facingRight),
      };
      return controller;
    }

    let engine: any;
    let gameState: any;
    let runner: SystemRunner;
    let thudSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      initSpatialGrid<any>({ cellSize: 100 });
      let clock = 10;
      engine = {
        destroy: vi.fn(),
        time: vi.fn(() => (clock += 1)),
        shake: vi.fn(),
        onUpdate: vi.fn(),
        get: vi.fn(() => []),
      };
      gameState = { addTrash: vi.fn(), addKrill: vi.fn() };
      runner = new SystemRunner();
      thudSpy = vi.spyOn(audioSystem, "playTrashThud").mockImplementation(() => undefined);
    });

    afterEach(() => {
      thudSpy.mockRestore();
    });

    function insertObstacle(id: string, bounds: SpatialAABB) {
      getSpatialGrid()!.insert(id, { id, tag: TAGS.OBSTACLE, isStatic: true }, bounds, true);
    }

    it("contato frontal real corrige pela cápsula, zera vx e emite feedback", () => {
      const controller = createController({ x: 500, y: 300 });
      const frontTip =
        500 + WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET + WHALE_PHYSICS_CAPSULE.RADIUS;
      insertObstacle("rock_front", box(frontTip - 3, 200, frontTip + 200, 400));
      const collisions = setupCollisions(engine, controller as any, gameState, runner);

      runner.run(0.016);

      expect(controller.gameObj.pos.x).toBeCloseTo(497, 3);
      expect(controller.gameObj.pos.y).toBe(300);
      expect(controller.setSpeed).toHaveBeenCalledTimes(1);
      expect(controller.state.speed.x).toBe(0);
      expect(thudSpy).toHaveBeenCalledTimes(1);
      collisions.destroy();
    });

    it("canto da AABB legada sem contato real da cápsula: sem correção, sem velocidade alterada, sem feedback", () => {
      const controller = createController({ x: 500, y: 300 });
      // Quina na região diagonal da AABB legada (±54 × ±19) mas fora da calota arredondada
      insertObstacle("rock_corner", box(544.7, 310.7, 700, 500));
      const collisions = setupCollisions(engine, controller as any, gameState, runner);

      runner.run(0.016);

      expect(controller.gameObj.pos).toEqual({ x: 500, y: 300 });
      expect(controller.setSpeed).not.toHaveBeenCalled();
      expect(thudSpy).not.toHaveBeenCalled();
      collisions.destroy();
    });

    it("afastamento após o contato é preservado: sem novo contato a velocidade não é alterada", () => {
      const controller = createController({ x: 500, y: 300 });
      const frontTip =
        500 + WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET + WHALE_PHYSICS_CAPSULE.RADIUS;
      insertObstacle("rock_front", box(frontTip - 3, 200, frontTip + 200, 400));
      const collisions = setupCollisions(engine, controller as any, gameState, runner);

      runner.run(0.016);
      expect(controller.state.speed.x).toBe(0);

      controller.state.speed.x = -80;
      controller.gameObj.pos.x -= 5;
      controller.setSpeed.mockClear();
      runner.run(0.016);
      expect(controller.setSpeed).not.toHaveBeenCalled();
      expect(controller.state.speed.x).toBe(-80);
      collisions.destroy();
    });

    it("contato prolongado: posição estável em frames consecutivos, sem acúmulo de correção", () => {
      const controller = createController({ x: 452, y: 300, facingRight: false });
      insertObstacle("wall", box(-1440, 0, 400, 720));
      const collisions = setupCollisions(engine, controller as any, gameState, runner);
      const rest = 400 + WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET + WHALE_PHYSICS_CAPSULE.RADIUS;
      const history: number[] = [];
      for (let frame = 0; frame < 10; frame++) {
        controller.state.speed.x = -120;
        controller.gameObj.pos.x -= 5;
        runner.run(0.016);
        history.push(controller.gameObj.pos.x);
      }
      for (const x of history) expect(x).toBeCloseTo(rest, 3);
      collisions.destroy();
    });

    it("triggers: krill no canto da área legada (fora da cápsula) continua coletado", () => {
      const controller = createController({ x: 500, y: 300 });
      getSpatialGrid()!.insert(
        "krill_corner",
        { id: "krill_corner", tag: TAGS.KRILL, destroy: vi.fn() },
        box(546, 314, 550, 318),
        false
      );
      const collisions = setupCollisions(engine, controller as any, gameState, runner);
      runner.run(0.016);
      expect(controller.consumeKrill).toHaveBeenCalledTimes(1);
      expect(gameState.addKrill).toHaveBeenCalledTimes(1);
      collisions.destroy();
    });

    it("triggers: item dentro da AABB da cápsula porém fora da área legada NÃO é coletado (sem expansão de gameplay)", () => {
      // Orientação lógica vertical (90°) estende a cápsula para baixo (~49 px), a área legada visual (0°) só ±19 px
      const controller = createController({ x: 500, y: 300, logicalAngle: 90, visualAngle: 0 });
      getSpatialGrid()!.insert(
        "krill_outside_legacy",
        { id: "krill_outside_legacy", tag: TAGS.KRILL, destroy: vi.fn() },
        box(498, 334, 502, 338),
        false
      );
      getSpatialGrid()!.insert(
        "net_outside_legacy",
        { id: "net_outside_legacy", tag: TAGS.NET, destroy: vi.fn() },
        box(498, 340, 502, 344),
        true
      );
      // Controle: dentro da área legada, fora da AABB expandida em Y mas dentro em X → continua coletado
      getSpatialGrid()!.insert(
        "krill_inside_legacy",
        { id: "krill_inside_legacy", tag: TAGS.KRILL, destroy: vi.fn() },
        box(550, 298, 553, 302),
        false
      );
      const collisions = setupCollisions(engine, controller as any, gameState, runner);
      runner.run(0.016);

      expect(getSpatialGrid()!.has("krill_outside_legacy")).toBe(true);
      expect(getSpatialGrid()!.has("net_outside_legacy")).toBe(true);
      expect(controller.trapInNet).not.toHaveBeenCalled();
      expect(getSpatialGrid()!.has("krill_inside_legacy")).toBe(false);
      expect(controller.consumeKrill).toHaveBeenCalledTimes(1);
      collisions.destroy();
    });

    it("triggers: rede, lixo e bolsão de ar na área legada preservam captura, penalidade e restauração", () => {
      const controller = createController({ x: 500, y: 300 });
      const grid = getSpatialGrid()!;
      grid.insert(
        "net_a",
        { id: "net_a", tag: TAGS.NET, destroy: vi.fn() },
        box(540, 310, 560, 330),
        true
      );
      grid.insert(
        "trash_a",
        { id: "trash_a", tag: TAGS.TRASH, pos: { x: 470, y: 300 }, destroy: vi.fn() },
        box(458, 288, 482, 312),
        true
      );
      grid.insert(
        "vent_a",
        { id: "vent_a", tag: TAGS.AIR_POCKET, collectAir: () => true, pos: { x: 500, y: 300 } },
        box(480, 250, 520, 330),
        true
      );
      const collisions = setupCollisions(engine, controller as any, gameState, runner);
      runner.run(0.016);

      expect(controller.trapInNet).toHaveBeenCalledTimes(1);
      expect(controller.penalizeTrash).toHaveBeenCalledTimes(1);
      expect(controller.restoreOxygen).toHaveBeenCalledTimes(1);
      collisions.destroy();
    });

    it("sem getFacingAdjustedAngle/isFacingRight (mocks legados) usa o ângulo do GameObject e orientação padrão", () => {
      const controller = createController({ x: 500, y: 300, visualAngle: 0 });
      delete (controller as any).getFacingAdjustedAngle;
      delete (controller as any).isFacingRight;
      const frontTip =
        500 + WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET + WHALE_PHYSICS_CAPSULE.RADIUS;
      insertObstacle("rock_front", box(frontTip - 2, 200, frontTip + 100, 400));
      const collisions = setupCollisions(engine, controller as any, gameState, runner);
      runner.run(0.016);
      expect(controller.gameObj.pos.x).toBeCloseTo(498, 3);
      collisions.destroy();
    });
  });

  describe("5. Arquitetura: geometria atualizada antes da detecção, ordem do SystemRunner e lifecycle", () => {
    it("usa posição e orientação produzidas na fase physics do mesmo tick", () => {
      initSpatialGrid<any>({ cellSize: 100 });
      const runner = new SystemRunner();
      const thudSpy = vi.spyOn(audioSystem, "playTrashThud").mockImplementation(() => undefined);
      const state = { logicalAngle: 0 };
      const controller: any = {
        gameObj: { pos: { x: 0, y: 0 }, angle: 0 },
        isFrozen: () => false,
        getSpeed: () => ({ x: 50, y: 0, scale: () => ({ x: 0, y: 0 }) }),
        setSpeed: vi.fn(),
        getFacingAdjustedAngle: () => state.logicalAngle,
        isFacingRight: () => true,
      };
      // Obstáculo abaixo do pivô de destino: só toca se a orientação for vertical (cápsula apontando para baixo)
      getSpatialGrid()!.insert(
        "floor_block",
        { id: "floor_block", tag: TAGS.OBSTACLE, isStatic: true },
        box(400, 335, 600, 500),
        true
      );
      const engine: any = { time: () => 100, shake: vi.fn(), get: () => [], destroy: vi.fn() };
      const collisions = setupCollisions(
        engine,
        controller,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );

      const order: string[] = [];
      runner.register(
        "physics",
        () => {
          order.push("physics");
          controller.gameObj.pos.x = 500;
          controller.gameObj.pos.y = 300;
          state.logicalAngle = 90; // focinho para baixo: ponta em y = 300 + 49 = 349 > 335
        },
        { priority: -10 }
      );
      runner.register("collision", () => order.push("collision_after"), { priority: 50 });

      runner.run(0.016);

      expect(order).toEqual(["physics", "collision_after"]);
      expect(controller.gameObj.pos.y).toBeLessThan(300);
      expect(controller.gameObj.pos.y).toBeCloseTo(335 - 49, 3);
      expect(controller.gameObj.pos.x).toBe(500);
      thudSpy.mockRestore();
      collisions.destroy();
    });

    it("destruição idempotente e reinício de cena não deixam tarefas ativas", () => {
      initSpatialGrid<any>({ cellSize: 100 });
      const runner = new SystemRunner();
      const controller: any = {
        gameObj: { pos: { x: 500, y: 300 }, angle: 0 },
        isFrozen: () => false,
        getSpeed: () => ({ x: 0, y: 0, scale: () => ({ x: 0, y: 0 }) }),
        setSpeed: vi.fn(),
      };
      getSpatialGrid()!.insert(
        "rock",
        { id: "rock", tag: TAGS.OBSTACLE, isStatic: true },
        box(520, 200, 700, 400),
        true
      );
      const engine: any = { time: () => 100, shake: vi.fn(), get: () => [], destroy: vi.fn() };
      const thudSpy = vi.spyOn(audioSystem, "playTrashThud").mockImplementation(() => undefined);
      const first = setupCollisions(
        engine,
        controller,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );
      first.destroy();
      first.destroy();
      runner.run(0.016);
      expect(controller.gameObj.pos.x).toBe(500);

      const restarted = setupCollisions(
        engine,
        controller,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );
      runner.run(0.016);
      expect(controller.gameObj.pos.x).toBeLessThan(500);
      restarted.destroy();
      thudSpy.mockRestore();
    });
  });
});
