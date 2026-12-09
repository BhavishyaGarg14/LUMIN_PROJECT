import type { Door, Exit, FloorPlanGeometry, Point, Wall } from "../types/spatial";
import { segmentBetween } from "./renderGeometry";

export interface ExtractedFeature {
  id: string;
  kind: "wall" | "door" | "room" | "obstacle";
  points: Point[];
  origin: "detected" | "inferred" | "corrected";
  verified: boolean;
  name?: string;
  wallId?: string;
}

export interface Extraction {
  schemaVersion: 1;
  image: { width: number; height: number };
  metresPerPixel: number | null;
  source?: "reference_trace";
  footprint?: Point[];
  features: ExtractedFeature[];
}

export const featureColor = { detected: "#185b83", inferred: "#8e5414", corrected: "#784c3a", verified: "#086b65" };

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export function validateExtraction(value: unknown, width: number, height: number): Extraction {
  if (!record(value) || value.schemaVersion !== 1 || !record(value.image)
    || value.image.width !== width || value.image.height !== height) {
    throw new Error("Extraction does not match the source image or schema version.");
  }
  const pointInImage = (point: unknown): point is Point =>
    Array.isArray(point) && point.length === 2 && finite(point[0]) && finite(point[1])
    && point[0] >= 0 && point[0] <= width && point[1] >= 0 && point[1] <= height;
  const area = (points: Point[]) => points.reduce((total, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    return total + x * nextY - y * nextX;
  }, 0);
  const footprint = value.footprint;
  if (footprint !== undefined && (!Array.isArray(footprint) || footprint.length < 3 || footprint.length > 256
    || !footprint.every(pointInImage) || Math.abs(area(footprint)) < 0.001)) {
    throw new Error("The reference floor outline is invalid.");
  }
  const scale = value.metresPerPixel;
  if (scale !== null && (!finite(scale) || scale <= 0 || Math.max(width, height) * scale > 10_000)) {
    throw new Error("Enter a positive scale that gives a plan no larger than 10,000 m.");
  }
  if (!Array.isArray(value.features) || value.features.length > 2000) throw new Error("Invalid feature list.");
  const features: ExtractedFeature[] = [];
  const ids = new Set<string>();
  for (const item of value.features) {
    if (!record(item) || typeof item.id !== "string" || !item.id.trim() || ids.has(item.id)
      || (item.kind !== "wall" && item.kind !== "door" && item.kind !== "room" && item.kind !== "obstacle")
      || (item.origin !== "detected" && item.origin !== "inferred" && item.origin !== "corrected")
      || typeof item.verified !== "boolean" || (item.name !== undefined && typeof item.name !== "string")
      || (item.wallId !== undefined && typeof item.wallId !== "string")) {
      throw new Error("Invalid geometry feature.");
    }
    const line = item.kind === "wall" || item.kind === "door";
    if (!Array.isArray(item.points) || (line ? item.points.length !== 2 : item.points.length < 3)
      || item.points.length > 256 || !item.points.every(pointInImage)) {
      throw new Error(`Check the points for ${item.id}. Coordinates must be within the image.`);
    }
    const points: Point[] = item.points;
    if (line ? segmentBetween(points[0], points[1]).length < 0.001 : Math.abs(area(points)) < 0.001) {
      throw new Error(`Geometry for ${item.id} has no usable length or area.`);
    }
    ids.add(item.id);
    features.push({ id: item.id, kind: item.kind, points, origin: item.origin, verified: item.verified,
      name: item.name, wallId: item.wallId });
  }
  const walls = new Map(features.filter(({ kind }) => kind === "wall").map((feature) => [feature.id, feature.points]));
  for (const door of features.filter(({ kind }) => kind === "door")) {
    const wall = walls.get(door.wallId ?? "");
    if (!wall) throw new Error(`Door ${door.id} needs a host wall.`);
    const [[x, y], [endX, endY]] = wall;
    const length = segmentBetween(wall[0], wall[1]).length;
    const ux = (endX - x) / length;
    const uy = (endY - y) / length;
    if (door.points.some(([px, py]) => {
      const along = (px - x) * ux + (py - y) * uy;
      return Math.abs((px - x) * uy - (py - y) * ux) > 0.01 || along < -0.01 || along > length + 0.01;
    })) throw new Error(`Door ${door.id} must lie on its host wall. Update the wall and its doors together.`);
  }
  return {
    schemaVersion: 1, image: { width, height }, metresPerPixel: scale, features,
    ...(value.source === "reference_trace" && { source: value.source }),
    ...(footprint && { footprint }),
  };
}

export function updateFeature(feature: ExtractedFeature, points: Point[]): ExtractedFeature {
  return { ...feature, points, origin: "corrected", verified: false };
}

