import { describe, expect, it } from "vitest";
import {
  blendCelestialLightingDirections,
  calculatePerspectiveRayRotationRad,
  calculateRefractedWaterAngleRad,
  createMutableSolarCycleBuffer,
  createSolarCycleController,
  createSharedSolarSnapshotProvider,
  evaluateSolarCycleState,
  type SolarCycleSnapshot,
} from "../../src/systems/solarCycleSystem";

function assertAllFieldsFinite(snapshot: Readonly<SolarCycleSnapshot>): void {
  expect(Number.isFinite(snapshot.distanceInMeters)).toBe(true);
  expect(Number.isFinite(snapshot.elapsedSeconds)).toBe(true);

  const { astronomical, lighting, projection } = snapshot;
  expect(Number.isFinite(astronomical.normalizedTimeOfDay)).toBe(true);
  expect(Number.isFinite(astronomical.sunElevationRad)).toBe(true);
  expect(Number.isFinite(astronomical.sunHorizontalDirection)).toBe(true);
  expect(Number.isFinite(astronomical.sunIntensity)).toBe(true);
  expect(Number.isFinite(astronomical.moonElevationRad)).toBe(true);
  expect(Number.isFinite(astronomical.moonHorizontalDirection)).toBe(true);
  expect(Number.isFinite(astronomical.moonIntensity)).toBe(true);

  expect(Number.isFinite(lighting.refractedIncidenceAngleRad)).toBe(true);
  expect(Number.isFinite(lighting.incidentVectorX)).toBe(true);
  expect(Number.isFinite(lighting.incidentVectorY)).toBe(true);
  expect(Number.isFinite(lighting.effectiveLightFactor)).toBe(true);
  expect(Number.isFinite(lighting.sunWeight)).toBe(true);
  expect(Number.isFinite(lighting.moonWeight)).toBe(true);
  expect(Number.isFinite(lighting.widthScale)).toBe(true);
  expect(Number.isFinite(lighting.lengthScale)).toBe(true);
  expect(Number.isFinite(lighting.angleSpreadScale)).toBe(true);
  expect(Number.isFinite(lighting.swayScale)).toBe(true);

  for (let i = 0; i < 3; i++) {
    expect(Number.isFinite(lighting.rayColor[i])).toBe(true);
    expect(Number.isFinite(lighting.surfaceGlowColor[i])).toBe(true);
  }

  expect(Number.isFinite(projection.sunNormalizedSkyX)).toBe(true);
  expect(Number.isFinite(projection.sunNormalizedSkyY)).toBe(true);
  expect(Number.isFinite(projection.activeSourceNormalizedSkyX)).toBe(true);

  // Vetor direcional unitário descendente válido
  const norm = Math.hypot(lighting.incidentVectorX, lighting.incidentVectorY);
  expect(norm).toBeCloseTo(1.0, 6);
  expect(lighting.incidentVectorY).toBeGreaterThanOrEqual(0.866);
}

