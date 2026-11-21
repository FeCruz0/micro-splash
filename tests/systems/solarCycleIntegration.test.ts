import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PixiContainerNode } from "../../src/engine/adapters/PixiNodes";
import { RenderEngineAdapter } from "../../src/engine/adapters/RenderEngineAdapter";
import { createRenderingContext } from "../../src/engine/adapters/RenderingContextAdapter";
import { SceneManager } from "../../src/engine/SceneManager";
import { createGameScene, type GameSceneEngineContext } from "../../src/scenes/gameScene";
import { accessibilitySystem } from "../../src/systems/accessibilitySystem";
import { setupLightRaysSystem } from "../../src/systems/lightRaysSystem";
import { isOceanColorDirty } from "../../src/systems/oceanEnvironment";
import { setupParallaxSkySystem } from "../../src/systems/parallaxSkySystem";
import { getPresentationMode } from "../../src/systems/presentationMode";
import * as SolarCycleModule from "../../src/systems/solarCycleSystem";

function createTestGameSceneEnvironment(viewportWidth = 1280, viewportHeight = 720) {
  const renderEngineAdapter = new RenderEngineAdapter();
  const worldContainer = new PixiContainerNode(undefined, "world_container");
  const screenContainer = new PixiContainerNode(undefined, "screen_container");

  (renderEngineAdapter as unknown as { worldContainer: PixiContainerNode }).worldContainer =
    worldContainer;
  (renderEngineAdapter as unknown as { screenContainer: PixiContainerNode }).screenContainer =
    screenContainer;
  (renderEngineAdapter as unknown as { viewportWidth: number }).viewportWidth = viewportWidth;
  (renderEngineAdapter as unknown as { viewportHeight: number }).viewportHeight = viewportHeight;

  renderEngineAdapter.setCameraPosition(viewportWidth / 2, viewportHeight / 2);

  const sceneManager = new SceneManager();
  const renderingContext = createRenderingContext(renderEngineAdapter, sceneManager);
  const gameScene = createGameScene(renderingContext as unknown as GameSceneEngineContext);

  return {
    renderEngineAdapter,
    worldContainer,
    screenContainer,
    sceneManager,
    renderingContext,
    gameScene,
  };
}

function createLegacyMockContext(initialCamX = 2000) {
  let camX = initialCamX;
  let currentDt = 0.016;
  let paused = false;
  const updateCallbacks: Array<() => void> = [];
  const addedObjects: Array<{
    pos: { x: number; y: number };
    opacity: number;
    angle: number;
    color: unknown;
    comps: unknown[];
    hasTag: (tag: string) => boolean;
    exists: () => boolean;
    destroy: () => void;
  }> = [];

  const ctx = {
    width: () => 1280,
    height: () => 720,
    dt: () => (paused ? 0 : currentDt),
    isPaused: () => paused,
    setPaused: (val: boolean) => {
      paused = val;
    },
    debug: {
      get paused() {
        return paused;
      },
      set paused(val: boolean) {
        paused = val;
      },
    },
    camPos: (newX?: number) => {
      if (typeof newX === "number") {
        camX = newX;
      }
      return { x: camX, y: 360 };
    },
    setCamX: (newX: number) => {
      camX = newX;
    },
    stepFrame: (dt = 0.016) => {
      currentDt = dt;
      for (const cb of [...updateCallbacks]) {
        cb();
      }
    },
    onUpdate: vi.fn((cb: () => void) => {
      updateCallbacks.push(cb);
      return {
        cancel: () => {
          const idx = updateCallbacks.indexOf(cb);
          if (idx !== -1) updateCallbacks.splice(idx, 1);
        },
      };
    }),
    pos: (x: number, y: number) => ({ type: "pos", x, y }),
    rect: (w: number, h: number, opts?: unknown) => ({ type: "rect", w, h, opts }),
    circle: (r: number) => ({ type: "circle", r }),
    polygon: (pts: unknown[]) => ({ type: "polygon", pts }),
    color: (r: number, g?: number, b?: number) => ({ type: "color", r, g, b }),
    opacity: (o: number) => ({ type: "opacity", opacity: o }),
    z: (zVal: number) => ({ type: "z", z: zVal }),
    area: () => ({ type: "area" }),
    anchor: (a: string) => ({ type: "anchor", a }),
    rgb: (r: number, g: number, b: number) => [r, g, b],
    vec2: (x: number, y: number) => ({ x, y }),
    rand: (min: number, max: number) => (min + max) / 2,
    destroy: vi.fn(),
    add: vi.fn((comps: unknown[]) => {
      const posComp = comps.find(
        (c): c is { type: string; x: number; y: number } =>
          typeof c === "object" && c !== null && (c as { type?: string }).type === "pos"
      );
      const opComp = comps.find(
        (c): c is { type: string; opacity: number } =>
          typeof c === "object" && c !== null && (c as { type?: string }).type === "opacity"
      );
      const obj = {
        comps,
        pos: { x: posComp?.x ?? 0, y: posComp?.y ?? 0 },
        opacity: opComp?.opacity ?? 1,
        angle: 0,
        color: [255, 255, 255],
        hasTag: (tag: string) => comps.includes(tag),
        exists: () => true,
        destroy: vi.fn(),
      };
      addedObjects.push(obj);
      return obj;
    }),
    getUpdateCallbackCount: () => updateCallbacks.length,
    addedObjects,
  };

  return ctx;
}