export function replaceFeature(features: ExtractedFeature[], previous: ExtractedFeature, next: ExtractedFeature) {
  return features.map((feature) => {
    if (feature.id === previous.id) return next;
    if (previous.kind !== "wall" || feature.wallId !== previous.id) return feature;
    const [start, end] = previous.points;
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    return updateFeature(feature, feature.points.map(([x, y]) => {
      const t = ((x - start[0]) * dx + (y - start[1]) * dy) / (dx * dx + dy * dy);
      return [
        next.points[0][0] * (1 - t) + next.points[1][0] * t,
        next.points[0][1] * (1 - t) + next.points[1][1] * t,
      ];
    }));
  });
}

// Place the label inside a horizontal slice, including for L-shaped rooms.
function roomLabelPoint(points: Point[]): Point {
  const ys = points.map(([, y]) => y);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const y = (top + bottom) / 2;
  const xs: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    if ((y1 > y) !== (y2 > y)) xs.push(x1 + (y - y1) * (x2 - x1) / (y2 - y1));
  }
  xs.sort((a, b) => a - b);
  let best = -1;
  let x = points[0][0];
  for (let i = 1; i < xs.length; i += 2) {
    const width = xs[i] - xs[i - 1];
    if (width > best) {
      x = (xs[i] + xs[i - 1]) / 2;
      best = width;
    }
  }
  return [x, y];
}

function pointSegDist([px, py]: Point, [ax, ay]: Point, [bx, by]: Point) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function inferDoorsFromWallGaps(walls: Wall[]): Door[] {
  if (walls.length < 2) return [];
  const doors: Door[] = [];
  const seen: Point[] = [];
  for (let i = 0; i < walls.length; i++) {
    const wallA = walls[i];
    const lenA = segmentBetween(wallA.start, wallA.end).length;
    if (lenA < 0.2) continue;
    const ux = (wallA.end[0] - wallA.start[0]) / lenA;
    const uy = (wallA.end[1] - wallA.start[1]) / lenA;
    const nx = -uy;
    const ny = ux;
    const project = ([px, py]: Point) => {
      const dx = px - wallA.start[0];
      const dy = py - wallA.start[1];
      return { along: dx * ux + dy * uy, perp: Math.abs(dx * nx + dy * ny) };
    };

    for (let j = i + 1; j < walls.length; j++) {
      const wallB = walls[j];
      const lenB = segmentBetween(wallB.start, wallB.end).length;
      if (lenB < 0.2) continue;
      const vx = (wallB.end[0] - wallB.start[0]) / lenB;
      const vy = (wallB.end[1] - wallB.start[1]) / lenB;
      if (Math.abs(ux * vx + uy * vy) < 0.992) continue;

      const p0 = project(wallB.start);
      const p1 = project(wallB.end);
      if (p0.perp > 0.18 || p1.perp > 0.18) continue;

      const bMin = Math.min(p0.along, p1.along);
      const bMax = Math.max(p0.along, p1.along);
      let tStart = 0;
      let tEnd = 0;
      if (bMin > lenA) {
        tStart = lenA;
        tEnd = bMin;
      } else if (bMax < 0) {
        tStart = bMax;
        tEnd = 0;
      } else {
        continue;
      }
      const gap = tEnd - tStart;
      if (gap < 0.48 || gap > 2.4) continue;

      const tMid = (tStart + tEnd) / 2;
      const center: Point = [wallA.start[0] + ux * tMid, wallA.start[1] + uy * tMid];
      if (seen.some(([sx, sy]) => Math.hypot(center[0] - sx, center[1] - sy) < 0.35)) continue;
      if (walls.some((other, k) => k !== i && k !== j && pointSegDist(center, other.start, other.end) < 0.15)) continue;

      seen.push(center);
      doors.push({
        id: `Door ${doors.length + 1}`,
        wallId: wallA.id,
        center,
        widthMetres: Math.round(gap * 100) / 100,
      });
    }
  }
  return doors;
}