describe("TASK-SOLAR-1: Sistema Lógico do Ciclo Solar e Iluminação Submarina Direcional", () => {
  describe("1. Identidade Luminosa nos Núcleos dos 5 Biomas", () => {
    it("avalia corretamente os perfis canônicos nos núcleos dos 5 biomas em t=0", () => {
      const antartica = evaluateSolarCycleState({ distanceInMeters: 1500, elapsedSeconds: 0 });
      const pelagica = evaluateSolarCycleState({ distanceInMeters: 8000, elapsedSeconds: 0 });
      const costaUrbana = evaluateSolarCycleState({ distanceInMeters: 15500, elapsedSeconds: 0 });
      const canyons = evaluateSolarCycleState({ distanceInMeters: 22000, elapsedSeconds: 0 });
      const arraial = evaluateSolarCycleState({ distanceInMeters: 28000, elapsedSeconds: 0 });

      // 1. Antártica: sol polar baixo à esquerda, feixes azul-ciano inclinados para baixo-direita (ângulo < 0)
      expect(antartica.astronomical.dominantSource).toBe("sun");
      expect(antartica.astronomical.sunIntensity).toBeGreaterThan(0.5);
      expect(antartica.astronomical.moonIntensity).toBe(0);
      expect(antartica.astronomical.sunHorizontalDirection).toBeLessThan(0);
      expect(antartica.lighting.refractedIncidenceAngleRad).toBeLessThan(0);
      expect(antartica.lighting.incidentVectorX).toBeGreaterThan(0);
      expect(antartica.lighting.rayColor).toEqual([120, 195, 235]);
      expect(antartica.projection.isSunDiskVisible).toBe(true);
      expect(antartica.projection.sunNormalizedSkyX).toBeCloseTo(0.32, 4);

      // 2. Travessia Pelágica: pôr do sol à direita, feixes inclinados para baixo-esquerda (ângulo > 0)
      expect(pelagica.astronomical.dominantSource).toBe("sun");
      expect(pelagica.astronomical.sunElevationRad).toBeLessThan(
        antartica.astronomical.sunElevationRad
      );
      expect(pelagica.astronomical.sunHorizontalDirection).toBeGreaterThan(0);
      expect(pelagica.lighting.refractedIncidenceAngleRad).toBeGreaterThan(0);
      expect(pelagica.lighting.incidentVectorX).toBeLessThan(0);
      expect(pelagica.lighting.rayColor).toEqual([195, 212, 188]);
      expect(pelagica.projection.sunNormalizedSkyX).toBeCloseTo(0.72, 4);

      // 3. Costa Urbana: noite urbana, sol ausente, lua ativa em 0.68
      expect(costaUrbana.astronomical.dominantSource).toBe("moon");
      expect(costaUrbana.astronomical.sunIntensity).toBe(0);
      expect(costaUrbana.astronomical.sunElevationRad).toBeLessThan(0);
      expect(costaUrbana.astronomical.moonIntensity).toBe(1);
      expect(costaUrbana.lighting.sunWeight).toBe(0);
      expect(costaUrbana.lighting.moonWeight).toBe(1);
      expect(costaUrbana.lighting.rayColor).toEqual([105, 182, 200]);
      expect(costaUrbana.projection.isSunDiskVisible).toBe(false);
      expect(costaUrbana.projection.activeSourceNormalizedSkyX).toBeCloseTo(0.68, 4);

      // 4. Cânions & Ressurgência: alvorada à esquerda, feixes inclinados para baixo-direita (ângulo < 0)
      expect(canyons.astronomical.dominantSource).toBe("sun");
      expect(canyons.astronomical.sunIntensity).toBeGreaterThan(0.7);
      expect(canyons.astronomical.moonIntensity).toBe(0);
      expect(canyons.astronomical.sunHorizontalDirection).toBeLessThan(0);
      expect(canyons.lighting.refractedIncidenceAngleRad).toBeLessThan(0);
      expect(canyons.lighting.rayColor).toEqual([215, 230, 190]);
      expect(canyons.projection.isSunDiskVisible).toBe(true);

      // 5. Santuário de Arraial: sol alto tropical, iluminação intensa e quase vertical
      expect(arraial.astronomical.dominantSource).toBe("sun");
      expect(arraial.astronomical.sunIntensity).toBe(1);
      expect(arraial.astronomical.sunElevationRad).toBeGreaterThan(0.85);
      expect(Math.abs(arraial.lighting.refractedIncidenceAngleRad)).toBeLessThan(0.05);
      expect(arraial.lighting.effectiveLightFactor).toBeGreaterThan(
        canyons.lighting.effectiveLightFactor
      );
      expect(arraial.lighting.rayColor).toEqual([165, 240, 232]);
      expect(arraial.projection.sunNormalizedSkyY).toBeLessThan(
        antartica.projection.sunNormalizedSkyY
      );
    });
  });

  describe("2. Quatro Janelas Canônicas de Transição e Continuidade nos Limites", () => {
    const transitionWindows = [
      { name: "Antártica -> Pelágica", start: 4200, end: 5800 },
      { name: "Pelágica -> Costa Urbana", start: 11000, end: 13000 },
      { name: "Costa Urbana -> Cânions", start: 18200, end: 20200 },
      { name: "Cânions -> Arraial", start: 24200, end: 25800 },
    ] as const;

    it("mantém igualdade exata antes/no início e no fim/após cada uma das 4 janelas canônicas", () => {
      for (const win of transitionWindows) {
        const beforeStart = evaluateSolarCycleState({ distanceInMeters: win.start - 1 });
        const atStart = evaluateSolarCycleState({ distanceInMeters: win.start });
        const atEnd = evaluateSolarCycleState({ distanceInMeters: win.end });
        const afterEnd = evaluateSolarCycleState({ distanceInMeters: win.end + 1 });

        expect(atStart.astronomical).toEqual(beforeStart.astronomical);
        expect(atStart.lighting).toEqual(beforeStart.lighting);
        expect(atStart.projection).toEqual(beforeStart.projection);

        expect(afterEnd.astronomical).toEqual(atEnd.astronomical);
        expect(afterEnd.lighting).toEqual(atEnd.lighting);
        expect(afterEnd.projection).toEqual(atEnd.projection);
      }
    });

    it("garante continuidade C¹ (sem quinas) nas bordas exatas das transições", () => {
      for (const win of transitionWindows) {
        const eps = 1e-3;
        const justBeforeStart = evaluateSolarCycleState({ distanceInMeters: win.start - eps });
        const justInsideStart = evaluateSolarCycleState({ distanceInMeters: win.start + eps });
        const justInsideEnd = evaluateSolarCycleState({ distanceInMeters: win.end - eps });
        const justAfterEnd = evaluateSolarCycleState({ distanceInMeters: win.end + eps });

        expect(
          Math.abs(
            justInsideStart.lighting.refractedIncidenceAngleRad -
              justBeforeStart.lighting.refractedIncidenceAngleRad
          )
        ).toBeLessThan(1e-6);

        expect(
          Math.abs(
            justAfterEnd.lighting.refractedIncidenceAngleRad -
              justInsideEnd.lighting.refractedIncidenceAngleRad
          )
        ).toBeLessThan(1e-6);
      }
    });
  });

  describe("3. Continuidade Angular e Troca Sol <-> Lua em Vale Crepuscular", () => {
    it("atinge o vale crepuscular neutro em 12.000m e 19.200m sem salto direcional", () => {
      const duskValley = evaluateSolarCycleState({ distanceInMeters: 12000 });
      expect(duskValley.lighting.sunWeight).toBe(0);
      expect(duskValley.lighting.moonWeight).toBe(0);
      expect(duskValley.astronomical.dominantSource).toBe("twilight_valley");
      expect(duskValley.lighting.refractedIncidenceAngleRad).toBe(0);
      expect(duskValley.lighting.incidentVectorX).toBe(0);
      expect(duskValley.lighting.incidentVectorY).toBe(1);
      expect(duskValley.projection.activeSourceNormalizedSkyX).toBe(0.5);

      const dawnValley = evaluateSolarCycleState({ distanceInMeters: 19200 });
      expect(dawnValley.lighting.sunWeight).toBe(0);
      expect(dawnValley.lighting.moonWeight).toBe(0);
      expect(dawnValley.astronomical.dominantSource).toBe("twilight_valley");
      expect(dawnValley.lighting.refractedIncidenceAngleRad).toBe(0);
      expect(dawnValley.lighting.incidentVectorX).toBe(0);
      expect(dawnValley.lighting.incidentVectorY).toBe(1);
      expect(dawnValley.projection.activeSourceNormalizedSkyX).toBe(0.5);
    });

    it("mantém variação angular suave metro a metro em toda a rota (0m a 30.000m), inclusive na inversão Lua (direita) -> Sol (esquerda)", () => {
      let previous = evaluateSolarCycleState({ distanceInMeters: 0 });
      assertAllFieldsFinite(previous);

      let maxAngleDelta = 0;
      let maxSourceXDelta = 0;
      let minIncidentVectorY = 1;
      let maxNormError = 0;
      let allFinite = true;

      for (let dist = 10; dist <= 30000; dist += 10) {
        const current = evaluateSolarCycleState({ distanceInMeters: dist });
        const { astronomical, lighting, projection } = current;

        if (
          !Number.isFinite(astronomical.normalizedTimeOfDay) ||
          !Number.isFinite(astronomical.sunElevationRad) ||
          !Number.isFinite(astronomical.sunHorizontalDirection) ||
          !Number.isFinite(astronomical.sunIntensity) ||
          !Number.isFinite(lighting.refractedIncidenceAngleRad) ||
          !Number.isFinite(lighting.incidentVectorX) ||
          !Number.isFinite(lighting.incidentVectorY) ||
          !Number.isFinite(lighting.effectiveLightFactor) ||
          !Number.isFinite(projection.sunNormalizedSkyX) ||
          !Number.isFinite(projection.sunNormalizedSkyY) ||
          !Number.isFinite(projection.activeSourceNormalizedSkyX)
        ) {
          allFinite = false;
        }

        const normError = Math.abs(
          Math.hypot(lighting.incidentVectorX, lighting.incidentVectorY) - 1.0
        );
        if (normError > maxNormError) {
          maxNormError = normError;
        }
        if (lighting.incidentVectorY < minIncidentVectorY) {
          minIncidentVectorY = lighting.incidentVectorY;
        }

        const angleDelta = Math.abs(
          lighting.refractedIncidenceAngleRad - previous.lighting.refractedIncidenceAngleRad
        );
        const sourceXDelta = Math.abs(
          projection.activeSourceNormalizedSkyX - previous.projection.activeSourceNormalizedSkyX
        );

        if (angleDelta > maxAngleDelta) {
          maxAngleDelta = angleDelta;
        }
        if (sourceXDelta > maxSourceXDelta) {
          maxSourceXDelta = sourceXDelta;
        }
        previous = current;
      }

      // Valida os 3.001 pontos amostrados sem o overhead de 96.000 wrappers de expect() do Vitest
      expect(allFinite).toBe(true);
      expect(maxNormError).toBeLessThan(1e-6);
      expect(minIncidentVectorY).toBeGreaterThanOrEqual(0.866);
      expect(maxAngleDelta).toBeLessThan(0.02);
      expect(maxSourceXDelta).toBeLessThan(0.02);
    });

    it("trata vetores/fontes em lados opostos e pesos quase nulos com estabilidade numérica em blendCelestialLightingDirections", () => {
      // Caso 1: Pesos exatamente zero
      const zeroBlend = blendCelestialLightingDirections(-0.4, 0.4, 0.2, 0.8, 0, 0);
      expect(zeroBlend.refractedIncidenceAngleRad).toBe(0);
      expect(zeroBlend.incidentVectorX).toBe(0);
      expect(zeroBlend.incidentVectorY).toBe(1);
      expect(zeroBlend.dominantSource).toBe("twilight_valley");

      // Caso 2: Pesos sub-limiar (1e-9) com ângulos opostos
      const tinyBlend = blendCelestialLightingDirections(-0.5, 0.5, 0.15, 0.85, 1e-9, 1e-9);
      expect(tinyBlend.refractedIncidenceAngleRad).toBe(0);
      expect(Math.hypot(tinyBlend.incidentVectorX, tinyBlend.incidentVectorY)).toBeCloseTo(1, 6);

      // Caso 3: Fontes perfeitamente opostas com pesos iguais (0.5 e 0.5)
      const oppositeEqual = blendCelestialLightingDirections(-0.45, 0.45, 0.25, 0.75, 0.5, 0.5);
      expect(oppositeEqual.refractedIncidenceAngleRad).toBeCloseTo(0, 6);
      expect(oppositeEqual.incidentVectorX).toBeCloseTo(0, 6);
      expect(oppositeEqual.incidentVectorY).toBeCloseTo(1, 6);
      expect(oppositeEqual.activeSourceNormalizedSkyX).toBeCloseTo(0.5, 6);
    });
  });

  describe("4. Refração de Snell e Prova Algébrica de Divergência em Perspectiva", () => {
    it("limita o ângulo refratado na água a ±30° (±0.5236 rad) e respeita a convenção de sinais do PixiJS", () => {
      const leftSourceAngle = calculateRefractedWaterAngleRad(-0.8, 0.25);
      const rightSourceAngle = calculateRefractedWaterAngleRad(0.8, 0.25);
      const zenithAngle = calculateRefractedWaterAngleRad(0, 1.2);

      expect(leftSourceAngle).toBeLessThan(0);
      expect(rightSourceAngle).toBeGreaterThan(0);
      expect(leftSourceAngle).toBeCloseTo(-rightSourceAngle, 6);
      expect(zenithAngle).toBeCloseTo(0, 6);
      expect(Math.abs(leftSourceAngle)).toBeLessThanOrEqual(0.5236);
    });

    it("comprova que feixes à esquerda e à direita da fonte luminosa divergem com a profundidade em todos os biomas", () => {
      const checkpoints = [1500, 8000, 15500, 22000, 28000];
      const screenLeft = 1000;
      const screenWidth = 1280;
      const rayDepthLength = 760;

      for (const distanceInMeters of checkpoints) {
        const snapshot = evaluateSolarCycleState({ distanceInMeters });
        const sourceWorldX =
          screenLeft + screenWidth * snapshot.projection.activeSourceNormalizedSkyX;

        const leftRaySurfaceX = sourceWorldX - 240;
        const rightRaySurfaceX = sourceWorldX + 240;

        const leftRotationRad = calculatePerspectiveRayRotationRad(
          snapshot,
          leftRaySurfaceX,
          screenLeft,
          screenWidth
        );
        const rightRotationRad = calculatePerspectiveRayRotationRad(
          snapshot,
          rightRaySurfaceX,
          screenLeft,
          screenWidth
        );

        // No PixiJS (+Y para baixo), a coordenada X da base de um feixe de comprimento L é: x_base = x_top - L * sin(theta)
        const leftRayBottomX = leftRaySurfaceX - rayDepthLength * Math.sin(leftRotationRad);
        const rightRayBottomX = rightRaySurfaceX - rayDepthLength * Math.sin(rightRotationRad);

        const surfaceSeparation = rightRaySurfaceX - leftRaySurfaceX;
        const bottomSeparation = rightRayBottomX - leftRayBottomX;

        expect(bottomSeparation).toBeGreaterThan(surfaceSeparation);
      }
    });
  });

  describe("5. Segurança de Buffers, Imutabilidade por Padrão e Determinismo", () => {
    it("produz snapshots idênticos para entradas idênticas (determinismo estrito)", () => {
      const snap1 = evaluateSolarCycleState({
        distanceInMeters: 6420,
        elapsedSeconds: 47.5,
        isReducedMotion: false,
      });
      const snap2 = evaluateSolarCycleState({
        distanceInMeters: 6420,
        elapsedSeconds: 47.5,
        isReducedMotion: false,
      });

      expect(snap1).toEqual(snap2);
    });

    it("retorna snapshots independentes quando targetBuffer é omitido, impedindo sobrescrita e aliasing de rayColor", () => {
      const polarSnap = evaluateSolarCycleState({ distanceInMeters: 1500 });
      const polarColorCopy = [...polarSnap.lighting.rayColor];
      const polarAngle = polarSnap.lighting.refractedIncidenceAngleRad;

      // Segunda chamada em outro bioma NÃO pode alterar polarSnap
      const urbanSnap = evaluateSolarCycleState({ distanceInMeters: 15500 });

      expect(polarSnap).not.toBe(urbanSnap);
      expect(polarSnap.lighting.rayColor).not.toBe(urbanSnap.lighting.rayColor);
      expect(polarSnap.lighting.rayColor).toEqual(polarColorCopy);
      expect(polarSnap.lighting.refractedIncidenceAngleRad).toBe(polarAngle);
    });

    it("escreve in-place apenas quando targetBuffer explícito é fornecido e isola instâncias de SolarCycleController", () => {
      const explicitBuffer = createMutableSolarCycleBuffer();
      const returnedRef = evaluateSolarCycleState({ distanceInMeters: 8000 }, explicitBuffer);
      expect(returnedRef).toBe(explicitBuffer);

      const controllerA = createSolarCycleController({ initialDistanceInMeters: 1500 });
      const controllerB = createSolarCycleController({ initialDistanceInMeters: 28000 });

      const snapA1 = controllerA.getSnapshot();
      const snapB1 = controllerB.getSnapshot();

      expect(snapA1).not.toBe(snapB1);
      expect(snapA1.lighting.rayColor).toEqual([120, 195, 235]);
      expect(snapB1.lighting.rayColor).toEqual([165, 240, 232]);

      // Atualização in-place em controllerA mantém a identidade do seu buffer sem afetar controllerB
      const snapA2 = controllerA.update(0.016, 1600);
      expect(snapA2).toBe(snapA1);
      expect(controllerB.getSnapshot().distanceInMeters).toBe(28000);
      expect(controllerB.getSnapshot().lighting.rayColor).toEqual([165, 240, 232]);
    });
  });

  describe("6. Passagem de Tempo Híbrida, Pausa, Reinício, Reverso, Teletransporte e Movimento Reduzido", () => {
    it("preserva a identidade de cada bioma mesmo com o jogador parado por longos períodos (saturação tanh)", () => {
      // Antártica após 1 hora parado continua polar e diurna
      const polarLongIdle = evaluateSolarCycleState({
        distanceInMeters: 2000,
        elapsedSeconds: 3600,
      });
      expect(polarLongIdle.astronomical.dominantSource).toBe("sun");
      expect(polarLongIdle.astronomical.sunElevationRad).toBeGreaterThan(0.3);
      expect(polarLongIdle.projection.isSunDiskVisible).toBe(true);

      // Costa Urbana após 1 hora parado continua 100% noturna
      const urbanLongIdle = evaluateSolarCycleState({
        distanceInMeters: 15000,
        elapsedSeconds: 3600,
      });
      expect(urbanLongIdle.astronomical.dominantSource).toBe("moon");
      expect(urbanLongIdle.astronomical.sunIntensity).toBe(0);
      expect(urbanLongIdle.projection.isSunDiskVisible).toBe(false);
    });

    it("congela a evolução temporal durante pausa, retoma sem salto e zera no reset()", () => {
      const controller = createSolarCycleController({ initialDistanceInMeters: 2000 });

      controller.update(0.1, 2000, { isPaused: false });
      const elapsedBeforePause = controller.getSnapshot().elapsedSeconds;
      expect(elapsedBeforePause).toBeCloseTo(0.1, 5);

      // Durante a pausa, elapsedSeconds não avança
      controller.update(0.1, 2000, { isPaused: true });
      controller.update(0.1, 2000, { isPaused: true });
      expect(controller.getSnapshot().elapsedSeconds).toBeCloseTo(elapsedBeforePause, 5);

      // Retomada avança normalmente a partir do ponto pausado
      controller.update(0.05, 2050, { isPaused: false });
      expect(controller.getSnapshot().elapsedSeconds).toBeCloseTo(elapsedBeforePause + 0.05, 5);

      // Reset reinicia tempo e distância
      const afterReset = controller.reset(120);
      expect(afterReset.elapsedSeconds).toBe(0);
      expect(afterReset.distanceInMeters).toBe(120);
    });

    it("desativa deriva temporal e sway quando isReducedMotion está ativo", () => {
      const reducedAtT0 = evaluateSolarCycleState({
        distanceInMeters: 7500,
        elapsedSeconds: 0,
        isReducedMotion: true,
      });
      const reducedAtT500 = evaluateSolarCycleState({
        distanceInMeters: 7500,
        elapsedSeconds: 500,
        isReducedMotion: true,
      });

      expect(reducedAtT0.lighting.swayScale).toBe(0);
      expect(reducedAtT500.lighting.swayScale).toBe(0);
      expect(reducedAtT500.astronomical).toEqual(reducedAtT0.astronomical);
      expect(reducedAtT500.lighting).toEqual(reducedAtT0.lighting);
      expect(reducedAtT500.projection).toEqual(reducedAtT0.projection);
    });

    it("suporta deslocamento reverso, teletransporte entre biomas e pontos de spawn do Desafio Rápido (120m, 12.200m, 19.200m)", () => {
      const controller = createSolarCycleController({ initialDistanceInMeters: 120 });
      expect(controller.getSnapshot().astronomical.dominantSource).toBe("sun");

      // Spawn Costa Urbana (12.200m + offset de câmera ~12.400m)
      const quickUrban = controller.setDistance(12400);
      assertAllFieldsFinite(quickUrban);
      expect(quickUrban.lighting.moonWeight).toBeGreaterThan(0);
      expect(quickUrban.lighting.sunWeight).toBe(0);

      // Spawn Cânions / Arraial (19.200m + offset de câmera ~19.400m)
      const quickDawn = controller.setDistance(19400);
      assertAllFieldsFinite(quickDawn);
      expect(quickDawn.lighting.sunWeight).toBeGreaterThan(0);
      expect(quickDawn.lighting.moonWeight).toBe(0);

      // Teletransporte para Arraial (28.000m) e recuo para Pelágica (8.000m)
      const sanctuary = controller.setDistance(28000);
      expect(sanctuary.lighting.rayColor).toEqual([165, 240, 232]);

      const reverseToPelagic = controller.setDistance(8000);
      expect(reverseToPelagic.lighting.rayColor).toEqual([195, 212, 188]);
      expect(reverseToPelagic.lighting.refractedIncidenceAngleRad).toBeGreaterThan(0);
    });

    it("resiste a entradas extremas, fora de faixa, NaN e Infinity sem produzir valores inválidos", () => {
      const extremeInputs = [
        { distanceInMeters: -5000, elapsedSeconds: -100 },
        { distanceInMeters: 45000, elapsedSeconds: 1e6 },
        { distanceInMeters: Number.NaN, elapsedSeconds: Number.NaN },
        { distanceInMeters: Number.POSITIVE_INFINITY, elapsedSeconds: Number.POSITIVE_INFINITY },
        { distanceInMeters: Number.NEGATIVE_INFINITY, elapsedSeconds: Number.NEGATIVE_INFINITY },
      ];

      for (const input of extremeInputs) {
        const snapshot = evaluateSolarCycleState(input);
        assertAllFieldsFinite(snapshot);
      }
    });
  });
});

