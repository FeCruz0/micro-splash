/**
 * Criador e gerenciador de fauna aerea (albatrozes, fragatas e garcas).
 */

import {
  resolveInitializedRenderEngine,
  type IRenderEngine,
} from "../../engine/contracts/INTERFACE_CONTRACTS";
import type { BirdData, SkyRenderObject } from "./skyTypes";
import { createSkyObject } from "./skyObjectRenderer";
import { accessibilitySystem } from "../accessibilitySystem";

export function createSkyBirds(
  engineOrContext: IRenderEngine | unknown,
  textureCache: Map<string, unknown>
): BirdData[] {
  const isNativeEngine = resolveInitializedRenderEngine(engineOrContext) !== null;
  const birds: BirdData[] = [];
  const birdSpawnPoints = [
    { x: 900, y: 35, type: "albatross" as const, speed: 72 },
    { x: 2600, y: 24, type: "albatross" as const, speed: 80 },
    { x: 4300, y: 38, type: "albatross" as const, speed: 68 },
    { x: 7200, y: 28, type: "albatross" as const, speed: 75 },
    { x: 10400, y: 25, type: "frigatebird" as const, speed: 82 },
    { x: 13600, y: 30, type: "frigatebird" as const, speed: 78 },
    { x: 16900, y: 20, type: "frigatebird" as const, speed: 85 },
    { x: 21500, y: 34, type: "egret" as const, speed: 58 },
    { x: 24200, y: 26, type: "egret" as const, speed: 52 },
    { x: 26400, y: 18, type: "egret" as const, speed: 48 },
  ];

  birdSpawnPoints.forEach((b, idx) => {
    let bodyColor: [number, number, number];
    let wingColor: [number, number, number];
    let wingLength: number;
    let bodyPoints: Array<{ x: number; y: number }>;
    let extraObj: SkyRenderObject | undefined;

    if (b.type === "albatross") {
      bodyColor = [242, 247, 255];
      wingColor = [50, 62, 76];
      wingLength = isNativeEngine ? 24 : 22;
      bodyPoints = [
        { x: -7, y: 0 },
        { x: -2, y: -2 },
        { x: 6, y: -1.5 },
        { x: 10, y: 0.5 },
        { x: 5, y: 2 },
        { x: -3, y: 1.8 },
      ];
      extraObj = createSkyObject(engineOrContext, {
        tag: "sky_bird_beak",
        type: "rect",
        x: b.x + 9,
        y: b.y,
        width: 4,
        height: 1.5,
        color: [235, 175, 55],
        opacity: 1,
        zIndex: -7,
        textureCache,
      });
    } else if (b.type === "frigatebird") {
      bodyColor = [24, 24, 30];
      wingColor = [36, 38, 46];
      wingLength = 18;
      bodyPoints = [
        { x: -5, y: 0 },
        { x: 0, y: -2 },
        { x: 6, y: -1.2 },
        { x: 9, y: 0.4 },
        { x: 4, y: 2 },
        { x: -2, y: 1.5 },
      ];

      extraObj = createSkyObject(engineOrContext, {
        tag: "sky_bird_tail",
        type: "polygon",
        x: b.x - 5,
        y: b.y,
        points: [
          { x: 0, y: 0 },
          { x: -8, y: -4 },
          { x: -3, y: 0 },
          { x: -8, y: 4 },
        ],
        color: [24, 24, 30],
        opacity: 1,
        zIndex: -7,
        textureCache,
      });
    } else {
      bodyColor = [252, 253, 255];
      wingColor = [232, 238, 246];
      wingLength = 14;
      bodyPoints = [
        { x: -5, y: 0 },
        { x: 0, y: -2 },
        { x: 5, y: -2.5 },
        { x: 8, y: -1 },
        { x: 4, y: 1.8 },
        { x: -3, y: 1.5 },
      ];

      extraObj = createSkyObject(engineOrContext, {
        tag: "sky_bird_legs",
        type: "rect",
        x: b.x - 6,
        y: b.y + 2,
        width: 7,
        height: 1.3,
        color: [35, 38, 45],
        opacity: 1,
        zIndex: -7,
        textureCache,
      });
    }

    const body = createSkyObject(engineOrContext, {
      tag: "sky_bird",
      type: "polygon",
      x: b.x,
      y: b.y,
      points: bodyPoints,
      color: bodyColor,
      opacity: 1,
      zIndex: -7,
      textureCache,
    });

    const wingLeft = createSkyObject(engineOrContext, {
      tag: "sky_bird_wing_left",
      type: isNativeEngine ? "polygon" : "rect",
      x: b.x - 2,
      y: b.y,
      ...(isNativeEngine
        ? {
            points: [
              { x: 0, y: -1 },
              { x: -wingLength * 0.55, y: -2.5 },
              { x: -wingLength, y: 0 },
              { x: -wingLength * 0.45, y: 1.2 },
            ],
          }
        : { width: wingLength, height: 2.2 }),
      color: wingColor,
      opacity: 1,
      zIndex: -7,
      textureCache,
    });

    const wingRight = createSkyObject(engineOrContext, {
      tag: "sky_bird_wing_right",
      type: isNativeEngine ? "polygon" : "rect",
      x: b.x + 2,
      y: b.y,
      ...(isNativeEngine
        ? {
            points: [
              { x: 0, y: -1 },
              { x: wingLength * 0.55, y: -2.5 },
              { x: wingLength, y: 0 },
              { x: wingLength * 0.45, y: 1.2 },
            ],
          }
        : { width: wingLength, height: 2.2 }),
      color: wingColor,
      opacity: 1,
      zIndex: -7,
      textureCache,
    });

    birds.push({
      body,
      wingLeft,
      wingRight,
      extra: extraObj,
      worldX: b.x,
      worldY: b.y,
      speedX: b.speed,
      flightType: b.type,
      animOffset: idx * 1.3,
      minX: Math.max(0, b.x - 1100),
      maxX: b.x + 1400,
    });
  });

  return birds;
}

