import { GAME_CONFIG, centralizedDeltaTimeClamp } from "../config";
import {
  resolveInitializedRenderEngine,
  type IScene,
  type ISceneManager,
} from "../engine/contracts/INTERFACE_CONTRACTS";
import {
  resolveScreenRenderContainer,
  resolveWorldRenderContainer,
} from "../engine/adapters/RenderEngineAdapter";
import { createNativeTextNode } from "../engine/adapters/NativeRenderNodeFactory";
import { createGameSceneBackdrop } from "./gameSceneBackdrop";
import { createPlayer, type PlayerController } from "../entities/player";
import { createRescueBoat } from "../entities/boat";
import { setupCollisions } from "../systems/collisions";
import { createGameState, type GameOptions } from "../systems/state";
import { showRescueScreen } from "../ui/rescueScreen";
import { loadLevelLayout } from "../systems/levelLoader";
import { setupUpwellingSystem } from "../systems/upwellingSystem";
import { showVictoryScreen } from "../ui/victoryScreen";
import { createDebugDistanceUI } from "../ui/debugDistance";
import { showFactPopup } from "../ui/factPopup";
import { setupIceSurfaceSystem } from "../systems/iceSurface";
import { setupBackgroundFaunaSystem } from "../systems/backgroundFauna";
import { setupShipNoiseSystem } from "../systems/shipNoiseSystem";
import { setupCanyonSystem } from "../systems/canyonSystem";
import { setupOceanCurrentsSystem } from "../systems/oceanCurrentsSystem";
import { audioSystem } from "../systems/audioSystem";
import { setupBreachSystem } from "../systems/breachSystem";
import { setupLightRaysSystem } from "../systems/lightRaysSystem";
import { setupParallaxSkySystem } from "../systems/parallaxSkySystem";
import { createSolarCycleController, type SolarCycleSnapshot } from "../systems/solarCycleSystem";
import { resetOceanColorsCache } from "../systems/oceanEnvironment";
import { accessibilitySystem } from "../systems/accessibilitySystem";
import { setupBenthicFloorSystem } from "../systems/benthicFloorSystem";
import { setupOceanFloorSystem } from "../systems/oceanFloorSystem";
import { setupOilSpillSystem } from "../systems/oilSpillSystem";
import { setupDolphinDraftingSystem } from "../systems/dolphinDraftingSystem";
import { setupPenguinFlockSystem } from "../systems/penguinFlockSystem";
import { setupWeatherSystem } from "../systems/weatherSystem";
import { setupBioluminescenceSystem } from "../systems/bioluminescenceSystem";
import { setupBiomeVignetteSystem } from "../systems/biomeVignetteSystem";
import { setupCinematicCameraSystem } from "../systems/cinematicCameraSystem";
import { setupDynamicShadowSystem } from "../systems/dynamicShadowSystem";
import { createWaterSurfaceSystem } from "../systems/waterSurfaceSystem";
import { setupAuroraSystem } from "../systems/auroraSystem";
import { setupAbyssalFogSystem } from "../systems/abyssalFogSystem";
import { setupCoastalSurfSystem } from "../systems/coastalSurfSystem";
import { setupMarineSnowSystem } from "../systems/marineSnowSystem";
import { setupDepthDarknessSystem } from "../systems/depthDarknessSystem";
import { setupTouchControls, type TouchControlsState } from "../ui/touchControls";
import { initParticlePool } from "../systems/particlePool";
import { initBiomeLifecycleManager } from "../systems/biomeLifecycleManager";
import { initSpatialCullingManager } from "../systems/spatialCullingSystem";
import { recordMigrationStart, recordMigrationEnd } from "../systems/cumulativeStats";
import { initPresentationMode } from "../systems/presentationMode";
import { analytics } from "../services/analytics";
import { showChallengeEndScreen } from "../ui/challengeEndScreen";
import { setupSereneInsightsSystem } from "../systems/sereneMigrationInsights";
import { createCompanionWhale } from "../entities/companionWhale";
import { shouldSpawnCompanionWhale } from "../systems/companionTutorialSettings";
import { SystemRunner } from "../systems/systemRunner";
import { initSpatialGrid } from "../systems/spatialHashGrid";
import { FrameBudgetMonitor } from "../systems/frameBudgetMonitor";
import { FrameRateMonitor } from "../utils/frameRateMonitor";
import { initEntityFamilyTicker } from "../systems/entityFamilyTicker";
import { resolveCameraX } from "../systems/cameraSystem";
import {
  initInputStateManager,
  singleFrameInputStateUpdater,
  type InputStateManager,
} from "../systems/inputState";

export interface GameSceneUiObject {
  pos: { x: number; y: number };
  color?: unknown;
  text?: string;
  opacity?: number;
  destroy?(): void;
}

