import { beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_CONFIG, TAGS } from "../../src/config";
import { createPlayer } from "../../src/entities/player";
import { PlayerPhysicsManager } from "../../src/entities/player/playerPhysics";
import { PixiContainerNode, PixiGraphicsNode } from "../../src/engine/adapters/PixiNodes";
import type { IRenderEngine } from "../../src/engine/contracts/INTERFACE_CONTRACTS";
import { audioSystem } from "../../src/systems/audioSystem";
import { accessibilitySystem } from "../../src/systems/accessibilitySystem";
import { hapticsSystem } from "../../src/systems/hapticsSystem";
import {
  BOQUEIRAO_COLLIDER_IDS,
  BOQUEIRAO_CREST_Y,
  BOQUEIRAO_ISLAND_BASELINE_OFFSET_Y,
  BOQUEIRAO_ISLAND_END_X,
  BOQUEIRAO_ISLAND_START_X,
  BOQUEIRAO_VALLEY_FLOOR_Y,
  buildBoqueiraoIslandCliffCollisionGeometry,
  buildBoqueiraoIslandCliffTopProfile,
  buildBoqueiraoSubmarineCollisionGeometry,
  buildBoqueiraoSubmarineTopProfile,
} from "../../src/systems/canyon/canyonCollision";
import type { CanyonConfig } from "../../src/systems/canyon/canyonTypes";
import { setupCanyonSystem } from "../../src/systems/canyonSystem";
import { setupCollisions } from "../../src/systems/collisions";
import { initEntityFamilyTicker } from "../../src/systems/entityFamilyTicker";
import {
  DEFAULT_ICEBERG_GENERATION_SEED,
  generateProceduralIcebergLayout,
} from "../../src/systems/ice/proceduralIcebergGenerator";
import {
  OCEAN_FLOOR_BOQUEIRAO_GAP,
  OCEAN_FLOOR_MAX_FLAT_CHUNK_WIDTH,
  OCEAN_FLOOR_SENTINEL_ID,
  OCEAN_FLOOR_WORLD_MAX_X,
  OCEAN_FLOOR_WORLD_MIN_X,
  buildOceanFloorCollisionChunks,
  hasActiveOceanFloorColliders,
} from "../../src/systems/oceanFloorCollision";
import { setupOceanFloorSystem } from "../../src/systems/oceanFloorSystem";
import {
  SUBMARINE_RELIEFS,
  generateReliefPolygonPoints,
} from "../../src/systems/oceanFloorTopography";
import {
  POLYGON_EDGE_BOTTOM,
  POLYGON_EDGE_LEFT,
  POLYGON_EDGE_RIGHT,
  POLYGON_EDGE_TOP,
  buildMonotonicSolidPolygonGeometry,
  type PolygonContourPoint,
  type SolidPolygonGeometry,
} from "../../src/systems/solidPolygonGeometry";
import {
  getSpatialGrid,
  initSpatialGrid,
  type SpatialAABB,
} from "../../src/systems/spatialHashGrid";
import { SystemRunner } from "../../src/systems/systemRunner";
import {
  WHALE_PHYSICS_CAPSULE,
  capsuleOverlapsBox,
  capsuleOverlapsSolidPolygon,
  computeCapsuleSolidPolygonContact,
  createSolidContactManifold,
  createVelocityResolutionResult,
  createWhaleCapsule,
  resolveContactVelocity,
  updateWhaleCapsule,
} from "../../src/systems/whaleCollisionGeometry";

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

function createTestPixiEngine(width = 1280, height = 720): IRenderEngine {
  const worldContainer = new PixiContainerNode(undefined, "world");
  return {
    isInitialized: () => true,
    getDimensions: () => ({ width, height }),
    getCameraPosition: () => ({ x: 0, y: 0 }),
    getWorldContainer: () => worldContainer,
    getStageRoot: () => worldContainer,
    getTicker: () => ({ add: () => () => {} }),
    createGraphics: (id?: string) => new PixiGraphicsNode(undefined, id),
    createContainer: (id?: string) => new PixiContainerNode(undefined, id),
    generateTexture: () => null,
  } as unknown as IRenderEngine;
}

function createSimulationContext(width = 1280, height = 720, fixedDt = 1 / 60) {
  let simTime = 1.0;
  const keyState = new Set<string>();
  const pressedKeys = new Set<string>();
  const sceneLeaveCallbacks: Array<() => void> = [];
  const onUpdateCallbacks: Array<() => void> = [];
  const createdObjects: Array<Record<string, any>> = [];
  let camPosition = { x: width * 0.5, y: height * 0.5 };

  const makeVec2 = (x: number, y: number): any => ({
    x,
    y,
    scale: (fx: number, fy?: number) => makeVec2(x * fx, y * (fy ?? fx)),
    add: (o: { x: number; y: number }) => makeVec2(x + o.x, y + o.y),
    sub: (o: { x: number; y: number }) => makeVec2(x - o.x, y - o.y),
    len: () => Math.hypot(x, y),
    dist: (o: { x: number; y: number }) => Math.hypot(x - o.x, y - o.y),
  });

  const ctx: any = {
    createdObjects,
    sceneLeaveCallbacks,
    onUpdateCallbacks,
    setKey: (key: string, down: boolean) => {
      if (down) keyState.add(key);
      else keyState.delete(key);
    },
    triggerKeyPress: (key: string) => {
      pressedKeys.add(key);
    },
    clearPressedKeys: () => {
      pressedKeys.clear();
    },
    advanceClock: (seconds = fixedDt) => {
      simTime += seconds;
    },
    vec2: makeVec2,
    rgb: (r: number, g: number, b: number) => ({ r, g, b }),
    polygon: (pts: unknown[]) => ({ type: "polygon", pts }),
    circle: (radius: number) => ({ type: "circle", radius }),
    rect: (w: number, h: number) => ({ type: "rect", w, h }),
    pos: (x: number | { x: number; y: number }, y?: number) =>
      typeof x === "number" ? { x, y: y ?? 0 } : x,
    color: (r: number | { r: number; g: number; b: number }, g?: number, b?: number) =>
      typeof r === "number" ? { r, g, b } : r,
    opacity: (val: number) => ({ opacity: val }),
    outline: (width = 1, color?: unknown) => ({ width, color }),
    z: (layer: number) => ({ z: layer }),
    scale: (x: number, y?: number) => ({ x, y: y ?? x }),
    anchor: (anc: string) => ({ anchor: anc }),
    rotate: (angle: number) => ({ angle }),
    area: () => ({ area: true }),
    body: (opts?: { isStatic?: boolean }) => ({ body: true, isStatic: opts?.isStatic }),
    add: (comps: unknown[]) => {
      const tags: string[] = [];
      const obj: Record<string, any> = {
        pos: { x: 120, y: 200 },
        scale: { x: 1, y: 1 },
        angle: 0,
        opacity: 1,
        hidden: false,
        children: [],
        add(c: unknown[]) {
          return { pos: { x: 0, y: 0 }, opacity: 1, angle: 0, scale: { x: 1, y: 1 }, comps: c };
        },
        onUpdate: vi.fn(),
        onDestroy: vi.fn(),
        destroy: vi.fn(),
        exists: () => true,
        is: (tag: string) => tags.includes(tag),
        move: (vx: number, vy: number) => {
          obj.pos.x += vx * fixedDt;
          obj.pos.y += vy * fixedDt;
        },
      };
      for (const comp of comps) {
        if (typeof comp === "string") {
          tags.push(comp);
        } else if (comp && typeof comp === "object") {
          if ("x" in comp && "y" in comp && !("r" in comp)) {
            obj.pos = { x: (comp as { x: number }).x, y: (comp as { y: number }).y };
          } else {
            Object.assign(obj, comp);
          }
        }
      }
      obj.tags = tags;
      createdObjects.push(obj);
      return obj;
    },
    destroy: vi.fn(),
    dt: () => fixedDt,
    time: () => simTime,
    camPos: (x?: number | { x: number; y: number }, y?: number) => {
      if (typeof x === "number" && typeof y === "number") {
        camPosition = { x, y };
      } else if (x && typeof x === "object") {
        camPosition = { x: x.x, y: x.y };
      }
      return camPosition;
    },
    width: () => width,
    height: () => height,
    deg2rad: (d: number) => (d * Math.PI) / 180,
    rad2deg: (r: number) => (r * 180) / Math.PI,
    clamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
    lerp: (a: number, b: number, t: number) => a + (b - a) * t,
    rand: (min: number, max: number) => (min + max) * 0.5,
    shake: vi.fn(),
    isKeyDown: (key?: string) => (key ? keyState.has(key) : false),
    isKeyPressed: (key?: string) => (key ? pressedKeys.has(key) : false),
    isKeyReleased: () => false,
    wait: vi.fn(),
    get: (tag?: string) =>
      tag
        ? createdObjects.filter((obj) => Array.isArray(obj.tags) && obj.tags.includes(tag))
        : createdObjects,
    onUpdate: vi.fn((cb: () => void) => {
      onUpdateCallbacks.push(cb);
      return { cancel: vi.fn() };
    }),
    onSceneLeave: vi.fn((cb: () => void) => {
      sceneLeaveCallbacks.push(cb);
    }),
  };

  return ctx;
}