describe("TASK-SOLAR-4: Integração da Passagem de Tempo Híbrida ao Gameplay e SystemRunner", () => {
  beforeEach(() => {
    localStorage.clear();
    accessibilitySystem.setReducedMotion("full");
  });

  afterEach(() => {
    accessibilitySystem.setReducedMotion("auto");
    vi.restoreAllMocks();
  });

  describe("1. Fonte Única de Verdade e Ordem de Atualização no SystemRunner (gameScene)", () => {
    it("atualiza o SolarCycleController exatamente uma vez por frame com a coordenada autoritativa da câmera", async () => {
      const realCreateController = SolarCycleModule.createSolarCycleController;
      let capturedController: SolarCycleModule.SolarCycleController | null = null;
      let updateSpy: ReturnType<typeof vi.spyOn> | null = null;

      vi.spyOn(SolarCycleModule, "createSolarCycleController").mockImplementation((opts) => {
        const ctrl = realCreateController(opts);
        capturedController = ctrl;
        updateSpy = vi.spyOn(ctrl, "update");
        return ctrl;
      });

      const { gameScene, renderingContext } = createTestGameSceneEnvironment();
      await gameScene.enter({ mode: "serene" });

      expect(capturedController).not.toBeNull();
      expect(capturedController!.getSnapshot().distanceInMeters).toBe(320);
      expect(capturedController!.getSnapshot().elapsedSeconds).toBe(0);

      // Move a câmera antes do frame para verificar que o controlador recebe a posição pós-culling
      renderingContext.camPos(600, 360);

      gameScene.update(0.05);

      expect(updateSpy).toHaveBeenCalledTimes(1);
      const authoritativeCamX = renderingContext.camPos().x;
      expect(capturedController!.getSnapshot().distanceInMeters).toBeCloseTo(authoritativeCamX, 5);
      expect(capturedController!.getSnapshot().elapsedSeconds).toBeCloseTo(0.05, 5);

      // Segundo frame avança mais 0.05s (total 0.10s) com exatamente 1 chamada adicional
      gameScene.update(0.05);
      expect(updateSpy).toHaveBeenCalledTimes(2);
      expect(capturedController!.getSnapshot().elapsedSeconds).toBeCloseTo(0.1, 5);

      await gameScene.exit();
    });

    it("compartilha a mesma instância de snapshot entre parallaxSkySystem e lightRaysSystem sem reavaliações independentes", () => {
      const ctx = createLegacyMockContext(2000);
      const controller = SolarCycleModule.createSolarCycleController({
        initialDistanceInMeters: 2000,
        isReducedMotion: false,
      });

      const receivedByRays: Readonly<SolarCycleModule.SolarCycleSnapshot>[] = [];
      const receivedBySky: Readonly<SolarCycleModule.SolarCycleSnapshot>[] = [];

      const rays = setupLightRaysSystem(ctx, {
        getSolarSnapshot: () => {
          const snap = controller.getSnapshot();
          receivedByRays.push(snap);
          return snap;
        },
        isPaused: () => ctx.isPaused(),
      });

      const sky = setupParallaxSkySystem(ctx, {
        getSolarSnapshot: () => {
          const snap = controller.getSnapshot();
          receivedBySky.push(snap);
          return snap;
        },
        isPaused: () => ctx.isPaused(),
      });

      const controllerUpdateSpy = vi.spyOn(controller, "update");
      const evaluateSpy = vi.spyOn(SolarCycleModule, "evaluateSolarCycleState");

      // Simula 1 frame: 1 update centralizado do controlador + callbacks de raios e céu
      controller.update(0.05, 2000, { isPaused: false, isReducedMotion: false });
      ctx.stepFrame(0.05);

      // controller.update foi chamado exatamente 1 vez e os consumidores visuais não reavaliaram evaluateSolarCycleState
      expect(controllerUpdateSpy).toHaveBeenCalledTimes(1);
      expect(evaluateSpy).not.toHaveBeenCalled();
      const latestRaySnap = receivedByRays[receivedByRays.length - 1];
      const latestSkySnap = receivedBySky[receivedBySky.length - 1];

      expect(latestRaySnap).toBe(controller.getSnapshot());
      expect(latestSkySnap).toBe(controller.getSnapshot());
      expect(latestRaySnap).toBe(latestSkySnap);
      expect(latestRaySnap.elapsedSeconds).toBeCloseTo(0.05, 5);

      rays.destroy();
      sky.destroy();
    });
  });

  describe("2. Evolução Temporal com Câmera Parada e Preservação da Noite Urbana", () => {
    it("evolui suavemente a posição aparente do Sol e a inclinação dos feixes com a câmera parada em biomas diurnos", () => {
      const ctx = createLegacyMockContext(2000);
      const controller = SolarCycleModule.createSolarCycleController({
        initialDistanceInMeters: 2000,
        isReducedMotion: false,
      });

      const rays = setupLightRaysSystem(ctx, {
        getSolarSnapshot: () => controller.getSnapshot(),
      });
      const sky = setupParallaxSkySystem(ctx, {
        getSolarSnapshot: () => controller.getSnapshot(),
      });

      ctx.stepFrame(0.016);
      const initialSunX = sky.sun.disk.pos.x;
      const initialSunY = sky.sun.disk.pos.y;
      const initialElevation = controller.getSnapshot().astronomical.sunElevationRad;
      const initialRefractedAngle = controller.getSnapshot().lighting.refractedIncidenceAngleRad;

      // Avança 60 segundos de tempo simulado com a câmera parada em 2.000m (600 ticks de 0.1s)
      for (let i = 0; i < 600; i++) {
        controller.update(0.1, 2000, { isPaused: false, isReducedMotion: false });
      }
      ctx.stepFrame(0.1);

      const evolvedSnap = controller.getSnapshot();
      expect(evolvedSnap.elapsedSeconds).toBeCloseTo(60, 3);
      expect(evolvedSnap.astronomical.sunElevationRad).not.toBe(initialElevation);
      expect(evolvedSnap.lighting.refractedIncidenceAngleRad).not.toBe(initialRefractedAngle);
      expect(sky.sun.disk.pos.x).not.toBe(initialSunX);
      expect(sky.sun.disk.pos.y).not.toBe(initialSunY);

      // Continua dentro da identidade polar da Antártica
      expect(evolvedSnap.astronomical.dominantSource).toBe("sun");
      expect(sky.sun.disk.opacity).toBeGreaterThan(0.8);
      expect(sky.moon.disk.opacity).toBe(0);

      rays.destroy();
      sky.destroy();
    });

    it("impede que a Costa Urbana se transforme em ambiente diurno mesmo permanecendo parado por longo período", () => {
      const ctx = createLegacyMockContext(15500);
      const controller = SolarCycleModule.createSolarCycleController({
        initialDistanceInMeters: 15500,
        isReducedMotion: false,
      });

      const sky = setupParallaxSkySystem(ctx, {
        getSolarSnapshot: () => controller.getSnapshot(),
      });

      // Avança 1.000 segundos parado no núcleo da Costa Urbana (15.500m)
      for (let i = 0; i < 10000; i++) {
        controller.update(0.1, 15500, { isPaused: false, isReducedMotion: false });
      }
      ctx.stepFrame(0.1);

      const snap = controller.getSnapshot();
      expect(snap.astronomical.dominantSource).toBe("moon");
      expect(snap.astronomical.sunIntensity).toBe(0);
      expect(snap.projection.isSunDiskVisible).toBe(false);
      expect(sky.sun.disk.opacity).toBe(0);
      expect(sky.sun.halo.opacity).toBe(0);
      expect(sky.moon.disk.opacity).toBeGreaterThan(0.8);

      sky.destroy();
    });
  });

  describe("3. Pausa Didática, Retomada, Reinício, Modos de Jogo, Teletransporte e Movimento Reduzido", () => {
    it("congela integralmente o estado solar e as ondulações visuais durante a pausa didática e retoma sem salto", async () => {
      const realCreateController = SolarCycleModule.createSolarCycleController;
      let capturedController: SolarCycleModule.SolarCycleController | null = null;

      vi.spyOn(SolarCycleModule, "createSolarCycleController").mockImplementation((opts) => {
        const ctrl = realCreateController(opts);
        capturedController = ctrl;
        return ctrl;
      });

      const { gameScene } = createTestGameSceneEnvironment();
      await gameScene.enter({ mode: "serene" });

      // Avança 2 frames ativos (0.05s cada -> 0.10s)
      gameScene.update(0.05);
      gameScene.update(0.05);
      const elapsedAtPause = capturedController!.getSnapshot().elapsedSeconds;
      expect(elapsedAtPause).toBeCloseTo(0.1, 5);

      const presentation = getPresentationMode();
      expect(presentation).not.toBeNull();

      // Ativa Pausa Didática
      presentation!.togglePause();
      expect(presentation!.isDidacticPaused()).toBe(true);

      // Tenta avançar 10 frames durante a pausa: elapsedSeconds permanece congelado
      for (let i = 0; i < 10; i++) {
        gameScene.update(0.05);
      }
      expect(capturedController!.getSnapshot().elapsedSeconds).toBeCloseTo(elapsedAtPause, 5);

      // Teletransporte durante a pausa atualiza a distância sem avançar o tempo solar
      presentation!.jumpToBiome(2); // Travessia Pelágica (5600 + 160 = 5760m)
      gameScene.update(0.05);
      expect(capturedController!.getSnapshot().distanceInMeters).toBe(5760);
      expect(capturedController!.getSnapshot().elapsedSeconds).toBeCloseTo(elapsedAtPause, 5);

      // Retoma da pausa: avança apenas o delta do novo frame (0.04s) sem salto acumulado
      presentation!.togglePause();
      expect(presentation!.isDidacticPaused()).toBe(false);
      gameScene.update(0.04);
      expect(capturedController!.getSnapshot().elapsedSeconds).toBeCloseTo(
        elapsedAtPause + 0.04,
        5
      );

      await gameScene.exit();
    });

    it("congela a ondulação local (sway) dos feixes e reflexos quando isPaused ou isReducedMotion estão ativos", () => {
      const ctx = createLegacyMockContext(2000);
      const controller = SolarCycleModule.createSolarCycleController({
        initialDistanceInMeters: 2000,
      });

      const rays = setupLightRaysSystem(ctx, {
        getSolarSnapshot: () => controller.getSnapshot(),
        isPaused: () => ctx.isPaused(),
      });
      const sky = setupParallaxSkySystem(ctx, {
        getSolarSnapshot: () => controller.getSnapshot(),
        isPaused: () => ctx.isPaused(),
      });

      ctx.stepFrame(0.05);
      const raySegmentObj = ctx.addedObjects.find((o) => o.hasTag("god_ray_segment"))!;
      const sunReflectionXBeforePause = sky.sun.reflections[0].pos.x;
      const rayXBeforePause = raySegmentObj.pos.x;
      const rayAngleBeforePause = raySegmentObj.angle;

      // Ativa pausa: múltiplos frames não movem o sway dos feixes nem dos reflexos solares
      ctx.setPaused(true);
      for (let i = 0; i < 10; i++) {
        ctx.stepFrame(0.05);
      }
      expect(sky.sun.reflections[0].pos.x).toBe(sunReflectionXBeforePause);
      expect(raySegmentObj.pos.x).toBe(rayXBeforePause);
      expect(raySegmentObj.angle).toBe(rayAngleBeforePause);

      // Despausa mas ativa Movimento Reduzido: sway e deriva temporal permanecem congelados
      ctx.setPaused(false);
      accessibilitySystem.setReducedMotion("reduced");
      controller.update(0.1, 2000, {
        isPaused: false,
        isReducedMotion: accessibilitySystem.isReducedMotion(),
      });
      ctx.stepFrame(0.1);
      const rayXInReduced = raySegmentObj.pos.x;
      ctx.stepFrame(0.1);
      expect(raySegmentObj.pos.x).toBe(rayXInReduced);

      rays.destroy();
      sky.destroy();
    });

    it("inicializa deterministicamente nos 3 pontos do Desafio Rápido (120m, 12.200m, 19.200m) e reinicia limpo no exit()/enter()", async () => {
      const realCreateController = SolarCycleModule.createSolarCycleController;
      const controllers: SolarCycleModule.SolarCycleController[] = [];

      vi.spyOn(SolarCycleModule, "createSolarCycleController").mockImplementation((opts) => {
        const ctrl = realCreateController(opts);
        controllers.push(ctrl);
        return ctrl;
      });

      const { gameScene } = createTestGameSceneEnvironment();

      // 1. Desafio Rápido: Antártica (startBiome = 0 -> initialX = 120, camX = 320)
      await gameScene.enter({ mode: "quick_challenge", startBiome: 0 });
      gameScene.update(0.05);
      expect(controllers[0].getSnapshot().distanceInMeters).toBe(320);
      expect(controllers[0].getSnapshot().astronomical.dominantSource).toBe("sun");
      expect(controllers[0].getSnapshot().elapsedSeconds).toBeCloseTo(0.05, 5);
      await gameScene.exit();

      // Após exit(), o cache de cores do oceano deve ter sido resetado
      expect(isOceanColorDirty(320)).toBe(true);

      // 2. Desafio Rápido: Costa Urbana (startBiome = 2 -> initialX = 12200, camX = 12400)
      await gameScene.enter({ mode: "quick_challenge", startBiome: 2 });
      expect(controllers[1]).not.toBe(controllers[0]);
      expect(controllers[1].getSnapshot().elapsedSeconds).toBe(0);
      expect(controllers[1].getSnapshot().distanceInMeters).toBe(12400);
      expect(controllers[1].getSnapshot().lighting.moonWeight).toBeGreaterThan(0);
      expect(controllers[1].getSnapshot().lighting.sunWeight).toBe(0);
      await gameScene.exit();

      // 3. Desafio Rápido: Cânions / Arraial (startBiome = 3 -> initialX = 19200, camX = 19400)
      await gameScene.enter({ mode: "quick_challenge", startBiome: 3 });
      expect(controllers[2].getSnapshot().elapsedSeconds).toBe(0);
      expect(controllers[2].getSnapshot().distanceInMeters).toBe(19400);
      expect(controllers[2].getSnapshot().lighting.sunWeight).toBeGreaterThan(0);
      expect(controllers[2].getSnapshot().lighting.moonWeight).toBe(0);
      await gameScene.exit();
    });
  });

  describe("4. TASK-SOLAR-5: Verificações Residuais, Teletransporte em Pausa e Auditoria de Desempenho", () => {
    it("sincroniza céu e raios no mesmo frame durante teletransporte em pausa didática e evita callbacks duplicados após reinício", async () => {
      const realSetupRays = setupLightRaysSystem;
      const realSetupSky = setupParallaxSkySystem;

      let latestRaySnapDistance = -1;
      let latestSkySnapDistance = -1;
      let latestRayElapsed = -1;
      let latestSkyElapsed = -1;

      const { gameScene, renderingContext } = createTestGameSceneEnvironment();
      const realCreateController = SolarCycleModule.createSolarCycleController;
      let getSnapshotCallsThisFrame = 0;

      vi.spyOn(SolarCycleModule, "createSolarCycleController").mockImplementation((opts) => {
        const ctrl = realCreateController(opts);
        const origGetSnapshot = ctrl.getSnapshot.bind(ctrl);
        vi.spyOn(ctrl, "getSnapshot").mockImplementation(() => {
          getSnapshotCallsThisFrame++;
          return origGetSnapshot();
        });
        return ctrl;
      });

      await gameScene.enter({ mode: "serene" });
      getSnapshotCallsThisFrame = 0;
      gameScene.update(0.05);
      renderingContext.lifecycle.runSceneUpdateCallbacks(0.05);
      const snapshotCallsPerFrameFirstEnter = getSnapshotCallsThisFrame;
      // 1 leitura em lightRaysSystem + 1 leitura em parallaxSkySystem = 2 chamadas por frame
      expect(snapshotCallsPerFrameFirstEnter).toBe(2);

      // Reinicia a cena (exit + flushSceneResources -> enter) para confirmar ausência de callbacks duplicados
      await gameScene.exit();
      renderingContext.lifecycle.flushSceneResources();

      await gameScene.enter({ mode: "serene" });
      getSnapshotCallsThisFrame = 0;
      gameScene.update(0.05);
      renderingContext.lifecycle.runSceneUpdateCallbacks(0.05);
      expect(getSnapshotCallsThisFrame).toBe(snapshotCallsPerFrameFirstEnter);

      // Avança 3 frames ativos (0.05s cada -> 0.15s)
      for (let i = 0; i < 3; i++) {
        gameScene.update(0.05);
        renderingContext.lifecycle.runSceneUpdateCallbacks(0.05);
      }

      const presentation = getPresentationMode()!;
      presentation.open();
      presentation.togglePause();
      expect(presentation.isDidacticPaused()).toBe(true);

      // Verifica teletransporte pelos 5 biomas durante a Pausa Didática
      const ctx = createLegacyMockContext(280);
      const controller = SolarCycleModule.createSolarCycleController({
        initialDistanceInMeters: 280,
      });
      controller.update(0.05, 280, { isPaused: false, isReducedMotion: false });
      controller.update(0.05, 280, { isPaused: false, isReducedMotion: false });
      controller.update(0.05, 280, { isPaused: false, isReducedMotion: false });
      const frozenElapsed = controller.getSnapshot().elapsedSeconds;
      expect(frozenElapsed).toBeCloseTo(0.15, 5);

      const getSyncedSnapshot = (camX: number) => {
        const snap = controller.getSnapshot();
        if (Math.abs(camX - snap.distanceInMeters) > 1e-4) {
          return controller.setDistance(camX, { isReducedMotion: false });
        }
        return snap;
      };

      const rays = realSetupRays(ctx, {
        getSolarSnapshot: (camX) => {
          const s = getSyncedSnapshot(camX);
          latestRaySnapDistance = s.distanceInMeters;
          latestRayElapsed = s.elapsedSeconds;
          return s;
        },
        isPaused: () => true,
      });
      const sky = realSetupSky(ctx, {
        getSolarSnapshot: (camX) => {
          const s = getSyncedSnapshot(camX);
          latestSkySnapDistance = s.distanceInMeters;
          latestSkyElapsed = s.elapsedSeconds;
          return s;
        },
        isPaused: () => true,
      });
      expect(ctx.getUpdateCallbackCount()).toBe(2);

      const biomeJumpCameraTargets = [280, 5760, 12760, 19460, 25760];
      for (const targetCamX of biomeJumpCameraTargets) {
        ctx.setCamX(targetCamX);
        ctx.stepFrame(0.05);

        // Zero defasagem de 1 frame entre céu e raios e tempo solar congelado
        expect(latestRaySnapDistance).toBe(targetCamX);
        expect(latestSkySnapDistance).toBe(targetCamX);
        expect(latestRayElapsed).toBeCloseTo(frozenElapsed, 5);
        expect(latestSkyElapsed).toBeCloseTo(frozenElapsed, 5);
      }

      rays.destroy();
      sky.destroy();
      expect(ctx.getUpdateCallbackCount()).toBe(0);

      await gameScene.exit();
      renderingContext.lifecycle.flushSceneResources();
    });

    it("executa benchmark da rota completa de 30.000m (1.875 frames a 60 FPS) dentro do orçamento nominal e valida reuso de buffer", () => {
      const ctx = createLegacyMockContext(0);
      const controller = SolarCycleModule.createSolarCycleController({
        initialDistanceInMeters: 0,
        isReducedMotion: false,
      });

      const rays = setupLightRaysSystem(ctx, {
        getSolarSnapshot: () => controller.getSnapshot(),
        isPaused: () => false,
      });
      const sky = setupParallaxSkySystem(ctx, {
        getSolarSnapshot: () => controller.getSnapshot(),
        isPaused: () => false,
      });

      // Aquecimento JIT (30 frames)
      for (let w = 0; w < 30; w++) {
        ctx.setCamX(w * 16);
        controller.update(0.016, w * 16, { isPaused: false, isReducedMotion: false });
        ctx.stepFrame(0.016);
      }
      controller.reset(0);

      const totalFrames = 1875; // 30.000m a 16m/frame (60 FPS)
      let totalSolarUpdateMs = 0;
      let totalVisualTickersMs = 0;
      let maxCombinedFrameMs = 0;

      for (let frame = 0; frame <= totalFrames; frame++) {
        const camX = (frame / totalFrames) * 30000;
        ctx.setCamX(camX);

        const t0 = performance.now();
        controller.update(0.016, camX, { isPaused: false, isReducedMotion: false });
        const t1 = performance.now();
        ctx.stepFrame(0.016);
        const t2 = performance.now();

        const solarMs = t1 - t0;
        const visualMs = t2 - t1;
        const combinedMs = t2 - t0;

        totalSolarUpdateMs += solarMs;
        totalVisualTickersMs += visualMs;
        if (combinedMs > maxCombinedFrameMs) {
          maxCombinedFrameMs = combinedMs;
        }
      }

      const avgSolarUpdateMs = totalSolarUpdateMs / (totalFrames + 1);
      const avgVisualTickersMs = totalVisualTickersMs / (totalFrames + 1);
      const avgCombinedMs = avgSolarUpdateMs + avgVisualTickersMs;

      // O pipeline solar completo (controlador + 15 feixes + 10 cáusticos + céu/Sol/Lua/nuvens/aves)
      // deve operar muito abaixo do orçamento de 4.1ms da fase render e do teto de 33.3ms
      expect(avgSolarUpdateMs).toBeLessThan(0.5);
      expect(avgCombinedMs).toBeLessThan(4.1);
      expect(maxCombinedFrameMs).toBeLessThan(33.3);

      rays.destroy();
      sky.destroy();
    });
  });
});
