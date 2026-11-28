import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  DEFAULT_ICEBERG_GENERATION_SEED,
  generateProceduralIcebergLayout,
} from "../../src/systems/ice/proceduralIcebergGenerator";
import {
  ICEBERG_EDGE_LEFT,
  ICEBERG_EDGE_RIGHT,
  buildProceduralIcebergCollisionGeometry,
  type IcebergCollisionContourPoint,
  type IcebergCollisionGeometry,
} from "../../src/systems/ice/proceduralIcebergCollision";
import { setupPolarIceRendering } from "../../src/systems/ice/iceSurfaceRenderer";
import { setupLegacyIceSurface } from "../../src/systems/ice/iceSurfaceLegacy";
import {
  WHALE_PHYSICS_CAPSULE,
  capsuleOverlapsIceberg,
  computeCapsuleBoxContact,
  computeCapsuleIcebergContact,
  createSolidContactManifold,
  createVelocityResolutionResult,
  createWhaleCapsule,
  resolveContactVelocity,
  segmentIntersectsTrapezoid,
  translateWhaleCapsule,
  updateWhaleCapsule,
} from "../../src/systems/whaleCollisionGeometry";
import { isValidProceduralIceBreak, setupCollisions } from "../../src/systems/collisions";
import {
  initSpatialGrid,
  getSpatialGrid,
  type SpatialAABB,
} from "../../src/systems/spatialHashGrid";
import { SystemRunner } from "../../src/systems/systemRunner";
import { createPlayer } from "../../src/entities/player";
import { PixiContainerNode, PixiGraphicsNode } from "../../src/engine/adapters/PixiNodes";
import type { IRenderEngine } from "../../src/engine/contracts/INTERFACE_CONTRACTS";
import { audioSystem } from "../../src/systems/audioSystem";
import { accessibilitySystem } from "../../src/systems/accessibilitySystem";
import { hapticsSystem } from "../../src/systems/hapticsSystem";
import { GAME_CONFIG, TAGS } from "../../src/config";

function capsuleAt(x: number, y: number, rotation = 0, facingRight = true) {
  return updateWhaleCapsule(createWhaleCapsule(), x, y, rotation, facingRight);
}

function createMockContext(clockStep = 0.05) {
  let simTime = 1.0;
  const makeVec2 = (x: number, y: number): any => ({
    x,
    y,
    scale: (fx: number, fy?: number) => makeVec2(x * fx, y * (fy ?? fx)),
    add: (o: { x: number; y: number }) => makeVec2(x + o.x, y + o.y),
    sub: (o: { x: number; y: number }) => makeVec2(x - o.x, y - o.y),
    len: () => Math.hypot(x, y),
  });

  const engine: any = {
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
      destroy: vi.fn(),
    }),
    destroy: vi.fn(),
    dt: () => clockStep,
    time: () => (simTime += clockStep),
    camPos: () => ({ x: 400, y: 360 }),
    width: () => 1280,
    height: () => 720,
    deg2rad: (d: number) => (d * Math.PI) / 180,
    rad2deg: (r: number) => (r * 180) / Math.PI,
    clamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
    lerp: (a: number, b: number, t: number) => a + (b - a) * t,
    rand: (min: number, max: number) => (min + max) * 0.5,
    shake: vi.fn(),
    get: () => [],
    isKeyDown: () => false,
    isKeyPressed: () => false,
    isKeyReleased: () => false,
  };
  return engine;
}

function createTestPixiEngine(): IRenderEngine {
  const worldContainer = new PixiContainerNode(undefined, "world");
  return {
    isInitialized: () => true,
    getDimensions: () => ({ width: 1280, height: 720 }),
    getCameraPosition: () => ({ x: 0, y: 0 }),
    getWorldContainer: () => worldContainer,
    getStageRoot: () => worldContainer,
    getTicker: () => ({ add: () => () => {} }),
    createGraphics: (id?: string) => new PixiGraphicsNode(undefined, id),
    createContainer: (id?: string) => new PixiContainerNode(undefined, id),
    generateTexture: () => null,
  } as unknown as IRenderEngine;
}

