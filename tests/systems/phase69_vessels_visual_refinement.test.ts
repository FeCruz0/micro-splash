import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_CONFIG, TAGS } from "../../src/config";
import { drawCargoShipMesh, setupShipNoiseSystem } from "../../src/systems/shipNoiseSystem";
import {
  clearBoatTextureCache,
  createFishingTrawler,
  createRescueBoat,
  drawFishingTrawlerMesh,
  drawRescueBoatMesh,
  type BoatEngineContext,
} from "../../src/entities/boat";
import { RenderEngineAdapter } from "../../src/engine/adapters/RenderEngineAdapter";
import { PixiContainerNode } from "../../src/engine/adapters/PixiNodes";
import { initSpatialGrid } from "../../src/systems/spatialHashGrid";
import {
  getEntityFamilyTicker,
  initEntityFamilyTicker,
} from "../../src/systems/entityFamilyTicker";
import type { IRenderTicker } from "../../src/engine/contracts/INTERFACE_CONTRACTS";

function createBakedMockEngine() {
  const adapter = new RenderEngineAdapter();
  const worldContainer = new PixiContainerNode(undefined, "world");
  const screenContainer = new PixiContainerNode(undefined, "screen");
  const tickerCallbacks = new Set<(dt: number) => void>();

  const mockTicker: IRenderTicker = {
    add: (cb) => {
      tickerCallbacks.add(cb);
      return () => tickerCallbacks.delete(cb);
    },
    start: vi.fn(),
    stop: vi.fn(),
    getFPS: () => 60,
    getDeltaTime: () => 0.016,
  };

  (adapter as unknown as { worldContainer: PixiContainerNode }).worldContainer = worldContainer;
  (adapter as unknown as { screenContainer: PixiContainerNode }).screenContainer = screenContainer;
  (adapter as unknown as { tickerAdapter: IRenderTicker }).tickerAdapter = mockTicker;
  (adapter as unknown as { initialized: boolean }).initialized = true;

  const textures = new Map<
    string,
    { id: string; destroyed: boolean; destroy: ReturnType<typeof vi.fn> }
  >();
  vi.spyOn(adapter, "generateTexture").mockImplementation((target: unknown) => {
    const id = (target as { id?: string })?.id ?? `tex_${textures.size}`;
    const tex = {
      id,
      destroyed: false,
      destroy: vi.fn(() => {
        tex.destroyed = true;
      }),
    };
    textures.set(id, tex);
    return tex as unknown as ReturnType<typeof adapter.generateTexture>;
  });

  let camX = 13800;
  const legacyAddSpy = vi.fn((comps: unknown[]) => ({
    pos: { x: 0, y: 0 },
    comps,
    add: vi.fn(),
    onUpdate: vi.fn(),
  }));

  const engineContext = Object.assign(adapter, {
    width: () => 1280,
    height: () => 720,
    dt: () => 0.016,
    time: () => 0,
    camPos: (newX?: number) => {
      if (typeof newX === "number") camX = newX;
      return { x: camX, y: 360 };
    },
    rect: vi.fn(),
    circle: vi.fn(),
    pos: vi.fn(),
    color: vi.fn(),
    opacity: vi.fn(),
    outline: vi.fn(),
    rotate: vi.fn(),
    area: vi.fn(),
    anchor: vi.fn(),
    z: vi.fn(),
    rand: (min: number, max: number) => (min + max) / 2,
    rgb: (r: number, g: number, b: number) => [r, g, b],
    vec2: (x: number, y: number) => ({ x, y }),
    clamp: (v: number, min: number, max: number) => Math.min(max, Math.max(min, v)),
    add: legacyAddSpy,
    destroy: vi.fn(),
  });

  return { adapter, engineContext, worldContainer, legacyAddSpy, textures };
}