describe("TASK-SOLAR-3: Provedor de snapshot solar compartilhado por instância", () => {
  it("reavalia apenas quando a distância muda e reutiliza o buffer privado da instância", () => {
    const provider = createSharedSolarSnapshotProvider();
    const first = provider(1500);
    const sameDistance = provider(1500);
    expect(sameDistance).toBe(first);

    const expected = evaluateSolarCycleState({ distanceInMeters: 1500 });
    expect(first.lighting.refractedIncidenceAngleRad).toBe(
      expected.lighting.refractedIncidenceAngleRad
    );
    expect(first.projection.sunNormalizedSkyX).toBe(expected.projection.sunNormalizedSkyX);

    const moved = provider(8000);
    expect(moved).toBe(first);
    expect(moved.distanceInMeters).toBe(8000);
    expect(moved.lighting.rayColor).toEqual([195, 212, 188]);
  });

  it("isola provedores distintos e respeita a preferência de movimento reduzido", () => {
    let reduced = false;
    const providerA = createSharedSolarSnapshotProvider(() => reduced);
    const providerB = createSharedSolarSnapshotProvider();

    const a = providerA(8000);
    const b = providerB(28000);
    expect(a).not.toBe(b);
    expect(a.distanceInMeters).toBe(8000);
    expect(b.distanceInMeters).toBe(28000);

    expect(providerA(8000).lighting.swayScale).toBeGreaterThan(0);
    reduced = true;
    expect(providerA(8000).lighting.swayScale).toBe(0);
  });
});
