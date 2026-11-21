# AUDITORIA TÉCNICA E PLANO DE IMPLEMENTAÇÃO — TASK-SOLAR-0 (REVISÃO 0.1)

## Sistema Solar Direcional e Iluminação Submarina — Micro Splash

> **Status:** Auditoria somente leitura e revisão técnica (`TASK-SOLAR-0.1`) concluídas. Nenhum arquivo de código de produção, teste, configuração ou asset foi modificado e nenhum comando Git foi executado. Aguardando aprovação explícita para iniciar a `TASK-SOLAR-1`.

---

## 1. Diagnóstico da Arquitetura Atual

### 1.1 Mapa Técnico dos Subsistemas Auditados

| Módulo                                                                                                                         | Responsabilidade Atual                                                                                                                                                | Entradas / Saídas                                                                                                                        | Sistema de Coordenadas                                                                                   | Dependências Principais                                                            | Ciclo de Atualização                                                                                   | Alocações / Reconstruções                                                                                                                                                                        | Contratos Públicos a Preservar                                                                                                                                                    | Riscos na Integração Solar                                                                                                                                                                                                        |
| :----------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [lightRaysSystem.ts](../src/systems/lightRaysSystem.ts)                                                                        | Instancia e anima 15 feixes volumétricos (`god_ray`, `z=6`) e 10 segmentos cáusticos (`caustic_surface`, `z=1`).                                                      | **In:** `IRenderEngine \| LegacyContext`, `cameraX`. **Out:** `void` (sem `destroy()`).                                                  | **Mundo ancorado à câmera** (`screenLeft = camX - screenW/2`, `y = SEA_LEVEL = 80`) em `worldContainer`. | `GAME_CONFIG`, `spatialCullingSystem`, `cameraSystem`, `volumetricRayGeometry`.    | Direto no `PixiRenderTicker` (`getTicker().add`) ou `legacyCtx.onUpdate`.                              | Reconstrói **60 polígonos** (`node.clear()` + `drawPolygon` nos 15 nós) quando algum canal RGB varia `>= 4`. `screenWidth` congelado no setup.                                                   | `calculateGodRayWidth(rayIndex)` (`[8, 18]`), `setupLightRaysSystem(engineOrContext)` (compatível com nativo + legacy bridge e `kioskMode.ts`).                                   | **Vazamento de lifecycle** (não retorna `destroy()`, ticker não é cancelado em `onSceneLeave`); não respeita pausa nem `isReducedMotion()`; `IGraphicsNode` não declara `setTint()`.                                              |
| [volumetricRayGeometry.ts](../src/utils/volumetricRayGeometry.ts)                                                              | Módulo puro: define perfil trapezoidal cônico (4 segmentos, `760px`) e interpola cor/escala/opacidade por bioma.                                                      | **In:** `baseWidth`, `cameraXPosition`. **Out:** `RayGeometryProfile`, `Vector2D[]`, `BiomeAtmosphericLight`.                            | **Local** relativo à superfície `(0, 0)` crescendo em `+Y`.                                              | Apenas tipo `Vector2D`. Zero dependência gráfica.                                  | Chamado a cada frame por `lightRaysSystem` (`resolveBiomeLightColor`).                                 | `resolveBiomeLightColor` reutiliza buffer mutável global de módulo (`reusableLightState`, `reusableRayColor`). `getRaySegmentPolygonVertices` aloca array de 4 pontos apenas no desenho/rebuild. | `createVolumetricRayProfile`, `getRaySegmentPolygonVertices`, `resolveBiomeLightColor` (reuso de referência `refA === refB`, cores exatas de núcleo e transição em `5000m`).      | `reusableLightState` é mutável e global ao módulo: consumidores do sistema solar **não devem** reter referências diretas a `reusableRayColor`.                                                                                    |
| [celestialBodyRenderer.ts](../src/systems/sky/celestialBodyRenderer.ts)                                                        | Cria e atualiza `sunsetBands` (5 faixas, `z=-9.5`), `stars` (28, `z=-9`), `moon` (`disk` `z=-9`, `halo` `z=-9.2`, 5 `reflections` `z=2`). **Não possui Sol.**         | **In:** `camX`, `screenLeft`, `screenW`, `time`. **Out:** mutação de `CelestialSystemElements`.                                          | **Mundo ancorado à câmera** no `worldContainer`. Céu confinado a `y ∈ [0, 80]`.                          | `GAME_CONFIG`, `skyObjectRenderer`, `biomeTransitionSystem`.                       | Chamado por `parallaxSkySystem` via `PixiRenderTicker`.                                                | Zero alocações por frame; texturas estáticas cacheadas (`resolution: 0.5, scaleMode: "nearest"`); dirty-checks no `PixiSkyNodeProxy`.                                                            | `MOON_REFLECTION_CONFIGS`, `createCelestialElements`, `updateCelestialElements`, formato de `moon` e `sunsetBands` (`phase29_atmosphere_sky.test.ts`).                            | Faixa de céu tem apenas **`80px` de altura** (`SEA_LEVEL = 80`); janelas de `sunsetIntensity` (`4400–5600 / 11000–12400`) e `nightIntensity` (`11400–12800 / 18200–19600`) são sub-intervalos das janelas de `BIOME_COLOR_STOPS`. |
| [parallaxSkySystem.ts](../src/systems/parallaxSkySystem.ts)                                                                    | Orquestra corpos celestes, 7 nuvens (`z=-8`) e 10 aves (`z=-7`).                                                                                                      | **In:** `IRenderEngine \| LegacyContext`. **Out:** `ParallaxSkySystem` (com `destroy()`).                                                | **Mundo ancorado à câmera** (nuvens e estrelas com wrap modular) + **Mundo absoluto** (aves).            | `cameraSystem`, `cloudLayerRenderer`, `celestialBodyRenderer`, `skyFaunaRenderer`. | Direto no `PixiRenderTicker` ou `legacyCtx.onUpdate`.                                                  | Zero alocações por frame; libera `bakedTextureCache` no `destroy()`.                                                                                                                             | `ParallaxSkySystem` (`clouds`, `stars`, `birds`, `moon`, `sunsetBands`, `destroy`).                                                                                               | Roda no `PixiRenderTicker` fora do `SystemRunner` (continua avançando `time` durante pausa didática); `screenW` congelado no setup.                                                                                               |
| [auroraSystem.ts](../src/systems/auroraSystem.ts)                                                                              | Renderiza 6 cortinas da Aurora Austral (`z=-9`) na Antártica (`fadeOut: 4200–5400m`).                                                                                 | **In:** `engineOrContext`. **Out:** `AuroraSystem` (`ribbons`, `destroy`).                                                               | **Mundo ancorado à câmera** (`y ∈ [6, 18]`).                                                             | `cameraSystem`, `biomeTransitionSystem`.                                           | Direto no `PixiRenderTicker` ou `onUpdate`.                                                            | `PixiAuroraRibbonProxy.pos` aloca wrapper `{ get x, get y }` no acesso.                                                                                                                          | `setupAuroraSystem` (`6` ribbons, ativo em `2000m`, `0` em `8000m`).                                                                                                              | Sobreposição de `z=-9` com o novo Sol polar: o Sol deve ficar atrás das cortinas de aurora (`z = -9.3 / -9.1`) e das nuvens (`-8`).                                                                                               |
| [oceanEnvironment.ts](../src/systems/oceanEnvironment.ts)                                                                      | Interpola `bgColor`, `surfaceColor`, `floorColor`, `skyColor` via smoothstep usando `BIOME_COLOR_STOPS`.                                                              | **In:** `distance` (`playerXPosition`). **Out:** `OceanColorsResult` + mutação de `background`, `waterSurface`, `oceanFloor`, `skyBand`. | Escalar 1D (`distance` em metros, `0..30000`).                                                           | `BIOME_COLOR_STOPS`, `GAME_CONFIG`.                                                | Chamado na fase `"render"` do `SystemRunner` via `sceneBackdrop.update`.                               | Dirty-check de `5m` (`isOceanColorDirty`); cache global de módulo (`lastEvaluatedDistance`).                                                                                                     | `getCurrentBiome`, `getColorsAtDistance` (**cores RGB exatas nos núcleos testadas em `visuals.test.ts`**), `updateOceanColors`, `resetOceanColorsCache`.                          | Usa `playerXPosition`, enquanto céu/raios/aurora usam `cameraXPosition` (defasagem de `±200px`). Cache global não é resetado em `gameScene.enter`.                                                                                |
| [biomeTransitionSystem.ts](../src/systems/biomeTransitionSystem.ts)                                                            | Utilitário puro de curvas `smoothstep` simétricas (`300m`) e assimétricas (`fadeInStart..fadeOutEnd`).                                                                | **In:** `x` e limites. **Out:** fator `[0, 1]`.                                                                                          | Escalar 1D (mundo em metros).                                                                            | Nenhuma.                                                                           | Sob demanda.                                                                                           | Zero alocações.                                                                                                                                                                                  | `calculateBiomeTransitionFactor`, `calculateAsymmetricTransitionFactor`.                                                                                                          | Reutilizável diretamente no `solarCycleSystem` para curvas `C¹` contínuas.                                                                                                                                                        |
| [biomeLifecycleManager.ts](../src/systems/biomeLifecycleManager.ts)                                                            | Ativa/desativa subsistemas regionais com histerese de `500m`.                                                                                                         | **In:** `playerX`. **Out:** callbacks `activate()` / `deactivate()`.                                                                     | Escalar 1D (mundo).                                                                                      | Nenhuma.                                                                           | Fase `"culling"` do `SystemRunner`.                                                                    | Zero alocações no `update()`.                                                                                                                                                                    | `BiomeLifecycleManager`, `init/get/setBiomeLifecycleManager`.                                                                                                                     | Não deve gerenciar o ciclo de vida do sistema solar (que é global `0..30000m`).                                                                                                                                                   |
| [gameScene.ts](../src/scenes/gameScene.ts) & [gameSceneBackdrop.ts](../src/scenes/gameSceneBackdrop.ts)                        | Orquestra inicialização, `SystemRunner` (`input→physics→ai→collision→culling→render`), câmera única (`Y` fixo em `height/2`), modos de jogo e `skyBand`/`oceanFloor`. | **In:** `GameOptions` (`mode`, `startBiome`, `seed`). **Out:** `IScene`.                                                                 | Mundo (`worldContainer`) + Tela (`screenContainer`). `camScale` travado em `1.0`.                        | Todos os subsistemas da campanha.                                                  | `IScene.update(clampedDt)` -> `SystemRunner.run(dt)` (respeita `presentationMode.isDidacticPaused()`). | `skyBand` (`z=-10`) e `oceanFloor` (`z=0`) criados uma vez e reposicionados em `cameraX - screenW`.                                                                                              | `createGameScene`, `synchronizeGameSceneCameraTracking`, `createGameSceneBackdrop`.                                                                                               | `setupLightRaysSystem(k)` (linha 536) não tem cleanup registrado; `quick_challenge` spawna em `120`, `12200` (meio da transição) e `19200` (início de Cânions).                                                                   |
| [INTERFACE_CONTRACTS.ts](../src/engine/contracts/INTERFACE_CONTRACTS.ts) & [PixiNodes.ts](../src/engine/adapters/PixiNodes.ts) | Contratos e adaptadores concretos de `IRenderEngine`, `IRenderNode`, `ISpriteNode`, `IGraphicsNode` e `ITextNode`.                                                    | **In:** primitivas geométricas e estilos. **Out:** nós PixiJS v8 encapsulados.                                                           | Mundo (`worldContainer`, `z=0`) e Tela (`screenContainer`, `z=100`).                                     | `pixi.js` (isolado na camada de adaptadores).                                      | Via `PixiRenderTicker`.                                                                                | `parseColor` possui cache LRU de 512 cores; `drawPolygon` aloca `flatPoints` a cada chamada.                                                                                                     | `IGraphicsNode` declara apenas `clear`, `drawRect`, `drawRoundedRect`, `drawCircle`, `drawPolygon`, `drawLine` (**não possui `setTint`**; apenas `ISpriteNode` possui `setTint`). | Qualquer uso de `setTint` em `IGraphicsNode` quebraria a tipagem e os mocks de teste caso não seja tratado como extensão opcional com fallback.                                                                                   |
| [menuOceanBackdrop.ts](../src/ui/menuOceanBackdrop.ts) _(avaliação de reuso)_                                                  | Fundo contemplativo fixo em `screenContainer` com halo solar pixelado e 8 raios em leque divergente de 6 segmentos.                                                   | **In:** `screenWidth`, `screenHeight`. **Out:** `MenuOceanBackdropHandle`.                                                               | **Espaço de tela** (`screenContainer`).                                                                  | `accessibilitySystem`, `volumetricRayGeometry`.                                    | `PixiRenderTicker` (pausa se `isReducedMotion()`).                                                     | Zero alocações por frame.                                                                                                                                                                        | Isolado no menu principal (não acoplar à campanha).                                                                                                                               | **Técnicas reutilizáveis:** (1) PRNG determinístico (`createDeterministicRng`), (2) leque com sinal de rotação divergente correto, (3) respeito a `isReducedMotion()`.                                                            |

