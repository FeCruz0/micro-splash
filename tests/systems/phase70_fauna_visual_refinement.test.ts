import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupBackgroundFaunaSystem } from "../../src/systems/backgroundFauna";
import {
  drawPenguin16BitMesh,
  setupPenguinFlockSystem,
} from "../../src/systems/penguinFlockSystem";
import {
  drawDolphin16BitMesh,
  setupDolphinDraftingSystem,
} from "../../src/systems/dolphinDraftingSystem";
import { updateBenthicMotion } from "../../src/systems/benthic/benthicMotionUpdater";
import { createSkyBirds, updateSkyBirds } from "../../src/systems/sky/skyFaunaRenderer";
import { accessibilitySystem } from "../../src/systems/accessibilitySystem";
import { RenderEngineAdapter } from "../../src/engine/adapters/RenderEngineAdapter";
import { PixiContainerNode } from "../../src/engine/adapters/PixiNodes";
import type { IRenderTicker } from "../../src/engine/contracts/INTERFACE_CONTRACTS";

function createFaunaMockEngine() {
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

  vi.spyOn(adapter, "generateTexture").mockImplementation(
    (target: unknown) =>
      ({
        id: (target as { id?: string })?.id ?? "baked_tex",
        destroyed: false,
        destroy: vi.fn(),
      }) as unknown as ReturnType<typeof adapter.generateTexture>
  );

  const engineContext = Object.assign(adapter, {
    width: () => 1280,
    height: () => 720,
    dt: () => 0.05,
    time: () => 0,
    sprite: vi.fn(),
    rect: vi.fn(),
    circle: vi.fn(),
    polygon: vi.fn(),
    pos: vi.fn(),
    scale: vi.fn(),
    rotate: vi.fn(),
    opacity: vi.fn(),
    anchor: vi.fn(),
    z: vi.fn(),
    color: vi.fn(),
    rgb: (r: number, g: number, b: number) => [r, g, b],
    vec2: (x: number, y: number) => ({ x, y }),
    wait: vi.fn(),
    add: vi.fn(),
    destroy: vi.fn(),
    tick: (dt: number) => {
      for (const cb of tickerCallbacks) cb(dt);
    },
  });

  return { adapter, engineContext, worldContainer };
}

