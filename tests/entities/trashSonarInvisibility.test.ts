import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_CONFIG, TAGS } from "../../src/config";
import {
  clearTrashTextureCache,
  createTrash,
  drawTrashVariantMesh,
  getBiomeTrashPalette,
  resolveTrashVisualOpacity,
} from "../../src/entities/trash";
import {
  activeSonarTargets,
  revealEntitiesInSonarRadius,
} from "../../src/entities/player/playerSonar";
import { accessibilitySystem } from "../../src/systems/accessibilitySystem";
import {
  initEntityFamilyTicker,
  getEntityFamilyTicker,
} from "../../src/systems/entityFamilyTicker";
import { initSpatialCullingManager } from "../../src/systems/spatialCullingSystem";
import { initSpatialGrid } from "../../src/systems/spatialHashGrid";
import { setupCollisions } from "../../src/systems/collisions";
import { setupShipNoiseSystem } from "../../src/systems/shipNoiseSystem";
import { createGameState } from "../../src/systems/state";
import { RenderEngineAdapter } from "../../src/engine/adapters/RenderEngineAdapter";
import { PixiContainerNode } from "../../src/engine/adapters/PixiNodes";
import type { IRenderTicker } from "../../src/engine/contracts/INTERFACE_CONTRACTS";
import * as randomUtils from "../../src/utils/random";

interface LegacyNode {
  pos: { x: number; y: number };
  opacity: number;
  hidden: boolean;
  children: LegacyNode[];
  comps: unknown[];
  add: (comps: unknown[]) => LegacyNode;
  onUpdate: (cb: () => void) => void;
  reveal?: () => void;
  is: (tag: string) => boolean;
  exists: () => boolean;
  destroy: () => void;
}

function createLegacyTrashTestContext(initialTime = 0) {
  let simTime = initialTime;
  let deltaTime = 0.016;
  let camX = 13200;
  const createdNodes: LegacyNode[] = [];
  const updateCallbacks: Array<() => void> = [];

  const k = {
    width: () => 1280,
    height: () => 720,
    dt: () => deltaTime,
    time: () => simTime,
    camPos: (newX?: number) => {
      if (typeof newX === "number") camX = newX;
      return { x: camX, y: 360 };
    },
    lerp: (a: number, b: number, t: number) => a + (b - a) * t,
    rect: (w: number, h: number, opt?: unknown) => ({ type: "rect", w, h, opt }),
    circle: (r: number) => ({ type: "circle", r }),
    pos: (x: number | { x: number; y: number }, y?: number) =>
      typeof x === "number" ? { type: "pos", x, y: y ?? 0 } : { type: "pos", x: x.x, y: x.y },
    color: (r: unknown, g?: number, b?: number) => ({ type: "color", r, g, b }),
    outline: (w: number, col: unknown) => ({ type: "outline", w, col }),
    area: (opt?: unknown) => ({ type: "area", opt }),
    anchor: (a: string) => ({ type: "anchor", a }),
    opacity: (o: number) => ({ type: "opacity", o }),
    rotate: (a: number) => ({ type: "rotate", a }),
    z: (v: number) => ({ type: "z", v }),
    rgb: (r: number, g: number, b: number) => [r, g, b],
    vec2: (x: number, y: number) => ({ x, y }),
    rand: (min: number, max: number) => (min + max) / 2,
    clamp: (val: number, min: number, max: number) => Math.min(max, Math.max(min, val)),
    wait: (_delay: number, cb: () => void) => cb(),
    get: (tag: string) => createdNodes.filter((node) => node.exists() && node.is(tag)),
    destroy: vi.fn((node: LegacyNode) => node.destroy()),
    add: vi.fn((comps: unknown[]) => {
      const posComp = comps.find(
        (c): c is { type: string; x: number; y: number } =>
          typeof c === "object" && c !== null && (c as { type?: string }).type === "pos"
      );
      const opComp = comps.find(
        (c): c is { type: string; o: number } =>
          typeof c === "object" && c !== null && (c as { type?: string }).type === "opacity"
      );
      const extraComp = comps.find(
        (c): c is { reveal?: () => void } =>
          typeof c === "object" && c !== null && "reveal" in c && typeof c.reveal === "function"
      );
      let alive = true;
      const node: LegacyNode = {
        pos: { x: posComp?.x ?? 0, y: posComp?.y ?? 0 },
        opacity: opComp?.o ?? 1,
        hidden: false,
        children: [],
        comps,
        add: (childComps: unknown[]) => {
          const child = k.add(childComps);
          node.children.push(child);
          return child;
        },
        onUpdate: (cb: () => void) => {
          updateCallbacks.push(cb);
        },
        reveal: extraComp?.reveal,
        is: (tag: string) => comps.includes(tag),
        exists: () => alive,
        destroy: () => {
          alive = false;
        },
      };
      createdNodes.push(node);
      return node;
    }),
    advanceTime: (dt: number) => {
      deltaTime = dt;
      simTime += dt;
      for (const cb of updateCallbacks) cb();
    },
  };

  return { k, createdNodes };
}