export interface GameSceneEngineContext {
  scene(id: string, action: (transitionData?: unknown) => void): unknown;
  setGravity(gravity: number): unknown;
  add(components?: unknown): unknown;
  rect(width: number, height: number, options?: unknown): unknown;
  pos(x: number, y: number): unknown;
  pos(position: { x: number; y: number }): unknown;
  color(...args: unknown[]): unknown;
  opacity(alpha: number): unknown;
  fixed(): unknown;
  z(zIndex: number): unknown;
  tween(
    from: number,
    to: number,
    duration: number,
    setter: (val: number) => void,
    ease?: unknown
  ): { then(callback: () => void): void };
  easings: {
    easeOutQuad?: unknown;
    easeInQuad?: unknown;
  };
  destroy(target: unknown): void;
  area(options?: unknown): unknown;
  onSceneLeave(callback: () => void): unknown;
  text(content: string, options?: unknown): unknown;
  onKeyPress(callback: () => void): unknown;
  onKeyPress(key: string, callback: () => void): unknown;
  onMousePress(callback: () => void): unknown;
  isMousePressed(): boolean;
  onUpdate(callback: (deltaTimeInSeconds?: number) => void): unknown;
  wait(duration: number, callback: () => void): unknown;
  camPos(
    cameraPositionOrCoordinateX?: number | { x: number; y: number },
    cameraCoordinateY?: number
  ): { x: number; y: number };
  lerp?(startValue: number, endValue: number, progressRatio: number): number;
  synchronizePlayerCameraTracking?(
    playerCoordinateX: number,
    playerCoordinateY?: number,
    smoothingFactor?: number
  ): { x: number; y: number };
  vec2(x: number, y: number): { x: number; y: number };
  width(): number;
  height(): number;
  rgb(r: number, g: number, b: number): unknown;
  go(scene: string, ...args: unknown[]): unknown;
  get(tag: string): unknown[];
  dt?(): number;
  debug?: { paused?: boolean };
}

type GameSceneSubsystemEngine = Parameters<typeof createPlayer>[0] &
  Parameters<typeof createRescueBoat>[0] &
  Parameters<typeof setupCollisions>[0] &
  Parameters<typeof setupUpwellingSystem>[0] &
  Parameters<typeof loadLevelLayout>[0] &
  Parameters<typeof showVictoryScreen>[0] &
  Parameters<typeof showRescueScreen>[0] &
  Parameters<typeof showChallengeEndScreen>[0] &
  Parameters<typeof createDebugDistanceUI>[0] &
  Parameters<typeof showFactPopup>[0] &
  Parameters<typeof setupIceSurfaceSystem>[0] &
  Parameters<typeof setupBackgroundFaunaSystem>[0] &
  Parameters<typeof setupShipNoiseSystem>[0] &
  Parameters<typeof setupCanyonSystem>[0] &
  Parameters<typeof setupOceanCurrentsSystem>[0] &
  Parameters<typeof setupLightRaysSystem>[0] &
  Parameters<typeof setupParallaxSkySystem>[0] &
  Parameters<typeof setupBenthicFloorSystem>[0] &
  Parameters<typeof setupOceanFloorSystem>[0] &
  Parameters<typeof setupOilSpillSystem>[0] &
  Parameters<typeof setupDolphinDraftingSystem>[0] &
  Parameters<typeof setupPenguinFlockSystem>[0] &
  Parameters<typeof setupWeatherSystem>[0] &
  Parameters<typeof setupBioluminescenceSystem>[0] &
  Parameters<typeof setupBiomeVignetteSystem>[0] &
  Parameters<typeof setupCinematicCameraSystem>[0] &
  Parameters<typeof setupDynamicShadowSystem>[0] &
  Parameters<typeof createWaterSurfaceSystem>[0] &
  Parameters<typeof setupAuroraSystem>[0] &
  Parameters<typeof setupAbyssalFogSystem>[0] &
  Parameters<typeof setupCoastalSurfSystem>[0] &
  Parameters<typeof setupMarineSnowSystem>[0] &
  Parameters<typeof setupDepthDarknessSystem>[0] &
  Parameters<typeof setupTouchControls>[0] &
  Parameters<typeof initParticlePool>[0] &
  Parameters<typeof initPresentationMode>[0] &
  Parameters<typeof setupSereneInsightsSystem>[0] &
  Parameters<typeof createCompanionWhale>[0] &
  GameSceneEngineContext;

export function registerGameScene(
  engineContext: GameSceneEngineContext,
  sceneManager?: ISceneManager
): void {
  if (sceneManager) {
    sceneManager.registerScene(createGameScene(engineContext, sceneManager));
    return;
  }

  const legacyScene = createGameScene(engineContext);
  if (typeof engineContext.scene === "function") {
    engineContext.scene("game", (transitionData?: unknown) => {
      legacyScene.enter(transitionData);
    });
  }
}

/**
 * Inicializa a entidade do jogador na cena vinculando o contexto de renderização adaptado,
 * as configurações de controle tátil e o gerenciador de estado de input unificado.
 */
function initializePlayerEntityContext(
  renderingContext: GameSceneSubsystemEngine,
  initialPositionCoordinateX: number,
  isSereneModeActive: boolean,
  touchControlsState: TouchControlsState,
  inputStateManager: InputStateManager
): PlayerController {
  const gameScenePlayerInstance: PlayerController = createPlayer({
    engineContext: renderingContext as unknown as Parameters<typeof createPlayer>[0] extends infer T
      ? Extract<T, { vec2: unknown }>
      : never,
    initialPositionCoordinateX,
    isSereneModeActive,
    touchControlsState,
    inputStateManager,
    disableImplicitOnUpdate: true,
  });

  return gameScenePlayerInstance;
}