describe("TASK-VISUAL-4: Correção e refinamento das embarcações", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("1, 2 & 3. conecta bakedCargoShipTexture ao sprite nativo sem casco duplicado e desenha estrutura completa", () => {
    const polygons: Array<{ points: Array<{ x: number; y: number }> }> = [];
    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
    const mockGfx = {
      drawPolygon: (pts: Array<{ x: number; y: number }>) => polygons.push({ points: pts }),
      drawRect: (x: number, y: number, w: number, h: number) => rects.push({ x, y, w, h }),
    };
    drawCargoShipMesh(mockGfx as unknown as Parameters<typeof drawCargoShipMesh>[0]);
    expect(polygons.length).toBeGreaterThanOrEqual(4); // Casco, linha d'água, proa
    expect(rects.length).toBeGreaterThanOrEqual(20); // Contêineres, vigias, ponte, chaminé, reflexo
    for (const poly of polygons) {
      for (const pt of poly.points) {
        expect(pt.x).toBeGreaterThanOrEqual(0);
        expect(pt.x).toBeLessThanOrEqual(300);
        expect(pt.y).toBeGreaterThanOrEqual(0);
        expect(pt.y).toBeLessThanOrEqual(104);
      }
    }

    const { engineContext, worldContainer, legacyAddSpy } = createBakedMockEngine();
    const createSpriteSpy = vi.spyOn(engineContext, "createSprite");
    const grid = initSpatialGrid({ cellSize: 200 });
    initEntityFamilyTicker(engineContext, 700);

    const mockPlayer: any = {
      gameObj: { pos: { x: 13800, y: 200 } },
      getSpeed: () => ({ x: 100, y: 0 }),
      setSpeed: vi.fn(),
    };

    const shipSystem = setupShipNoiseSystem(
      engineContext as unknown as Parameters<typeof setupShipNoiseSystem>[0],
      mockPlayer
    );

    // 3 cargueiros criados via createSprite com bakedCargoShipTexture e ZERO chamadas a k.add() para cascos
    const cargoSpriteCalls = createSpriteSpy.mock.calls.filter(
      ([, id]) => typeof id === "string" && id.startsWith("cargo_ship_")
    );
    expect(cargoSpriteCalls).toHaveLength(3);
    expect(legacyAddSpy).not.toHaveBeenCalled();

    // Verifica nós filhos no worldContainer (3 cargueiros + 2 traineiras + 8 pooled noise rings)
    const shipNodes = worldContainer.getChildren().filter((n) => n.id.startsWith("cargo_ship_"));
    expect(shipNodes).toHaveLength(3);
    for (const node of shipNodes) {
      expect(node.getChildren()).toHaveLength(0); // Sem casco/filhos duplicados
    }
    expect(grid.queryAABB({ minX: 13000, maxX: 13400, minY: 0, maxY: 200 }).length).toBeGreaterThan(
      0
    );

    shipSystem.destroy();
  });

  it("4, 5, 6, 7 & 11. espelha proa na inversão de patrulha, preserva rotas, colisões, culling e ejeção de lixo", () => {
    const { engineContext, worldContainer, legacyAddSpy } = createBakedMockEngine();
    const grid = initSpatialGrid({ cellSize: 200 });
    const ticker = initEntityFamilyTicker(engineContext, 700);

    const mockPlayer: any = {
      gameObj: { pos: { x: 14350, y: 200 } },
      getSpeed: () => ({ x: 50, y: 0 }),
      setSpeed: vi.fn(),
    };

    const shipSystem = setupShipNoiseSystem(
      engineContext as unknown as Parameters<typeof setupShipNoiseSystem>[0],
      mockPlayer
    );

    const ship1Node = worldContainer.getChildren().find((n) => n.id === "cargo_ship_13200")!;
    expect(ship1Node.getScale().x).toBe(1); // Direção inicial +1 (proa à direita)

    // Avança tempo até o navio 1 atingir maxX (14400) e inverter para -1
    engineContext.camPos(14350);
    for (let i = 0; i < 60; i++) {
      ticker.update(0.5, 14350);
    }
    expect(ship1Node.getScale().x).toBe(-1); // Espelhado para proa à esquerda
    expect(ship1Node.getPosition().x).toBeLessThanOrEqual(14400);

    // Verifica atualização da hitbox no SpatialHashGrid e ejeção de lixo (ship_ejected_trash)
    const gridHits = grid.queryAABB({
      minX: ship1Node.getPosition().x - 150,
      maxX: ship1Node.getPosition().x + 150,
      minY: GAME_CONFIG.SEA_LEVEL - 30,
      maxY: GAME_CONFIG.SEA_LEVEL + 30,
    });
    expect(gridHits.length).toBeGreaterThan(0);

    const ejectedCalls = legacyAddSpy.mock.calls.filter(
      ([comps]) => Array.isArray(comps) && comps.includes("ship_ejected_trash")
    );
    expect(ejectedCalls.length).toBeGreaterThanOrEqual(1);

    // Culling: move câmera para longe (2000m) -> navio oculto; retorna -> visível
    ticker.update(0.016, 2000);
    expect(ship1Node.isVisible()).toBe(false);
    ticker.update(0.016, 14200);
    expect(ship1Node.isVisible()).toBe(true);

    // Destruição idempotente
    expect(() => {
      shipSystem.destroy();
      shipSystem.destroy();
    }).not.toThrow();
    expect(ship1Node.getNativeNode<any>().destroyed).toBe(true);
  });

  it("8, 9 & 10. renderiza traineira e barco de resgate 16-bit com cache compartilhado e alinhamento na linha d'água", () => {
    const trawlerPolys: Array<{ points: Array<{ x: number; y: number }> }> = [];
    const rescuePolys: Array<{ points: Array<{ x: number; y: number }> }> = [];
    drawFishingTrawlerMesh({
      drawPolygon: (pts: Array<{ x: number; y: number }>) => trawlerPolys.push({ points: pts }),
      drawRect: () => {},
    } as unknown as Parameters<typeof drawFishingTrawlerMesh>[0]);
    drawRescueBoatMesh({
      drawPolygon: (pts: Array<{ x: number; y: number }>) => rescuePolys.push({ points: pts }),
      drawRect: () => {},
    } as unknown as Parameters<typeof drawRescueBoatMesh>[0]);
    expect(trawlerPolys.length).toBeGreaterThanOrEqual(4);
    expect(rescuePolys.length).toBeGreaterThanOrEqual(5);

    const { adapter, engineContext, worldContainer } = createBakedMockEngine();
    clearBoatTextureCache(adapter);
    initEntityFamilyTicker(engineContext, 700);
    const generateSpy = vi.spyOn(engineContext, "generateTexture");

    const trawler1 = createFishingTrawler(engineContext as unknown as BoatEngineContext, 13800);
    const trawler2 = createFishingTrawler(engineContext as unknown as BoatEngineContext, 16200);
    const rescueBoat = createRescueBoat(engineContext as unknown as BoatEngineContext, {
      x: 13800,
      y: 200,
    });

    // 1 textura pré-bakeada compartilhada para as 2 traineiras + 1 para o barco de resgate
    expect(generateSpy).toHaveBeenCalledTimes(2);
    expect(trawler1.pos.y).toBe(GAME_CONFIG.SEA_LEVEL + 6);
    expect(trawler2.pos.y).toBe(GAME_CONFIG.SEA_LEVEL + 6);
    expect(rescueBoat.pos.y).toBe(GAME_CONFIG.SEA_LEVEL + 8);

    const trawlerSprites = worldContainer
      .getChildren()
      .filter((n) => n.id === "fishing_trawler_sprite");
    expect(trawlerSprites).toHaveLength(2);
    const rescueSprite = worldContainer.getChildren().find((n) => n.id === "rescue_boat_sprite");
    expect(rescueSprite).toBeDefined();

    // Avança ticker e confirma movimento do barco de resgate + flutuação da traineira
    const ticker = getEntityFamilyTicker()!;
    const initialBoatX = rescueBoat.pos.x;
    ticker.update(0.2, 13800);
    expect(rescueBoat.pos.x).toBeGreaterThan(initialBoatX);
  });

  it("13. mantém compatibilidade total com caminho legado (sem IRenderEngine)", () => {
    const createdRects: Array<{ w: number; h: number }> = [];
    const makeLegacyNode = (): any => ({
      pos: { x: 0, y: 0 },
      add: () => makeLegacyNode(),
      onUpdate: () => {},
    });
    const legacyK: any = {
      width: () => 1280,
      height: () => 720,
      dt: () => 0.016,
      camPos: () => ({ x: 13800, y: 360 }),
      rect: (w: number, h: number) => {
        createdRects.push({ w, h });
        return { type: "rect", w, h };
      },
      circle: (r: number) => ({ type: "circle", r }),
      pos: (x: number, y: number) => ({ type: "pos", x, y }),
      color: () => ({}),
      outline: () => ({}),
      anchor: () => ({}),
      z: () => ({}),
      rotate: () => ({}),
      opacity: () => ({}),
      rgb: (r: number, g: number, b: number) => [r, g, b],
      vec2: (x: number, y: number) => ({ x, y }),
      rand: (min: number) => min,
      clamp: (v: number, min: number, max: number) => Math.min(max, Math.max(min, v)),
      add: () => makeLegacyNode(),
      destroy: vi.fn(),
    };

    const trawler = createFishingTrawler(legacyK, 13800);
    const rescue = createRescueBoat(legacyK, { x: 13800, y: 200 });
    expect(trawler).toBeDefined();
    expect(rescue).toBeDefined();
    expect(createdRects.some((r) => r.w === 60 && r.h === 20)).toBe(true);
    expect(createdRects.some((r) => r.w === 94 && r.h === 30)).toBe(true);
    expect(TAGS.OBSTACLE).toBeDefined();
  });

  it("14. libera texturas e adaptadores de shipNoiseSystem no onSceneLeave em reinícios sucessivos sem dupla destruição", () => {
    const { engineContext, textures, worldContainer } = createBakedMockEngine();
    const sceneLeaveCallbacks: Array<() => void> = [];
    const ctxWithSceneLeave = Object.assign(engineContext, {
      onSceneLeave: (cb: () => void) => {
        sceneLeaveCallbacks.push(cb);
      },
    });
    const mockPlayer: any = {
      gameObj: { pos: { x: 13800, y: 200 } },
      getSpeed: () => ({ x: 100, y: 0 }),
      setSpeed: vi.fn(),
    };

    // Ciclo 1: inicializa e sai da cena
    initEntityFamilyTicker(ctxWithSceneLeave, 700);
    const sys1 = setupShipNoiseSystem(
      ctxWithSceneLeave as unknown as Parameters<typeof setupShipNoiseSystem>[0],
      mockPlayer
    );
    ctxWithSceneLeave.onSceneLeave(() => sys1.destroy());

    const cargoTex1 = textures.get("cargo_ship_bake")!;
    const ringTex1 = textures.get("noise_ring_bake")!;
    expect(cargoTex1.destroyed).toBe(false);
    expect(ringTex1.destroyed).toBe(false);

    // Simula saída da cena + chamada idempotente extra
    for (const cb of sceneLeaveCallbacks) cb();
    expect(() => sys1.destroy()).not.toThrow();
    expect(cargoTex1.destroy).toHaveBeenCalledTimes(1);
    expect(ringTex1.destroy).toHaveBeenCalledTimes(1);
    expect(cargoTex1.destroyed).toBe(true);
    expect(ringTex1.destroyed).toBe(true);
    expect(sys1.isActive()).toBe(false);

    // Ciclo 2: reinício sucessivo recria sprites e texturas limpos
    sceneLeaveCallbacks.length = 0;
    textures.clear();
    worldContainer.removeAllChildren();
    initEntityFamilyTicker(ctxWithSceneLeave, 700);
    const sys2 = setupShipNoiseSystem(
      ctxWithSceneLeave as unknown as Parameters<typeof setupShipNoiseSystem>[0],
      mockPlayer
    );
    ctxWithSceneLeave.onSceneLeave(() => sys2.destroy());

    expect(sys2.isActive()).toBe(true);
    expect(textures.get("cargo_ship_bake")!.destroyed).toBe(false);
    expect(worldContainer.getChildren().filter((n) => n.id.startsWith("cargo_ship_"))).toHaveLength(
      3
    );

    for (const cb of sceneLeaveCallbacks) cb();
    expect(textures.get("cargo_ship_bake")!.destroyed).toBe(true);
  });
});