describe("TASK-COLLISION-5 — Geometria física contínua do Boqueirão e fundo oceânico", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    initSpatialGrid<any>({ cellSize: 200 });
    initEntityFamilyTicker({ width: () => 1280 });
    vi.spyOn(audioSystem, "playTrashThud").mockImplementation(() => {});
    vi.spyOn(audioSystem, "playWaterSplash").mockImplementation(() => {});
    vi.spyOn(accessibilitySystem, "triggerShake").mockImplementation(() => {});
    vi.spyOn(hapticsSystem, "triggerIceBreach").mockImplementation(() => {});
  });

  describe("1. Geometria contínua (Boqueirão, Ilha do Farol, Fundo Oceânico & Relevos)", () => {
    it("constrói boqueirao_submarine_terrain em trapézios contínuos com os mesmos vértices visuais e sem tampas nas emendas", () => {
      const cfg = createTestCanyonConfig(1080);
      const topProfile = buildBoqueiraoSubmarineTopProfile(cfg);
      const geom = buildBoqueiraoSubmarineCollisionGeometry(cfg);

      expect(topProfile).toHaveLength(12);
      // Pontos-chave obrigatórios: início rampa (25400), crista esquerda (25800), vale (25950..26750), crista direita (26900), fim rampa (27300)
      expect(topProfile[0]).toEqual({ offsetX: 25400, offsetY: cfg.deepFloorY });
      expect(topProfile[4]).toEqual({ offsetX: 25800, offsetY: BOQUEIRAO_CREST_Y });
      expect(topProfile[5]).toEqual({ offsetX: 25950, offsetY: BOQUEIRAO_VALLEY_FLOOR_Y });
      expect(topProfile[6]).toEqual({ offsetX: 26750, offsetY: BOQUEIRAO_VALLEY_FLOOR_Y });
      expect(topProfile[7]).toEqual({ offsetX: 26900, offsetY: BOQUEIRAO_CREST_Y });
      expect(topProfile[11]).toEqual({ offsetX: 27300, offsetY: cfg.deepFloorY });

      expect(geom.isBreakableTopSurface).toBe(false);
      expect(geom.suppressLeftCap).toBe(true);
      expect(geom.suppressRightCap).toBe(true);
      expect(geom.suppressBottomEdge).toBe(true);
      expect(geom.trapezoids).toHaveLength(topProfile.length - 1);
      expect(geom.externalEdges).toHaveLength(topProfile.length - 1);

      // Todas as arestas externas são segmentos superiores unitários e coincidem vértice a vértice com topProfile
      for (let i = 0; i < geom.externalEdges.length; i++) {
        const edge = geom.externalEdges[i];
        expect(edge.region).toBe("top");
        expect(edge.isBreakableSurface).toBe(false);
        expect(edge.x0).toBeCloseTo(topProfile[i].offsetX, 6);
        expect(edge.y0).toBeCloseTo(topProfile[i].offsetY, 6);
        expect(edge.x1).toBeCloseTo(topProfile[i + 1].offsetX, 6);
        expect(edge.y1).toBeCloseTo(topProfile[i + 1].offsetY, 6);
        expect(Math.hypot(edge.normalX, edge.normalY)).toBeCloseTo(1, 6);
        // Normal sempre aponta para cima (fora do sólido abaixo)
        expect(edge.normalY).toBeLessThan(0);
      }

      // Arestas internas de junção estão marcadas apenas como internalEdgeMask
      for (let i = 0; i < geom.trapezoids.length; i++) {
        const trap = geom.trapezoids[i];
        expect(trap.externalEdgeMask & POLYGON_EDGE_TOP).not.toBe(0);
        expect(trap.externalEdgeMask & POLYGON_EDGE_BOTTOM).toBe(0);
        if (i > 0) expect(trap.internalEdgeMask & POLYGON_EDGE_LEFT).not.toBe(0);
        if (i < geom.trapezoids.length - 1)
          expect(trap.internalEdgeMask & POLYGON_EDGE_RIGHT).not.toBe(0);
        expect(trap.x0).toBeGreaterThanOrEqual(geom.bounds.minX - 1e-6);
        expect(trap.x1).toBeLessThanOrEqual(geom.bounds.maxX + 1e-6);
        expect(trap.minY).toBeGreaterThanOrEqual(geom.bounds.minY - 1e-6);
        expect(trap.maxY).toBeLessThanOrEqual(geom.bounds.maxY + 1e-6);
      }
    });

    it("constrói boqueirao_island_cliff_collider fiel à silhueta da Ilha do Farol e sua linha d'água (+12px)", () => {
      const cfg = createTestCanyonConfig(720);
      const topProfile = buildBoqueiraoIslandCliffTopProfile(cfg);
      const cliffGeom = buildBoqueiraoIslandCliffCollisionGeometry(cfg);

      expect(topProfile[0]).toEqual({ offsetX: BOQUEIRAO_ISLAND_START_X, offsetY: cfg.surfaceY });
      expect(topProfile[topProfile.length - 1]).toEqual({
        offsetX: BOQUEIRAO_ISLAND_END_X,
        offsetY: cfg.surfaceY,
      });

      expect(cliffGeom.bounds.minX).toBe(BOQUEIRAO_ISLAND_START_X);
      expect(cliffGeom.bounds.maxX).toBe(BOQUEIRAO_ISLAND_END_X);
      expect(cliffGeom.bounds.minY).toBe(cfg.surfaceY - 82);
      expect(cliffGeom.bounds.maxY).toBe(cfg.surfaceY + BOQUEIRAO_ISLAND_BASELINE_OFFSET_Y);

      expect(cliffGeom.suppressLeftCap).toBe(false);
      expect(cliffGeom.suppressRightCap).toBe(false);
      expect(cliffGeom.suppressBottomEdge).toBe(false);

      const leftCaps = cliffGeom.externalEdges.filter((e) => e.region === "left_cap");
      const rightCaps = cliffGeom.externalEdges.filter((e) => e.region === "right_cap");
      const bottomEdges = cliffGeom.externalEdges.filter((e) => e.region === "bottom");
      expect(leftCaps.length).toBeGreaterThanOrEqual(1);
      expect(rightCaps.length).toBeGreaterThanOrEqual(1);
      expect(bottomEdges.length).toBe(1);
      expect(bottomEdges[0].x0).toBe(BOQUEIRAO_ISLAND_START_X);
      expect(bottomEdges[0].x1).toBe(BOQUEIRAO_ISLAND_END_X);

      for (const e of cliffGeom.externalEdges) {
        expect(Math.hypot(e.normalX, e.normalY)).toBeCloseTo(1, 6);
      }
    });

    it("gera chunks contínuos do fundo oceânico sem lacunas/sobreposições e com vértices exatos para todos os 18 SUBMARINE_RELIEFS", () => {
      const floorBaseY = 680;
      const chunks = buildOceanFloorCollisionChunks(floorBaseY);
      expect(chunks.length).toBeGreaterThan(20);
      expect(chunks[0].id).toBe(OCEAN_FLOOR_SENTINEL_ID);
      expect(chunks[0].startX).toBe(OCEAN_FLOOR_WORLD_MIN_X);
      expect(chunks[chunks.length - 1].endX).toBe(OCEAN_FLOOR_WORLD_MAX_X);

      const reliefChunks = chunks.filter((c) => c.hasRelief);
      expect(reliefChunks).toHaveLength(SUBMARINE_RELIEFS.length);

      // Verifica contiguidade estrita fora da janela do Boqueirão [25400..27300]
      let foundGapMatch = false;
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        expect(chunk.id).toBe(`ocean_floor_chunk_${i}`);
        expect(chunk.geometry.suppressBottomEdge).toBe(true);
        expect(chunk.geometry.suppressLeftCap).toBe(chunk.startX > OCEAN_FLOOR_WORLD_MIN_X);
        expect(chunk.geometry.suppressRightCap).toBe(chunk.endX < OCEAN_FLOOR_WORLD_MAX_X);

        if (!chunk.hasRelief) {
          expect(chunk.endX - chunk.startX).toBeLessThanOrEqual(
            OCEAN_FLOOR_MAX_FLAT_CHUNK_WIDTH + 1e-6
          );
        }

        // Nunca invade o intervalo reservado do Boqueirão
        expect(
          chunk.endX <= OCEAN_FLOOR_BOQUEIRAO_GAP.startX ||
            chunk.startX >= OCEAN_FLOOR_BOQUEIRAO_GAP.endX
        ).toBe(true);

        if (i > 0) {
          const prev = chunks[i - 1];
          if (
            prev.endX === OCEAN_FLOOR_BOQUEIRAO_GAP.startX &&
            chunk.startX === OCEAN_FLOOR_BOQUEIRAO_GAP.endX
          ) {
            foundGapMatch = true;
          } else {
            expect(chunk.startX).toBeCloseTo(prev.endX, 6);
          }
        }
      }
      expect(foundGapMatch).toBe(true);

      // Correspondência geométrica 1:1 de todos os 18 relevos visuais vs colisores
      const sortedReliefs = SUBMARINE_RELIEFS.slice().sort((a, b) => a.startX - b.startX);
      for (let r = 0; r < sortedReliefs.length; r++) {
        const relief = sortedReliefs[r];
        const rc = reliefChunks[r];
        const expectedUpper = generateReliefPolygonPoints(relief, floorBaseY).slice(1, -1);
        expect(rc.reliefName).toBe(relief.name);
        expect(rc.geometry.externalEdges).toHaveLength(expectedUpper.length - 1);
        for (let eIdx = 0; eIdx < rc.geometry.externalEdges.length; eIdx++) {
          const edge = rc.geometry.externalEdges[eIdx];
          expect(edge.x0).toBeCloseTo(relief.startX + expectedUpper[eIdx].x, 5);
          expect(edge.y0).toBeCloseTo(expectedUpper[eIdx].y, 5);
          expect(edge.x1).toBeCloseTo(relief.startX + expectedUpper[eIdx + 1].x, 5);
          expect(edge.y1).toBeCloseTo(expectedUpper[eIdx + 1].y, 5);
          expect(Math.hypot(edge.normalX, edge.normalY)).toBeCloseTo(1, 6);
        }
      }
    });

    it("sanitiza vértices degenerados, duplicatas de X e entradas NaN/Infinity em buildMonotonicSolidPolygonGeometry", () => {
      const topDirty: PolygonContourPoint[] = [
        { offsetX: 100, offsetY: 200 },
        { offsetX: Number.NaN, offsetY: 150 },
        { offsetX: 100, offsetY: 205 },
        { offsetX: 150, offsetY: 180 },
        { offsetX: 150.00001, offsetY: 180 },
        { offsetX: 250, offsetY: Number.POSITIVE_INFINITY },
        { offsetX: 300, offsetY: 200 },
      ];
      const botDirty: PolygonContourPoint[] = [
        { offsetX: 100, offsetY: 400 },
        { offsetX: 300, offsetY: 400 },
      ];

      const geom = buildMonotonicSolidPolygonGeometry(topDirty, botDirty, 0, 0, {
        suppressBottomEdge: true,
        suppressLeftCap: true,
        suppressRightCap: true,
      });

      expect(geom.trapezoids.length).toBeGreaterThanOrEqual(2);
      expect(Number.isFinite(geom.bounds.minX)).toBe(true);
      expect(Number.isFinite(geom.bounds.maxY)).toBe(true);
      for (const edge of geom.externalEdges) {
        expect(Number.isFinite(edge.normalX)).toBe(true);
        expect(Number.isFinite(edge.normalY)).toBe(true);
        expect(Math.hypot(edge.normalX, edge.normalY)).toBeCloseTo(1, 6);
      }

      // Entrada totalmente inválida retorna geometria vazia segura
      const emptyGeom = buildMonotonicSolidPolygonGeometry(
        [{ offsetX: Number.NaN, offsetY: 10 }],
        [{ offsetX: 0, offsetY: Number.NaN }],
        0,
        0
      );
      expect(emptyGeom.trapezoids).toHaveLength(0);
      expect(emptyGeom.externalEdges).toHaveLength(0);
    });
  });

  describe("2. Resolução física por normais de contato, deslizamento tangencial e estabilidade", () => {
    it("impede parada ortogonal artificial na rampa do Boqueirão e converte velocidade horizontal em deslizamento ascendente", () => {
      const cfg = createTestCanyonConfig(1080);
      const boqGeom = buildBoqueiraoSubmarineCollisionGeometry(cfg);
      const manifold = createSolidContactManifold();
      const velRes = createVelocityResolutionResult();

      // Ponto intermediário no segmento rampa de subida (0.55..0.8 => incline claro para cima/esquerda)
      const midSlopeX = 25400 + 400 * 0.68;
      const tNorm = (0.68 - 0.55) / 0.25;
      const dropDepth = cfg.deepFloorY - BOQUEIRAO_CREST_Y;
      const slopeY = cfg.deepFloorY - dropDepth * (0.5 + 0.3 * tNorm);

      const cap = capsuleAt(midSlopeX - 24, slopeY - 6, 0, true);
      const hit = computeCapsuleSolidPolygonContact(cap, boqGeom, manifold, {
        obstacleId: BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
        surfaceKind: "terrain",
      });
      expect(hit).toBe(true);
      expect(manifold.normalX).toBeLessThan(-0.4);
      expect(manifold.normalY).toBeLessThan(-0.3);
      expect(Math.hypot(manifold.normalX, manifold.normalY)).toBeCloseTo(1, 5);

      resolveContactVelocity(220, 0, manifold, velRes);
      expect(velRes.wasApproaching).toBe(true);
      // Deve deslizar para frente e para cima ao longo da rampa em vez de zerar vx = 0
      expect(velRes.nextVelocityX).toBeGreaterThan(20);
      expect(velRes.nextVelocityY).toBeLessThan(-40);
      // Nunca ganha energia cinética artificial na projeção
      expect(Math.hypot(velRes.nextVelocityX, velRes.nextVelocityY)).toBeLessThanOrEqual(
        220 + 1e-5
      );
      // Afastamento imediato após resolução
      resolveContactVelocity(-140, -90, manifold, velRes);
      expect(velRes.wasApproaching).toBe(false);
      expect(velRes.nextVelocityX).toBe(-140);
      expect(velRes.nextVelocityY).toBe(-90);

      // Rampa de descida do Boqueirão (26900..27300) projeta normal para +X / -Y permitindo deslize descendente suave
      const descX = 26900 + 400 * 0.32;
      const descT = (0.32 - 0.2) / 0.25;
      const descY = cfg.deepFloorY - dropDepth * (0.8 - 0.3 * descT);
      const descCap = capsuleAt(descX, descY - 12, 20, true);
      expect(computeCapsuleSolidPolygonContact(descCap, boqGeom, manifold)).toBe(true);
      expect(manifold.normalX).toBeGreaterThan(0.35);
      expect(manifold.normalY).toBeLessThan(-0.3);
      resolveContactVelocity(10, 220, manifold, velRes);
      expect(velRes.wasApproaching).toBe(true);
      expect(velRes.nextVelocityX).toBeGreaterThan(40);
      expect(velRes.nextVelocityY).toBeGreaterThan(100);

      // Encosta inclinada de relevo submarino (canyon_ridge) desvia suavemente ao longo da superfície
      const chunks = buildOceanFloorCollisionChunks(680);
      const ridgeChunk = chunks.find((c) => c.hasRelief && c.reliefName?.includes("Garganta"))!;
      const ridgeCap = capsuleAt(19645, 650, 0, true);
      expect(computeCapsuleSolidPolygonContact(ridgeCap, ridgeChunk.geometry, manifold)).toBe(true);
      expect(manifold.normalX).toBeLessThan(0);
      expect(manifold.normalY).toBeLessThan(-0.5);
      resolveContactVelocity(180, 0, manifold, velRes);
      expect(velRes.nextVelocityX).toBeGreaterThan(100);
      expect(velRes.nextVelocityY).toBeLessThan(0);
    });

    it("impede afundamento do focinho contra o leito oceânico em 0°, +45° e -45°", () => {
      const floorBaseY = 680;
      const chunks = buildOceanFloorCollisionChunks(floorBaseY);
      const firstFlatChunk = chunks[0].geometry;
      const manifold = createSolidContactManifold();

      for (const angle of [0, 45, -45]) {
        // Posiciona o centro vertical próximo do leito para testar invasão do focinho ou cauda
        const rawCap = capsuleAt(400, floorBaseY - 12, angle, true);
        const collided = computeCapsuleSolidPolygonContact(rawCap, firstFlatChunk, manifold, {
          obstacleId: chunks[0].id,
          surfaceKind: "seabed",
        });
        expect(collided).toBe(true);
        expect(manifold.normalX).toBeCloseTo(0, 5);
        expect(manifold.normalY).toBeCloseTo(-1, 5);

        const resolvedX = rawCap.pivotX + manifold.translationX;
        const resolvedY = rawCap.pivotY + manifold.translationY;
        const resolvedCap = capsuleAt(resolvedX, resolvedY, angle, true);

        const lowestCapsuleY = Math.max(resolvedCap.startY, resolvedCap.endY) + resolvedCap.radius;
        expect(lowestCapsuleY).toBeLessThanOrEqual(floorBaseY + 1e-3);
        expect(capsuleOverlapsSolidPolygon(resolvedCap, firstFlatChunk)).toBe(false);
      }
    });

    it("mantém contato prolongado estável sem jitter crescente nem spam sonoro para deslize suave", () => {
      const floorBaseY = 680;
      const kPixi = createTestPixiEngine(1280, 720);
      const floorHandle = setupOceanFloorSystem(kPixi);
      const grid = getSpatialGrid()!;
      expect(grid.has(OCEAN_FLOOR_SENTINEL_ID)).toBe(true);

      const simK = createSimulationContext(1280, 720, 1 / 60);
      const runner = new SystemRunner();
      const physicsMgr = new PlayerPhysicsManager(simK);
      const pos = { x: 1200, y: floorBaseY - WHALE_PHYSICS_CAPSULE.RADIUS - 1 };
      const currentAngle = 15;
      physicsMgr.setSpeed(simK.vec2(180, 10));

      const playerController: any = {
        gameObj: {
          pos,
          exists: () => true,
          move: (vx: number, vy: number) => {
            pos.x += vx * (1 / 60);
            pos.y += vy * (1 / 60);
          },
        },
        getSpeed: () => physicsMgr.getSpeed(),
        setSpeed: (v: { x: number; y: number }) => physicsMgr.setSpeed(v),
        isTrapped: () => false,
        isFrozen: () => false,
        getAngle: () => currentAngle,
        getFacingAdjustedAngle: () => currentAngle,
        isFacingRight: () => true,
        getPhysicsManager: () => physicsMgr,
      };
      const gameState: any = { score: 0, distance: 0, oxygen: 100 };
      const collisions = setupCollisions(simK, playerController, gameState, runner);

      runner.register("physics", (dt) => {
        physicsMgr.updateMovement(dt, playerController.gameObj, true, currentAngle, false);
      });

      const ySamples: number[] = [];
      for (let frame = 0; frame < 90; frame++) {
        physicsMgr.setSpeed(simK.vec2(180, 18)); // Pressão suave contínua inferior (< 35 threshold)
        runner.run(1 / 60);
        simK.advanceClock(1 / 60);
        ySamples.push(pos.y);
      }

      // Deve progredir continuamente para a direita (~270px em 1.5s) e estabilizar verticalmente sem jitter
      expect(pos.x).toBeGreaterThan(1440);
      const tailSamples = ySamples.slice(-20);
      const ySpan = Math.max(...tailSamples) - Math.min(...tailSamples);
      expect(ySpan).toBeLessThan(0.5);

      // Deslize suave rasante sobre o fundo não pode spamar thud/shake
      expect(audioSystem.playTrashThud).not.toHaveBeenCalled();
      expect(accessibilitySystem.triggerShake).not.toHaveBeenCalled();

      // Impacto normal forte (> 35 px/s contra o fundo) dispara feedback uma vez por cooldown
      pos.y = floorBaseY - 12;
      physicsMgr.setSpeed(simK.vec2(120, 95));
      runner.run(1 / 60);
      expect(audioSystem.playTrashThud).toHaveBeenCalledTimes(1);
      expect(accessibilitySystem.triggerShake).toHaveBeenCalledTimes(1);

      collisions.destroy();
      floorHandle.destroy();
    });
  });

  describe("3. Continuidade nas emendas entre chunks, Boqueirão e autoridade única", () => {
    it("elimina qualquer normal lateral espúria ao cruzar emendas entre ocean_floor_chunk_* em 0° e +45°", () => {
      const floorBaseY = 680;
      const chunks = buildOceanFloorCollisionChunks(floorBaseY);
      // Escolhe emenda plana típica: chunk 0 (-200..800) e chunk 1 (800..850)
      const leftChunk = chunks[0];
      const rightChunk = chunks[1];
      expect(leftChunk.endX).toBe(rightChunk.startX);

      const seamX = leftChunk.endX;
      const manifold = createSolidContactManifold();

      for (const angle of [0, 45]) {
        for (let dx = -30; dx <= 30; dx += 5) {
          const cap = capsuleAt(seamX + dx, floorBaseY - 10, angle, true);
          for (const chunk of [leftChunk, rightChunk]) {
            if (
              computeCapsuleSolidPolygonContact(cap, chunk.geometry, manifold, {
                obstacleId: chunk.id,
                surfaceKind: "seabed",
              })
            ) {
              expect(Math.abs(manifold.normalX)).toBeLessThan(1e-4);
              expect(manifold.normalY).toBeCloseTo(-1, 5);
            }
          }
        }
      }

      // Emendas exatas fundo <-> Boqueirão (25400m entrada e 27300m saída) sem degrau nem normal lateral espúria na entrada
      const boqGeom = buildBoqueiraoSubmarineCollisionGeometry(createTestCanyonConfig(720));
      const entryFloorChunk = chunks.find((c) => Math.abs(c.endX - 25400) < 1)!;
      const exitFloorChunk = chunks.find((c) => Math.abs(c.startX - 27300) < 1)!;
      expect(entryFloorChunk).toBeDefined();
      expect(exitFloorChunk).toBeDefined();
      expect(entryFloorChunk.geometry.suppressRightCap).toBe(true);
      expect(exitFloorChunk.geometry.suppressLeftCap).toBe(true);

      const entryCap = capsuleAt(25388, floorBaseY - 12, 0, true);
      if (computeCapsuleSolidPolygonContact(entryCap, entryFloorChunk.geometry, manifold)) {
        expect(Math.abs(manifold.normalX)).toBeLessThan(1e-4);
      }
      if (computeCapsuleSolidPolygonContact(entryCap, boqGeom, manifold)) {
        expect(manifold.normalX).toBeLessThanOrEqual(1e-4);
        expect(manifold.normalY).toBeLessThan(-0.7);
      }
    });

    it("mantém autoridade única em PlayerPhysicsManager e preserva fail-safes extremos e fallback unitário", () => {
      const simK = createSimulationContext(1280, 720, 1 / 60);
      const physicsMgr = new PlayerPhysicsManager(simK);

      // 1. Sem oceanFloorSystem ativo -> fallback seabedLimit = 720 - 55 = 665 atua normalmente
      expect(hasActiveOceanFloorColliders()).toBe(false);
      const legacyObj: any = {
        pos: { x: 500, y: 675 },
        move: (vx: number, vy: number) => {
          legacyObj.pos.x += vx * (1 / 60);
          legacyObj.pos.y += vy * (1 / 60);
        },
      };
      physicsMgr.setSpeed(simK.vec2(100, 40));
      physicsMgr.updateMovement(1 / 60, legacyObj, true, 0, false);
      expect(legacyObj.pos.y).toBe(665);
      expect(physicsMgr.getSpeed().y).toBe(0);

      // 2. Com oceanFloorSystem ativo -> PlayerPhysicsManager NÃO clampa em seabedLimit (665), permitindo descer até o relevo/colisor real (base 680)
      const floorHandle = setupOceanFloorSystem(createTestPixiEngine(1280, 720));
      expect(hasActiveOceanFloorColliders()).toBe(true);
      const activeObj: any = {
        pos: { x: 500, y: 668 },
        move: (vx: number, vy: number) => {
          activeObj.pos.x += vx * (1 / 60);
          activeObj.pos.y += vy * (1 / 60);
        },
      };
      physicsMgr.setSpeed(simK.vec2(100, 40));
      physicsMgr.updateMovement(1 / 60, activeObj, true, 0, false);
      expect(activeObj.pos.y).toBeGreaterThan(668);

      // 3. Fail-safes extremos preservados (-250 no céu e screenHeight + 100 abaixo do mundo)
      const skyObj: any = { pos: { x: 500, y: -260 }, move: vi.fn() };
      physicsMgr.updateMovement(1 / 60, skyObj, true, 0, false);
      expect(skyObj.pos.y).toBe(GAME_CONFIG.SEA_LEVEL + 40);

      const abyssObj: any = { pos: { x: 500, y: 850 }, move: vi.fn() };
      physicsMgr.updateMovement(1 / 60, abyssObj, true, 0, false);
      expect(abyssObj.pos.y).toBe(720 - 55);

      floorHandle.destroy();
      expect(hasActiveOceanFloorColliders()).toBe(false);
    });
  });

  describe("4. Navegabilidade real e simulação determinística ponta a ponta (Seção 13)", () => {
    it.each([
      { label: "800x600", width: 800, height: 600 },
      { label: "1280x720", width: 1280, height: 720 },
      { label: "1920x1080", width: 1920, height: 1080 },
    ])(
      "garante folgas navegáveis da cápsula (0° e ±45°) em toda a campanha para $label",
      ({ width, height }) => {
        const cfg = createTestCanyonConfig(height);
        const crestClearanceY =
          BOQUEIRAO_CREST_Y - (cfg.surfaceY + BOQUEIRAO_ISLAND_BASELINE_OFFSET_Y);
        const valleyClearanceY =
          BOQUEIRAO_VALLEY_FLOOR_Y - (cfg.surfaceY + BOQUEIRAO_ISLAND_BASELINE_OFFSET_Y);

        const capHoriz = capsuleAt(0, 0, 0, true);
        const capHorizHeight = capHoriz.bounds.maxY - capHoriz.bounds.minY;
        const cap45 = capsuleAt(0, 0, 45, true);
        const cap45Height = cap45.bounds.maxY - cap45.bounds.minY;

        expect(capHorizHeight).toBeCloseTo(30, 4);
        expect(cap45Height).toBeGreaterThan(60);
        // Crista do Boqueirão [92..190] = 98px > cápsula ±45° (~62.5px) e 0° (30px)
        expect(crestClearanceY).toBe(98);
        expect(crestClearanceY).toBeGreaterThan(cap45Height + 25);
        expect(valleyClearanceY).toBe(248);
        expect(width).toBeGreaterThan(640);

        // Maior relevo submarino deixa coluna livre ampla abaixo da superfície
        const maxReliefH = Math.max(...SUBMARINE_RELIEFS.map((r) => r.height));
        const minWaterColumnAboveRelief = cfg.deepFloorY - maxReliefH - cfg.surfaceY;
        expect(minWaterColumnAboveRelief).toBeGreaterThan(380);
      }
    );

    it("executa travessia determinística contínua 24.000m -> 28.200m (Cânions -> Boqueirão -> Santuário) com SystemRunner + inversão de direção", () => {
      const pixiEngine = createTestPixiEngine(1920, 1080);
      const simK = createSimulationContext(1920, 1080, 1 / 60);
      const runner = new SystemRunner();

      const floorHandle = setupOceanFloorSystem(pixiEngine);
      const canyonHandle = setupCanyonSystem(simK);
      const player = createPlayer({
        engineContext: simK as any,
        initialPositionCoordinateX: 24000,
        disableImplicitOnUpdate: true,
      });
      runner.register("physics", (dt) => player.updatePhysics?.(dt));
      runner.register("render", (dt) => player.syncVisuals?.(dt));
      const gameState: any = { score: 0, distance: 0, oxygen: 100 };
      const collisions = setupCollisions(simK, player, gameState, runner);

      const grid = getSpatialGrid()!;
      const boqTerrainEntry = grid.get(BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN) as {
        collisionGeometry: SolidPolygonGeometry;
        tags?: string[];
      };
      const boqIslandEntry = grid.get(BOQUEIRAO_COLLIDER_IDS.ISLAND_CLIFF) as {
        collisionGeometry: SolidPolygonGeometry;
        tags?: string[];
      };
      expect(boqTerrainEntry.tags).toContain(TAGS.OBSTACLE);
      expect(boqIslandEntry.tags).toContain(TAGS.OBSTACLE);
      const boqTerrain = boqTerrainEntry.collisionGeometry;
      const boqIsland = boqIslandEntry.collisionGeometry;

      // Posiciona a baleia sobre o Contraforte Pré-Boqueirão (24.000m) nadando até 28.200m (Banco de Corais)
      player.gameObj.pos.x = 24000;
      player.gameObj.pos.y = 950;
      simK.setKey("right", true);

      let reversedOnce = false;
      let reversedBackDone = false;
      let minPostBoqueiraoXSeen = Infinity;
      let lowestYInValley = -Infinity;
      let highestYOverCrest = Infinity;
      let reversedAtX = 0;

      // Máximo ~4200px / (~3.8px/frame) ≈ 1500-2200 ticks com margem para inversão
      for (let tick = 0; tick < 2400; tick++) {
        // Perfil de navegação realista ao longo da geometria: sobe antes da crista do Boqueirão, mergulha no vale, sobe na 2ª crista, mergulha no Santuário
        const px = player.gameObj.pos.x;
        const py = player.gameObj.pos.y;

        if (!reversedOnce && px >= 26350) {
          reversedOnce = true;
          reversedAtX = px;
          simK.setKey("right", false);
          simK.setKey("left", true);
        } else if (reversedOnce && !reversedBackDone && px <= reversedAtX - 180) {
          reversedBackDone = true;
          simK.setKey("left", false);
          simK.setKey("right", true);
        }

        // Controla profundidade alvo com setas up/down
        let targetY = 980;
        if (px >= 25300 && px <= 25850) targetY = 152;
        else if (px > 25850 && px <= 26780) targetY = 255;
        else if (px > 26780 && px <= 27050) targetY = 152;
        else if (px > 27050 && px <= 27500) targetY = 850;
        else if (px > 27500) targetY = 980;

        simK.setKey("up", py > targetY + 12);
        simK.setKey("down", py < targetY - 12);

        if (tick % 12 === 0) {
          simK.triggerKeyPress("space");
        } else {
          simK.clearPressedKeys();
        }

        runner.run(1 / 60);
        simK.advanceClock(1 / 60);

        if (px >= 25850 && px <= 26750) {
          lowestYInValley = Math.max(lowestYInValley, player.gameObj.pos.y);
        }
        if (px >= 25760 && px <= 25840) {
          highestYOverCrest = Math.min(highestYOverCrest, player.gameObj.pos.y);
        }
        if (px >= 28200) {
          minPostBoqueiraoXSeen = Math.min(minPostBoqueiraoXSeen, px);
          break;
        }

        // Em qualquer frame após a fase de colisão, nunca termina com penetração sólida relevante no Boqueirão
        const checkCap = capsuleAt(
          player.gameObj.pos.x,
          player.gameObj.pos.y,
          player.getFacingAdjustedAngle?.() ?? 0,
          player.isFacingRight?.() ?? true
        );
        expect(capsuleOverlapsSolidPolygon(checkCap, boqIsland)).toBe(false);
        expect(capsuleOverlapsSolidPolygon(checkCap, boqTerrain)).toBe(false);
      }

      expect(reversedOnce).toBe(true);
      expect(reversedBackDone).toBe(true);
      expect(minPostBoqueiraoXSeen).toBeGreaterThanOrEqual(28200);
      expect(highestYOverCrest).toBeLessThan(BOQUEIRAO_CREST_Y);
      expect(lowestYInValley).toBeGreaterThan(220);

      collisions.destroy();
      canyonHandle.destroy();
      floorHandle.destroy();
    });
  });

  describe("5. Lifecycle, isolamento de decoração e regressões (Seção 18)", () => {
    it("executa destroy() idempotente e onSceneLeave zerando todos os colisores boqueirao_* e ocean_floor_chunk_*", () => {
      const simK = createSimulationContext(1280, 720);
      const pixiEngine = createTestPixiEngine(1280, 720);

      const floorHandle = setupOceanFloorSystem(pixiEngine);
      const canyonHandle = setupCanyonSystem(simK);

      const grid = getSpatialGrid()!;
      expect(grid.has(OCEAN_FLOOR_SENTINEL_ID)).toBe(true);
      expect(grid.has(BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN)).toBe(true);
      expect(grid.has(BOQUEIRAO_COLLIDER_IDS.ISLAND_CLIFF)).toBe(true);

      // Idempotência direta + via onSceneLeave
      canyonHandle.destroy();
      canyonHandle.destroy();
      floorHandle.destroy();
      floorHandle.destroy();
      for (const leaveCb of simK.sceneLeaveCallbacks) {
        leaveCb();
      }

      expect(grid.has(OCEAN_FLOOR_SENTINEL_ID)).toBe(false);
      expect(grid.has(BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN)).toBe(false);
      expect(grid.has(BOQUEIRAO_COLLIDER_IDS.ISLAND_CLIFF)).toBe(false);
      expect(hasActiveOceanFloorColliders()).toBe(false);

      // Reinicialização de cena repopula exatamente sem duplicar entradas nem deixar órfãos
      const countBeforeRecreate = grid.getStats().entityCount;
      const floor2 = setupOceanFloorSystem(createTestPixiEngine(1280, 720));
      const canyon2 = setupCanyonSystem(createSimulationContext(1280, 720));
      const countAfterFirst = grid.getStats().entityCount;
      expect(countAfterFirst).toBeGreaterThan(countBeforeRecreate + 50);
      canyon2.destroy();
      floor2.destroy();
      expect(grid.getStats().entityCount).toBe(countBeforeRecreate);
    });

    it("mantém WHALE_PHYSICS_CAPSULE, ordem do SystemRunner, isolamento decorativo e regras de breakIce intactos", () => {
      expect(WHALE_PHYSICS_CAPSULE.RADIUS).toBe(15);
      expect(WHALE_PHYSICS_CAPSULE.REAR_ANCHOR_OFFSET).toBe(-12);
      expect(WHALE_PHYSICS_CAPSULE.FRONT_ANCHOR_OFFSET).toBe(34);

      const simK = createSimulationContext(1280, 720);
      const canyonHandle = setupCanyonSystem(simK);
      const grid = getSpatialGrid()!;
      // Nenhuma decoração do Boqueirão entra no SpatialHashGrid — apenas os 2 colisores contínuos
      const allStaticGridEntries = grid.queryAABB({
        minX: 25000,
        minY: -200,
        maxX: 28000,
        maxY: 1400,
      }) as Array<{ id?: string }>;
      const ids = allStaticGridEntries.map((entry) => entry.id ?? "");
      expect(ids.sort()).toEqual([
        BOQUEIRAO_COLLIDER_IDS.ISLAND_CLIFF,
        BOQUEIRAO_COLLIDER_IDS.SUBMARINE_TERRAIN,
      ]);

      // Ordem do SystemRunner inalterada (input -> physics -> ai -> collision -> culling -> render)
      const order: string[] = [];
      const runner = new SystemRunner();
      runner.register("render", () => order.push("render"));
      runner.register("collision", () => order.push("collision"));
      runner.register("physics", () => order.push("physics"));
      runner.register("input", () => order.push("input"));
      runner.register("culling", () => order.push("culling"));
      runner.register("ai", () => order.push("ai"));
      runner.run(1 / 60);
      expect(order).toEqual(["input", "physics", "ai", "collision", "culling", "render"]);

      // Regressão: icebergs procedurais quebram somente em mergulho superior válido e são removidos do grid
      const layout = generateProceduralIcebergLayout(
        5450,
        DEFAULT_ICEBERG_GENERATION_SEED,
        GAME_CONFIG.SEA_LEVEL,
        4100
      );
      const spec = layout.icebergs[0];
      const breakIce = vi.fn();
      grid.insert(
        "ice_block_reg_0",
        {
          id: "ice_block_reg_0",
          tag: "ice_block",
          pos: { x: spec.x, y: GAME_CONFIG.SEA_LEVEL },
          is: (t: string) => t === "ice_block",
          collisionGeometry: spec.collisionGeometry,
          breakIce,
        },
        spec.collisionGeometry.bounds,
        false
      );
      const phys = new PlayerPhysicsManager(simK);
      phys.setSpeed(simK.vec2(80, 120));
      const regPlayer: any = {
        gameObj: {
          pos: {
            x: spec.x + spec.width * 0.5,
            y: spec.collisionGeometry.minTopY - 8,
          },
          exists: () => true,
        },
        getSpeed: () => phys.getSpeed(),
        setSpeed: (v: { x: number; y: number }) => phys.setSpeed(v),
        isTrapped: () => false,
        isFrozen: () => false,
        getAngle: () => 25,
        getFacingAdjustedAngle: () => 25,
        isFacingRight: () => true,
      };
      const col = setupCollisions(simK, regPlayer, { score: 0, distance: 0, oxygen: 100 } as any);
      col.runCollisionPhase();
      expect(breakIce).toHaveBeenCalledTimes(1);
      expect(grid.has("ice_block_reg_0")).toBe(false);

      col.destroy();
      canyonHandle.destroy();
    });
  });

  describe("6. Benchmark comparativo determinístico (Seção 17)", () => {
    it("mede contagens, candidatos no SpatialHashGrid, memória, geração e narrow-phase sem degradação", () => {
      const floorBaseY = 680;
      const canyonConfig = createTestCanyonConfig(720);

      // 1. Geração & Contagens
      const tGenStart = performance.now();
      const chunks = buildOceanFloorCollisionChunks(floorBaseY);
      const subGeom = buildBoqueiraoSubmarineCollisionGeometry(canyonConfig);
      const cliffGeom = buildBoqueiraoIslandCliffCollisionGeometry(canyonConfig);
      const genMs = performance.now() - tGenStart;

      const totalTrapezoids =
        subGeom.trapezoids.length +
        cliffGeom.trapezoids.length +
        chunks.reduce((acc, ch) => acc + ch.geometry.trapezoids.length, 0);
      const totalEdges =
        subGeom.externalEdges.length +
        cliffGeom.externalEdges.length +
        chunks.reduce((acc, ch) => acc + ch.geometry.externalEdges.length, 0);
      // Estimativa conservadora: ~48 bytes/trapézio + ~64 bytes/aresta + 256 bytes/chunk
      const estimatedBytes = totalTrapezoids * 48 + totalEdges * 64 + (chunks.length + 2) * 256;

      // 2. Candidatos no SpatialHashGrid: Modelo Legado (23 AABBs no Boqueirão, 0 fundo) vs Modelo Novo
      initSpatialGrid<any>({ cellSize: 200 });
      const newGrid = getSpatialGrid()!;
      const simCanyonK = createSimulationContext(1280, 720);
      const floorHandle = setupOceanFloorSystem(createTestPixiEngine(1280, 720));
      const canyonHandle = setupCanyonSystem(simCanyonK);

      let newCandSum = 0;
      let newCandMax = 0;
      let boqCandSumNew = 0;
      let boqSamples = 0;
      const queryBox: SpatialAABB = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
      const routeSamples = Math.floor(30000 / 100);
      for (let x = 0; x < 30000; x += 100) {
        queryBox.minX = x - 60;
        queryBox.minY = 80;
        queryBox.maxX = x + 60;
        queryBox.maxY = floorBaseY + 20;
        const hits = newGrid.queryAABB(queryBox);
        newCandSum += hits.length;
        if (hits.length > newCandMax) newCandMax = hits.length;
        if (x >= 25400 && x <= 27300) {
          boqCandSumNew += hits.length;
          boqSamples++;
        }
      }

      // Modelo legado equivalente no Boqueirão (23 AABBs: 4 rampa-up + 4 rampa-down + 5 left-wall + 5 right-wall + 1 valley + 3 duplicados fullAABB + 1 island)
      initSpatialGrid<any>({ cellSize: 200 });
      const legacyGrid = getSpatialGrid()!;
      for (let i = 0; i < 4; i++) {
        legacyGrid.insert(
          `legacy_ru_${i}`,
          { id: `legacy_ru_${i}` },
          { minX: 25400 + i * 100, minY: 200 + i * 100, maxX: 25520 + i * 100, maxY: 720 },
          true
        );
        legacyGrid.insert(
          `legacy_rd_${i}`,
          { id: `legacy_rd_${i}` },
          { minX: 26900 + i * 100, minY: 200 + i * 100, maxX: 27020 + i * 100, maxY: 720 },
          true
        );
      }
      for (let i = 0; i < 5; i++) {
        legacyGrid.insert(
          `legacy_lw_${i}`,
          { id: `legacy_lw_${i}` },
          { minX: 25800 + i * 30, minY: 190 + i * 30, maxX: 25840 + i * 30, maxY: 720 },
          true
        );
        legacyGrid.insert(
          `legacy_rw_${i}`,
          { id: `legacy_rw_${i}` },
          { minX: 26750 + i * 30, minY: 190 + (4 - i) * 30, maxX: 26790 + i * 30, maxY: 720 },
          true
        );
      }
      legacyGrid.insert(
        "legacy_valley",
        { id: "legacy_valley" },
        { minX: 25950, minY: 340, maxX: 26750, maxY: 1200 },
        true
      );
      legacyGrid.insert(
        "legacy_island",
        { id: "legacy_island" },
        { minX: 25750, minY: 0, maxX: 26950, maxY: 92 },
        true
      );
      legacyGrid.insert(
        "legacy_dup_ru",
        { id: "legacy_dup_ru" },
        { minX: 25400, minY: 190, maxX: 25800, maxY: 1200 },
        true
      );
      legacyGrid.insert(
        "legacy_dup_v",
        { id: "legacy_dup_v" },
        { minX: 25950, minY: 340, maxX: 26750, maxY: 1200 },
        true
      );
      legacyGrid.insert(
        "legacy_dup_rd",
        { id: "legacy_dup_rd" },
        { minX: 26900, minY: 190, maxX: 27300, maxY: 1200 },
        true
      );

      let boqCandSumLegacy = 0;
      let legacyBoqMax = 0;
      for (let x = 25400; x <= 27300; x += 100) {
        queryBox.minX = x - 60;
        queryBox.minY = 80;
        queryBox.maxX = x + 60;
        queryBox.maxY = floorBaseY + 20;
        const hits = legacyGrid.queryAABB(queryBox);
        boqCandSumLegacy += hits.length;
        if (hits.length > legacyBoqMax) legacyBoqMax = hits.length;
      }

      // 3. Narrow-phase por caso (10.000 iterações por cenário)
      const iterations = 10000;
      const manifold = createSolidContactManifold();
      const cap = createWhaleCapsule();
      const flatChunkGeom = chunks[0].geometry;
      const reliefChunkGeom = chunks.find(
        (c) => c.hasRelief && c.reliefName?.includes("Desfiladeiro")
      )!.geometry;
      const seamLeft = chunks[0].geometry;
      const seamRight = chunks[1].geometry;
      const seamX = chunks[0].endX;

      const benchNarrow = (fn: (i: number) => void): number => {
        const t0 = performance.now();
        for (let i = 0; i < iterations; i++) fn(i);
        return ((performance.now() - t0) * 1000) / iterations; // us/chamada
      };

      const flatUs = benchNarrow((i) => {
        updateWhaleCapsule(cap, 200 + (i % 400), floorBaseY - 12, 15, true);
        computeCapsuleSolidPolygonContact(cap, flatChunkGeom, manifold);
      });

      const reliefUs = benchNarrow((i) => {
        updateWhaleCapsule(cap, 21200 + (i % 360), floorBaseY - 40, 20, true);
        computeCapsuleSolidPolygonContact(cap, reliefChunkGeom, manifold);
      });

      const boqueiraoUs = benchNarrow((i) => {
        updateWhaleCapsule(cap, 25550 + (i % 1500), 210 + (i % 120), 25, true);
        computeCapsuleSolidPolygonContact(cap, subGeom, manifold);
      });

      const seamUs = benchNarrow((i) => {
        updateWhaleCapsule(cap, seamX - 10 + (i % 20), floorBaseY - 10, 45, true);
        computeCapsuleSolidPolygonContact(cap, seamLeft, manifold);
        computeCapsuleSolidPolygonContact(cap, seamRight, manifold);
      });

      // 4. Frame completo de colisão via setupCollisions
      initSpatialGrid<any>({ cellSize: 200 });
      const simFrameK = createSimulationContext(1280, 720, 1 / 60);
      const activeFloor = setupOceanFloorSystem(createTestPixiEngine(1280, 720));
      const activeCanyon = setupCanyonSystem(simFrameK);
      const simK = createSimulationContext(1280, 720, 1 / 60);
      const phys = new PlayerPhysicsManager(simK);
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
      const colSys = setupCollisions(simK, mockPlayer, {
        score: 0,
        distance: 0,
        oxygen: 100,
      } as any);
      const frameIters = 5000;
      const tFrameStart = performance.now();
      for (let i = 0; i < frameIters; i++) {
        posObj.x = 25500 + (i % 1700);
        posObj.y = 260;
        phys.setSpeed(simK.vec2(180, 40));
        colSys.runCollisionPhase();
      }
      const frameUs = ((performance.now() - tFrameStart) * 1000) / frameIters;

      // Garantir AABB overlap básico intacto também para regressão
      expect(
        capsuleOverlapsBox(capsuleAt(100, 100, 0, true), {
          minX: 90,
          minY: 90,
          maxX: 150,
          maxY: 130,
        })
      ).toBe(true);

      console.info(
        `[BENCHMARK TASK-COLLISION-5] legacy_boq_colliders=23 new_boq_colliders=2 ocean_floor_chunks=${chunks.length} | ` +
          `trapezoids=${totalTrapezoids} edges=${totalEdges} est_kb=${(estimatedBytes / 1024).toFixed(1)} | ` +
          `gen_ms=${genMs.toFixed(2)} | route_cand_avg=${(newCandSum / routeSamples).toFixed(2)} route_cand_max=${newCandMax} | ` +
          `boq_cand_legacy_avg=${(boqCandSumLegacy / boqSamples).toFixed(2)} legacy_max=${legacyBoqMax} vs ` +
          `boq_cand_new_avg=${(boqCandSumNew / boqSamples).toFixed(2)} | ` +
          `narrow_us(flat=${flatUs.toFixed(3)}, relief=${reliefUs.toFixed(3)}, boq=${boqueiraoUs.toFixed(3)}, seam=${seamUs.toFixed(3)}) | ` +
          `full_collision_frame_us=${frameUs.toFixed(3)}`
      );

      expect(newCandMax).toBeLessThanOrEqual(4);
      expect(boqCandSumNew / boqSamples).toBeLessThan(boqCandSumLegacy / boqSamples);
      expect(flatUs).toBeLessThan(20);
      expect(reliefUs).toBeLessThan(30);
      expect(boqueiraoUs).toBeLessThan(40);
      expect(seamUs).toBeLessThan(40);
      expect(frameUs).toBeLessThan(150);

      colSys.destroy();
      activeCanyon.destroy();
      activeFloor.destroy();
      canyonHandle.destroy();
      floorHandle.destroy();
    });
  });
});