function createNativeMockEngine(initialTime = 0) {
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

  let simTime = initialTime;
  const engineWithTime = Object.assign(adapter, {
    time: () => simTime,
    dt: () => 0.016,
    advanceClock: (dt: number) => {
      simTime += dt;
    },
    tick: (dt: number) => {
      simTime += dt;
      for (const cb of tickerCallbacks) cb(dt);
    },
  });

  return { engine: engineWithTime, worldContainer };
}

describe("TASK-VISUAL-1: Invisibilidade estrita do lixo fora do radar", () => {
  beforeEach(() => {
    localStorage.clear();
    activeSonarTargets.clear();
    accessibilitySystem.setColorMode("normal");
    accessibilitySystem.setReducedMotion("full");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    activeSonarTargets.clear();
    accessibilitySystem.setColorMode("normal");
  });

  it("1 & 2. nasce com opacidade 0 no nó raiz e em todos os subelementos (garrafa, sacola e copo) nos caminhos nativo e legado", () => {
    // Caminho Nativo PixiJS — testa as 3 variantes (0: garrafa, 1: sacola, 2: copo)
    for (const variant of [0, 1, 2]) {
      vi.spyOn(randomUtils, "getRandomInteger").mockReturnValueOnce(variant);
      const { engine, worldContainer } = createNativeMockEngine();
      const trash = createTrash(engine as unknown as Parameters<typeof createTrash>[0], {
        x: 13000,
        y: 300,
      });

      expect(trash.opacity).toBe(0);
      const rootPixiNode = worldContainer.getChildren()[0];
      expect(rootPixiNode.getOpacity()).toBe(0);
      const children = rootPixiNode.getChildren();
      expect(children.length).toBeGreaterThanOrEqual(1);
      for (const child of children) {
        expect(child.getOpacity()).toBe(0);
        expect(child.isVisible()).toBe(false);
      }
      (trash as unknown as { destroy: () => void }).destroy();
    }

    // Caminho Legado — testa as 3 variantes (0: garrafa, 1: sacola, 2: copo)
    for (const variant of [0, 1, 2]) {
      vi.spyOn(randomUtils, "getRandomInteger").mockReturnValueOnce(variant);
      const { k } = createLegacyTrashTestContext();
      const trash = createTrash(k as unknown as Parameters<typeof createTrash>[0], {
        x: 13000,
        y: 300,
      }) as unknown as LegacyNode;

      expect(trash.opacity).toBe(0);
      expect(trash.children.length).toBeGreaterThanOrEqual(1);
      for (const child of trash.children) {
        expect(child.opacity).toBe(0);
        expect(child.hidden).toBe(true);
      }
    }
  });

  it("3, 4 & 5. revela pelo sonar dentro da janela válida e desaparece completamente após SONAR_REVEAL_DURATION", () => {
    vi.spyOn(randomUtils, "getRandomInteger").mockReturnValue(0); // Garrafa PET (tampa + rótulo)
    const { k } = createLegacyTrashTestContext(10);
    const trash = createTrash(k as unknown as Parameters<typeof createTrash>[0], {
      x: 13200,
      y: 260,
    }) as unknown as LegacyNode;

    // Antes do sonar: completamente invisível
    expect(trash.opacity).toBe(0);
    for (const child of trash.children) {
      expect(child.opacity).toBe(0);
      expect(child.hidden).toBe(true);
    }

    // Aciona sonar próximo ao lixo
    const revealed = revealEntitiesInSonarRadius(
      k as unknown as Parameters<typeof revealEntitiesInSonarRadius>[0],
      { x: 13000, y: 260 },
      GAME_CONFIG.SONAR_RANGE
    );
    expect(revealed).toBe(1);
    expect(trash.opacity).toBe(1);
    for (const child of trash.children) {
      expect(child.hidden).toBe(false);
      expect(child.opacity).toBeGreaterThan(0);
    }

    // Avança 3.0s (ainda na janela válida de 5.5s)
    for (let i = 0; i < 30; i++) k.advanceTime(0.1);
    expect(trash.opacity).toBeGreaterThan(0.9);

    // Avança mais 3.0s (total 6.0s > SONAR_REVEAL_DURATION = 5.5s): volta a opacidade 0 total
    for (let i = 0; i < 30; i++) k.advanceTime(0.1);
    expect(trash.opacity).toBe(0);
    for (const child of trash.children) {
      expect(child.opacity).toBe(0);
      expect(child.hidden).toBe(true);
    }
  });

  it("6. mantém o lixo 100% invisível fora do radar mesmo no modo Alto Contraste, ampliando legibilidade apenas quando revelado", () => {
    accessibilitySystem.setColorMode("high_contrast");
    expect(accessibilitySystem.isHighContrast()).toBe(true);

    expect(resolveTrashVisualOpacity(0, true)).toBe(0);
    expect(resolveTrashVisualOpacity(0.5, true)).toBeGreaterThan(
      resolveTrashVisualOpacity(0.5, false)
    );

    vi.spyOn(randomUtils, "getRandomInteger").mockReturnValue(1);
    const { engine, worldContainer } = createNativeMockEngine(0);
    const trash = createTrash(engine as unknown as Parameters<typeof createTrash>[0], {
      x: 14000,
      y: 300,
    });

    // Spawn em Alto Contraste: ainda invisível fora do radar
    expect(trash.opacity).toBe(0);
    const rootNode = worldContainer.getChildren()[0];
    expect(rootNode.getOpacity()).toBe(0);
    expect(rootNode.getChildren()[0].isVisible()).toBe(false);

    // Revela pelo sonar -> visível; após expirar -> volta a 0
    trash.reveal?.();
    expect(trash.opacity).toBe(1);
    expect(rootNode.getChildren()[0].isVisible()).toBe(true);

    engine.tick(GAME_CONFIG.SONAR_REVEAL_DURATION + 0.1);
    expect(trash.opacity).toBe(0);
    expect(rootNode.getChildren()[0].isVisible()).toBe(false);

    (trash as unknown as { destroy: () => void }).destroy();
  });

  it("7 & 8. culling, retorno à viewport e teletransporte não revelam o lixo nem prolongam o temporizador do sonar", () => {
    vi.spyOn(randomUtils, "getRandomInteger").mockReturnValue(0);
    const { k } = createLegacyTrashTestContext(0);
    const culling = initSpatialCullingManager(k, 600);
    const ticker = initEntityFamilyTicker(k, 700);

    const trash = createTrash(k as unknown as Parameters<typeof createTrash>[0], {
      x: 13200,
      y: 260,
    }) as unknown as LegacyNode;
    culling.registerEntity(trash, () => trash.pos.x, 30);

    // 1. Sai da viewport (teletransporte para 2.000m) e retorna para 13.200m sem sonar -> continua opacidade 0
    culling.update(2000);
    ticker.update(0.1, 2000);
    culling.update(13200);
    ticker.update(0.1, 13200);
    expect(trash.opacity).toBe(0);
    for (const child of trash.children) {
      expect(child.opacity).toBe(0);
      expect(child.hidden).toBe(true);
    }

    // 2. Revela pelo sonar em t=0.2s -> sai para culling -> tempo de simulação avança 6s -> volta à viewport
    trash.reveal?.();
    expect(trash.opacity).toBe(1);

    culling.update(2000);
    for (let i = 0; i < 60; i++) {
      k.advanceTime(0.1); // k.time() avança 6.0s enquanto lixo está fora do frustum
      ticker.update(0.1, 2000);
    }

    // Ao retornar à viewport (culling + ticker), a janela de 5.5s já expirou: NÃO deve reaparecer!
    culling.update(13200);
    expect(trash.opacity).toBe(0);
    ticker.update(0.016, 13200);
    expect(trash.opacity).toBe(0);
    for (const child of trash.children) {
      expect(child.opacity).toBe(0);
      expect(child.hidden).toBe(true);
    }
  });

  it("9. remove alvo do radar no destroy() sem vazar referências entre reinícios", () => {
    const { engine } = createNativeMockEngine();
    const trash = createTrash(engine as unknown as Parameters<typeof createTrash>[0], {
      x: 15000,
      y: 300,
    });
    expect(activeSonarTargets.size).toBe(1);

    (trash as unknown as { destroy: () => void }).destroy();
    expect(activeSonarTargets.size).toBe(0);
    expect(getEntityFamilyTicker()).toBeDefined();
  });

  it("10. preserva colisões e coleta no SpatialHashGrid mesmo quando o lixo está invisível fora do radar", () => {
    const { k } = createLegacyTrashTestContext();
    const grid = initSpatialGrid<unknown>({ cellSize: 200 });
    const gameState = createGameState({ mode: "standard" });

    const trash = createTrash(k as unknown as Parameters<typeof createTrash>[0], {
      x: 13200,
      y: 260,
    }) as unknown as LegacyNode & { id?: string; tag?: string };
    trash.id = "trash_test_1";
    trash.tag = TAGS.TRASH;
    grid.insert("trash_test_1", trash, { minX: 13188, minY: 248, maxX: 13212, maxY: 272 }, true);

    expect(trash.opacity).toBe(0); // Invisível antes do sonar

    const penalizeTrash = vi.fn();
    const setSpeed = vi.fn();
    const playerController = {
      gameObj: { pos: { x: 13200, y: 260 }, angle: 0 },
      isFrozen: () => false,
      getSpeed: () => ({ scale: () => ({ x: 50, y: 0 }) }),
      setSpeed,
      penalizeTrash,
    };

    const collisions = setupCollisions(
      k as unknown as Parameters<typeof setupCollisions>[0],
      playerController as unknown as Parameters<typeof setupCollisions>[1],
      gameState
    );

    collisions.runCollisionPhase();

    expect(gameState.getTrashCount()).toBe(1);
    expect(penalizeTrash).toHaveBeenCalledTimes(1);
    expect(setSpeed).toHaveBeenCalledTimes(1);
    expect(trash.exists()).toBe(false);
    collisions.destroy();
  });

  it("11. preserva integralmente a visibilidade e o comportamento de ship_ejected_trash", () => {
    const { k, createdNodes } = createLegacyTrashTestContext();
    initSpatialCullingManager(k, 600);
    initSpatialGrid({ cellSize: 200 });
    const ticker = initEntityFamilyTicker(k, 700);

    const playerController = {
      gameObj: { pos: { x: 13200, y: 200 } },
      getSpeed: () => ({ x: 0, y: 0 }),
      setSpeed: vi.fn(),
    };

    const shipSystem = setupShipNoiseSystem(
      k as unknown as Parameters<typeof setupShipNoiseSystem>[0],
      playerController as unknown as Parameters<typeof setupShipNoiseSystem>[1]
    );

    // Avança 9 segundos em passos curtos para disparar descarte pela popa (trashEjectTimer >= 8.5)
    for (let i = 0; i < 18; i++) {
      ticker.update(0.5, 13200);
    }

    const ejectedTrash = createdNodes.filter((n) => n.is("ship_ejected_trash"));
    expect(ejectedTrash.length).toBeGreaterThanOrEqual(1);
    // Resíduo ejetado pelo navio NÃO pertence ao radar e permanece visível (opacity = 1)
    expect(ejectedTrash[0].opacity).toBe(1);
    expect(activeSonarTargets.size).toBe(0);

    shipSystem.destroy();
  });
});