export function updateSkyBirds(birds: readonly BirdData[], deltaTime: number, time: number): void {
  const isReducedMotion = accessibilitySystem.isReducedMotion();
  const birdCount = birds.length;
  for (let i = 0; i < birdCount; i++) {
    const b = birds[i];
    b.worldX += b.speedX * deltaTime;
    if (typeof b.maxX === "number" && typeof b.minX === "number" && b.worldX > b.maxX) {
      b.worldX = b.minX;
    }

    let flapSpeed: number;
    let flapAmplitude: number;

    if (b.flightType === "albatross") {
      flapSpeed = 3.0;
      flapAmplitude = 16;
    } else if (b.flightType === "frigatebird") {
      flapSpeed = 5.8;
      flapAmplitude = 24;
    } else {
      flapSpeed = 7.0;
      flapAmplitude = 22;
    }

    const wingAngle = isReducedMotion
      ? 0
      : Math.sin(time * flapSpeed + b.animOffset) * flapAmplitude;
    const altSway = isReducedMotion ? 0 : Math.cos(time * 2.0 + b.animOffset) * 4;
    const currentY = b.worldY + altSway;

    b.body.pos.x = b.worldX;
    b.body.pos.y = currentY;

    b.wingLeft.pos.x = b.worldX - 2;
    b.wingLeft.pos.y = currentY;
    b.wingLeft.angle = -wingAngle;

    b.wingRight.pos.x = b.worldX + 2;
    b.wingRight.pos.y = currentY;
    b.wingRight.angle = wingAngle;

    if (b.extra && typeof b.extra.exists === "function" && b.extra.exists()) {
      b.extra.pos.x = b.flightType === "albatross" ? b.worldX + 9 : b.worldX - 5;
      b.extra.pos.y = currentY + (b.flightType === "egret" ? 2 : 0);
    }
  }
}