/**
 * Sincroniza o rastreamento horizontal da câmera da cena com a baleia, mantendo Y fixo
 * no centro vertical da viewport para preservar y = 0 no topo da tela.
 */
export function synchronizeGameSceneCameraTracking(
  renderingContext: GameSceneSubsystemEngine | GameSceneEngineContext,
  playerController: Pick<
    PlayerController,
    "gameObj" | "isFacingRight" | "getTargetCameraHorizontalOffset"
  >
): { x: number; y: number } {
  const currentCameraPosition =
    typeof renderingContext.camPos === "function" ? renderingContext.camPos() : { x: 0, y: 0 };
  const cameraBaseCoordinateY =
    typeof renderingContext.height === "function"
      ? renderingContext.height() / 2
      : currentCameraPosition.y;

  const playerEntity = playerController.gameObj;
  if (!playerEntity || !playerEntity.pos) {
    return currentCameraPosition;
  }

  const isFacingRight =
    typeof playerController.isFacingRight === "function" ? playerController.isFacingRight() : true;
  const cameraHorizontalOffset =
    typeof playerController.getTargetCameraHorizontalOffset === "function"
      ? playerController.getTargetCameraHorizontalOffset()
      : isFacingRight
        ? 200
        : -200;
  const targetCameraPositionCoordinateX = Math.max(
    320,
    playerEntity.pos.x + cameraHorizontalOffset
  );

  if (typeof renderingContext.synchronizePlayerCameraTracking === "function") {
    return renderingContext.synchronizePlayerCameraTracking(
      targetCameraPositionCoordinateX,
      cameraBaseCoordinateY,
      0.05
    );
  }

  const targetInterpolatedCoordinateX =
    typeof renderingContext.lerp === "function"
      ? renderingContext.lerp(currentCameraPosition.x, targetCameraPositionCoordinateX, 0.05)
      : currentCameraPosition.x +
        (targetCameraPositionCoordinateX - currentCameraPosition.x) * 0.05;

  if (typeof renderingContext.camPos === "function") {
    return renderingContext.camPos(targetInterpolatedCoordinateX, cameraBaseCoordinateY);
  }

  return { x: targetInterpolatedCoordinateX, y: cameraBaseCoordinateY };
}

