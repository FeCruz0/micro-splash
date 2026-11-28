/**
 * Catálogo e geradores puros de topografia do leito oceânico (TASK-COLLISION-5).
 *
 * Sem dependências de PixiJS nem do grid espacial: reutilizado tanto pela renderização visual
 * (`oceanFloorSystem.ts`) quanto pela geração física contínua dos trechos (`oceanFloorCollision.ts`).
 */

export interface SubmarineRelief {
  startX: number;
  width: number;
  height: number;
  type: "moraine" | "seamount" | "sandbar" | "canyon_ridge" | "reef_shoal";
  name: string;
}

export interface Point2D {
  x: number;
  y: number;
}

/**
 * Catálogo de Relevos Submarinos Autênticos ao longo dos 30.000m de rota migratória.
 * Cada formação geológica reflete a morfologia oceânica real da costa sul-americana.
 */
export const SUBMARINE_RELIEFS: SubmarineRelief[] = [
  // 1. BIOMA 1: ANTÁRTICA (0m – 5.000m)
  {
    startX: 850,
    width: 220,
    height: 28,
    type: "moraine",
    name: "Moraina Glacial das Ilhas Shetland",
  },
  { startX: 1800, width: 280, height: 35, type: "moraine", name: "Elevação Basáltica Polar" },
  { startX: 3050, width: 240, height: 30, type: "moraine", name: "Platô de Cascalho Glacial" },
  { startX: 4300, width: 300, height: 38, type: "moraine", name: "Borda da Plataforma Antártica" },

  // 2. BIOMA 2: MAR ABERTO / PELÁGICO (5.000m – 12.000m)
  { startX: 6300, width: 420, height: 52, type: "seamount", name: "Monte Submarino Austral" },
  {
    startX: 8100,
    width: 560,
    height: 68,
    type: "seamount",
    name: "Dorsal Oceânica do Atlântico Sul",
  },
  { startX: 10300, width: 480, height: 58, type: "seamount", name: "Cume Abissal Pelágico" },

  // 3. BIOMA 3: COSTA URBANA (12.000m – 19.000m)
  { startX: 12800, width: 360, height: 26, type: "sandbar", name: "Banco de Areia Costeiro" },
  { startX: 14500, width: 440, height: 36, type: "sandbar", name: "Laje de Arenito Submerso" },
  { startX: 16200, width: 380, height: 32, type: "sandbar", name: "Ondulação de Areia da Bacia" },
  { startX: 17800, width: 420, height: 40, type: "sandbar", name: "Recife de Arenito Continental" },

  // 4. BIOMA 4: CÂNIONS DE CABO FRIO (19.000m – 25.000m)
  {
    startX: 19600,
    width: 460,
    height: 65,
    type: "canyon_ridge",
    name: "Garganta Ocidental do Cânion de Cabo Frio",
  },
  {
    startX: 21100,
    width: 520,
    height: 75,
    type: "canyon_ridge",
    name: "Desfiladeiro Central da Ressurgência",
  },
  {
    startX: 22800,
    width: 480,
    height: 72,
    type: "canyon_ridge",
    name: "Escarpa Oriental de Fenda Geológica",
  },
  {
    startX: 24200,
    width: 440,
    height: 60,
    type: "canyon_ridge",
    name: "Contraforte Pré-Boqueirão",
  },

  // 5. BIOMA 5: ENSEADA DE ARRAIAL (27.300m – 30.000m)
  { startX: 27600, width: 380, height: 34, type: "reef_shoal", name: "Banco de Corais da Enseada" },
  {
    startX: 28800,
    width: 420,
    height: 28,
    type: "reef_shoal",
    name: "Plataforma de Areia Branca do Santuário",
  },
  {
    startX: 29650,
    width: 350,
    height: 42,
    type: "reef_shoal",
    name: "Soleira da Linha de Chegada",
  },
];

/**
 * Gera os vértices do polígono do relevo com morfologia geológica autêntica (Fase 30.1).
 */