### 1.2 Mapa de Camadas (`zIndex`) no `worldContainer`

- `-10.0`: `skyBand` ([gameSceneBackdrop.ts#L194](../src/scenes/gameSceneBackdrop.ts#L194))
- `-9.5`: `sunsetBands` ([celestialBodyRenderer.ts#L53](../src/systems/sky/celestialBodyRenderer.ts#L53))
- `-9.3`: _(Proposto)_ `sunHalo` (atrás da aurora, estrelas, nuvens e aves; à frente de `skyBand` e `sunsetBands`)
- `-9.2`: `moonHalo` ([celestialBodyRenderer.ts#L104](../src/systems/sky/celestialBodyRenderer.ts#L104))
- `-9.1`: _(Proposto)_ `sunDisk`
- `-9.0`: `stars`, `moonDisk`, `aurora` ([celestialBodyRenderer.ts#L74-L92](../src/systems/sky/celestialBodyRenderer.ts#L74-L92), [auroraSystem.ts#L146](../src/systems/auroraSystem.ts#L146))
- `-8.0`: `clouds` ([cloudLayerRenderer.ts#L167](../src/systems/sky/cloudLayerRenderer.ts#L167))
- `-7.0`: `birds` ([skyFaunaRenderer.ts#L58-L90](../src/systems/sky/skyFaunaRenderer.ts#L58-L90))
- `0.0`: `oceanFloor`
- `1.0`: `waterSurface` segmentos, `caustics`, `dynamicShadow`, `playerCaustics`
- `2.0`: `waterSurface` espuma, `moonReflections` e _(Proposto)_ `sunReflections`
- `4.0`: `abyssalFog`
- `6.0`: `godRays` ([lightRaysSystem.ts#L127](../src/systems/lightRaysSystem.ts#L127))
- `screenContainer` (`z=100` global): `depthDarkness` (`z=8` local)

---

## 2. Causas Técnicas da Distribuição e Orientação Incoerentes dos Raios

A inspeção de [lightRaysSystem.ts#L117-L227](../src/systems/lightRaysSystem.ts#L117-L227) revelou **cinco defeitos estruturais combinados**:

1. **Ângulo acoplado ao índice do raio, quebrado pelo wrap-around de parallax (causa principal):**
   - Na criação ([lightRaysSystem.ts#L119](../src/systems/lightRaysSystem.ts#L119)), cada raio recebe um ângulo estático `baseAngleDeg = -18 + index * 2.6` (`-18.0°` para `index = 0` até `+18.4°` para `index = 14`).
   - No loop ([lightRaysSystem.ts#L206-L215](../src/systems/lightRaysSystem.ts#L206-L215)), `rawOffset = (data.baseXOffset - parallaxDrift + wrapSpan) % wrapSpan` faz os raios reciclarem da borda esquerda para a direita conforme `cameraXPosition` avança — **mantendo o `angleOffsetDeg` original**.
   - Quando o raio `0` (`-18°`) dá a volta para a extrema direita e o raio `14` (`+18.4°`) migra para a esquerda, os feixes se cruzam em "X" e invertem a direção aparente a cada ciclo de parallax.
2. **Sinal de rotação invertido em relação ao eixo `+Y` para baixo (leque convergente em "V"):**
   - Em PixiJS (`+X` direita, `+Y` baixo), um polígono desenhado de `y = 0` a `y = +760` rotacionado por ângulo **positivo** (`+θ`) desloca sua base para **baixo-esquerda** (`Δx = -y · sin θ < 0`), e por ângulo **negativo** (`-θ`) desloca sua base para **baixo-direita** (`Δx = -y · sin θ > 0`).
   - Como `index = 0` (esquerda) usa `-18°` (inclina para a direita/centro) e `index = 14` (direita) usa `+18.4°` (inclina para a esquerda/centro), os feixes **convergem para baixo em formato de "V"** em vez de divergirem da fonte luminosa superior.
3. **Ausência completa de fonte solar (lógica e visual):**
   - [celestialBodyRenderer.ts](../src/systems/sky/celestialBodyRenderer.ts) renderiza apenas faixas de pôr do sol, estrelas e lua (em `moonX = screenLeft + screenW * 0.68`). Não há cálculo de elevação/direção solar nem disco/halo solar no céu, e `lightRaysSystem.ts` não compartilha estado com o céu.
4. **Espaçamento aritmético rígido + salto de borda em `x < 16`:**
   - `baseXOffset = -60 + index * (screenWidth / 14 + 10)` cria grade uniforme com colisão modular entre `index = 0` e `index = 14` em `wrapSpan = screenWidth + 140` e teleporte abrupto `currentRayX < 16 ? currentRayX + wrapSpan : currentRayX` ([lightRaysSystem.ts#L216](../src/systems/lightRaysSystem.ts#L216)).
5. **Diferença de coordenada de referência (`playerXPosition` vs `cameraXPosition`):**
   - [gameSceneBackdrop.ts#L231](../src/scenes/gameSceneBackdrop.ts#L231) alimenta `oceanEnvironment` com `playerXPosition`, enquanto céu, raios, aurora e névoa usam `cameraXPosition` (deslocada `±200px` conforme a orientação da baleia).

---

## 3. Arquitetura do Modelo Solar e Separação de Responsabilidades

### 3.1 Isolamento Estrito do Domínio (`solarCycleSystem.ts`)

O módulo `src/systems/solarCycleSystem.ts` será **100% puro e determinístico**:

- **Proibido importar ou referenciar:** `pixi.js`, `IRenderEngine`, `IRenderNode`, `IGraphicsNode`, `window`, `document`, `Date.now()`, `performance.now()`, `cameraSystem`, `accessibilitySystem` ou estado global de cena.
- **Entradas explícitas:** recebe apenas valores numéricos e flags primitivas (`distanceInMeters`, `elapsedSeconds`, `isReducedMotion`).
- **Independência de resolução:** todas as saídas espaciais são adimensionais/normalizadas (`[0, 1]` ou `[-1, 1]`) e todos os ângulos são expressos exclusivamente em **radianos (`rad`)**.

### 3.2 As Três Camadas Conceituais do Estado Solar

Para evitar abstrações excessivas mantendo tipagem explícita e coesa, o snapshot `SolarCycleSnapshot` organiza-se em três subestruturas somente-leitura:

```ts
export type DominantCelestialSource = "sun" | "moon" | "twilight_valley";

/** 1. Estado astronômico estilizado (independente de câmera e tela) */
export interface AstronomicalSolarState {
  readonly normalizedTimeOfDay: number; // [0, 1): 0.0=meia-noite, 0.25=alvorada, 0.5=meio-dia, 0.75=pôr do sol
  readonly sunElevationRad: number; // [-0.32, +1.05] rad (~-18° a +60°)
  readonly sunHorizontalDirection: number; // [-1, +1]: < 0 fonte à esquerda; > 0 fonte à direita
  readonly sunIntensity: number; // [0, 1]
  readonly moonElevationRad: number; // ~0.91 rad (~52°)
  readonly moonHorizontalDirection: number; // +0.36 (coerente com Lua em 0.68 da largura)
  readonly moonIntensity: number; // [0, 1]
  readonly dominantSource: DominantCelestialSource;
}

/** 2. Estado de iluminação submarina direcional (após refração ar-água) */
export interface UnderwaterDirectionalLightingState {
  readonly refractedIncidenceAngleRad: number; // Rotação base no PixiJS (+Y para baixo), [-0.52, +0.52] rad
  readonly incidentVectorX: number; // -Math.sin(refractedIncidenceAngleRad)
  readonly incidentVectorY: number; // +Math.cos(refractedIncidenceAngleRad) >= 0.866 > 0
  readonly rayColor: readonly [number, number, number]; // Cópia segura por valor [R, G, B]
  readonly surfaceGlowColor: readonly [number, number, number]; // [R, G, B] para reflexos/cáusticos
  readonly effectiveLightFactor: number; // [0.012, 0.08]
  readonly sunWeight: number; // [0, 1]
  readonly moonWeight: number; // [0, 1]
  readonly widthScale: number;
  readonly lengthScale: number;
  readonly angleSpreadScale: number;
  readonly swayScale: number;
}

/** 3. Projeção visual normalizada (a posição na viewport é derivada do estado lógico) */
export interface CelestialProjectionHints {
  readonly sunNormalizedSkyX: number; // [0.12, 0.88] na largura da viewport
  readonly sunNormalizedSkyY: number; // [0, 1] dentro da faixa vertical do céu (0=topo, 1=SEA_LEVEL)
  readonly activeSourceNormalizedSkyX: number; // [0.12, 0.88] origem aparente na superfície (Sol ou Lua 0.68)
  readonly isSunDiskVisible: boolean; // sunIntensity > 0.01
}

export interface SolarCycleSnapshot {
  readonly distanceInMeters: number;
  readonly elapsedSeconds: number;
  readonly astronomical: AstronomicalSolarState;
  readonly lighting: UnderwaterDirectionalLightingState;
  readonly projection: CelestialProjectionHints;
}
```

### 3.3 Segurança dos Buffers Reutilizáveis (Propriedade, Mutabilidade e Validade Temporal)

Como `resolveBiomeLightColor(cameraX)` em [volumetricRayGeometry.ts#L101-L116](../src/utils/volumetricRayGeometry.ts#L101-L116) retorna uma referência mutável global de módulo (`reusableLightState` e `reusableRayColor`), o sistema solar adotará uma política estrita de **segurança de estado sem estado global mutável compartilhado**:

1. **Função pura stateless `evaluateSolarCycleState(input, targetBuffer?)`:**
   - **Sem `targetBuffer` (padrão seguro):** aloca e retorna um novo `SolarCycleSnapshot` independente, copiando por valor os 3 canais de `rayColor` vindos de `resolveBiomeLightColor`. Chamadas consecutivas em testes unitários ou consumidores isolados **nunca sobrescrevem** resultados anteriores (`snapshotA !== snapshotB`).
   - **Com `targetBuffer` (hot path controlado):** escreve in-place apenas no buffer privado fornecido pelo chamador, copiando `rayColor[0..2]` por valor (jamais armazenando o ponteiro para `reusableRayColor`).
2. **Controlador por instância `createSolarCycleController(initialOptions?)`:**
   - Cada instância da `gameScene` cria seu próprio `SolarCycleController`, que encapsula um único buffer prealocado privado `instanceBuffer` e o acumulador `elapsedSeconds`.
   - **Ciclo de validade por frame:**
     - `solarController.update(deltaTimeInSeconds, cameraXPosition, isReducedMotion)` é invocado **uma única vez por frame** pelo `SystemRunner` da cena, atualizando `instanceBuffer` in-place (zero alocações por frame).
     - `solarController.getSnapshot(): Readonly<SolarCycleSnapshot>` retorna a visão `Readonly` desse buffer para leitura síncrona por `lightRaysSystem` e `parallaxSkySystem` durante o mesmo frame.
     - Nenhum consumidor gráfico chama `update()` nem muta o snapshot; consumidores que precisem reter dados entre frames distintos devem copiar valores primitivos (`number`) ou chamar `evaluateSolarCycleState(input)` sem `targetBuffer`.
   - **Isolamento total:** duas cenas, testes concorrentes ou `kioskMode` jamais compartilham buffer global.

---

## 4. Continuidade nas Transições Sol ↔ Lua e Robustez Numérica

### 4.1 Problema da Troca de Fonte Dominante

Existem duas janelas de transição crepuscular onde a fonte dominante alterna entre Sol e Lua:

1. **Travessia Pelágica → Costa Urbana (`11.000m – 13.000m`):**
   - Sol poente à direita (`sunNormalizedSkyX ≈ 0.72`) desvanece; Lua na Costa Urbana (`moonNormalizedSkyX = 0.68`) assume. Ambas as fontes estão no quadrante direito do céu.
2. **Costa Urbana → Cânions & Ressurgência (`18.200m – 20.200m`):**
   - Lua à direita (`0.68`, feixes inclinados para baixo-esquerda) desvanece; Sol da Alvorada nasce à esquerda (`sunNormalizedSkyX ≈ 0.24`, feixes inclinados para baixo-direita). **As fontes estão em lados opostos do céu.**

### 4.2 Algoritmo de Transição em Vale Crepuscular ("Twilight Valley Handoff")

Interpolar dois vetores cartesianos 2D e normalizar (`v / ||v||`) é numericamente inseguro para fontes opostas (risco de magnitude próxima de zero ou varredura visível de ângulo enquanto os raios estão acesos). A solução adotada garante **estabilidade numérica absoluta e continuidade visual**:

1. **Pesos independentes com cruzamento em vale de baixa intensidade:**
   - **Janela Vespertina (`11.000m – 13.000m`, centro do vale em `12.000m`):**
     - `sunWeight(x) = 1 - smoothstep(11000, 12100, x)`
     - `moonWeight(x) = smoothstep(11900, 13000, x)`
   - **Janela da Alvorada (`18.200m – 20.200m`, centro do vale em `19.200m`):**
     - `moonWeight(x) = 1 - smoothstep(18200, 19300, x)`
     - `sunWeight(x) = smoothstep(19100, 20200, x)`
   - No centro dos vales (`~12.000m` e `~19.200m`), `sunWeight` e `moonWeight` são simultaneamente `<= 0.08`, fazendo `effectiveLightFactor` descer suavemente ao piso difuso (`0.014`), onde os feixes são quase translúcidos e difusos.
2. **Parametrização escalar pelo ângulo refratado com relaxamento zenital no vale:**
   - Em vez de somar vetores 2D que possam se anular, calculamos o ângulo refratado solar `θ_sun ∈ [-0.52, +0.52] rad` e o ângulo refratado lunar `θ_moon ∈ [-0.52, +0.52] rad`.
   - Definimos a soma de pesos `totalWeight = sunWeight + moonWeight` e a envoltória de direcionalidade `directionalityEnvelope = smoothstep(0.0, 0.35, totalWeight)`:
     - Quando `totalWeight >= 1e-5`:
       `blendedAngleRad = ((sunWeight * θ_sun + moonWeight * θ_moon) / totalWeight) * directionalityEnvelope`
       `blendedSourceX = 0.5 + (((sunWeight * (sunSkyX - 0.5) + moonWeight * (moonSkyX - 0.5)) / totalWeight) * directionalityEnvelope)`
     - **Fallback determinístico para `totalWeight < 1e-5`:**
       `blendedAngleRad = 0` (vertical neutra), `blendedSourceX = 0.5`.
   - O vetor unitário de propagação submarina é então derivado analiticamente:
     `incidentVectorX = -Math.sin(blendedAngleRad)`
     `incidentVectorY = +Math.cos(blendedAngleRad)`
   - **Garantia matemática:** como `|blendedAngleRad| <= 0.5236 rad` (`30°`), temos sempre `incidentVectorY >= cos(30°) ≈ 0.866 > 0` e `incidentVectorX² + incidentVectorY² === 1.0`. **É matematicamente impossível ocorrer vetor nulo, divisão por zero, `NaN`, `Infinity` ou inversão abrupta de direção com feixes visíveis.**

---

## 5. Coerência Física e Convenção Angular Única

### 5.1 Convenção Canônica de Unidades e Sinais (PixiJS `+X` Direita, `+Y` Baixo)

Toda a matemática interna de `solarCycleSystem.ts` e `lightRaysSystem.ts` utiliza **radianos (`rad`)** e a seguinte convenção única de sinais:

| Grandeza                                          | Domínio              | Significado de Sinal Negativo (`< 0`)                                                                                              | Significado de Zero (`0`)                 | Significado de Sinal Positivo (`> 0`)                                                                                         |
| :------------------------------------------------ | :------------------- | :--------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------- |
| `normalizedSkyX - 0.5` / `horizontalDirection`    | `[-1, +1]`           | Fonte luminosa à **esquerda** do centro da tela                                                                                    | Fonte centralizada (zênite/meridiano)     | Fonte luminosa à **direita** do centro da tela                                                                                |
| `refractedIncidenceAngleRad` (`node.setRotation`) | `[-0.52, +0.52] rad` | Rotação anti-horária: base do feixe (`y = +L`) desloca-se para a **direita** (`Δx = -L·sin θ > 0`), pois a luz vem da **esquerda** | Feixe vertical puro (`Δx = 0`, `Δy = +L`) | Rotação horária: base do feixe (`y = +L`) desloca-se para a **esquerda** (`Δx = -L·sin θ < 0`), pois a luz vem da **direita** |
| `incidentVectorX` (`-sin θ`)                      | `[-0.50, +0.50]`     | Luz propaga-se da direita para a **esquerda**                                                                                      | Propagação vertical para baixo            | Luz propaga-se da esquerda para a **direita**                                                                                 |
| `incidentVectorY` (`+cos θ`)                      | `[+0.866, +1.0]`     | _(Não ocorre: luz vem sempre da superfície para o fundo)_                                                                          | —                                         | Propagação descendente na coluna d'água                                                                                       |

### 5.2 Refração Aproximada na Interface Ar–Água (Lei de Snell)

1. A partir da direção horizontal `h = horizontalDirection ∈ [-1, +1]` e da elevação `e = Math.max(0.08, elevationRad)`, o ângulo de incidência no ar em relação à normal vertical é:
   `incidenceAirRad = Math.atan2(h * 0.95, Math.sin(e))`
2. Pela Lei de Snell (`n_air = 1.0`, `n_water = 1.333`), com limite visual de `±30°` (`0.5236 rad`) para preservar a estética 16-bit:
   `sinWater = clamp(Math.sin(incidenceAirRad) / 1.333, -0.5, +0.5)`
   `refractedIncidenceAngleRad = Math.asin(sinWater)`

### 5.3 Termo de Perspectiva Divergente e Prova de Afastamento

Para cada feixe na posição de superfície `rayWorldX`, sendo `sourceWorldX = screenLeft + screenWidth * activeSourceNormalizedSkyX`:

1. Deslocamento normalizado relativo à fonte:
   `rayRelativeOffset = clamp((rayWorldX - sourceWorldX) / (screenWidth * 0.5), -1.2, +1.2)`
2. Correção angular de perspectiva (sinal negativo garante divergência no sistema `+Y` para baixo):
   `perspectiveDeltaRad = -rayRelativeOffset * perspectiveHalfSpreadRad * lighting.angleSpreadScale`
   `finalRayRotationRad = clamp(lighting.refractedIncidenceAngleRad + perspectiveDeltaRad + deterministicJitterRad + swayRad, -0.62, +0.62)`
3. **Verificação algébrica de divergência (critério obrigatório de teste unitário):**
   - Para um feixe à **esquerda** da fonte (`x_L < sourceWorldX` ⇒ `rayRelativeOffset < 0`), `perspectiveDeltaRad > 0`, logo `sin(θ_L) > sin(θ_base)` e o deslocamento horizontal de sua base `Δx_L = -L · sin(θ_L)` é **mais negativo** (afasta-se para a esquerda).
   - Para um feixe à **direita** da fonte (`x_R > sourceWorldX` ⇒ `rayRelativeOffset > 0`), `perspectiveDeltaRad < 0`, logo `sin(θ_R) < sin(θ_base)` e o deslocamento horizontal de sua base `Δx_R = -L · sin(θ_R)` é **mais positivo** (afasta-se para a direita).
   - Consequentemente, a distância entre as bases na profundidade `L = 760px` satisfaz estritamente:
     `(x_R + Δx_R) - (x_L + Δx_L) > x_R - x_L`.

---

## 6. Passagem de Tempo Híbrida e Preservação da Identidade dos Biomas

### 6.1 Formulação Analítica Contínua (Sem Relógio do Sistema)

O modelo híbrido combina uma **âncora geográfica determinística** (`distanceInMeters`) com uma **modulação temporal assintótica e limitada** (`elapsedSeconds`, acumulado exclusivamente a partir do `deltaTime` da simulação):

```ts
const temporalProgress = isReducedMotion ? 0 : Math.tanh(Math.max(0, elapsedSeconds) / 180);
const temporalBreath = isReducedMotion ? 0 : Math.sin(Math.max(0, elapsedSeconds) * 0.05);
```

Cada bioma define seus parâmetros solares canônicos e suas **margens máximas de deriva temporal (`maxElevationDriftRad`, `maxDirectionDrift`)**, todos interpolados via `smoothstep` nas 4 janelas canônicas (`4200–5800m`, `11000–13000m`, `18200–20200m`, `24200–25800m`):

| Bioma e Janela de Núcleo                         | Fonte & Visibilidade do Disco Solar                                                                        | Elevação Base (`rad` / graus)     | Deriva Temporal Máxima (`tanh`)                   | `skyAnchorX` Base + Deriva         | `refractedAngle` Médio (`rad` / graus)                            | Cor Base `[R, G, B]` e `lightFactor` |
| :----------------------------------------------- | :--------------------------------------------------------------------------------------------------------- | :-------------------------------- | :------------------------------------------------ | :--------------------------------- | :---------------------------------------------------------------- | :----------------------------------- |
| **1. Antártica** (`0–4.200m`)                    | Sol polar baixo e discreto atrás da Aurora (`z=-9.1`, `sunIntensity = 0.55`)                               | `0.42 rad` (`~24°`)               | `-0.05 rad` (`~-2.8°`)                            | `0.32 → 0.35` (`h = -0.36`)        | `-0.22 rad` (`~-12.6°`, inclina p/ baixo-direita)                 | `[120, 195, 235]`, `0.036`           |
| **2. Travessia Pelágica** (`5.800–11.000m`)      | Sol poente dourado (`sunIntensity = 0.85 → 0.45` dentro do bioma)                                          | `0.35 → 0.14 rad` (`20° → 8°`)    | `-0.06 rad` (`~-3.4°`)                            | `0.62 → 0.74` (`h = +0.36..+0.56`) | `+0.26 → +0.36 rad` (`+15° a +20.6°`, baixo-esquerda)             | `[195, 212, 188]`, `0.048`           |
| **3. Costa Urbana** (`13.000–18.200m`)           | **Noite:** Sol ausente (`sunIntensity = 0`, `isSunDiskVisible = false`); Lua ativa (`moonIntensity = 1.0`) | Sol `< 0`; Lua `0.91 rad` (`52°`) | **`0.00 rad` para o Sol** (noite 100% preservada) | Lua fixa em `0.68` (`h = +0.36`)   | `+0.19 rad` (`~+11°`, raios lunares sutis p/ baixo-esquerda)      | `[105, 182, 200]`, `0.024`           |
| **4. Cânions & Ressurgência** (`20.200–24.200m`) | Sol nascente da Alvorada (`sunIntensity = 0.75`)                                                           | `0.22 → 0.42 rad` (`12.6° → 24°`) | `+0.06 rad` (`~+3.4°`)                            | `0.24 → 0.32` (`h = -0.52..-0.36`) | `-0.34 → -0.24 rad` (`-19.5° a -13.7°`, baixo-direita)            | `[215, 230, 190]`, `0.056`           |
| **5. Santuário de Arraial** (`25.800–30.000m`)   | Sol tropical alto e radiante (`sunIntensity = 1.0`)                                                        | `0.92 rad` (`~52.7°`)             | `+0.04 rad` (`~+2.3°`)                            | `0.48 → 0.52` (`h ≈ -0.04..+0.04`) | `-0.03 → +0.03 rad` (`~±2°`, eixo quase vertical com leque amplo) | `[165, 240, 232]`, `0.068`           |

### 6.2 Comportamento Garantido nos 6 Cenários Operacionais

1. **Jogador parado por longos períodos (ex.: Migração Serena):** `Math.tanh(elapsedSeconds / 180)` satura suavemente em `1.0`; a variação máxima de elevação nunca excede `~3.4°` e `sunIntensity` na Costa Urbana tem multiplicador de deriva `0`. Nenhum bioma jamais perde sua identidade visual ou vira outro período do dia.
2. **Deslocamento rápido para frente ou para trás:** como a função `evaluateSolarCycleState(distance, elapsedSeconds)` é analítica e `C¹`-contínua em `distance` e `elapsedSeconds`, nadar em reverso desfaz suavemente a progressão espacial sem degraus nem saltos temporais.
3. **Teletransporte entre biomas (`PresentationMode` teclas `1–5`):** ao saltar instantaneamente para outro `cameraX`, o estado espacial assume imediatamente o perfil do bioma de destino (sincronizado com `oceanEnvironment`, `auroraSystem` e `celestialBodyRenderer`), enquanto `temporalProgress` aplica apenas a pequena modulação intra-bioma (`<= 3.4°`) correspondente ao novo bioma, sem estado residual do bioma anterior.
4. **Reinício de partida:** `gameScene.enter()` instancia um novo `SolarCycleController` (`elapsedSeconds = 0`) e chama `resetOceanColorsCache()`, garantindo determinismo e estado inicial limpo.
5. **Desafio Rápido iniciando em `120m`, `12.200m` ou `19.200m`:** em `elapsedSeconds = 0`, `evaluateSolarCycleState` resolve instantaneamente:
   - `initialX = 120` (`cameraX = 320`): núcleo da Antártica;
   - `initialX = 12200` (`cameraX = 12400`): entrada noturna da Costa Urbana (`moonWeight` dominante, `sunWeight = 0`);
   - `initialX = 19200` (`cameraX = 19400`): despertar da Alvorada na entrada dos Cânions (`sunWeight` ascendente).
6. **Entrada e saída das 4 janelas canônicas:** todas as transições utilizam `smoothstep(t) = t²(3 - 2t)`, cuja derivada nas bordas (`t = 0` e `t = 1`) é zero (`0`), eliminando quinas de velocidade angular ou cromática ao entrar e sair das janelas.

---

## 7. Coordenadas, Câmera e Parallax

### 7.1 Separação dos Quatro Espaços de Coordenadas

| Espaço                                                         | Definição                                                                                                         | Quem Produz / Consome                                                          | Regra de Transformação                                                                                               |
| :------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------- |
| **1. Mundo Absoluto (`worldX, worldY`)**                       | `x ∈ [0, 30000]m`, `y ∈ [0, screenHeight]px`, `SEA_LEVEL = 80px`.                                                 | Produzido pela física do jogador (`player.pos`) e layout de nível.             | Usado por obstáculos, fauna aérea (`birds`) e `updateOceanColors(playerXPosition)`.                                  |
| **2. Câmera (`cameraX, cameraY`)**                             | Centro da viewport no mundo: `cameraX = lerp(camX, max(320, playerX ± 200), 0.05)`, `cameraY = screenHeight / 2`. | Produzido por `synchronizeGameSceneCameraTracking`; lido via `resolveCameraX`. | `screenLeft = cameraX - screenWidth / 2`. Desloca `worldContainer.x = -screenLeft`.                                  |
| **3. Céu Normalizado (`skyNormalizedX, skyNormalizedY`)**      | `X ∈ [0, 1]` (fração da largura da tela), `Y ∈ [0, 1]` (fração da faixa `SEA_LEVEL = 80px`).                      | Produzido por `solarCycleSystem.ts` (`projection`).                            | Independente de resolução (`800×600`, `1280×720`, `1920×1080`).                                                      |
| **4. Projeção no `worldContainer` (`projWorldX, projWorldY`)** | Coordenadas em pixels dentro do `worldContainer` para objetos que acompanham a janela visível.                    | Consumido por `celestialBodyRenderer` e `lightRaysSystem`.                     | `sunWorldX = screenLeft + screenWidth * sunNormalizedSkyX`; `sunWorldY = 14 + sunNormalizedSkyY * (SEA_LEVEL - 12)`. |

### 7.2 Por que o Sol Não Troca de Lado com o Movimento da Baleia

- Como `sunWorldX = screenLeft + screenWidth * sunNormalizedSkyX` e o `worldContainer` é deslocado por `-screenLeft`, a posição aparente do Sol na tela é `sunScreenX = sunWorldX - screenLeft = screenWidth * sunNormalizedSkyX`.
- Quando a baleia nada alguns metros para a frente ou para trás, `sunNormalizedSkyX` varia apenas na escala macro-geográfica dos biomas (`Δx / 1600m..7000m`), **nunca** com o parallax rápido das nuvens ou da água.
- Os reflexos superficiais (`sunReflections`, `z=2`) são ancorados em `sunWorldX` (exatamente como `moonReflections` em `moonX`), e os feixes submarinos (`godRays`, `z=6`) deslizam horizontalmente com `parallaxDrift = (cameraX * 0.35) % wrapSpan`, mas orientam sua rotação em função de `(rayWorldX - activeSourceWorldX)`. Assim, a água se move em parallax enquanto a direção da luz permanece travada no astro celeste.

### 7.3 Convivência entre `playerXPosition` (`oceanEnvironment`) e `cameraXPosition` (`solarCycleSystem`)

- `getColorsAtDistance(engineContext, distance)` e `updateOceanColors(..., playerXPosition, ...)` **permanecem inalterados** (preservando `tests/systems/visuals.test.ts`).
- `solarCycleSystem`, `lightRaysSystem`, `parallaxSkySystem`, `celestialBodyRenderer` e `auroraSystem` utilizam todos **`cameraXPosition`**, garantindo que o Sol, a Lua, as faixas de pôr do sol, a aurora e os feixes submarinos compartilhem exatamente a mesma coordenada de referência em todos os frames.

---

## 8. Lifecycle, Contrato `IGraphicsNode` e Desempenho

### 8.1 Contrato Real de `IGraphicsNode` vs Uso de `tint`

A auditoria de [INTERFACE_CONTRACTS.ts#L126-L140](../src/engine/contracts/INTERFACE_CONTRACTS.ts#L126-L140) confirmou que:

- `ISpriteNode` declara `getTint()` e `setTint(tint: ColorRepresentation): void`.
- `IGraphicsNode` **não declara `setTint`**, e os mocks de `createGraphics` em [phase67_volumetric_light_rays.test.ts#L147-L193](../tests/systems/phase67_volumetric_light_rays.test.ts#L147-L193) e [phase29_atmosphere_sky.test.ts#L217-L237](../tests/systems/phase29_atmosphere_sky.test.ts#L217-L237) implementam apenas os métodos de `IGraphicsNode`.
- Além disso, `phase67_volumetric_light_rays.test.ts` verifica que, na inicialização de `setupLightRaysSystem`, `drawPolygon` é invocado `60` vezes (`15` feixes × `4` segmentos).

**Decisão técnica segura:**

1. Na `TASK-SOLAR-2`, `lightRaysSystem.ts` continuará desenhando os 4 segmentos via `drawPolygon` na inicialização e utilizando o **dirty-check cromático por canal (`|ΔR| >= 4 || |ΔG| >= 4 || |ΔB| >= 4`)** antes de chamar `node.clear()` + `drawVolumetricRay()`. Como as rotações, posições, escalas e opacidades são aplicadas via transformações do nó (`setPosition`, `setRotation`, `setScale`, `setOpacity`), há **zero reconstruções de geometria por frame** durante toda a navegação nos núcleos dos biomas e apenas ~10–14 redesenhos diluídos ao longo das janelas de transição.
2. Na `TASK-SOLAR-5`, avaliaremos com profiling se é necessário estender `IGraphicsNode` com `setTint?(tint: ColorRepresentation): void` (opcional). Mesmo que adotado, o desenho inicial com `drawPolygon` e o fallback para `clear() + drawVolumetricRay()` quando `typeof node.setTint !== "function"` serão obrigatoriamente mantidos.

### 8.2 Ciclo de Vida Idempotente e Limpeza de Recursos

1. **`setupLightRaysSystem`:**
   - Passará a retornar `LightRaysSystemHandle` (`{ destroy(): void }`), mantendo compatibilidade total com chamadores que ignoram o retorno (`void`).
   - O método `destroy()` será **idempotente** (protegido por `if (isDestroyed) return; isDestroyed = true;`):
     - Remove o callback registrado em `resolvedRenderEngine.getTicker().add(...)` ou cancela o handle de `legacyCtx.onUpdate(...)`.
     - Marca `isSystemVisible = false` e destrói todos os `15` nós `godRays` e `10` nós `caustics`.
   - Em [gameScene.ts#L536](../src/scenes/gameScene.ts#L536), o handle retornado será registrado em `k.onSceneLeave(() => lightRaysSystem.destroy())`, eliminando o vazamento acumulado de callbacks e nós entre partidas.
2. **`parallaxSkySystem` e `celestialBodyRenderer`:**
   - Os novos objetos solares (`sun.disk`, `sun.halo` e `sun.reflections`) serão criados via `createSkyObject` compartilhando o mesmo `bakedTextureCache` já existente em `parallaxSkySystem.ts`.
   - Em `parallaxSkySystem.destroy()`, `sun.disk.destroy()`, `sun.halo.destroy()` e `sun.reflections.forEach(r => r.destroy())` serão chamados junto com a limpeza de `bakedTextureCache`, de forma idempotente.
3. **Resolução dinâmica (Resize) e `isReducedMotion()`:**
   - Em cada frame, `lightRaysSystem` e `parallaxSkySystem` consultarão a largura atual via `resolvedRenderEngine ? resolvedRenderEngine.getDimensions().width : ...` (operação `O(1)` que lê `this.viewportWidth`), adaptando `screenLeft`, `wrapSpan` e a projeção solar a mudanças entre `800×600`, `1280×720` e `1920×1080`.
   - Quando `accessibilitySystem.isReducedMotion()` for `true`, as oscilações senoidais de `sway`, `caustics`, cintilação e deriva temporal solar ficam congeladas, mantendo apenas o posicionamento e a orientação determinística por distância.

---

## 9. Escopo Detalhado e Plano Incremental (`TASK-SOLAR-1` a `TASK-SOLAR-5`)

> **Garantia de independência sequencial:** Nenhuma tarefa depende de código que só será criado em tarefa futura. Cada tarefa compila, passa em 100% dos testes e deixa o repositório em estado íntegro.

---

### TASK-SOLAR-1 — Modelo Lógico do Ciclo Solar e Iluminação Direcional

- **Objetivo:** Implementar exclusivamente o módulo lógico puro `src/systems/solarCycleSystem.ts` e sua suíte completa de testes unitários `tests/systems/solarCycleSystem.test.ts`.
- **Arquivos previstos:**
  - `src/systems/solarCycleSystem.ts` _(novo)_
  - `tests/systems/solarCycleSystem.test.ts` _(novo)_
- **Dependências:** Apenas `src/config.ts` (`GAME_CONFIG`), `src/systems/biomeTransitionSystem.ts` (`calculateAsymmetricTransitionFactor`) e `src/utils/volumetricRayGeometry.ts` (`resolveBiomeLightColor`). **Zero dependência das tarefas 2 a 5.**
- **Contratos que não podem ser quebrados:** Nenhum arquivo existente é modificado nesta etapa.
- **Limites explícitos de escopo:**
  - **Estriamente lógico:** zero alteração em `lightRaysSystem.ts`, `celestialBodyRenderer.ts`, `parallaxSkySystem.ts`, `gameScene.ts` ou qualquer renderizador/cena.
  - Zero importação de `pixi.js`, `INTERFACE_CONTRACTS` (exceto `Vector2D` se necessário), DOM ou `accessibilitySystem`.
- **Testes necessários (`tests/systems/solarCycleSystem.test.ts`):**
  1. Avaliação nos núcleos dos 5 biomas (`1500m`, `8000m`, `15500m`, `22000m`, `28000m`).
  2. Continuidade nas 4 janelas de transição (`4200–5800m`, `11000–13000m`, `18200–20200m`, `24200–25800m`) e igualdade exata nos limites (`start - 1`, `start`, `mid`, `end`, `end + 1`).
  3. Continuidade angular e troca Sol ↔ Lua nos vales crepusculares (`11000–13000m` e `18200–20200m`), verificando que `incidentVectorY >= 0.86` e que não há salto angular brusco quando `effectiveLightFactor > 0.02`.
  4. Estabilidade numérica para vetores/fontes em lados opostos e caso extremo `sunWeight = 0, moonWeight = 0` (ausência total de `NaN` e `Infinity`, norma unitária `hypot(vx, vy) ≈ 1`).
  5. Determinismo para entradas idênticas `(distance, elapsedSeconds, options)`.
  6. Segurança de buffers: chamadas padrão `evaluateSolarCycleState` retornam snapshots independentes (sem aliasing de `rayColor`), enquanto `SolarCycleController` reutiliza seu buffer privado por instância sem interferir em outra instância.
  7. Passagem de tempo híbrida: saturação assintótica para jogador parado (`elapsedSeconds = 3600s` na Antártica e na Costa Urbana mantém a identidade do bioma; `sunIntensity === 0` na Costa Urbana), movimento reverso contínuo, teletransporte (`jumpToBiome`), `reset()` e desativação de deriva com `isReducedMotion: true`.
- **Critérios objetivos de conclusão:** `npx tsc --noEmit`, ESLint, Prettier, `npm run validate:data`, `npm test` e `npm run build` 100% aprovados.
- **Riscos conhecidos:** Baixo (módulo puro isolado).

---

### TASK-SOLAR-2 — Raios Submarinos Direcionais e Lifecycle de `lightRaysSystem`

- **Objetivo:** Integrar `solarCycleSystem.ts` ao `lightRaysSystem.ts`, corrigindo a orientação direcional, o sinal de rotação divergente, o bug de wrap-around, a distribuição espacial com `edgeFade`, o redimensionamento dinâmico de `screenWidth`, o suporte a `isReducedMotion()` e o ciclo de vida idempotente (`destroy()`).
- **Arquivos previstos:**
  - `src/systems/lightRaysSystem.ts`
  - `src/utils/volumetricRayGeometry.ts` _(apenas helpers puros de cálculo de ângulo/distribuição se necessário, mantendo 4 segmentos)_
  - `src/scenes/gameScene.ts` _(apenas registrar `const lightRaysSystem = setupLightRaysSystem(k); k.onSceneLeave(() => lightRaysSystem.destroy());`)_
  - `tests/systems/phase67_volumetric_light_rays.test.ts`
- **Dependências:** `TASK-SOLAR-1`. Funciona autonomamente usando um `SolarCycleController` interno padrão (ou `evaluateSolarCycleState(cameraX, 0)`) quando nenhum provider externo é injetado.
- **Contratos que não podem ser quebrados:**
  - `calculateGodRayWidth(rayIndex)` retorna valores em `[8, 18]`.
  - `createVolumetricRayProfile(baseWidth)` mantém **4 segmentos contíguos** e `totalLength = 760`.
  - `resolveBiomeLightColor(cameraX)` mantém suas cores exatas e retorno de buffer reutilizado (`refA === refB`).
  - `setupLightRaysSystem(engineOrContext, options?)` aceita 1 argumento (compatível com `kioskMode.ts` e todos os testes existentes) e desenha `15 × 4 = 60` polígonos e `10` cáusticos na inicialização.
  - Não chamar métodos inexistentes em `IGraphicsNode` (não usar `setTint` nesta tarefa).
- **Limites explícitos de escopo:** Não alterar `celestialBodyRenderer.ts` nem adicionar objetos no céu nesta etapa.
- **Testes necessários (`tests/systems/phase67_volumetric_light_rays.test.ts`):**
  1. Prova de divergência: feixes à esquerda da fonte (`x_L < sourceX`) e à direita da fonte (`x_R > sourceX`) afastam suas bases em profundidade (`baseX_R - baseX_L > x_R - x_L`).
  2. Invariância sob wrap-around: ao avançar e recuar `cameraX` por múltiplos ciclos de `wrapSpan`, os feixes nunca invertem o leque nem se cruzam em "X".
  3. Atenuação de borda (`edgeFade`) sem salto em `x < 16`.
  4. `destroy()` idempotente remove callback do ticker e destrói os 25 nós gráficos (nativo e legacy).
  5. `isReducedMotion()` congela o sway mantendo o ângulo direcional solar/lunar.
  6. Inspeção visual no navegador em `1280×720`, `1920×1080` e `800×600`.
- **Critérios objetivos de conclusão:** Suíte automatizada 100% verde + validação visual no navegador confirmando feixes coerentes e sem cruzamento ao nadar para frente, para trás e parado.
- **Riscos conhecidos:** Mocks legados em testes que não implementam `destroy()` nos elementos adicionados via `k.add()` — mitigar verificando `typeof obj.destroy === "function"` ou `typeof legacyCtx.destroy === "function"`.

---

### TASK-SOLAR-3 — Integração com Céu, Sol em Pixel Art e Parallax Celeste

- **Objetivo:** Representar visualmente o Sol (`disk` em `z=-9.1`, `halo` em `z=-9.3`) e seus reflexos superficiais (`reflections` em `z=2`) em `celestialBodyRenderer.ts`, projetados a partir do estado de `solarCycleSystem.ts` dentro da faixa de céu de `80px`, em harmonia com a Aurora Austral, faixas de pôr do sol, Lua, estrelas, nuvens e aves.
- **Arquivos previstos:**
  - `src/systems/sky/skyTypes.ts`
  - `src/systems/sky/celestialBodyRenderer.ts`
  - `src/systems/parallaxSkySystem.ts`
  - `tests/systems/phase29_atmosphere_sky.test.ts`
- **Dependências:** `TASK-SOLAR-1`, `TASK-SOLAR-2`.
- **Contratos que não podem ser quebrados:**
  - `ParallaxSkySystem` preserva `clouds` (`7`), `stars` (`28`), `birds` (`10`), `moon` (`disk`, `halo`, `5` `reflections`), `sunsetBands` (`5`) e `destroy()`, adicionando `sun` (`disk`, `halo`, `reflections`).
  - `moon.disk.opacity === 0` em `2000m` e `> 0.7` em `15000m`; `sunsetBands[0].opacity === 0` em `1000m` e `> 0.7` em `8000m`.
  - Todas as texturas em `bakedTextureCache` continuam sendo criadas com `{ resolution: 0.5, scaleMode: "nearest" }` e destruídas com `tex.destroy(true)` em `parallaxSkySystem.destroy()`.
- **Limites explícitos de escopo:** Não alterar física, gameplay ou `oceanEnvironment.ts`.
- **Testes necessários (`tests/systems/phase29_atmosphere_sky.test.ts`):**
  1. Presença e visibilidade do Sol (`sun.disk`, `sun.halo`, `sun.reflections`): visível na Antártica, Pelágica, Cânions e Arraial; opacidade `0` no núcleo noturno da Costa Urbana (`15.000m`).
  2. Coerência horizontal entre `sun.disk.pos.x`, `sun.reflections[i].pos.x` e `activeSourceNormalizedSkyX` projetado na tela.
  3. Estabilidade sob movimento da câmera: avançar/recuar a câmera mantém o Sol estável na posição normalizada do céu sem trocar de lado.
  4. Limpeza completa (`destroy()`) dos nós solares e texturas em cache.
  5. Inspeção visual no navegador em `1280×720`, `1920×1080` e `800×600`.
- **Critérios objetivos de conclusão:** Todos os testes de `phase29_atmosphere_sky.test.ts` aprovados + inspeção visual confirmando alinhamento entre Sol, superfície e feixes submarinos.
- **Riscos conhecidos:** Faixa de céu compacta (`SEA_LEVEL = 80px`) — mitigar dimensionando o disco solar (`radius ≈ 11–13px`) e o halo (`radius ≈ 22–24px`) para caberem confortavelmente em `y ∈ [16, 78]` sem cortar no topo da tela e mergulhando atrás dos segmentos de água (`z=1`) no pôr do sol.

---

### TASK-SOLAR-4 — Orquestração da Passagem de Tempo Híbrida e Modos de Jogo na `gameScene`

- **Objetivo:** Conectar uma instância compartilhada de `SolarCycleController` ao `SystemRunner` de `gameScene.ts`, alimentando simultaneamente `parallaxSkySystem` e `lightRaysSystem` com o mesmo snapshot por frame e garantindo comportamento exato na pausa didática, reinício, Desafio Rápido (`120m`, `12.200m`, `19.200m`), Migração Serena, modo semanal e teletransporte (`PresentationMode`).
- **Arquivos previstos:**
  - `src/scenes/gameScene.ts`
  - `src/systems/parallaxSkySystem.ts` _(aceitar `solarStateProvider?: () => Readonly<SolarCycleSnapshot>`)_
  - `src/systems/lightRaysSystem.ts` _(aceitar `solarStateProvider?: () => Readonly<SolarCycleSnapshot>`)_
  - `tests/systems/solarCycleIntegration.test.ts` _(novo)_
- **Dependências:** `TASK-SOLAR-1`, `TASK-SOLAR-2`, `TASK-SOLAR-3`.
- **Contratos que não podem ser quebrados:**
  - `registerGameScene` e `createGameScene` mantêm suas assinaturas.
  - `getColorsAtDistance` preserva 100% dos asserts de `tests/systems/visuals.test.ts`.
  - `setupLightRaysSystem(k)` e `setupParallaxSkySystem(k)` continuam funcionando sem o segundo argumento nos testes existentes e em `kioskMode.ts`.
- **Limites explícitos de escopo:** Não alterar regras de pontuação, oxigênio, colisão ou física da baleia.
- **Testes necessários (`tests/systems/solarCycleIntegration.test.ts`):**
  1. Sincronização de snapshot único no frame entre `gameScene`, `parallaxSkySystem` e `lightRaysSystem`.
  2. Pausa didática (`presentationMode.togglePause()`): congela `elapsedSeconds` e oscilações visuais; retomada continua sem salto.
  3. Reinício de partida (`exit()` seguido de `enter()`): reseta `elapsedSeconds = 0`, limpa callbacks antigos e chama `resetOceanColorsCache()`.
  4. Inicialização direta nos 3 pontos do Desafio Rápido (`startBiome = 0 → 120m`, `startBiome = 2 → 12200m`, `startBiome = 3 → 19200m`).
  5. Teletransporte (`jumpToBiome(1..5)`) e movimento reverso sem descontinuidade.
  6. Respeito a `accessibilitySystem.isReducedMotion()` em tempo real.
- **Critérios objetivos de conclusão:** Testes de integração aprovados + inspeção visual no navegador validando os modos de jogo e pausa.
- **Riscos conhecidos:** `PixiRenderTicker` continua rodando durante `presentationMode.isDidacticPaused()` — mitigar verificando o estado de pausa (`isClockPaused` / `isPaused`) também nos callbacks de `lightRaysSystem` e `parallaxSkySystem` para congelar o sway das ondas durante a pausa didática.

---

### TASK-SOLAR-5 — Refinamento Artístico, Otimização e Validação Visual Completa

- **Objetivo:** Realizar o ajuste fino visual da composição (cáusticos superficiais alinhados ao eixo solar/lunar, contraste em cada bioma, transição suave entre reflexos solares e lunares), validar o orçamento de frame (`<= 33.3ms`) e executar a inspeção visual completa nos 7 pontos da rota nas 3 resoluções obrigatórias.
- **Arquivos previstos:**
  - `src/systems/lightRaysSystem.ts`
  - `src/systems/sky/celestialBodyRenderer.ts`
  - `src/systems/solarCycleSystem.ts`
  - _(Somente se necessário após profiling)_ `src/engine/contracts/INTERFACE_CONTRACTS.ts` e `src/engine/adapters/PixiNodes.ts` (`setTint?` opcional com fallback)
- **Dependências:** `TASK-SOLAR-4`.
- **Contratos que não podem ser quebrados:** Todos os 118 arquivos de teste existentes + novos testes criados nas tarefas 1 a 4, além do benchmark `tests/systems/phase5_3_frame_budget_serene_benchmark.test.ts`.
- **Limites explícitos de escopo:** Ajustes exclusivamente visuais e de performance do sistema solar/iluminação.
- **Validação obrigatória (7 pontos × 3 resoluções `1280×720`, `1920×1080`, `800×600`):**
  1. Antártica inicial (`~120m–1.500m`)
  2. Transição Polar → Pelágica (`~5.000m`)
  3. Núcleo Pelágico (`~8.000m`)
  4. Entrada e núcleo da Costa Urbana (`~12.400m` e `~15.500m`)
  5. Transição Costa Urbana → Cânions (`~19.200m`)
  6. Transição Cânions → Arraial (`~25.000m`)
  7. Núcleo e final do Santuário de Arraial (`~28.000m–29.500m`)
- **Critérios objetivos de conclusão:** Todos os checks (`tsc`, `eslint`, `prettier`, `validate:data`, `test`, `build`) aprovados e evidência visual verificada no navegador sem erros de console.

---

## 10. Matriz Consolidada de Cobertura de Testes Planejada

| Cenário Obrigatório                                      | Onde Será Testado                                                      | Critério de Verificação                                                                                                            |
| :------------------------------------------------------- | :--------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- |
| 1. Núcleos dos 5 biomas                                  | `solarCycleSystem.test.ts`, `phase67`, `visuals.test.ts`               | Elevação, direção, cores RGB e `effectiveLightFactor` dentro das faixas canônicas de cada bioma.                                   |
| 2. Quatro janelas de transição                           | `solarCycleSystem.test.ts`, `phase67`                                  | Interpolação `smoothstep` monotônica em `4200–5800`, `11000–13000`, `18200–20200`, `24200–25800`.                                  |
| 3. Limites exatos das transições                         | `solarCycleSystem.test.ts`                                             | Continuidade `C¹`: `state(start - 1e-3) ≈ state(start)` e `state(end) ≈ state(end + 1e-3)`.                                        |
| 4. Continuidade angular e divergência                    | `solarCycleSystem.test.ts`, `phase67`                                  | `baseX_R - baseX_L > x_R - x_L` e ausência de salto angular `> 0.02 rad` por metro.                                                |
| 5. Troca Sol ↔ Lua                                       | `solarCycleSystem.test.ts`, `phase29`                                  | Cruzamento suave de `sunWeight` e `moonWeight` nos vales de `12.000m` e `19.200m`.                                                 |
| 6. Vetores / fontes em lados opostos                     | `solarCycleSystem.test.ts`                                             | Em `18.200–20.200m` (Lua à direita `0.68` → Sol à esquerda `0.24`), `incidentVectorY >= 0.866` e relaxamento zenital em `19.200m`. |
| 7. Ausência de `NaN` e `Infinity`                        | `solarCycleSystem.test.ts`                                             | Varredura de `-1000m` a `35000m` e `elapsedSeconds ∈ [0, 100000]` com `Number.isFinite` em 100% dos campos.                        |
| 8. Determinismo                                          | `solarCycleSystem.test.ts`                                             | Duas avaliações com mesmas entradas `(distance, elapsedSeconds, options)` produzem resultados bit-a-bit idênticos.                 |
| 9. Segurança de referências e buffers                    | `solarCycleSystem.test.ts`, `phase67`                                  | `evaluateSolarCycleState` sem buffer retorna objetos distintos; `SolarCycleController` isola buffer por instância.                 |
| 10. Movimento reverso                                    | `solarCycleSystem.test.ts`, `phase67`                                  | Trajetória `0 → 20000m → 5000m` contínua e sem inversão em "X" no wrap-around.                                                     |
| 11. Teletransporte                                       | `solarCycleIntegration.test.ts`                                        | `jumpToBiome(1..5)` atualiza estado solar/celeste imediatamente sem lag nem estado corrompido.                                     |
| 12. Pausa e reinício                                     | `solarCycleIntegration.test.ts`                                        | `togglePause()` congela `elapsedSeconds` e sway; `exit() + enter()` zera `elapsedSeconds`.                                         |
| 13. Movimento reduzido (`isReducedMotion`)               | `solarCycleSystem.test.ts`, `phase67`, `solarCycleIntegration.test.ts` | Zera `temporalDrift` e `sway` mantendo orientação e cores determinísticas por distância.                                           |
| 14. Cleanup de ticker e nós                              | `phase67`, `phase29`, `solarCycleIntegration.test.ts`                  | `destroy()` idempotente cancela callbacks de ticker e destrói todos os nós e texturas baked.                                       |
| 15. Compatibilidade com testes existentes                | Suíte completa (`npm test`, 118 arquivos)                              | Zero regressão em `visuals.test.ts`, `phase29`, `phase67`, `gameSceneBackdrop.test.ts`, etc.                                       |
| 16. Inspeção visual (`1280×720`, `1920×1080`, `800×600`) | Navegador real (`TASK-SOLAR-2`, `3`, `4`, `5`)                         | 7 pontos da rota verificados visualmente sem clipping, desalinhamento ou erros de console.                                         |

---

## 11. Decisões Arquiteturais Consolidadas

1. **Separação estrita em 3 camadas no `solarCycleSystem.ts`:** estado astronômico (`astronomical`), iluminação submarina refratada (`lighting`) e projeção normalizada (`projection`), sem qualquer dependência de PixiJS, DOM, câmera ou viewport.
2. **Política de buffers:** `evaluateSolarCycleState(input)` retorna objeto novo e imutável por padrão; `SolarCycleController` mantém um buffer prealocado **privado por instância de cena**, atualizado uma única vez por frame no `SystemRunner` e compartilhado como `Readonly<SolarCycleSnapshot>`.
3. **Transição Sol ↔ Lua por Vale Crepuscular:** pesos independentes `sunWeight` e `moonWeight` com ponto de troca no fundo do vale (`12.000m` e `19.200m`), parametrização por ângulo refratado escalar limitado (`±0.52 rad`) e relaxamento para a vertical neutra quando `sunWeight + moonWeight` se aproxima de zero.
4. **Iluminação na Costa Urbana (`12.000–19.000m`):** Sol 100% invisível (`sunIntensity = 0`, `maxSunDrift = 0`) e feixes submarinos em modo lunar sutil (`[105, 182, 200]`, `lightFactor = 0.024`) alinhados à Lua existente em `0.68`.
5. **Geometria e contratos gráficos:** manter **4 segmentos trapezoidais** por feixe (`15 × 4 = 60` polígonos) e o dirty-check cromático `>= 4` em `IGraphicsNode` na `TASK-SOLAR-2`, sem presumir `setTint` em `IGraphicsNode`.
6. **Coordenada espacial unificada para atmosfera:** `cameraXPosition` para `solarCycleSystem`, `celestialBodyRenderer`, `auroraSystem` e `lightRaysSystem`, preservando `playerXPosition` em `getColorsAtDistance` / `updateOceanColors`.
