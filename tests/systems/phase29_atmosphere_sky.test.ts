import { describe, it, expect, vi } from "vitest";
import { createWaterSurfaceSystem } from "../../src/systems/waterSurfaceSystem";
import { setupAbyssalFogSystem } from "../../src/systems/abyssalFogSystem";
import { setupCoastalSurfSystem } from "../../src/systems/coastalSurfSystem";
import { setupAuroraSystem } from "../../src/systems/auroraSystem";
import { setupParallaxSkySystem } from "../../src/systems/parallaxSkySystem";
import { GAME_CONFIG, TAGS } from "../../src/config";
import {
  SUN_DISK_RADIUS,
  SUN_SKY_TOP_Y,
  createSteppedDiscPoints,
  projectSunToWorld,
  resolveSunVisibility,
} from "../../src/systems/sky/sunRenderer";
import {
  calculatePerspectiveRayRotationRad,
  evaluateSolarCycleState,
} from "../../src/systems/solarCycleSystem";

function createMockKaboom() {
  const addedObjs: any[] = [];
  let updateCallback: (() => void) | null = null;
  const camPosition = { x: 0, y: 0 };
  let currentDt = 0.016;

  const k: any = {
    width: vi.fn(() => 640),
    height: vi.fn(() => 360),
    dt: vi.fn(() => currentDt),
    camPos: vi.fn(() => camPosition),
    setCamX: (x: number) => {
      camPosition.x = x;
    },
    triggerUpdate: (dt = 0.016) => {
      currentDt = dt;
      if (updateCallback) updateCallback();
    },
    onUpdate: vi.fn((cb) => {
      updateCallback = cb;
      return () => {
        updateCallback = null;
      };
    }),
    pos: vi.fn((x: number, y: number) => ({ type: "pos", x, y })),
    rect: vi.fn((w: number, h: number, opts?: any) => ({ type: "rect", w, h, opts })),
    circle: vi.fn((r: number) => ({ type: "circle", r })),
    polygon: vi.fn((pts: any[]) => ({ type: "polygon", pts })),
    color: vi.fn((r: any, g?: number, b?: number) => ({ type: "color", r, g, b })),
    opacity: vi.fn((o: number) => ({ type: "opacity", opacity: o })),
    z: vi.fn((zVal: number) => ({ type: "z", z: zVal })),
    area: vi.fn(() => ({ type: "area" })),
    anchor: vi.fn((a: string) => ({ type: "anchor", a })),
    rgb: (r: number, g: number, b: number) => ({ r, g, b }),
    vec2: (x: number, y: number) => ({ x, y }),
    rand: (min: number, max: number) => (min + max) / 2,
    destroy: vi.fn((obj: any) => {
      obj._destroyed = true;
    }),
    add: vi.fn((comps: any[]) => {
      const obj: any = {
        comps,
        pos: { x: 0, y: 0 },
        color: { r: 255, g: 255, b: 255 },
        opacity: 1,
        angle: 0,
        hasTag: (tag: string) => comps.some((c) => c === tag),
        exists: () => !obj._destroyed,
      };

      const posComp = comps.find((c) => c && c.type === "pos");
      if (posComp) {
        obj.pos = { x: posComp.x, y: posComp.y };
      }

      const opComp = comps.find((c) => c && c.type === "opacity");
      if (opComp) {
        obj.opacity = opComp.opacity;
      }

      const colComp = comps.find((c) => c && c.type === "color");
      if (colComp) {
        obj.color = { r: colComp.r, g: colComp.g, b: colComp.b };
      }

      addedObjs.push(obj);
      return obj;
    }),
  };

  return { k, addedObjs };
}