describe("TASK-VISUAL-3: Sprites 16-bits pré-bakeados de lixo, cache e reutilização", () => {
  beforeEach(() => {
    localStorage.clear();
    activeSonarTargets.clear();
    accessibilitySystem.setColorMode("normal");
    accessibilitySystem.setReducedMotion("full");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    activeSonarTargets.clear();
    accessibilitySystem.setColorMode("normal");
  });

  it("desenha as 3 variantes (garrafa PET, sacola e copo trapezoidal amassado) em coordenadas positivas [0..32, 0..36] sem drawCircle", () => {
    const palette = getBiomeTrashPalette(14000, false);

    for (const variant of [0, 1, 2] as const) {
      const polygons: Array<{ points: Array<{ x: number; y: number }> }> = [];
      const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
      const mockGfx = {
        drawPolygon: (points: Array<{ x: number; y: number }>) => {
          polygons.push({ points });
        },
        drawRect: (x: number, y: number, w: number, h: number) => {
          rects.push({ x, y, w, h });
        },
      };

      drawTrashVariantMesh(
        mockGfx as unknown as Parameters<typeof drawTrashVariantMesh>[0],
        variant,
        palette
      );

      expect((mockGfx as unknown as { drawCircle?: unknown }).drawCircle).toBeUndefined();
      expect(polygons.length).toBeGreaterThanOrEqual(3);
      for (const poly of polygons) {
        for (const pt of poly.points) {
          expect(pt.x).toBeGreaterThanOrEqual(0);
          expect(pt.x).toBeLessThanOrEqual(32);
          expect(pt.y).toBeGreaterThanOrEqual(0);
          expect(pt.y).toBeLessThanOrEqual(36);
        }
      }
      for (const r of rects) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(32);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.y + r.h).toBeLessThanOrEqual(36);
      }
    }
  });

  it("pré-bakeia texturas com resolution 0.5 e scaleMode nearest, reutiliza entre instâncias e cria 1 nó Sprite invisível fora do sonar", () => {
    const { engine, worldContainer } = createNativeMockEngine(0);
    const generateTextureSpy = vi.spyOn(engine, "generateTexture").mockImplementation(
      () =>
        ({
          id: `baked_tex_${Math.random()}`,
          destroyed: false,
        }) as unknown as ReturnType<typeof engine.generateTexture>
    );
    const createSpriteSpy = vi.spyOn(engine, "createSprite");

    clearTrashTextureCache(engine);
    vi.spyOn(randomUtils, "getRandomInteger").mockReturnValue(2); // Copo amassado

    const trash1 = createTrash(engine as unknown as Parameters<typeof createTrash>[0], {
      x: 13200,
      y: 260,
    });
    const trash2 = createTrash(engine as unknown as Parameters<typeof createTrash>[0], {
      x: 13500,
      y: 290,
    });

    // 1 única chamada a generateTexture para os 2 lixos da mesma variante/bioma/contraste
    expect(generateTextureSpy).toHaveBeenCalledTimes(1);
    expect(generateTextureSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ resolution: 0.5, scaleMode: "nearest" })
    );
    expect(createSpriteSpy).toHaveBeenCalledTimes(2);

    // 1 único nó Sprite por lixo no worldContainer, ambos inicialmente invisíveis (opacity = 0)
    expect(worldContainer.getChildren()).toHaveLength(2);
    for (const node of worldContainer.getChildren()) {
      expect(node.getChildren()).toHaveLength(0);
      expect(node.getOpacity()).toBe(0);
      expect(node.isVisible()).toBe(false);
    }

    // Revela apenas o primeiro e verifica que o segundo continua 100% invisível
    trash1.reveal?.();
    expect(trash1.opacity).toBe(1);
    expect(worldContainer.getChildren()[0].isVisible()).toBe(true);
    expect(trash2.opacity).toBe(0);
    expect(worldContainer.getChildren()[1].isVisible()).toBe(false);

    // Após expirar a janela de 5.5s, volta a ficar invisível
    const expireDt = GAME_CONFIG.SONAR_REVEAL_DURATION + 0.1;
    engine.tick(expireDt);
    getEntityFamilyTicker()?.update(expireDt, 13200);
    expect(trash1.opacity).toBe(0);
    expect(worldContainer.getChildren()[0].isVisible()).toBe(false);

    // Destruição idempotente
    const trash1WithDestroy = trash1 as unknown as { destroy: () => void };
    const trash2WithDestroy = trash2 as unknown as { destroy: () => void };
    expect(() => {
      trash1WithDestroy.destroy();
      trash1WithDestroy.destroy();
      trash2WithDestroy.destroy();
    }).not.toThrow();
    expect(activeSonarTargets.size).toBe(0);
  });
});
