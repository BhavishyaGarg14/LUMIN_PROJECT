import type { FloorPlanGeometry, Point } from "../types/spatial";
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

export function toFloorPlan(extraction: Extraction, geometryRevision: number): FloorPlanGeometry {
  const { width, height } = extraction.image;
  const scale = extraction.metresPerPixel ?? 16 / Math.max(width, height);
  const point = ([x, y]: Point): Point => [x * scale, y * scale];
  const geometry: FloorPlanGeometry = {
    version: "1.0", units: "metres", geometryRevision, scaleConfirmed: extraction.metresPerPixel !== null,
    geometryConfirmed: extraction.features.length > 0 && extraction.features.every(({ verified }) => verified),
    boundary: [[0, 0], [width * scale, 0], [width * scale, height * scale], [0, height * scale]],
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
      case "room":
        geometry.roomDirectory.push({ id, name, bounds: points, description: "", destinationId: id,
          labelPoint: points.reduce<Point>((sum, [x, y]) => [sum[0] + x / points.length, sum[1] + y / points.length], [0, 0]) });
        break;
      case "obstacle":
        geometry.obstacles.push({ id, name, footprint: points, movable: false });
        break;
    }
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
