import type { FloorPlanGeometry, Point, Wall } from "../types/spatial";

export function segmentBetween(start: Point, end: Point) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  return {
    length: Math.hypot(dx, dy),
    midpoint: [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2] as Point,
    rotation: -Math.atan2(dy, dx),
  };
}

export function splitWall(wall: Wall, geometry: FloorPlanGeometry): [Point, Point][] {
  const { length } = segmentBetween(wall.start, wall.end);
  if (!length) return [];
  const [x, y] = wall.start;
  const ux = (wall.end[0] - x) / length;
  const uy = (wall.end[1] - y) / length;
  const pointAt = (offset: number): Point => [x + ux * offset, y + uy * offset];
  const openings = geometry.doors.filter((door) => door.wallId === wall.id).map((door) => {
    const centre = (door.center[0] - x) * ux + (door.center[1] - y) * uy;
    return [Math.max(0, centre - door.widthMetres / 2), Math.min(length, centre + door.widthMetres / 2)];
  }).sort((a, b) => a[0] - b[0]);
  const segments: [Point, Point][] = [];
  let position = 0;
  for (const [start, end] of openings) {
    if (start > position) segments.push([pointAt(position), pointAt(start)]);
    position = Math.max(position, end);
  }
  if (position < length) segments.push([pointAt(position), wall.end]);
  return segments;
}