function inferExits(doors: Door[], walls: Wall[], rooms: FloorPlanGeometry["roomDirectory"]): Exit[] {
  if (!doors.length || !walls.length) return [];
  const wallById = new Map(walls.map((w) => [w.id, w]));
  const points = rooms.length ? rooms.map((r) => r.labelPoint) : walls.flatMap((w) => [w.start, w.end]);
  const cx = points.reduce((s, [x]) => s + x, 0) / points.length;
  const cy = points.reduce((s, [, y]) => s + y, 0) / points.length;
  const xs = walls.flatMap((w) => [w.start[0], w.end[0]]);
  const ys = walls.flatMap((w) => [w.start[1], w.end[1]]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const edgeScore = ([x, y]: Point) => Math.min(x - minX, maxX - x, y - minY, maxY - y);

  return [...doors]
    .sort((a, b) => edgeScore(a.center) - edgeScore(b.center))
    .slice(0, 2)
    .map((door, index) => {
      const wall = wallById.get(door.wallId)!;
      const { length } = segmentBetween(wall.start, wall.end);
      const nx = -(wall.end[1] - wall.start[1]) / Math.max(0.001, length);
      const ny = (wall.end[0] - wall.start[0]) / Math.max(0.001, length);
      const sideA: Point = [door.center[0] + nx * 0.55, door.center[1] + ny * 0.55];
      const sideB: Point = [door.center[0] - nx * 0.55, door.center[1] - ny * 0.55];
      const distA = Math.hypot(sideA[0] - cx, sideA[1] - cy);
      const distB = Math.hypot(sideB[0] - cx, sideB[1] - cy);
      return {
        id: `E0${index + 1}`,
        name: `Exit ${index + 1} (${door.id})`,
        doorId: door.id,
        point: door.center,
        approachPoint: distA <= distB ? sideA : sideB,
        enabled: true,
      };
    });
}

export function toFloorPlan(extraction: Extraction, geometryRevision: number): FloorPlanGeometry {
  const { width, height } = extraction.image;
  const scale = extraction.metresPerPixel ?? 16 / Math.max(width, height);
  const point = ([x, y]: Point): Point => [x * scale, y * scale];
  const geometry: FloorPlanGeometry = {
    version: "1.0", units: "metres", geometryRevision, scaleConfirmed: extraction.metresPerPixel !== null,
    geometryConfirmed: extraction.features.length > 0 && extraction.features.every(({ verified }) => verified),
    boundary: extraction.footprint?.map(point) ?? [[0, 0], [width * scale, 0], [width * scale, height * scale], [0, height * scale]],
    sourceImageSize: { width: width * scale, height: height * scale },
    ...(extraction.footprint && { displayFootprint: extraction.footprint.map(point) }),
    walls: [], doors: [], obstacles: [], roomDirectory: [], desks: [], destinations: [], exits: [],
    entrance: { id: "", name: "", point: [0, 0] },
  };
  for (const feature of extraction.features) {
    const points = feature.points.map(point);
    const name = feature.name || feature.id;
    const id = feature.id;
    switch (feature.kind) {
      case "wall":
        geometry.walls.push({ id, start: points[0], end: points[1] });
        break;
      case "door": {
        const { midpoint, length } = segmentBetween(points[0], points[1]);
        geometry.doors.push({ id, wallId: feature.wallId ?? "", center: midpoint, widthMetres: length });
        break;
      }
      case "room": {
        const labelPoint = roomLabelPoint(points);
        geometry.roomDirectory.push({ id, name, bounds: points, description: "", destinationId: id, labelPoint });
        geometry.destinations.push({ id, name, point: labelPoint });
        break;
      }
      case "obstacle":
        geometry.obstacles.push({ id, name, footprint: points, movable: false });
        break;
    }
  }
  if (!geometry.doors.length && geometry.walls.length >= 2) {
    geometry.doors = inferDoorsFromWallGaps(geometry.walls);
  }
  if (geometry.roomDirectory.length > 0) {
    const entryRoom = geometry.roomDirectory[0];
    geometry.entrance = { id: "ENTRANCE", name: `Entry (${entryRoom.name})`, point: entryRoom.labelPoint };
  }
  if (!geometry.exits.length && geometry.doors.length > 0) {
    geometry.exits = inferExits(geometry.doors, geometry.walls, geometry.roomDirectory);
  }
  return geometry;
}

export function mockExtraction(width: number, height: number): Extraction {
  const features: ExtractedFeature[] = [
    { id: "Wall 1", kind: "wall", origin: "detected", verified: false, points: [[.15, .2], [.85, .2]] },
    { id: "Wall 2", kind: "wall", origin: "detected", verified: false, points: [[.85, .2], [.85, .8]] },
    { id: "Wall 3", kind: "wall", origin: "detected", verified: false, points: [[.85, .8], [.15, .8]] },
    { id: "Wall 4", kind: "wall", origin: "detected", verified: false, points: [[.15, .8], [.15, .2]] },
    { id: "Door 1", kind: "door", origin: "detected", verified: false, wallId: "Wall 3", points: [[.36, .8], [.46, .8]] },
    { id: "Room 1", kind: "room", origin: "inferred", verified: false, points: [[.15, .2], [.85, .2], [.85, .8], [.15, .8]] },
    { id: "Obstacle 1", kind: "obstacle", origin: "inferred", verified: false, points: [[.62, .36], [.76, .36], [.76, .48], [.62, .48]] },
  ];
  return { schemaVersion: 1, image: { width, height }, metresPerPixel: null,
    features: features.map((feature) => ({ ...feature, points: feature.points.map(([x, y]) => [x * width, y * height]) })) };
}