export function createGameScene(
  engineContext: GameSceneEngineContext,
  sceneManager?: ISceneManager
): IScene {
  const k = engineContext as unknown as GameSceneSubsystemEngine;
  let activeSceneCleanupCallbacks: Array<() => void> = [];
  let updateGameLoopHandler: ((deltaTimeInSeconds: number) => void) | null = null;
  let restoreOriginalSceneLeaveRegistration: (() => void) | null = null;

  return {
    name: "game",
    enter: (transitionData?: unknown) => {
      activeSceneCleanupCallbacks = [];
      const options: GameOptions = (transitionData as GameOptions | undefined) ?? {
        mode: "standard",
      };
      let isGameFinished = false;
      k.setGravity(GAME_CONFIG.GRAVITY);

      const navigateToMenu = (): void => {
        if (sceneManager) {
          void sceneManager.loadScene("menu");
        } else if (typeof k.go === "function") {
          k.go("menu");
        }
      };

      const navigateToGame = (restartOptions?: GameOptions): void => {
        if (sceneManager) {
          void sceneManager.loadScene("game", restartOptions);
        } else if (typeof k.go === "function") {
          k.go("game", restartOptions);
        }
      };

      const registerSceneLeaveHook = (cleanupCallback: () => void): void => {
        activeSceneCleanupCallbacks.push(cleanupCallback);
      };

      // Durante a cena de jogo, onSceneLeave registra apenas no cleanup desta cena (executado no exit()).
      // Não encaminhar ao contexto original: o ciclo de vida do RenderingContext executaria o mesmo
      // callback uma segunda vez ao sair. O registro original é restaurado no exit() para não
      // contaminar as cenas seguintes.
      const originalOnSceneLeave = k.onSceneLeave;
      k.onSceneLeave = ((cleanupCallback: () => void) => {
        registerSceneLeaveHook(cleanupCallback);
        return {
          cancel: () => {
            const registeredIndex = activeSceneCleanupCallbacks.indexOf(cleanupCallback);
            if (registeredIndex !== -1) {
              activeSceneCleanupCallbacks.splice(registeredIndex, 1);
            }
          },
        };
      }) as unknown as typeof k.onSceneLeave;
      restoreOriginalSceneLeaveRegistration = () => {
        k.onSceneLeave = originalOnSceneLeave;
      };

      // Posição inicial no mapa com base no modo selecionado
      let initialX = 120;
      if (options.mode === "quick_challenge") {
        if (options.startBiome === 2)
          initialX = 12200; // Costa Urbana
        else if (options.startBiome === 3)
          initialX = 19200; // Arraial do Cabo
        else initialX = 120; // Antártica
      }

      const resolvedNativeRenderEngine = resolveInitializedRenderEngine(k);
      const gameSceneWorldContainer = resolvedNativeRenderEngine
        ? resolveWorldRenderContainer(resolvedNativeRenderEngine)
        : null;
      const gameSceneScreenContainer = resolvedNativeRenderEngine
        ? resolveScreenRenderContainer(resolvedNativeRenderEngine)
        : null;
      const initialViewportDimensions = resolvedNativeRenderEngine
        ? resolvedNativeRenderEngine.getDimensions()
        : { width: k.width(), height: k.height() };

      const sceneBackdrop = createGameSceneBackdrop({
        engineContext: k,
        renderEngine: resolvedNativeRenderEngine,
        worldContainer: gameSceneWorldContainer,
        screenContainer: gameSceneScreenContainer,
        viewportDimensions: initialViewportDimensions,
        registerCleanup: registerSceneLeaveHook,
      });

      // Tag da superfície posicionada no nível do mar (80px) - Sistema Ondulado Orgânico (Fase 29.1)
      const waterSurface = createWaterSurfaceSystem(k);
      k.onSceneLeave(() => {
        waterSurface.destroy();
      });

      // 1. Instancia Controles Touch, InputState Unificado, Estado, Jogador e UI de Debug
      const inputStateManager = initInputStateManager();
      const touchControls = setupTouchControls(k);
      inputStateManager.setTouchControlsSource(touchControls.state);
      k.onSceneLeave(() => {
        touchControls.destroy();
        inputStateManager.destroy();
      });
      const gameState = createGameState(options);
      const gameScenePlayerInstance = initializePlayerEntityContext(
        k,
        initialX,
        options.mode === "serene",
        touchControls.state,
        inputStateManager
      );
      const playerController = gameScenePlayerInstance;
      if (typeof k.camPos === "function") {
        const initialCameraOffset =
          typeof playerController.getTargetCameraHorizontalOffset === "function"
            ? playerController.getTargetCameraHorizontalOffset()
            : 200;
        const initialCameraCoordinateY =
          typeof k.height === "function" ? k.height() / 2 : k.camPos().y;
        k.camPos(initialX + initialCameraOffset, initialCameraCoordinateY);
      }
      const debugDistanceUI = createDebugDistanceUI(k, playerController);
      k.onSceneLeave(() => {
        debugDistanceUI.destroy();
      });

      // Na Migração Serena, o HUD exibido é o Debug HUD com telemetria completa, ativo por padrão.
      // Na Migração Difícil, a tela começa sem HUD, podendo ser ativado pelo jogador a qualquer momento com F8.
      if (options.mode === "serene") {
        debugDistanceUI.setVisible(true);
      }

      // HUD adicional de modo no topo direito
      let timerUI: GameSceneUiObject | null = null;
      let modeBadgeUI: GameSceneUiObject | null = null;
      if (options.mode === "quick_challenge") {
        timerUI =
          resolvedNativeRenderEngine && gameSceneScreenContainer
            ? createNativeTextNode(k, resolvedNativeRenderEngine, gameSceneScreenContainer, {
                identifier: "game_scene_mode_timer",
                content: "⏱️ 60s",
                fontSize: 16.5,
                fontFamily: "Outfit",
                color: [255, 220, 80],
                positionX: initialViewportDimensions.width - 110,
                positionY: 18,
                zIndex: 150,
              })
            : (k.add([
                k.text("⏱️ 60s", { size: 16.5, font: "Outfit" }),
                k.pos(k.width() - 110, 18),
                k.color(255, 220, 80),
                k.fixed(),
                k.z(150),
              ]) as GameSceneUiObject);
      } else if (options.mode === "serene") {
        modeBadgeUI =
          resolvedNativeRenderEngine && gameSceneScreenContainer
            ? createNativeTextNode(k, resolvedNativeRenderEngine, gameSceneScreenContainer, {
                identifier: "game_scene_mode_serene",
                content: "🌸 Migração Serena (∞)",
                fontSize: 14.5,
                fontFamily: "Outfit",
                color: [140, 255, 200],
                positionX: initialViewportDimensions.width - 190,
                positionY: 18,
                zIndex: 150,
              })
            : (k.add([
                k.text("🌸 Migração Serena (∞)", { size: 14.5, font: "Outfit" }),
                k.pos(k.width() - 190, 18),
                k.color(140, 255, 200),
                k.fixed(),
                k.z(150),
              ]) as GameSceneUiObject);
      } else if (options.mode === "weekly") {
        const weeklyLabel = `📅 Desafio Semanal (#${options.seed || "Semanal"})`;
        modeBadgeUI =
          resolvedNativeRenderEngine && gameSceneScreenContainer
            ? createNativeTextNode(k, resolvedNativeRenderEngine, gameSceneScreenContainer, {
                identifier: "game_scene_mode_weekly",
                content: weeklyLabel,
                fontSize: 14.5,
                fontFamily: "Outfit",
                color: [255, 220, 80],
                positionX: initialViewportDimensions.width - 260,
                positionY: 18,
                zIndex: 150,
              })
            : (k.add([
                k.text(weeklyLabel, {
                  size: 14.5,
                  font: "Outfit",
                }),
                k.pos(k.width() - 260, 18),
                k.color(255, 220, 80),
                k.fixed(),
                k.z(150),
              ]) as GameSceneUiObject);
      }
      registerSceneLeaveHook(() => {
        timerUI?.destroy?.();
        modeBadgeUI?.destroy?.();
      });

      // 1.5. Registra Início da Jornada no Dashboard Coletivo (Fase 16) e Analytics (Fase 27)
      recordMigrationStart();
      analytics.trackGameStarted(options.mode, audioSystem.getSoundtrackMode());
      let isStatsRecorded = false;
      const recordEndOnce = (completed: boolean) => {
        if (isStatsRecorded) return;
        isStatsRecorded = true;
        recordMigrationEnd(
          gameState.getDistance(),
          gameState.getKrillCount(),
          gameState.getTrashCount(),
          gameState.getElapsedTime(),
          completed
        );
        if (completed) {
          analytics.trackMigrationCompleted({
            score: gameState.getScore(),
            distance: gameState.getDistance(),
            timeSeconds: gameState.getElapsedTime(),
            biomesPassed: 5,
          });
        } else {
          analytics.trackMigrationAbandoned({
            distance: gameState.getDistance(),
            cause: "oxygen",
            biome: gameState.getCurrentBiome(),
          });
        }
      };

      // 2.5. Inicializa Núcleo de Otimização & Performance (Fase 15 & 39) e Apresentação (Fase 16)
      const particlePool = initParticlePool(k);
      const biomeManager = initBiomeLifecycleManager(k);
      const spatialCulling = initSpatialCullingManager(k, 600);
      const presentationMode = initPresentationMode(k, playerController);
      const spatialGrid = initSpatialGrid<unknown>({ cellSize: 200 });
      const entityFamilyTicker = initEntityFamilyTicker(k, 700);
      k.onSceneLeave(() => {
        spatialGrid.clear();
        entityFamilyTicker.clear();
        presentationMode.destroy();
        if (k.debug && k.debug.paused) {
          k.debug.paused = false;
        }
        if (typeof particlePool.destroy === "function") {
          particlePool.destroy();
        }
      });

      // Trava escala da câmera permanentemente em 1.0 (Zero Dynamic Zoom)
      if (typeof k.camScale === "function") {
        if (typeof k.vec2 === "function") {
          k.camScale(k.vec2(1.0, 1.0));
        } else {
          (k.camScale as (s: unknown) => void)(1.0);
        }
      }

      // 2. Instancia obstáculos, krill, redes e bolsões de ar procedurais (com semente determinística caso informada)
      const obstacleData = loadLevelLayout(k, true, options.seed);

      // Orquestrador Central de Fases & Profiling (Fase 58 & 59)
      const systemRunner = new SystemRunner();

      // 3. Inicializa os Sistemas dos 5 Biomas e Correntezas Oceânicas Procedurais
      setupIceSurfaceSystem(k, playerController, systemRunner);
      setupBackgroundFaunaSystem(k);
      const shipNoiseSystem = setupShipNoiseSystem(k, playerController);
      k.onSceneLeave(() => {
        shipNoiseSystem.destroy();
      });
      setupOceanCurrentsSystem(k, playerController, obstacleData?.currentZones);
      setupCanyonSystem(k);
      setupOceanFloorSystem(k);
      resetOceanColorsCache();

      // Controlador solar por instância de cena: atualizado 1x por frame no SystemRunner (TASK-SOLAR-4)
      const solarCycleController = createSolarCycleController({
        initialDistanceInMeters: resolveCameraX(k),
        isReducedMotion: accessibilitySystem.isReducedMotion(),
      });
      const isSceneDidacticPaused = (): boolean => presentationMode.isDidacticPaused();
      const getSceneSolarSnapshot = (cameraXPosition: number): Readonly<SolarCycleSnapshot> => {
        const currentSnapshot = solarCycleController.getSnapshot();
        const isReducedMotion = accessibilitySystem.isReducedMotion();
        // Se ocorrer teletransporte síncrono fora do SystemRunner (ex.: teclas 1-5 em pausa), sincroniza a distância sem avançar o tempo
        if (
          Number.isFinite(cameraXPosition) &&
          Math.abs(cameraXPosition - currentSnapshot.distanceInMeters) > 1e-4
        ) {
          return solarCycleController.setDistance(cameraXPosition, { isReducedMotion });
        }
        return currentSnapshot;
      };

      const lightRaysSystem = setupLightRaysSystem(k, {
        getSolarSnapshot: getSceneSolarSnapshot,
        isPaused: isSceneDidacticPaused,
      });
      const parallaxSkySystem = setupParallaxSkySystem(k, {
        getSolarSnapshot: getSceneSolarSnapshot,
        isPaused: isSceneDidacticPaused,
      });
      k.onSceneLeave(() => {
        if (typeof lightRaysSystem?.destroy === "function") {
          lightRaysSystem.destroy();
        }
        if (typeof parallaxSkySystem?.destroy === "function") {
          parallaxSkySystem.destroy();
        }
        solarCycleController.reset(0);
        resetOceanColorsCache();
      });
      setupBenthicFloorSystem(k);
      setupOilSpillSystem(k, playerController);
      setupDolphinDraftingSystem(k, playerController);
      setupPenguinFlockSystem(k);
      setupWeatherSystem(k, playerController);

      // Fase 20: Imersão Visual Avançada
      const dynamicShadowSystem = setupDynamicShadowSystem(k, playerController);
      const bioluminescenceSystem = setupBioluminescenceSystem(k, playerController);
      // Vinhetas de localização e marcos geográficos exclusivas da Migração Serena
      const biomeVignetteSystem =
        options.mode === "serene" ? setupBiomeVignetteSystem(k, playerController) : null;
      const sereneInsights = setupSereneInsightsSystem(k, options.mode === "serene");
      k.onSceneLeave(() => {
        if (typeof dynamicShadowSystem?.destroy === "function") {
          dynamicShadowSystem.destroy();
        }
        if (typeof bioluminescenceSystem?.destroy === "function") {
          bioluminescenceSystem.destroy();
        }
        if (typeof biomeVignetteSystem?.destroy === "function") {
          biomeVignetteSystem.destroy();
        }
        if (typeof sereneInsights?.destroy === "function") {
          sereneInsights.destroy();
        }
      });

      // Fase 56 & 60: Baleia-Guia / Co-Migrante - Tutorial Mimético e Co-Migração Serena
      const isCoMigrationMode = options.mode === "serene";
      if ((initialX < 3200 || isCoMigrationMode) && shouldSpawnCompanionWhale(options.mode)) {
        const companionWhale = createCompanionWhale(k, playerController, {
          spatialGrid,
          mode: options.mode,
          isCoMigration: isCoMigrationMode,
          autonomyMode: isCoMigrationMode ? "autonomous" : "guided",
          infiniteOxygen: true,
        });
        k.onSceneLeave(() => {
          companionWhale.destroy();
        });
      }

      setupCinematicCameraSystem(k, playerController);

      // Fase 29: Superfície, Céu & Atmosfera
      const auroraSystem = setupAuroraSystem(k);
      const abyssalFogSystem = setupAbyssalFogSystem(k);
      const coastalSurfSystem = setupCoastalSurfSystem(k);

      // Fase 30: Fundo Submarino, Iluminação & Identidade dos Obstáculos
      const cleanupMarineSnowSystem = setupMarineSnowSystem(k);
      const depthDarknessSystem = setupDepthDarknessSystem(k, playerController);
      k.onSceneLeave(() => {
        if (typeof auroraSystem?.destroy === "function") {
          auroraSystem.destroy();
        }
        if (typeof abyssalFogSystem?.destroy === "function") {
          abyssalFogSystem.destroy();
        }
        if (typeof coastalSurfSystem?.destroy === "function") {
          coastalSurfSystem.destroy();
        }
        if (typeof cleanupMarineSnowSystem === "function") {
          cleanupMarineSnowSystem();
        }
        if (typeof depthDarknessSystem?.destroy === "function") {
          depthDarknessSystem.destroy();
        }
      });

      // 4. Inicializa áudio da migração
      audioSystem.startMigrationAudio(initialX);

      // 5. Ativa ressurgência e o clímax do Salto Majestoso (Breach)
      setupUpwellingSystem(k, playerController);

      setupBreachSystem({
        k: k as unknown as Parameters<typeof setupBreachSystem>[0]["k"],
        playerController,
        gameState,
        showPrompt: options.mode === "serene",
        onBreachComplete: () => {
          if (!isGameFinished) {
            isGameFinished = true;
            recordEndOnce(true);
            presentationMode.destroy();
            sereneInsights?.destroy();
            playerController.freeze();
            audioSystem.pauseAmbient();
            showVictoryScreen(k, gameState, () => {
              audioSystem.stopMigrationAudio();
              navigateToMenu();
            });
          }
        },
      });

      let isRescueSequenceStarted = false;
      let cachedEntityCount = 0;
      let entityCountThrottleTimer = 0;

      // 6. Profiling e Colisões no Orquestrador Central (Fase 58 & 59)
      const frameBudgetMonitor = new FrameBudgetMonitor();
      const frameRateMonitor = new FrameRateMonitor(30);
      systemRunner.setProfiler((phase, ms) => frameBudgetMonitor.recordPhaseDuration(phase, ms));

      const collisionSystemController = setupCollisions(
        k,
        playerController,
        gameState,
        systemRunner
      );

      const handleVisibilityChange = () => {
        if (typeof document !== "undefined" && document.visibilityState === "visible") {
          frameRateMonitor.reset();
        }
      };
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", handleVisibilityChange);
      }

      k.onSceneLeave(() => {
        if (typeof document !== "undefined") {
          document.removeEventListener("visibilitychange", handleVisibilityChange);
        }
        collisionSystemController.destroy();
        systemRunner.clear();
        frameBudgetMonitor.reset();
        frameRateMonitor.reset();
      });

      // Fase 1: INPUT
      systemRunner.register(
        "input",
        () => {
          const inputState = singleFrameInputStateUpdater(inputStateManager);

          // Desperta AudioContext com qualquer interação
          if (inputState.anyInteractionPressed) {
            audioSystem.resumeIfSuspended();
          }

          // Pausa / Modo Apresentação
          if (inputState.pausePressed) {
            presentationMode.togglePause();
          }

          // Tecla 'M': Silenciar / Ativar Som
          if (inputState.toggleMutePressed) {
            audioSystem.resumeIfSuspended();
            audioSystem.toggleMute();
          }

          // Tecla 'E': Sonar acústico (aciona insight pedagógico no modo sereno)
          if (inputState.sonarInsightTriggered && options.mode === "serene") {
            sereneInsights?.trigger("sonar_communication");
          }

          // Teclas 'F8' e 'F3': Alterna o Painel de Telemetria e Diagnóstico de Desenvolvedor
          if (inputState.toggleDebugTelemetryPressed) {
            if (k.debug) {
              k.debug.paused = false;
            }
            debugDistanceUI.toggle();
          }
        },
        { id: "unified_input_system" }
      );

      // Fase 2: PHYSICS
      systemRunner.register(
        "physics",
        (dt) => {
          if (isGameFinished) return;
          playerController.updatePhysics?.(dt);
        },
        { id: "player_physics_simulation", priority: -10 }
      );
      systemRunner.register(
        "physics",
        (dt) => {
          particlePool.update(dt);
        },
        { id: "particle_simulation" }
      );

      // Fase 3: AI & Pedagogy
      systemRunner.register(
        "ai",
        (dt) => {
          if (isGameFinished || playerController.isFainting()) return;
          const playerXPosition = playerController.gameObj.pos.x;
          const cameraXPosition = resolveCameraX(k);
          gameState.update(dt, playerXPosition);
          entityFamilyTicker.update(dt, cameraXPosition);

          if (options.mode === "serene") {
            sereneInsights?.update(dt);

            gameState.checkFacts(playerXPosition, (fact) => {
              showFactPopup(k, fact);
            });

            // Gatilhos pedagógicos dinâmicos da Migração Serena
            if (playerController.gameObj.pos.y <= GAME_CONFIG.SEA_LEVEL + 6) {
              sereneInsights?.trigger("surface_breathing");
            }
            if (playerController.getSpeed().len() > 80) {
              sereneInsights?.trigger("tail_propulsion");
            }
            if (playerXPosition >= 180 && playerXPosition <= 500) {
              sereneInsights?.trigger("ice_gap_breathing");
            }
            if (playerXPosition >= 7000 && playerXPosition <= 11000) {
              sereneInsights?.trigger("dolphin_drafting");
            }
            if (playerXPosition >= 19500 && playerXPosition <= 24000) {
              sereneInsights?.trigger("upwelling_currents");
            }
            if (playerXPosition >= 26500) {
              sereneInsights?.trigger("nursery_sanctuary");
            }
          }
        },
        { id: "ai_and_pedagogy" }
      );

      // Fase 4: COLLISION & Conditions
      systemRunner.register(
        "collision",
        () => {
          if (isGameFinished) return;
          const playerXPosition = playerController.gameObj.pos.x;

          // Fallback de segurança para conclusão caso alcance ou ultrapasse a rota
          if (playerXPosition >= GAME_CONFIG.ROUTE_TOTAL_DISTANCE) {
            isGameFinished = true;
            recordEndOnce(true);
            presentationMode.destroy();
            sereneInsights?.destroy();
            playerController.freeze();
            audioSystem.pauseAmbient();
            showVictoryScreen(k, gameState, () => {
              audioSystem.stopMigrationAudio();
              navigateToMenu();
            });
            return;
          }

          // Checagem de resgate caso a baleia tenha desmaiado
          if (playerController.isFainting() && !isRescueSequenceStarted && !isGameFinished) {
            if (
              playerXPosition >= GAME_CONFIG.ROUTE_TOTAL_DISTANCE - 400 ||
              playerController.isBreaching()
            ) {
              return;
            }

            isRescueSequenceStarted = true;
            audioSystem.pauseAmbient();
            createRescueBoat(k, playerController.gameObj.pos);

            k.wait(3.5, () => {
              recordEndOnce(false);
              presentationMode.destroy();
              sereneInsights?.destroy();
              playerController.freeze();
              showRescueScreen(k, gameState, () => {
                audioSystem.stopMigrationAudio();
                navigateToMenu();
              });
            });
          }
        },
        { id: "collision_and_endings" }
      );

      // Fase 5: CULLING & Lifecycle
      systemRunner.register(
        "culling",
        () => {
          const playerXPosition = playerController.gameObj.pos.x;
          const currentCameraPosition = synchronizeGameSceneCameraTracking(k, playerController);
          biomeManager.update(playerXPosition);
          spatialCulling.update(currentCameraPosition.x);
        },
        { id: "spatial_and_biome_culling" }
      );

      // Fase 6: RENDER & UI — 6.0 Sincronização visual da baleia pós-colisão
      systemRunner.register(
        "render",
        (dt) => {
          if (isGameFinished) return;
          playerController.syncVisuals?.(dt);
        },
        { id: "player_visual_sync", priority: -30 }
      );

      // Fase 6: RENDER & UI — 6.1 Atualização única do ciclo solar híbrido após o rastreamento autoritativo da câmera
      systemRunner.register(
        "render",
        (dt) => {
          if (isGameFinished) return;
          const authoritativeCameraX = resolveCameraX(k);
          solarCycleController.update(dt, authoritativeCameraX, {
            isPaused: presentationMode.isDidacticPaused(),
            isReducedMotion: accessibilitySystem.isReducedMotion(),
          });
        },
        { id: "solar_cycle_update", priority: -10 }
      );

      // Fase 6: RENDER & UI — 6.2 Superfície, Backdrop e Telemetria
      systemRunner.register(
        "render",
        (dt) => {
          if (isGameFinished) return;

          const playerXPosition = playerController.gameObj.pos.x;
          const currentScreenWidth = typeof k.width === "function" ? k.width() : 1280;
          const currentScreenHeight = typeof k.height === "function" ? k.height() : 720;
          const currentCameraPosition =
            typeof k.camPos === "function"
              ? k.camPos()
              : { x: playerXPosition, y: currentScreenHeight / 2 };

          // Atualiza o cronômetro do Desafio Rápido de 1 Minuto
          if (timerUI && options.mode === "quick_challenge") {
            const remaining = gameState.getTimeRemaining();
            timerUI.text = `⏱️ ${remaining}s`;
            if (remaining <= 10) {
              timerUI.color = k.rgb(255, 80, 80);
            }

            if (gameState.isTimeUp() && !isGameFinished) {
              isGameFinished = true;
              recordEndOnce(false);
              presentationMode.destroy();
              playerController.freeze();
              audioSystem.pauseAmbient();
              showChallengeEndScreen(
                k,
                gameState,
                () => {
                  navigateToGame(options);
                },
                () => {
                  audioSystem.stopMigrationAudio();
                  navigateToMenu();
                }
              );
              return;
            }
          }

          // Telemetria do Debug HUD
          if (debugDistanceUI.isVisible()) {
            entityCountThrottleTimer += dt;
            if (entityCountThrottleTimer >= 0.5 || cachedEntityCount === 0) {
              entityCountThrottleTimer = 0;
              cachedEntityCount = k.get("*").length;
            }

            const stats = particlePool.getStats();
            const frameMetrics = frameRateMonitor.tick();
            const activeMods = biomeManager.getActiveModules();
            const modsText = activeMods.length > 0 ? activeMods.join(", ") : "Transição";
            const cullingStats = spatialCulling.getStats();
            const snapshot = frameBudgetMonitor.getSnapshot(frameMetrics.frameTimeMs);
            const budgetStatus = snapshot.isBudgetExceeded ? "⚠️ Overrun" : "Budget OK";

            debugDistanceUI.update(playerXPosition, {
              fps: frameMetrics.fps,
              entities: cachedEntityCount,
              activeParticles: stats.activeCircles + stats.activeRects,
              totalParticles: stats.totalCircles + stats.totalRects,
              activeModules: modsText,
              frameTimeMs: frameMetrics.frameTimeMs,
              visibleEntities: cullingStats.visibleEntities,
              culledEntities: cullingStats.culledEntities,
              budgetStatus,
            });
          }

          // Atualização de Trilha e Ressonância Acústica Subaquática
          if (!playerController.isFainting()) {
            audioSystem.updateBiomeTrack(playerXPosition);
            audioSystem.updateDepthAcoustics(playerController.gameObj.pos.y);
          }

          // Posicionamento de limites e cores do oceano
          waterSurface.updatePosition(currentCameraPosition.x);
          sceneBackdrop.update(
            playerXPosition,
            currentCameraPosition.x,
            currentScreenWidth,
            currentScreenHeight,
            waterSurface
          );
        },
        { id: "render_and_ui" }
      );

      // 7. Loop Principal da Cena de Jogo (Fases canônicas via SystemRunner)
      updateGameLoopHandler = (deltaTimeInSeconds: number) => {
        if (isGameFinished) {
          return;
        }

        // Se estiver em Pausa Didática (Modo Apresentação F16), congela física/tempo solar e atualiza o painel
        if (presentationMode.isDidacticPaused()) {
          const pausedPlayerX = playerController.gameObj.pos.x;
          const pausedCameraX = resolveCameraX(k);
          const pausedScreenWidth = typeof k.width === "function" ? k.width() : 1280;
          const pausedScreenHeight = typeof k.height === "function" ? k.height() : 720;
          solarCycleController.setDistance(pausedCameraX, {
            isReducedMotion: accessibilitySystem.isReducedMotion(),
          });
          waterSurface.updatePosition(pausedCameraX);
          sceneBackdrop.update(
            pausedPlayerX,
            pausedCameraX,
            pausedScreenWidth,
            pausedScreenHeight,
            waterSurface
          );
          presentationMode.update();
          return;
        }

        if (k.debug && k.debug.paused) {
          k.debug.paused = false;
        }
        presentationMode.update();

        // Despacho determinístico de todas as fases canônicas:
        // input -> physics -> ai -> collision -> culling -> render
        systemRunner.run(deltaTimeInSeconds);
      };

      // O loop do jogo é acionado exclusivamente pelo update() desta IScene (via SceneManager/ticker).
      // Não registrar k.onUpdate aqui: o ciclo de vida do RenderingContext também executa os callbacks
      // de onUpdate a cada quadro e o SystemRunner rodaria duas vezes por quadro.
    },
    update: (deltaTimeInSeconds: number) => {
      if (updateGameLoopHandler) {
        const clampedDeltaTimeInSeconds = centralizedDeltaTimeClamp(deltaTimeInSeconds);
        updateGameLoopHandler(clampedDeltaTimeInSeconds);
      }
    },
    exit: () => {
      for (const cleanupCallback of activeSceneCleanupCallbacks) {
        try {
          cleanupCallback();
        } catch (error) {
          console.error("Erro ao executar cleanup da cena de jogo:", error);
        }
      }
      activeSceneCleanupCallbacks = [];
      updateGameLoopHandler = null;
      if (restoreOriginalSceneLeaveRegistration) {
        restoreOriginalSceneLeaveRegistration();
        restoreOriginalSceneLeaveRegistration = null;
      }
    },
  };
}