describe("TASK-VISUAL-5: Refinamento dos animais passantes e fauna de fundo", () => {
  beforeEach(() => {
    accessibilitySystem.setReducedMotion("full");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    accessibilitySystem.setReducedMotion("full");
  });

  it("posiciona o berçário de mãe e filhote após o Boqueirão (x >= 27000) mantendo proporções e echelon", () => {
    const { engineContext, worldContainer } = createFaunaMockEngine();
    setupBackgroundFaunaSystem(
      engineContext as unknown as Parameters<typeof setupBackgroundFaunaSystem>[0]
    );

    const jubarteNodes = worldContainer.getChildren().filter((n) => n.id === "fauna_jubarte_bg");
    // 3 passantes (6200, 8500, 10800) + mãe (27450) + filhote (27498)
    expect(jubarteNodes).toHaveLength(5);

    const nurseryNodes = jubarteNodes.filter((n) => n.getPosition().x >= 27000);
    expect(nurseryNodes).toHaveLength(2);
    const mother = nurseryNodes.find((n) => Math.abs(n.getScale().x - 0.66) < 0.01)!;
    const calf = nurseryNodes.find((n) => Math.abs(n.getScale().x - 0.26) < 0.01)!;
    expect(mother).toBeDefined();
    expect(calf).toBeDefined();
    expect(mother.getPosition().x).toBe(27450);
    expect(calf.getPosition().x).toBe(27498);
    expect(mother.getZIndex()).toBe(-4);
  });

  it("aplica patrulha suave e espelhamento de orientação nas orcas, respeitando movimento reduzido", () => {
    const { engineContext, worldContainer } = createFaunaMockEngine();
    setupBackgroundFaunaSystem(
      engineContext as unknown as Parameters<typeof setupBackgroundFaunaSystem>[0]
    );

    const orcas = worldContainer.getChildren().filter((n) => n.id === "fauna_orca_bg");
    expect(orcas.length).toBe(9); // 4 pods (2+2+3+2)

    const leaderOrca = orcas[0];
    const initialX = leaderOrca.getPosition().x;
    let sawPositiveScale = false;
    let sawNegativeScale = false;

    for (let i = 0; i < 300; i++) {
      engineContext.tick(0.05);
      const sx = leaderOrca.getScale().x;
      if (sx > 0) sawPositiveScale = true;
      if (sx < 0) sawNegativeScale = true;
    }

    expect(Math.abs(leaderOrca.getPosition().x - initialX)).toBeGreaterThan(15);
    expect(sawPositiveScale).toBe(true);
    expect(sawNegativeScale).toBe(true);

    // Movimento reduzido zera oscilação vertical/arfagem
    accessibilitySystem.setReducedMotion("reduced");
    engineContext.tick(0.05);
    expect(leaderOrca.getRotation()).toBe(0);
  });

  it("pré-bakeia e reutiliza texturas 16-bits compartilhadas para pinguins e golfinhos com destruição idempotente", () => {
    const penguinPolys: Array<{ points: Array<{ x: number; y: number }> }> = [];
    const dolphinPolys: Array<{ points: Array<{ x: number; y: number }> }> = [];
    drawPenguin16BitMesh({
      drawPolygon: (pts: Array<{ x: number; y: number }>) => penguinPolys.push({ points: pts }),
      drawRect: () => {},
    } as unknown as Parameters<typeof drawPenguin16BitMesh>[0]);
    drawDolphin16BitMesh({
      drawPolygon: (pts: Array<{ x: number; y: number }>) => dolphinPolys.push({ points: pts }),
      drawRect: () => {},
    } as unknown as Parameters<typeof drawDolphin16BitMesh>[0]);
    expect(penguinPolys.length).toBeGreaterThanOrEqual(4);
    expect(dolphinPolys.length).toBeGreaterThanOrEqual(5);

    const { engineContext, worldContainer } = createFaunaMockEngine();
    const generateSpy = vi.spyOn(engineContext, "generateTexture");
    const mockPlayer: any = {
      gameObj: { pos: { x: 500, y: 200 } },
      getSpeed: () => ({ x: 100, y: 0 }),
      setSpeed: vi.fn(),
    };

    const penguinSystem = setupPenguinFlockSystem(
      engineContext as unknown as Parameters<typeof setupPenguinFlockSystem>[0]
    );
    const dolphinSystem = setupDolphinDraftingSystem(
      engineContext as unknown as Parameters<typeof setupDolphinDraftingSystem>[0],
      mockPlayer
    );

    // 1 textura compartilhada para os 17 pinguins + 1 para os 12 golfinhos
    expect(generateSpy).toHaveBeenCalledTimes(2);
    expect(generateSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ resolution: 0.5, scaleMode: "nearest" })
    );
    expect(
      worldContainer.getChildren().filter((n) => n.id === "penguin_16bit_sprite")
    ).toHaveLength(17);
    expect(
      worldContainer.getChildren().filter((n) => n.id === "dolphin_16bit_sprite")
    ).toHaveLength(12);

    expect(() => {
      penguinSystem.destroy();
      penguinSystem.destroy();
      dolphinSystem.destroy();
      dolphinSystem.destroy();
    }).not.toThrow();
  });

  it("corrige orientação dos peixes de recife para nunca nadarem de marcha à ré", () => {
    const fishObj: any = {
      pos: { x: 27500, y: 500 },
      scale: { x: 1, y: 1 },
      angle: 0,
      hidden: false,
    };
    const fishList = [
      {
        obj: fishObj,
        basePos: { x: 27500, y: 500 },
        phase: 0,
        swimSpeed: 1,
      },
    ];

    // t = 0: cos(0) = +1 (movendo à direita) -> scale.x > 0
    updateBenthicMotion({
      time: 0,
      camX: 27500,
      screenWidth: 1280,
      kelpForest: [],
      polarAlgaePlants: [],
      urbanSeagrassPlants: [],
      corals: [],
      reefFishList: fishList,
    });
    expect(fishObj.scale.x).toBeGreaterThan(0);

    // t = PI: cos(PI) = -1 (movendo à esquerda) -> scale.x < 0
    updateBenthicMotion({
      time: Math.PI,
      camX: 27500,
      screenWidth: 1280,
      kelpForest: [],
      polarAlgaePlants: [],
      urbanSeagrassPlants: [],
      corals: [],
      reefFishList: fishList,
    });
    expect(fishObj.scale.x).toBeLessThan(0);

    // Culling fora da viewport
    updateBenthicMotion({
      time: Math.PI,
      camX: 1000,
      screenWidth: 1280,
      kelpForest: [],
      polarAlgaePlants: [],
      urbanSeagrassPlants: [],
      corals: [],
      reefFishList: fishList,
    });
    expect(fishObj.hidden).toBe(true);
  });

  it("mantém aves marinhas em patrulha regional com wrap-around e diferenciação de espécies", () => {
    const makeSkyObj = (comps: unknown[]) => ({
      pos: { x: 0, y: 0 },
      opacity: 1,
      angle: 0,
      comps,
      hasTag: (t: string) => comps.includes(t),
      exists: () => true,
      destroy: vi.fn(),
    });
    const mockSkyK: any = {
      polygon: (pts: unknown[]) => ({ type: "polygon", pts }),
      rect: (w: number, h: number) => ({ type: "rect", w, h }),
      pos: (x: number, y: number) => ({ type: "pos", x, y }),
      color: () => ({}),
      opacity: () => ({}),
      anchor: () => ({}),
      z: () => ({}),
      add: (comps: unknown[]) => makeSkyObj(comps),
    };

    const birds = createSkyBirds(mockSkyK, new Map());
    expect(birds).toHaveLength(10);
    expect(birds.some((b) => b.flightType === "albatross")).toBe(true);
    expect(birds.some((b) => b.flightType === "frigatebird")).toBe(true);
    expect(birds.some((b) => b.flightType === "egret")).toBe(true);

    // Avança tempo suficiente para ultrapassar maxX da primeira ave -> deve fazer wrap-around para minX
    const firstBird = birds[0];
    const maxX = firstBird.maxX!;
    const minX = firstBird.minX!;
    firstBird.worldX = maxX - 1;
    updateSkyBirds(birds, 0.1, 1.0);
    expect(firstBird.worldX).toBe(minX);
  });
});