export function generateReliefPolygonPoints(
  relief: SubmarineRelief,
  floorBaseY: number
): Point2D[] {
  const w = relief.width;
  const h = relief.height;
  const peakY = floorBaseY - h;

  switch (relief.type) {
    case "moraine":
      return [
        { x: 0, y: floorBaseY + 60 },
        { x: 0, y: floorBaseY },
        { x: w * 0.15, y: floorBaseY - h * 0.35 },
        { x: w * 0.28, y: floorBaseY - h * 0.65 },
        { x: w * 0.4, y: floorBaseY - h * 0.85 },
        { x: w * 0.5, y: floorBaseY - h * 0.68 },
        { x: w * 0.62, y: floorBaseY - h * 1.0 },
        { x: w * 0.74, y: floorBaseY - h * 0.72 },
        { x: w * 0.86, y: floorBaseY - h * 0.38 },
        { x: w, y: floorBaseY },
        { x: w, y: floorBaseY + 60 },
      ];

    case "seamount":
      return [
        { x: 0, y: floorBaseY + 60 },
        { x: 0, y: floorBaseY },
        { x: w * 0.22, y: floorBaseY - h * 0.22 },
        { x: w * 0.38, y: floorBaseY - h * 0.72 },
        { x: w * 0.46, y: floorBaseY - h * 0.95 },
        { x: w * 0.5, y: peakY },
        { x: w * 0.54, y: floorBaseY - h * 0.95 },
        { x: w * 0.62, y: floorBaseY - h * 0.72 },
        { x: w * 0.78, y: floorBaseY - h * 0.22 },
        { x: w, y: floorBaseY },
        { x: w, y: floorBaseY + 60 },
      ];

    case "sandbar":
      return [
        { x: 0, y: floorBaseY + 60 },
        { x: 0, y: floorBaseY },
        { x: w * 0.2, y: floorBaseY - h * 0.3 },
        { x: w * 0.36, y: floorBaseY - h * 0.82 },
        { x: w * 0.48, y: floorBaseY - h * 0.98 },
        { x: w * 0.56, y: peakY },
        { x: w * 0.68, y: floorBaseY - h * 0.92 },
        { x: w * 0.82, y: floorBaseY - h * 0.45 },
        { x: w, y: floorBaseY },
        { x: w, y: floorBaseY + 60 },
      ];

    case "canyon_ridge":
      return [
        { x: 0, y: floorBaseY + 60 },
        { x: 0, y: floorBaseY },
        { x: w * 0.12, y: floorBaseY - h * 0.45 },
        { x: w * 0.24, y: floorBaseY - h * 0.78 },
        { x: w * 0.35, y: floorBaseY - h * 0.98 },
        { x: w * 0.48, y: peakY },
        { x: w * 0.62, y: floorBaseY - h * 0.92 },
        { x: w * 0.78, y: floorBaseY - h * 0.8 },
        { x: w * 0.88, y: floorBaseY - h * 0.35 },
        { x: w, y: floorBaseY },
        { x: w, y: floorBaseY + 60 },
      ];

    case "reef_shoal":
      return [
        { x: 0, y: floorBaseY + 60 },
        { x: 0, y: floorBaseY },
        { x: w * 0.15, y: floorBaseY - h * 0.32 },
        { x: w * 0.3, y: floorBaseY - h * 0.7 },
        { x: w * 0.42, y: floorBaseY - h * 0.92 },
        { x: w * 0.52, y: peakY },
        { x: w * 0.65, y: floorBaseY - h * 0.88 },
        { x: w * 0.75, y: floorBaseY - h * 0.95 },
        { x: w * 0.88, y: floorBaseY - h * 0.4 },
        { x: w, y: floorBaseY },
        { x: w, y: floorBaseY + 60 },
      ];
  }
}

/**
 * Gera os vértices da camada de cobertura geológica superior (Fase 30.1).
 */
export function generateReliefCapPolygonPoints(
  relief: SubmarineRelief,
  floorBaseY: number
): Point2D[] {
  const w = relief.width;
  const h = relief.height;
  const peakY = floorBaseY - h;

  switch (relief.type) {
    case "moraine":
      return [
        { x: w * 0.25, y: floorBaseY - h * 0.65 },
        { x: w * 0.4, y: floorBaseY - h * 0.85 },
        { x: w * 0.5, y: floorBaseY - h * 0.68 },
        { x: w * 0.62, y: floorBaseY - h * 1.0 },
        { x: w * 0.74, y: floorBaseY - h * 0.72 },
        { x: w * 0.7, y: floorBaseY - h * 0.72 + 6 },
        { x: w * 0.62, y: floorBaseY - h * 1.0 + 8 },
        { x: w * 0.5, y: floorBaseY - h * 0.68 + 6 },
        { x: w * 0.4, y: floorBaseY - h * 0.85 + 7 },
        { x: w * 0.28, y: floorBaseY - h * 0.65 + 6 },
      ];

    case "seamount":
      return [
        { x: w * 0.36, y: floorBaseY - h * 0.72 },
        { x: w * 0.46, y: floorBaseY - h * 0.95 },
        { x: w * 0.5, y: peakY - 1 },
        { x: w * 0.54, y: floorBaseY - h * 0.95 },
        { x: w * 0.64, y: floorBaseY - h * 0.72 },
        { x: w * 0.58, y: floorBaseY - h * 0.72 + 8 },
        { x: w * 0.5, y: peakY + 8 },
        { x: w * 0.42, y: floorBaseY - h * 0.72 + 8 },
      ];

    case "sandbar":
      return [
        { x: w * 0.32, y: floorBaseY - h * 0.75 },
        { x: w * 0.48, y: floorBaseY - h * 0.98 },
        { x: w * 0.56, y: peakY },
        { x: w * 0.68, y: floorBaseY - h * 0.92 },
        { x: w * 0.72, y: floorBaseY - h * 0.65 },
        { x: w * 0.66, y: floorBaseY - h * 0.65 + 5 },
        { x: w * 0.5, y: peakY + 6 },
        { x: w * 0.34, y: floorBaseY - h * 0.65 + 5 },
      ];

    case "canyon_ridge":
      return [
        { x: w * 0.26, y: floorBaseY - h * 0.75 },
        { x: w * 0.34, y: floorBaseY - h * 0.96 },
        { x: w * 0.48, y: peakY - 1 },
        { x: w * 0.68, y: floorBaseY - h * 0.98 },
        { x: w * 0.76, y: floorBaseY - h * 0.75 },
        { x: w * 0.7, y: floorBaseY - h * 0.75 + 6 },
        { x: w * 0.48, y: peakY + 7 },
        { x: w * 0.3, y: floorBaseY - h * 0.75 + 6 },
      ];

    case "reef_shoal":
      return [
        { x: w * 0.22, y: floorBaseY - h * 0.65 },
        { x: w * 0.42, y: floorBaseY - h * 0.92 },
        { x: w * 0.52, y: peakY - 1 },
        { x: w * 0.62, y: floorBaseY - h * 0.88 },
        { x: w * 0.74, y: floorBaseY - h * 0.95 },
        { x: w * 0.8, y: floorBaseY - h * 0.65 },
        { x: w * 0.72, y: floorBaseY - h * 0.65 + 6 },
        { x: w * 0.52, y: peakY + 7 },
        { x: w * 0.3, y: floorBaseY - h * 0.65 + 6 },
      ];
  }
}