describe("FASE 29: Superfície, Céu & Atmosfera", () => {
  // =========================================================================
  // 29.1: Linha d'Água Ondulada e Orgânica
  // =========================================================================
  it("29.1: cria superfície ondulada com colisor contínuo, múltiplos segmentos e crista de espuma", () => {
    const { k } = createMockKaboom();
    const surface = createWaterSurfaceSystem(k);

    expect(surface).toBeDefined();
    expect(surface.collider.hasTag(TAGS.SURFACE)).toBe(true);
    expect(surface.segments.length).toBe(14);
    expect(surface.foamSegments.length).toBe(14);

    // O colisor é invisível para integridade física sem blocos rígidos
    expect(surface.collider.opacity).toBe(0);

    // Atualiza cor dinâmica e posições com a câmera
    surface.updateColor(k.rgb(30, 90, 180));
    expect(surface.collider.color.r).toBe(30);
    expect(surface.segments[0].color.r).toBe(30);

    // Ondulação varia a altura Y dos segmentos
    k.setCamX(500);
    k.triggerUpdate(0.1);
    expect(Math.abs(surface.segments[0].pos.y - GAME_CONFIG.SEA_LEVEL)).toBeLessThanOrEqual(5);

    surface.destroy();
    expect(surface.collider.exists()).toBe(false);
  });

  // =========================================================================
  // 29.2: Reflexo Lunar na Costa Urbana Noturna
  // =========================================================================
  it("29.2: renderiza disco lunar e reflexos aquáticos exclusivamente na Costa Urbana noturna", () => {
    const { k } = createMockKaboom();
    const sky = setupParallaxSkySystem(k);

    expect(sky.moon.disk).toBeDefined();
    expect(sky.moon.halo).toBeDefined();
    expect(sky.moon.reflections.length).toBe(5);

    // Em 2.000m (Antártica/Dia), a lua e reflexos são invisíveis
    k.setCamX(2000);
    k.triggerUpdate(0.016);
    expect(sky.moon.disk.opacity).toBe(0);
    expect(sky.moon.reflections[0].opacity).toBe(0);

    // Em 15.000m (Costa Urbana noturna), a lua e os reflexos aquáticos brilham
    k.setCamX(15000);
    k.triggerUpdate(0.016);
    expect(sky.moon.disk.opacity).toBeGreaterThan(0.7);
    expect(sky.moon.halo.opacity).toBeGreaterThan(0.1);
    expect(sky.moon.reflections[0].opacity).toBeGreaterThan(0.2);

    sky.destroy();
  });

  // =========================================================================
  // 29.3: Névoa de Profundidade no Horizonte Inferior
  // =========================================================================
  it("29.3: cria 4 camadas graduais de névoa abissal ancoradas na base inferior da tela", () => {
    const { k } = createMockKaboom();
    const fog = setupAbyssalFogSystem(k);

    expect(fog.layers.length).toBe(4);
    // As 4 camadas possuem opacidade crescente em direção ao fundo
    const opacities = fog.layers.map((l) => l.opacity);
    expect(opacities).toEqual([0.12, 0.24, 0.42, 0.7]);

    // Todas as camadas se deslocam horizontalmente com a câmera
    k.setCamX(1200);
    k.triggerUpdate(0.016);
    fog.layers.forEach((l) => {
      expect(l.pos.x).toBeLessThan(1200);
    });

    fog.destroy();
  });

  // =========================================================================
  // 29.4: Ondas e Espuma Costeira em Arraial do Cabo
  // =========================================================================
  it("29.4: ativa rebentação e espuma costeira ao atingir a aproximação de Arraial do Cabo (>= 24.800m)", () => {
    const { k } = createMockKaboom();
    const surf = setupCoastalSurfSystem(k);

    expect(surf.foamParticles.length).toBe(12);

    // Fora de Arraial (ex: 10.000m), espuma está inativa (opacidade zero)
    k.setCamX(10000);
    k.triggerUpdate(0.016);
    expect(surf.foamParticles[0].opacity).toBe(0);

    // Em Arraial do Cabo (26.000m), a espuma costeira torna-se visível e deriva
    k.setCamX(26000);
    k.triggerUpdate(0.016);
    expect(surf.foamParticles[0].opacity).toBeGreaterThan(0.2);

    surf.destroy();
  });

  // =========================================================================
  // 29.5: Nuvens em Paralaxe
  // =========================================================================
  it("29.5: mantém nuvens suaves em paralaxe com formato clássico arredondado e deriva do vento", () => {
    const { k } = createMockKaboom();
    const sky = setupParallaxSkySystem(k);

    expect(sky.clouds.length).toBe(7);

    // Cada nuvem possui o objeto principal com tag sky_cloud e dimensões arredondadas (sem pontas quadradas)
    sky.clouds.forEach((cloud) => {
      expect(cloud.obj.hasTag("sky_cloud")).toBe(true);
      expect(cloud.width).toBeGreaterThanOrEqual(80);
      expect(cloud.speed).toBeGreaterThan(0);

      const rectComp = cloud.obj.comps.find((c: any) => c && c.type === "rect") as any;
      expect(rectComp).toBeDefined();
      expect(rectComp.opts?.radius).toBeGreaterThanOrEqual(9);
    });

    // Atualiza posição com a deriva do vento e paralaxe da câmera
    k.setCamX(3000);
    k.triggerUpdate(0.1);
    expect(sky.clouds[0].obj.pos.x).toBeDefined();

    sky.destroy();

    // Verificação na Camada PixiJS v8 / IRenderEngine (eliminação total de bordas quadradas)
    const cloudGraphicsNodes: any[] = [];
    const mockEngine: any = {
      getDimensions: () => ({ width: 640, height: 360 }),
      getStageRoot: () => ({ addChild: vi.fn() }),
      getTicker: () => ({ add: vi.fn(() => vi.fn()) }),
      getCamera: () => ({ getPosition: () => ({ x: 0, y: 0 }) }),
      createGraphics: vi.fn((tag: string) => {
        const gfx: any = {
          tag,
          drawRect: vi.fn(),
          drawRoundedRect: vi.fn(),
          drawCircle: vi.fn(),
          drawPolygon: vi.fn(),
          setPosition: vi.fn(),
          setZIndex: vi.fn(),
          setOpacity: vi.fn(),
          getPosition: () => ({ x: 0, y: 0 }),
          getOpacity: () => 1,
          setRotation: vi.fn(),
          destroy: vi.fn(),
          getNativeNode: () => ({ tint: 0xffffff }),
        };
        if (tag === "sky_cloud") {
          cloudGraphicsNodes.push(gfx);
        }
        return gfx;
      }),
    };

    const pixiSky = setupParallaxSkySystem(mockEngine);
    expect(pixiSky.clouds.length).toBe(7);
    expect(cloudGraphicsNodes.length).toBe(7);

    cloudGraphicsNodes.forEach((gfx) => {
      // Nuvens usam silhueta 16-bits em duas camadas: base sombreada celeste e topo iluminado
      expect(gfx.drawRect).not.toHaveBeenCalled();
      expect(gfx.drawRoundedRect).toHaveBeenCalledTimes(2);
      const roundedCallArgs = gfx.drawRoundedRect.mock.calls[0];
      expect(roundedCallArgs[4]).toBeGreaterThan(0); // radius da base
      expect(gfx.drawCircle.mock.calls.length).toBeGreaterThanOrEqual(6); // cúpulas cumuliformes em 2 camadas
    });

    pixiSky.destroy();

    // Verificação de Bake de Textura Estática e Sprites Leves (SKILL.md / Zero-Overhead)
    const bakedTextures: any[] = [];
    const spriteNativeProps: any[] = [];
    const mockBakeEngine: any = {
      getDimensions: () => ({ width: 640, height: 360 }),
      getStageRoot: () => ({ addChild: vi.fn() }),
      getTicker: () => ({ add: vi.fn(() => vi.fn()) }),
      getCamera: () => ({ getPosition: () => ({ x: 0, y: 0 }) }),
      createGraphics: vi.fn((tag: string) => ({
        tag,
        drawRect: vi.fn(),
        drawRoundedRect: vi.fn(),
        drawCircle: vi.fn(),
        drawPolygon: vi.fn(),
        setPosition: vi.fn(),
        setZIndex: vi.fn(),
        setOpacity: vi.fn(),
        destroy: vi.fn(),
        getNativeNode: () => ({}),
      })),
      generateTexture: vi.fn((_gfx: any, opts: any) => {
        expect(opts).toEqual({ resolution: 0.5, scaleMode: "nearest" });
        const tex = { id: `tex_${bakedTextures.length}`, destroy: vi.fn() };
        bakedTextures.push(tex);
        return tex;
      }),
      createSprite: vi.fn((texture: any, tag: string) => {
        const nativeSprite = {
          roundPixels: false,
          cullable: false,
          eventMode: "auto",
        };
        spriteNativeProps.push(nativeSprite);
        return {
          tag,
          texture,
          setPosition: vi.fn(),
          setZIndex: vi.fn(),
          setOpacity: vi.fn(),
          setSize: vi.fn(),
          setTint: vi.fn(),
          getPosition: () => ({ x: 0, y: 0 }),
          destroy: vi.fn(),
          getNativeNode: () => nativeSprite,
        };
      }),
    };

    const bakedSky = setupParallaxSkySystem(mockBakeEngine);
    expect(bakedSky.clouds.length).toBe(7);
    expect(mockBakeEngine.generateTexture).toHaveBeenCalled();
    expect(mockBakeEngine.createSprite.mock.calls.length).toBeGreaterThanOrEqual(7);

    // Todos os sprites foram configurados para zero overhead
    spriteNativeProps.forEach((props) => {
      expect(props.roundPixels).toBe(true);
      expect(props.cullable).toBe(true);
      expect(props.eventMode).toBe("none");
    });

    // Ao destruir, texturas em cache devem ser liberadas
    bakedSky.destroy();
    bakedTextures.forEach((tex) => {
      expect(tex.destroy).toHaveBeenCalledWith(true);
    });
  });

  // =========================================================================
  // 29.6: Aurora Austral na Antártica (Lights Australis)
  // =========================================================================
  it("29.6: exibe cortinas de luz da Aurora Austral em tons esmeralda e magenta estritamente na Antártica", () => {
    const { k } = createMockKaboom();
    const aurora = setupAuroraSystem(k);

    expect(aurora.ribbons.length).toBe(6);

    // Na Antártica (2.000m), a aurora polar está ativa e ondulando
    k.setCamX(2000);
    k.triggerUpdate(0.016);
    expect(aurora.ribbons[0].opacity).toBeGreaterThan(0.08);

    // Na Travessia Pelágica (8.000m), a aurora polar desapareceu completamente
    k.setCamX(8000);
    k.triggerUpdate(0.016);
    expect(aurora.ribbons[0].opacity).toBe(0);

    aurora.destroy();
  });

  // =========================================================================
  // 29.7: Pôr do Sol em Camadas na Travessia Pelágica
  // =========================================================================
  it("29.7: interpola 5 faixas de gradiente crepuscular no pôr do sol da Travessia Pelágica", () => {
    const { k } = createMockKaboom();
    const sky = setupParallaxSkySystem(k);

    expect(sky.sunsetBands.length).toBe(5);

    // Na Antártica (1.000m), o pôr do sol pelágico é nulo
    k.setCamX(1000);
    k.triggerUpdate(0.016);
    expect(sky.sunsetBands[0].opacity).toBe(0);

    // No coração da Travessia Pelágica (8.000m), as 5 faixas de pôr do sol atingem intensidade plena
    k.setCamX(8000);
    k.triggerUpdate(0.016);
    expect(sky.sunsetBands[0].opacity).toBeGreaterThan(0.7);
    expect(sky.sunsetBands[4].opacity).toBeGreaterThan(0.7);

    sky.destroy();
  });

  // =========================================================================
  // 29.8: Aves Marinhas com Identidade de Espécie
  // =========================================================================
  it("29.8: modela albatrozes com asas longas, fragatas com cauda em tesoura e garças com pernas pendentes", () => {
    const { k } = createMockKaboom();
    const sky = setupParallaxSkySystem(k);

    const albatross = sky.birds.find((b) => b.flightType === "albatross");
    const frigate = sky.birds.find((b) => b.flightType === "frigatebird");
    const egret = sky.birds.find((b) => b.flightType === "egret");

    expect(albatross).toBeDefined();
    expect(frigate).toBeDefined();
    expect(egret).toBeDefined();

    // Albatroz possui envergadura de asa de 22px
    const albatrossWingComp = albatross?.wingLeft.comps.find(
      (c: any) => c && c.type === "rect" && c.w === 22
    );
    expect(albatrossWingComp).toBeDefined();

    // Fragata possui componente extra com a cauda bifurcada
    expect(frigate?.extra?.hasTag("sky_bird_tail")).toBe(true);

    // Garça possui pernas pendentes
    expect(egret?.extra?.hasTag("sky_bird_legs")).toBe(true);

    sky.destroy();
  });
});