function createConcaveIcebergGeometry(baseX = 500, seaLevelY = 80): IcebergCollisionGeometry {
  // Perfil côncavo duplo: dois picos altos (-40) com vale fundo (-8) no topo,
  // e duas quilhas profundas (+56) com reentrância central (+14) abaixo.
  const surf: IcebergCollisionContourPoint[] = [
    { offsetX: 0, offsetY: 2 },
    { offsetX: 35, offsetY: -40 },
    { offsetX: 110, offsetY: -8 },
    { offsetX: 185, offsetY: -40 },
    { offsetX: 220, offsetY: 2 },
  ];
  const sub: IcebergCollisionContourPoint[] = [
    { offsetX: 8, offsetY: 2 },
    { offsetX: 45, offsetY: 56 },
    { offsetX: 110, offsetY: 14 },
    { offsetX: 175, offsetY: 56 },
    { offsetX: 212, offsetY: 2 },
  ];
  return buildProceduralIcebergCollisionGeometry(surf, sub, baseX, seaLevelY);
}

describe("TASK-COLLISION-3 — Colisores completos dos icebergs procedurais e refinamento de breakIce", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    initSpatialGrid<any>({ cellSize: 200 });
  });

  describe("1. Geração geométrica e decomposição convexa X-monotônica", () => {
    it("decompõe contorno convexo simples em trapézios coerentes sem perda de vértices", () => {
      const surf: IcebergCollisionContourPoint[] = [
        { offsetX: 0, offsetY: 2 },
        { offsetX: 50, offsetY: -24 },
        { offsetX: 100, offsetY: 2 },
      ];
      const sub: IcebergCollisionContourPoint[] = [
        { offsetX: 6, offsetY: 2 },
        { offsetX: 50, offsetY: 32 },
        { offsetX: 94, offsetY: 2 },
      ];
      const geom = buildProceduralIcebergCollisionGeometry(surf, sub, 300, 80);

      expect(geom.trapezoids.length).toBe(4); // breakpoints: 300, 306, 350, 394, 400
      expect(geom.bounds).toEqual({
        minX: 300,
        minY: 56,
        maxX: 400,
        maxY: 112,
      });

      // Costuras internas devidamente marcadas nos trapézios intermediários
      expect(geom.trapezoids[0].internalEdgeMask & ICEBERG_EDGE_LEFT).toBe(0);
      expect(geom.trapezoids[0].internalEdgeMask & ICEBERG_EDGE_RIGHT).toBe(ICEBERG_EDGE_RIGHT);
      expect(geom.trapezoids[1].internalEdgeMask & ICEBERG_EDGE_LEFT).toBe(ICEBERG_EDGE_LEFT);
      expect(geom.trapezoids[1].internalEdgeMask & ICEBERG_EDGE_RIGHT).toBe(ICEBERG_EDGE_RIGHT);
      expect(geom.trapezoids[3].internalEdgeMask & ICEBERG_EDGE_RIGHT).toBe(0);
    });

    it("preserva concavidades reais (vales emersos e reentrâncias submersas) sem preencher com casco convexo único", () => {
      const geom = createConcaveIcebergGeometry(500, 80);

      // Para testar o vão côncavo emerso sem encostar nas encostas laterais (cápsula tem 76px de extensão),
      // usamos um vale largo emerso: dois picos em x=515 (y=-50 -> world 30) e x=725 (y=30), fundo em x=620 (y=-4 -> world 76).
      const wideValleyGeom = buildProceduralIcebergCollisionGeometry(
        [
          { offsetX: 0, offsetY: 2 },
          { offsetX: 15, offsetY: -50 },
          { offsetX: 120, offsetY: -4 },
          { offsetX: 225, offsetY: -50 },
          { offsetX: 240, offsetY: 2 },
        ],
        [
          { offsetX: 8, offsetY: 2 },
          { offsetX: 15, offsetY: 68 },
          { offsetX: 120, offsetY: 8 },
          { offsetX: 225, offsetY: 68 },
          { offsetX: 232, offsetY: 2 },
        ],
        500,
        80
      );
      // Cápsula horizontal no centro do vale (centerX = 620, y = 48):
      // y ∈ [33..63], dentro da AABB [30..148] e abaixo do topo dos picos (30), porém LIVRE das rampas (dist > 20px)!
      const capsuleInAirValley = capsuleAt(620 - 11, 48, 0, true);
      expect(capsuleOverlapsIceberg(capsuleInAirValley, wideValleyGeom)).toBe(false);

      // Reentrância submersa larga: quilhas em y = 148, centro recuado para y = 88.
      // Cápsula horizontal centrada em x = 620, y = 122 (y ∈ [107..137] < 148): livre no vão côncavo submerso!
      const capsuleInSubmergedNotch = capsuleAt(620 - 11, 122, 0, true);
      expect(capsuleOverlapsIceberg(capsuleInSubmergedNotch, wideValleyGeom)).toBe(false);

      // Mas sobre a quilha esquerda (x = 545, base = 136), y = 124 (topo 109 < 136) colide normalmente!
      const capsuleOnLeftKeel = capsuleAt(545 - 11, 124, 0, true);
      expect(capsuleOverlapsIceberg(capsuleOnLeftKeel, geom)).toBe(true);
    });

    it("sanitiza contornos não monotônicos, X duplicados, segmentos degenerados e entradas vazias sem NaN", () => {
      const unsortedDupSurf: IcebergCollisionContourPoint[] = [
        { offsetX: 80, offsetY: 2 },
        { offsetX: 40, offsetY: -10 },
        { offsetX: 40, offsetY: -25 }, // X duplicado -> mantém pico -25
        { offsetX: 0, offsetY: 2 },
        { offsetX: Number.NaN, offsetY: -5 },
      ];
      const subDup: IcebergCollisionContourPoint[] = [
        { offsetX: 10, offsetY: 2 },
        { offsetX: 40, offsetY: 30 },
        { offsetX: 40, offsetY: 18 }, // X duplicado -> mantém quilha +30
        { offsetX: 70, offsetY: 2 },
      ];
      const geom = buildProceduralIcebergCollisionGeometry(unsortedDupSurf, subDup, 100, 80);

      expect(geom.bounds.minY).toBe(55); // 80 - 25
      expect(geom.bounds.maxY).toBe(110); // 80 + 30
      for (const e of geom.externalEdges) {
        expect(Number.isFinite(e.normalX)).toBe(true);
        expect(Number.isFinite(e.normalY)).toBe(true);
        expect(Math.hypot(e.normalX, e.normalY)).toBeCloseTo(1, 5);
      }

      const emptyGeom = buildProceduralIcebergCollisionGeometry([], [], 200, 80);
      expect(emptyGeom.trapezoids.length).toBe(0);
      expect(capsuleOverlapsIceberg(capsuleAt(200, 80), emptyGeom)).toBe(false);
    });

    it("mantém normais externas apontando para fora e determinismo completo por seed", () => {
      const layoutA = generateProceduralIcebergLayout(
        5450,
        DEFAULT_ICEBERG_GENERATION_SEED,
        80,
        4100
      );
      const layoutB = generateProceduralIcebergLayout(
        5450,
        DEFAULT_ICEBERG_GENERATION_SEED,
        80,
        4100
      );
      expect(layoutA).toEqual(layoutB);

      for (const spec of layoutA.icebergs) {
        const geom = spec.collisionGeometry;
        expect(geom.trapezoids.length).toBeGreaterThanOrEqual(4);
        for (let i = 1; i < geom.trapezoids.length; i++) {
          expect(geom.trapezoids[i].x0).toBeGreaterThanOrEqual(geom.trapezoids[i - 1].x1 - 1e-4);
        }
        for (const edge of geom.externalEdges) {
          expect(Math.hypot(edge.normalX, edge.normalY)).toBeCloseTo(1, 5);
          if (edge.region === "top") {
            expect(edge.normalY).toBeLessThan(0);
            expect(edge.isBreakableSurface).toBe(true);
          } else if (edge.region === "bottom") {
            expect(edge.normalY).toBeGreaterThan(0);
            expect(edge.isBreakableSurface).toBe(false);
          } else if (edge.region === "left_cap") {
            expect(edge.normalX).toBe(-1);
          } else if (edge.region === "right_cap") {
            expect(edge.normalX).toBe(1);
          }
          expect(edge.minX).toBeGreaterThanOrEqual(geom.bounds.minX - 1e-6);
          expect(edge.maxX).toBeLessThanOrEqual(geom.bounds.maxX + 1e-6);
          expect(edge.minY).toBeGreaterThanOrEqual(geom.bounds.minY - 1e-6);
          expect(edge.maxY).toBeLessThanOrEqual(geom.bounds.maxY + 1e-6);
        }
      }
    });
  });

  describe("2. Contatos físicos Cápsula × Iceberg (topologias reais, tangência, vazios e penetração)", () => {
    it("cobre impacto frontal, lateral inclinado, superior em pico, inferior em quilha e região vazia próxima às inclinações", () => {
      const geom = createConcaveIcebergGeometry(500, 80);
      const manifold = createSolidContactManifold();

      // A) Espaço vazio no canto superior esquerdo dentro da AABB (x=505, y=46): longe da rampa (500,82)->(535,40)
      const capEmptyCorner = capsuleAt(470, 44, 0, true);
      expect(computeCapsuleIcebergContact(capEmptyCorner, geom, manifold)).toBe(false);

      // B) Impacto frontal contra o bico esquerdo (500, 82): ponta dianteira em 488 (dist = 12 < 15)
      const capFrontal = capsuleAt(488 - WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET, 82, 0, true);
      expect(computeCapsuleIcebergContact(capFrontal, geom, manifold)).toBe(true);
      expect(manifold.normalX).toBeCloseTo(-1, 3);
      expect(manifold.penetrationDepth).toBeCloseTo(3, 2);

      // C) Face lateral inclinada esquerda: rampa (500,82)->(535,40), dy/dx = -42/35 = -1.2, normal (-0.768, -0.640)
      // Ponto médio da rampa = (517.5, 61); colocamos centro da ponta próximo a 5px perpendicular
      const nx = -42 / Math.hypot(35, -42);
      const ny = -35 / Math.hypot(35, -42);
      const capSlope = capsuleAt(517.5 + nx * 10 - 34, 61 + ny * 10, 0, true);
      expect(computeCapsuleIcebergContact(capSlope, geom, manifold)).toBe(true);
      expect(manifold.normalX).toBeCloseTo(nx, 2);
      expect(manifold.normalY).toBeCloseTo(ny, 2);
      expect(manifold.penetrationDepth).toBeCloseTo(5, 2);

      // D) Contato superior na quina convexa do pico esquerdo (535, 40)
      const capPeak = capsuleAt(535 - 11, 29, 0, true); // dist vertical = 11 < 15
      expect(computeCapsuleIcebergContact(capPeak, geom, manifold)).toBe(true);
      expect(manifold.normalY).toBeLessThan(-0.9);
      expect(manifold.isTopSurfaceContact).toBe(true);

      // E) Contato inferior na quilha submersa esquerda (545, 136): baleia abaixo em y = 148
      const capKeel = capsuleAt(545 - 11, 148, 0, true);
      expect(computeCapsuleIcebergContact(capKeel, geom, manifold)).toBe(true);
      expect(manifold.normalY).toBeGreaterThan(0.9);
      expect(manifold.isTopSurfaceContact).toBe(false);

      // F) Tangência exata abaixo da quilha (y = 136 + 15 = 151): NÃO colide
      const capTangent = capsuleAt(545 - 11, 151, 0, true);
      expect(computeCapsuleIcebergContact(capTangent, geom, manifold)).toBe(false);
    });

    it("resolve concavidades emersas e penetração profunda multi-trapézio sem deixar sobreposição residual", () => {
      const geom = createConcaveIcebergGeometry(500, 80);
      const manifold = createSolidContactManifold();

      // Penetração no fundo do vale côncavo (610, 72) tocando rampa esquerda e direita
      const capValley = capsuleAt(610 - 11, 61, 0, true);
      expect(computeCapsuleIcebergContact(capValley, geom, manifold)).toBe(true);
      expect(manifold.normalY).toBeLessThan(-0.9);
      translateWhaleCapsule(capValley, manifold.translationX, manifold.translationY);
      expect(capsuleOverlapsIceberg(capValley, geom)).toBe(false);

      // Penetração profunda com segmento cruzando costuras internas dentro do bloco (y=75, trapezoids[3] = 545..610)
      const capDeep = capsuleAt(560, 75, 0, true);
      expect(
        segmentIntersectsTrapezoid(
          capDeep.startX,
          capDeep.startY,
          capDeep.endX,
          capDeep.endY,
          geom.trapezoids[3]
        )
      ).toBe(true);
      expect(computeCapsuleIcebergContact(capDeep, geom, manifold)).toBe(true);
      expect(Math.abs(manifold.normalX)).toBeLessThan(0.99); // Nunca ejeção lateral por costura interna
      translateWhaleCapsule(capDeep, manifold.translationX, manifold.translationY);
      expect(capsuleOverlapsIceberg(capDeep, geom)).toBe(false);
    });
  });

  describe("3. Costuras internas entre trapézios (internalEdgeMask)", () => {
    it("desliza suavemente cruzando múltiplos trapézios adjacentes sem normal artificial nem múltiplos thuds", () => {
      const layout = generateProceduralIcebergLayout(
        1200,
        DEFAULT_ICEBERG_GENERATION_SEED,
        80,
        4100
      );
      const multiPeakSpec =
        layout.icebergs.find((b) => b.collisionGeometry.trapezoids.length >= 10) ??
        layout.icebergs[1];
      const geom = multiPeakSpec.collisionGeometry;

      const spatialGrid = getSpatialGrid()!;
      const k = createMockContext(0.016);
      const runner = new SystemRunner();
      const player = createPlayer({
        engineContext: k,
        initialPositionCoordinateX: multiPeakSpec.x - 10,
        disableImplicitOnUpdate: true,
      });

      const thudSpy = vi.spyOn(audioSystem, "playTrashThud").mockImplementation(() => {});
      const shakeSpy = vi.spyOn(accessibilitySystem, "triggerShake").mockImplementation(() => {});

      const breakSpy = vi.fn();
      spatialGrid.insert(
        multiPeakSpec.id,
        {
          id: multiPeakSpec.id,
          tag: "ice_block",
          pos: { x: geom.bounds.minX, y: geom.bounds.minY },
          isStatic: true,
          collisionGeometry: geom,
          seaLevelY: 80,
          breakIce: breakSpy,
        },
        geom.bounds,
        true
      );

      const collisions = setupCollisions(
        k,
        player,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );

      // Posiciona baleia sob a quilha submersa deslizando horizontalmente cruzando TODAS as fatias de x do iceberg
      let deepKeelY = 80;
      for (const t of geom.trapezoids) {
        deepKeelY = Math.max(deepKeelY, t.maxY);
      }

      player.gameObj.pos.x = multiPeakSpec.x + 15;
      player.gameObj.pos.y = deepKeelY + 12; // encosta suavemente de baixo para deslizar sob quilha e reentrâncias
      let prevX = player.gameObj.pos.x;

      for (let step = 0; step < 30; step++) {
        player.setSpeed(k.vec2(180, -40));
        player.gameObj.pos.x += 180 * 0.016;
        player.gameObj.pos.y += -40 * 0.016;
        runner.run(0.016);

        // Movimento em X progride continuamente sem ser freado por costura interna
        expect(player.gameObj.pos.x).toBeGreaterThan(prevX);
        prevX = player.gameObj.pos.x;
        expect(player.getSpeed().x).toBeGreaterThan(80);
      }

      expect(breakSpy).not.toHaveBeenCalled();
      // Cooldown (0.35s) impede spam de áudio/shake durante deslizamento contínuo de 0.48s (>0.35s -> no máximo 2)
      expect(thudSpy.mock.calls.length).toBeLessThanOrEqual(2);
      expect(shakeSpy.mock.calls.length).toBeLessThanOrEqual(2);

      collisions.destroy();
    });
  });

  describe("4. Refinamento de breakIce (quebra válida vs contatos laterais/submersos) e legado", () => {
    it("quebra exatamente uma vez ao cair sobre a superfície superior emersa e remove completamente o colisor", () => {
      const k = createMockContext(0.016);
      const spatialGrid = getSpatialGrid()!;
      const runner = new SystemRunner();
      const player = createPlayer({
        engineContext: k,
        initialPositionCoordinateX: 600,
        disableImplicitOnUpdate: true,
      });

      const engine = createTestPixiEngine();
      const layout = generateProceduralIcebergLayout(
        1200,
        DEFAULT_ICEBERG_GENERATION_SEED,
        80,
        4100
      );
      const first = layout.icebergs[0];

      vi.spyOn(hapticsSystem, "triggerIceBreach").mockImplementation(() => {});
      vi.spyOn(audioSystem, "playIceCrackSound").mockImplementation(() => {});
      vi.spyOn(audioSystem, "playWaterSplash").mockImplementation(() => {});

      const destroyIce = setupPolarIceRendering(
        engine,
        player,
        () => true,
        DEFAULT_ICEBERG_GENERATION_SEED,
        runner
      );
      const collisions = setupCollisions(
        k,
        player,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );

      // Posiciona acima do maior pico do primeiro iceberg caindo verticalmente sobre ele
      let peakX = first.x + first.width * 0.5;
      let peakY = 80;
      for (const p of first.surfaceContour) {
        if (80 + p.offsetY < peakY) {
          peakY = 80 + p.offsetY;
          peakX = first.x + p.offsetX;
        }
      }

      player.gameObj.pos.x = peakX - 11; // centro da cápsula exatamente sobre o pico
      player.gameObj.pos.y = peakY - 12; // distancia = 12 < 15 (contato firme por cima)
      player.setSpeed(k.vec2(120, 140)); // velocidade de queda sobre o topo

      runner.run(0.016);

      // Iceberg removido do grid após o primeiro frame de quebra
      expect(spatialGrid.has(first.id)).toBe(false);
      expect(player.getSpeed().y).toBeGreaterThanOrEqual(140);
      // Nunca teleporta para baixo da quilha profunda
      expect(player.gameObj.pos.y).toBeLessThanOrEqual(GAME_CONFIG.SEA_LEVEL + 16);

      // Frame seguinte na mesma área: colisor fantasma não existe mais
      const savedX = player.gameObj.pos.x;
      runner.run(0.016);
      expect(player.gameObj.pos.x).toBe(savedX);

      collisions.destroy();
      destroyIce();
    });

    it("NÃO quebra em impacto lateral na linha d'água nem em impacto inferior contra quilha submersa", () => {
      const geom = createConcaveIcebergGeometry(500, 80);
      const manifold = createSolidContactManifold();
      const k = createMockContext(0.016);
      const spatialGrid = getSpatialGrid()!;
      const runner = new SystemRunner();
      const player = createPlayer({
        engineContext: k,
        initialPositionCoordinateX: 460,
        disableImplicitOnUpdate: true,
      });

      const breakSpy = vi.fn();
      spatialGrid.insert(
        "ice_block_conc_test",
        {
          id: "ice_block_conc_test",
          tag: "ice_block",
          pos: { x: geom.bounds.minX, y: geom.bounds.minY },
          isStatic: true,
          collisionGeometry: geom,
          seaLevelY: 80,
          breakIce: breakSpy,
        },
        geom.bounds,
        true
      );

      const collisions = setupCollisions(
        k,
        player,
        { addTrash: vi.fn(), addKrill: vi.fn() } as any,
        runner
      );

      // 1) Impacto lateral na altura da linha d'água (vy = 0, vx = 200) -> não quebra, empurra/desliza
      player.gameObj.pos.x = 500 - WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET - 12;
      player.gameObj.pos.y = 82;
      player.setSpeed(k.vec2(200, 0));
      runner.run(0.016);
      expect(breakSpy).not.toHaveBeenCalled();
      expect(spatialGrid.has("ice_block_conc_test")).toBe(true);

      // 2) Impacto lateral descendo muito pouco (vy = 10 << 45 e 10 < 220*0.25) -> não quebra
      player.gameObj.pos.x = 500 - WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET - 12;
      player.gameObj.pos.y = 76;
      player.setSpeed(k.vec2(220, 10));
      runner.run(0.016);
      expect(breakSpy).not.toHaveBeenCalled();

      // 3) Subida contra a quilha submersa (y = 148, vy = -150) -> não quebra, bloqueia e preserva deslizamento em X
      player.gameObj.pos.x = 545 - 11;
      player.gameObj.pos.y = 148;
      player.setSpeed(k.vec2(160, -150));
      runner.run(0.016);
      expect(breakSpy).not.toHaveBeenCalled();
      expect(player.gameObj.pos.y).toBeGreaterThan(148);
      expect(player.getSpeed().x).toBeGreaterThan(100);

      // 4) Checagem direta de isValidProceduralIceBreak em contato válido vs inválido
      const topCap = capsuleAt(535 - 11, 28, 0, true);
      expect(computeCapsuleIcebergContact(topCap, geom, manifold)).toBe(true);
      expect(isValidProceduralIceBreak(topCap, manifold, 120, 100)).toBe(true);
      expect(isValidProceduralIceBreak(topCap, manifold, 200, -10)).toBe(false);

      collisions.destroy();
    });

    it("preserva compatibilidade com iceSurfaceLegacy.ts sem geometry anexada", () => {
      const spatialGrid = getSpatialGrid()!;
      const k = createMockContext(0.016);
      let iceObj: any = null;
      const legacyCtx = {
        ...k,
        add: (comps: any[]) => {
          const obj: any = {
            pos: { x: 400, y: 60 },
            destroy: vi.fn(),
            is: (t: string) => t === "ice_block",
          };
          for (const c of comps) {
            if (typeof c === "object" && c !== null && "breakIce" in c) {
              obj.breakIce = c.breakIce;
            }
          }
          iceObj = obj;
          return obj;
        },
        camPos: () => ({ x: 500, y: 360 }),
        destroyAll: vi.fn(),
        onDestroy: vi.fn(),
      };
      const player = createPlayer({
        engineContext: k,
        initialPositionCoordinateX: 430,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.y = 55;
      player.setSpeed(k.vec2(80, 60));

      setupLegacyIceSurface(legacyCtx as any, player);
      const insertedIce = spatialGrid.queryAABB({ minX: 0, minY: 0, maxX: 6000, maxY: 200 });
      expect(insertedIce.length).toBeGreaterThan(0);
      expect(iceObj).not.toBeNull();
    });
  });

  describe("5. Navegabilidade da Antártica em múltiplas seeds (25 seeds × 0° / +45° / -45°)", () => {
    it("garante corredores abertos nas fendas de superfície e ampla folga submersa sob as quilhas", () => {
      const seabedY = 720 - 55; // 665 px (playerPhysics)
      const capsuleTotalLength =
        WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET -
        WHALE_PHYSICS_CAPSULE.REAR_ANCHOR_OFFSET +
        WHALE_PHYSICS_CAPSULE.RADIUS * 2; // 76 px
      const angledSpan45 =
        (WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET - WHALE_PHYSICS_CAPSULE.REAR_ANCHOR_OFFSET) *
          Math.SQRT1_2 +
        WHALE_PHYSICS_CAPSULE.RADIUS * 2; // ~62.5 px

      for (let s = 0; s < 25; s++) {
        const seed = DEFAULT_ICEBERG_GENERATION_SEED + s * 7919;
        const layout = generateProceduralIcebergLayout(5450, seed, GAME_CONFIG.SEA_LEVEL, 4100);

        // 1) Folga abaixo da quilha mais profunda para passagem livre a 0°, +45° e -45°
        let deepestKeelY = GAME_CONFIG.SEA_LEVEL;
        for (const spec of layout.icebergs) {
          deepestKeelY = Math.max(deepestKeelY, spec.collisionGeometry.bounds.maxY);

          // A passagem por baixo do iceberg em y = deepestKeelY + 45 é sempre livre em 0°/+45°/-45°
          for (const angle of [0, 45, -45]) {
            const capUnder = capsuleAt(
              spec.x + spec.width * 0.5,
              spec.collisionGeometry.bounds.maxY + 42,
              angle,
              true
            );
            expect(capsuleOverlapsIceberg(capUnder, spec.collisionGeometry)).toBe(false);
          }
        }
        expect(seabedY - deepestKeelY).toBeGreaterThanOrEqual(450);

        // 2) Cada fenda entre dois icebergs adjacentes comporta a cápsula em 0°, +45° e -45° na superfície
        for (let i = 1; i < layout.icebergs.length; i++) {
          const prev = layout.icebergs[i - 1];
          const curr = layout.icebergs[i];
          const gapSpan = curr.x - (prev.x + prev.width);
          expect(gapSpan).toBeGreaterThan(capsuleTotalLength);
          expect(gapSpan).toBeGreaterThan(angledSpan45);

          const midGapX = (prev.x + prev.width + curr.x) * 0.5;
          for (const angle of [0, 45, -45]) {
            // Na cápsula, o centro geométrico fica em pivotX + 11*cos(angle)
            const rad = (angle * Math.PI) / 180;
            const pivotX = midGapX - 11 * Math.cos(rad);
            const capGap = capsuleAt(pivotX, GAME_CONFIG.SEA_LEVEL, angle, true);
            expect(capsuleOverlapsIceberg(capGap, prev.collisionGeometry)).toBe(false);
            expect(capsuleOverlapsIceberg(capGap, curr.collisionGeometry)).toBe(false);
          }
        }
      }
    });
  });

  describe("6. Regressões (triggers, barcos, culling/restart) e Micro-benchmark comparativo", () => {
    it("preserva triggers (krill/lixo/rede/ar), colisão com navios e reciclagem limpa sem vazar colisores", () => {
      const k = createMockContext(0.016);
      const spatialGrid = getSpatialGrid()!;
      const runner = new SystemRunner();
      const player = createPlayer({
        engineContext: k,
        initialPositionCoordinateX: 500,
        disableImplicitOnUpdate: true,
      });
      player.gameObj.pos.x = 500;
      player.gameObj.pos.y = 200;

      const addKrill = vi.fn();
      const addTrash = vi.fn();
      const collisions = setupCollisions(k, player, { addKrill, addTrash } as any, runner);

      const krillEntity = {
        id: "krill_1",
        tag: TAGS.KRILL,
        pos: { x: 500, y: 200 },
        destroy: vi.fn(),
      };
      const shipEntity = {
        id: "ship_1",
        tag: TAGS.OBSTACLE,
        pos: { x: 535, y: 200 },
        velocity: { x: -40, y: 0 },
      };
      spatialGrid.insert(
        "krill_1",
        krillEntity,
        { minX: 490, minY: 190, maxX: 510, maxY: 210 },
        false
      );
      spatialGrid.insert(
        "ship_1",
        shipEntity,
        { minX: 535, minY: 185, maxX: 620, maxY: 225 },
        true
      );

      runner.run(0.016);
      expect(addKrill).toHaveBeenCalledTimes(1);
      expect(spatialGrid.has("krill_1")).toBe(false);
      expect(player.gameObj.pos.x).toBeLessThan(500);

      // Culling e destroy completo do sistema polar
      const engine = createTestPixiEngine();
      const destroyIce = setupPolarIceRendering(
        engine,
        player,
        () => true,
        DEFAULT_ICEBERG_GENERATION_SEED,
        runner
      );
      const iceBeforeDestroy = spatialGrid.queryAABB({ minX: 0, minY: 0, maxX: 6000, maxY: 250 });
      expect(iceBeforeDestroy.length).toBeGreaterThan(0);

      destroyIce();
      const iceAfterDestroy = spatialGrid
        .queryAABB({ minX: 0, minY: 0, maxX: 6000, maxY: 250 })
        .filter((e: any) => e?.tag === "ice_block");
      expect(iceAfterDestroy.length).toBe(0);

      collisions.destroy();
    });

    it("executa micro-benchmark comparativo TASK-COLLISION-4 (AABB) vs TASK-COLLISION-3 (Trapezóides) sem gargalos", () => {
      const layout = generateProceduralIcebergLayout(
        5450,
        DEFAULT_ICEBERG_GENERATION_SEED,
        80,
        4100
      );
      const icebergs = layout.icebergs.slice(0, 8);
      const manifold = createSolidContactManifold();
      const velRes = createVelocityResolutionResult();
      const cap = createWhaleCapsule();
      const boxBounds: SpatialAABB[] = icebergs.map((b) => b.collisionGeometry.bounds);

      const iterations = 10000;
      const startBox = performance.now();
      let boxHits = 0;
      for (let i = 0; i < iterations; i++) {
        const idx = i & 7;
        const ib = icebergs[idx];
        updateWhaleCapsule(
          cap,
          ib.x + (i % Math.max(10, ib.width - 20)),
          74 + ((i * 7) % 40),
          (i % 60) - 30,
          true
        );
        if (computeCapsuleBoxContact(cap, boxBounds[idx], manifold)) {
          resolveContactVelocity(180, -30, manifold, velRes);
          boxHits++;
        }
      }
      const boxMs = performance.now() - startBox;

      const startPoly = performance.now();
      let polyHits = 0;
      for (let i = 0; i < iterations; i++) {
        const idx = i & 7;
        const ib = icebergs[idx];
        updateWhaleCapsule(
          cap,
          ib.x + (i % Math.max(10, ib.width - 20)),
          74 + ((i * 7) % 40),
          (i % 60) - 30,
          true
        );
        if (computeCapsuleIcebergContact(cap, ib.collisionGeometry, manifold)) {
          resolveContactVelocity(180, -30, manifold, velRes);
          polyHits++;
        }
      }
      const polyMs = performance.now() - startPoly;

      // Cenário realista em frame (maioria fora ou contato superficial de contorno sem penetração profunda)
      const startRealistic = performance.now();
      let realisticHits = 0;
      for (let i = 0; i < iterations; i++) {
        const idx = i & 7;
        const ib = icebergs[idx];
        // Simula aproximação pela superfície/água ao redor do contorno (±25px fora/borda)
        updateWhaleCapsule(
          cap,
          ib.x + (i % Math.max(10, ib.width - 10)),
          30 + ((i * 11) % 130),
          (i % 40) - 20,
          true
        );
        if (computeCapsuleIcebergContact(cap, ib.collisionGeometry, manifold)) {
          resolveContactVelocity(180, -30, manifold, velRes);
          realisticHits++;
        }
      }
      const realisticMs = performance.now() - startRealistic;

      console.info(
        `[BENCHMARK TASK-COLLISION-3] iterations=${iterations} | TASK4_AABB=${boxMs.toFixed(2)}ms (hits=${boxHits}, ${(
          (boxMs * 1000) /
          iterations
        ).toFixed(3)}us/check) | TASK3_DeepStress=${polyMs.toFixed(2)}ms (hits=${polyHits}, ${(
          (polyMs * 1000) /
          iterations
        ).toFixed(
          3
        )}us/check) | TASK3_Realistic=${realisticMs.toFixed(2)}ms (hits=${realisticHits}, ${(
          (realisticMs * 1000) /
          iterations
        ).toFixed(3)}us/check)`
      );

      // Mesmo no pior caso contínuo (penetração profunda), permanece bem abaixo do orçamento de frame
      expect(polyMs / iterations).toBeLessThan(0.05);
      expect(realisticMs / iterations).toBeLessThan(0.02);
      // Geometria precisa elimina falsos hits em regiões vazias próximas às inclinações
      expect(polyHits).toBeLessThanOrEqual(boxHits);
    });
  });
});