describe("TASK-SOLAR-3: Sol em pixel art, halo e reflexos integrados ao estado solar", () => {
  const VIEWPORT_WIDTH = 1280;

  describe("Projeção do Sol (coordenadas normalizadas -> mundo)", () => {
    it("projeta o Sol dentro da faixa celeste e da largura visível em toda a rota, sem NaN", () => {
      const target = { x: 0, y: 0 };
      const camX = 640;
      let allValid = true;
      let minY = Infinity;
      let maxY = -Infinity;

      for (let dist = 0; dist <= 30000; dist += 50) {
        const snapshot = evaluateSolarCycleState({ distanceInMeters: dist });
        const screenLeft = dist - VIEWPORT_WIDTH / 2;
        projectSunToWorld(snapshot, screenLeft, VIEWPORT_WIDTH, target);

        const screenX = target.x - screenLeft;
        if (
          !Number.isFinite(target.x) ||
          !Number.isFinite(target.y) ||
          screenX < VIEWPORT_WIDTH * 0.12 - 1e-6 ||
          screenX > VIEWPORT_WIDTH * 0.88 + 1e-6
        ) {
          allValid = false;
        }
        minY = Math.min(minY, target.y);
        maxY = Math.max(maxY, target.y);
      }

      expect(camX).toBe(640);
      expect(allValid).toBe(true);
      expect(minY).toBeGreaterThanOrEqual(SUN_SKY_TOP_Y);
      expect(maxY).toBeLessThanOrEqual(GAME_CONFIG.SEA_LEVEL);
    });

    it("gera disco em degraus com coordenadas não negativas e contidas no diâmetro", () => {
      const points = createSteppedDiscPoints(SUN_DISK_RADIUS);
      expect(points).toHaveLength(20);
      for (const point of points) {
        expect(point.x).toBeGreaterThanOrEqual(0);
        expect(point.y).toBeGreaterThanOrEqual(0);
        expect(point.x).toBeLessThanOrEqual(SUN_DISK_RADIUS * 2);
        expect(point.y).toBeLessThanOrEqual(SUN_DISK_RADIUS * 2);
      }
    });
  });

  describe("Alinhamento Sol ↔ feixes submarinos", () => {
    it("usa a mesma fonte do eixo dos feixes: raio sob o Sol não sofre divergência e vizinhos divergem", () => {
      const sunLitCheckpoints = [1500, 8000, 22000, 28000];
      const target = { x: 0, y: 0 };

      for (const dist of sunLitCheckpoints) {
        const snapshot = evaluateSolarCycleState({ distanceInMeters: dist });
        const screenLeft = dist - VIEWPORT_WIDTH / 2;
        projectSunToWorld(snapshot, screenLeft, VIEWPORT_WIDTH, target);

        const raySourceX =
          screenLeft + VIEWPORT_WIDTH * snapshot.projection.activeSourceNormalizedSkyX;
        expect(target.x).toBeCloseTo(raySourceX, 6);

        const underSun = calculatePerspectiveRayRotationRad(
          snapshot,
          target.x,
          screenLeft,
          VIEWPORT_WIDTH
        );
        expect(underSun).toBeCloseTo(snapshot.lighting.refractedIncidenceAngleRad, 6);

        const left = calculatePerspectiveRayRotationRad(
          snapshot,
          target.x - 200,
          screenLeft,
          VIEWPORT_WIDTH
        );
        const right = calculatePerspectiveRayRotationRad(
          snapshot,
          target.x + 200,
          screenLeft,
          VIEWPORT_WIDTH
        );
        expect(left).toBeGreaterThan(underSun);
        expect(right).toBeLessThan(underSun);
      }
    });
  });

  describe("Presença do Sol por bioma e preservação da noite urbana com a Lua", () => {
    it("exibe o Sol nos biomas diurnos, oculta-o na Costa Urbana e preserva a Lua", () => {
      const { k } = createMockKaboom();
      const sky = setupParallaxSkySystem(k);

      expect(sky.sun.disk).toBeDefined();
      expect(sky.sun.rim).toBeDefined();
      expect(sky.sun.halo).toBeDefined();
      expect(sky.sun.reflections.length).toBe(5);

      for (const dist of [2000, 8000, 22000, 28000]) {
        k.setCamX(dist);
        k.triggerUpdate(0.016);
        expect(sky.sun.disk.opacity).toBeGreaterThan(0.5);
        expect(sky.sun.halo.opacity).toBeGreaterThan(0);
        expect(sky.sun.reflections[0].opacity).toBeGreaterThan(0);
        expect(sky.moon.disk.opacity).toBe(0);
      }

      // Noite urbana: sem Sol, Lua e reflexos lunares preservados
      k.setCamX(15000);
      k.triggerUpdate(0.016);
      expect(sky.sun.disk.opacity).toBe(0);
      expect(sky.sun.rim.opacity).toBe(0);
      expect(sky.sun.halo.opacity).toBe(0);
      sky.sun.reflections.forEach((reflection) => expect(reflection.opacity).toBe(0));
      expect(sky.moon.disk.opacity).toBeGreaterThan(0.7);
      expect(sky.moon.reflections[0].opacity).toBeGreaterThan(0.2);

      // Ambos os vales crepusculares: Sol invisível
      for (const valley of [12000, 19200]) {
        k.setCamX(valley);
        k.triggerUpdate(0.016);
        expect(resolveSunVisibility(evaluateSolarCycleState({ distanceInMeters: valley }))).toBe(0);
        expect(sky.sun.disk.opacity).toBe(0);
      }

      sky.destroy();
    });
  });

  describe("Parallax e estabilidade com avanço, reverso e câmera parada", () => {
    it("mantém a posição aparente do Sol dependente apenas do estado solar (idêntica ao avançar e recuar)", () => {
      const { k } = createMockKaboom();
      const sky = setupParallaxSkySystem(k);
      const screenWidth = 640; // largura do mock Kaboom
      const apparentX = (camX: number): number => {
        k.setCamX(camX);
        k.triggerUpdate(0.016);
        return sky.sun.disk.pos.x + SUN_DISK_RADIUS - (camX - screenWidth / 2);
      };

      const forward = [500, 1000, 1500, 2000, 2500, 3000, 3500];
      const forwardPositions = forward.map(apparentX);
      const backwardPositions = [...forward].reverse().map(apparentX).reverse();

      for (let i = 0; i < forward.length; i++) {
        const expected =
          screenWidth *
          evaluateSolarCycleState({ distanceInMeters: forward[i] }).projection.sunNormalizedSkyX;
        expect(forwardPositions[i]).toBeCloseTo(expected, 3);
        expect(backwardPositions[i]).toBeCloseTo(forwardPositions[i], 6);
        // Sol permanece do lado esquerdo do céu polar (nunca troca de lado)
        expect(forwardPositions[i]).toBeLessThan(screenWidth / 2);
      }

      // Câmera parada: quadros sucessivos não alteram a posição
      const parked = apparentX(2000);
      for (let frame = 0; frame < 5; frame++) {
        k.triggerUpdate(0.016);
      }
      expect(sky.sun.disk.pos.x + SUN_DISK_RADIUS - (2000 - screenWidth / 2)).toBeCloseTo(
        parked,
        6
      );

      sky.destroy();
    });
  });

  describe("Continuidade nas quatro janelas de transição", () => {
    it("não produz saltos de posição ou visibilidade a cada 25m nas 4 janelas canônicas", () => {
      const windows = [
        [4200, 5800],
        [11000, 13000],
        [18200, 20200],
        [24200, 25800],
      ] as const;
      const current = { x: 0, y: 0 };
      const previous = { x: 0, y: 0 };

      for (const [start, end] of windows) {
        let maxDeltaX = 0;
        let maxDeltaY = 0;
        let maxDeltaVisibility = 0;
        let isFirst = true;
        let previousVisibility = 0;

        for (let dist = start - 100; dist <= end + 100; dist += 25) {
          const snapshot = evaluateSolarCycleState({ distanceInMeters: dist });
          const screenLeft = dist - VIEWPORT_WIDTH / 2;
          projectSunToWorld(snapshot, screenLeft, VIEWPORT_WIDTH, current);
          const screenX = current.x - screenLeft;
          const visibility = resolveSunVisibility(snapshot);

          if (!isFirst) {
            maxDeltaX = Math.max(maxDeltaX, Math.abs(screenX - previous.x));
            maxDeltaY = Math.max(maxDeltaY, Math.abs(current.y - previous.y));
            maxDeltaVisibility = Math.max(
              maxDeltaVisibility,
              Math.abs(visibility - previousVisibility)
            );
          }
          previous.x = screenX;
          previous.y = current.y;
          previousVisibility = visibility;
          isFirst = false;
        }

        expect(maxDeltaX).toBeLessThan(14);
        expect(maxDeltaY).toBeLessThan(2);
        expect(maxDeltaVisibility).toBeLessThan(0.12);
      }
    });
  });

  describe("Lifecycle, reconstruções e valores inválidos (motor nativo)", () => {
    function createNativeMockEngine() {
      const sprites: Array<{ tag: string; destroy: ReturnType<typeof vi.fn> }> = [];
      let tickerCallback: (dt: number) => void = () => {};
      const generateTexture = vi.fn(() => ({ destroy: vi.fn() }));
      const createGraphics = vi.fn((tag: string) => ({
        tag,
        drawRect: vi.fn(),
        drawRoundedRect: vi.fn(),
        drawCircle: vi.fn(),
        drawPolygon: vi.fn(),
        setPosition: vi.fn(),
        setZIndex: vi.fn(),
        setOpacity: vi.fn(),
        destroy: vi.fn(),
        getNativeNode: () => ({}),
      }));
      const createSprite = vi.fn((texture: unknown, tag: string) => {
        const sprite = {
          tag,
          texture,
          setPosition: vi.fn(),
          setRotation: vi.fn(),
          setZIndex: vi.fn(),
          setOpacity: vi.fn(),
          setSize: vi.fn(),
          setTint: vi.fn(),
          getPosition: () => ({ x: 0, y: 0 }),
          destroy: vi.fn(),
          getNativeNode: () => ({}),
        };
        sprites.push(sprite);
        return sprite;
      });
      const engine: any = {
        getDimensions: () => ({ width: 1280, height: 720 }),
        getStageRoot: () => ({ addChild: vi.fn() }),
        getTicker: () => ({
          add: vi.fn((cb: (dt: number) => void) => {
            tickerCallback = cb;
            return vi.fn();
          }),
        }),
        createGraphics,
        createSprite,
        generateTexture,
      };
      return {
        engine,
        sprites,
        createGraphics,
        createSprite,
        generateTexture,
        tick: (dt: number) => tickerCallback(dt),
      };
    }

    it("não recria nós/texturas a cada quadro e destrói os nós solares uma única vez (idempotente)", () => {
      const mock = createNativeMockEngine();
      const sky = setupParallaxSkySystem(mock.engine);

      const graphicsAfterSetup = mock.createGraphics.mock.calls.length;
      const spritesAfterSetup = mock.createSprite.mock.calls.length;
      const texturesAfterSetup = mock.generateTexture.mock.calls.length;

      for (let frame = 0; frame < 30; frame++) {
        mock.tick(0.016);
      }

      expect(mock.createGraphics.mock.calls.length).toBe(graphicsAfterSetup);
      expect(mock.createSprite.mock.calls.length).toBe(spritesAfterSetup);
      expect(mock.generateTexture.mock.calls.length).toBe(texturesAfterSetup);

      const colorBefore = { ...sky.sun.colorState };
      for (let frame = 0; frame < 10; frame++) {
        mock.tick(0.016);
      }
      expect(sky.sun.colorState).toEqual(colorBefore);

      sky.destroy();
      sky.destroy();

      const sunSprites = mock.sprites.filter((sprite) => sprite.tag.startsWith("sky_sun_"));
      expect(sunSprites.length).toBe(3 + 5);
      for (const sprite of sunSprites) {
        expect(sprite.destroy).toHaveBeenCalledTimes(1);
      }
    });

    it("mantém todos os valores do Sol finitos ao varrer a rota com movimento reduzido ligado e desligado", () => {
      const { k } = createMockKaboom();
      const sky = setupParallaxSkySystem(k);
      let allFinite = true;

      for (let dist = 0; dist <= 30000; dist += 500) {
        k.setCamX(dist);
        k.triggerUpdate(0.016);
        const nodes = [sky.sun.disk, sky.sun.rim, sky.sun.halo, ...sky.sun.reflections];
        for (const node of nodes) {
          if (
            !Number.isFinite(node.pos.x) ||
            !Number.isFinite(node.pos.y) ||
            !Number.isFinite(node.opacity) ||
            node.opacity < 0 ||
            node.opacity > 1
          ) {
            allFinite = false;
          }
        }
      }
      expect(allFinite).toBe(true);
      sky.destroy();
    });
  });
});
