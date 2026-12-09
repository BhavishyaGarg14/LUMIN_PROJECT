import { MOBILITY_PROFILES } from "../types/spatial";
import { splitWall } from "../spatial/renderGeometry";
import type {
  AnalyzeRequest, AnalyzeResponse, CandidateChange, EvacuateRequest, EvacuateResponse,
  Exit, FloorPlanGeometry, Heatmap, HeatmapKind, OptimizeRequest, OptimizeResponse,
  Point, RouteRequest, RouteResponse, SpatialMetrics, SpatialStatus,
} from "../types/spatial";

export const USE_MOCK = true;
const API_URL = "http://localhost:8000";
const STEP = 0.2;
const HEAT_STEP = 0.4;

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const metres = (value: number) => Math.round(value * 100) / 100;
const percent = (count: number, total: number) => total ? Math.round(count / total * 100) : null;

function inside([x, y]: Point, polygon: Point[]) {
  let contained = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[i];
    const [bx, by] = polygon[j];
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) contained = !contained;
  }
  return contained;
}

function segmentDistance([x, y]: Point, [ax, ay]: Point, [bx, by]: Point) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const projection = lengthSquared ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSquared)) : 0;
  const offsetX = x - ax - projection * dx;
  const offsetY = y - ay - projection * dy;
  return offsetX * offsetX + offsetY * offsetY;
}

function bounds(boundary: Point[]) {
  const xs = boundary.map(([x]) => x);
  const ys = boundary.map(([, y]) => y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

function destination(geometry: FloorPlanGeometry, id: string): Point | undefined {
  if (id === geometry.entrance.id) return geometry.entrance.point;
  return geometry.destinations.find((item) => item.id === id)?.point
    ?? geometry.desks.find((item) => item.id === id)?.approachPoint;
}

function validate({ geometry, mobilityProfile, originId }: AnalyzeRequest): SpatialStatus {
  if (!Object.hasOwn(MOBILITY_PROFILES, mobilityProfile) || !destination(geometry, originId)
    || geometry.boundary.length < 3 || geometry.boundary.some((point) => !point.every(Number.isFinite))) return "invalid_input";
  const { left, top, right, bottom } = bounds(geometry.boundary);
  if (right <= left || bottom <= top || (right - left + STEP) * (bottom - top + STEP) > 2_000) return "invalid_input";
  return geometry.scaleConfirmed && geometry.geometryConfirmed ? "reachable" : "unverified";
}

function describe(status: SpatialStatus) {
  return {
    reachable: "A path is available in this scenario.",
    unreachable: "No path fits the current geometry and mobility profile.",
    invalid_input: "Check the geometry, origin and destination.",
    unverified: "Confirm the plan scale and geometry to calculate a path.",
  }[status];
}

// Fixture routing uses a clearance-aware, orthogonal grid in metres.
function routingGrid(geometry: FloorPlanGeometry, diameter: number) {
  const { left, top, right, bottom } = bounds(geometry.boundary);
  const width = Math.ceil((right - left) / STEP) + 1;
  const height = Math.ceil((bottom - top) / STEP) + 1;
  const walls = geometry.walls.flatMap((wall) => splitWall(wall, geometry));
  const edges = geometry.obstacles.flatMap(({ footprint }) =>
    footprint.map((point, index): [Point, Point] => [point, footprint[(index + 1) % footprint.length]]));
  const radiusSquared = (diameter / 2) ** 2;
  const clear = (point: Point) => inside(point, geometry.boundary)
    && !walls.some(([a, b]) => segmentDistance(point, a, b) < radiusSquared - 1e-9)
    && !geometry.obstacles.some(({ footprint }) => inside(point, footprint))
    && !edges.some(([a, b]) => segmentDistance(point, a, b) < radiusSquared - 1e-9);

  const pointAt = (index: number): Point => [metres(left + index % width * STEP), metres(top + Math.floor(index / width) * STEP)];
  const open = new Uint8Array(width * height);
  const links = new Uint8Array(open.length);
  for (let index = 0; index < open.length; index++) open[index] = Number(clear(pointAt(index)));
  for (let index = 0; index < open.length; index++) {
    if (!open[index]) continue;
    const [x, y] = pointAt(index);
    if (index % width < width - 1 && open[index + 1] && clear([x + STEP / 2, y])) {
      links[index] |= 1;
      links[index + 1] |= 2;
    }
    if (open[index + width] && clear([x, y + STEP / 2])) {
      links[index] |= 4;
      links[index + width] |= 8;
    }
  }

  function node(point: Point) {
    if (!clear(point)) return -1;
    const x = Math.round((point[0] - left) / STEP);
    const y = Math.round((point[1] - top) / STEP);
    let best = -1;
    let nearest = Infinity;
    for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
      for (let col = Math.max(0, x - 1); col <= Math.min(width - 1, x + 1); col++) {
        const index = row * width + col;
        const candidate = pointAt(index);
        const gap = distance(point, candidate);
        if (open[index] && gap < nearest && gap <= STEP * Math.SQRT2
          && clear([(point[0] + candidate[0]) / 2, (point[1] + candidate[1]) / 2])) {
          best = index;
          nearest = gap;
        }
      }
    }
    return best;
  }

  function search(sources: number[]) {
    const steps = new Int32Array(open.length).fill(-1);
    const previous = new Int32Array(open.length).fill(-1);
    const queue = new Int32Array(open.length);
    let tail = 0;
    const visit = (index: number, parent: number) => {
      if (index < 0 || steps[index] !== -1) return;
      steps[index] = parent === -1 ? 0 : steps[parent] + 1;
      previous[index] = parent;
      queue[tail++] = index;
    };
    sources.forEach((index) => visit(index, -1));
    for (let head = 0; head < tail; head++) {
      const index = queue[head];
      if (links[index] & 1) visit(index + 1, index);
      if (links[index] & 2) visit(index - 1, index);
      if (links[index] & 4) visit(index + width, index);
      if (links[index] & 8) visit(index - width, index);
    }
    return { steps, previous };
  }

  return { node, pointAt, search };
}

function context({ geometry, mobilityProfile, originId }: AnalyzeRequest) {
  const diameter = MOBILITY_PROFILES[mobilityProfile].diameterMetres;
  const grid = routingGrid(geometry, diameter);
  const origin = destination(geometry, originId)!;
  const start = grid.node(origin);
  const { steps, previous } = grid.search([start]);
  const reachable = (node: number) => node >= 0 && steps[node] >= 0;
  const exitNodes = geometry.exits.flatMap((exit) => {
    const door = geometry.doors.find(({ id }) => id === exit.doorId);
    const node = grid.node(exit.approachPoint);
    return exit.enabled && door && door.widthMetres >= diameter && node >= 0 ? [{ exit, node }] : [];
  });
  const originOffset = start < 0 ? 0 : distance(origin, grid.pointAt(start));
  const exitOffset = (exit: Exit, node: number) =>
    distance(grid.pointAt(node), exit.approachPoint) + distance(exit.approachPoint, exit.point);
  const nearest = exitNodes.filter(({ node }) => reachable(node)).map(({ exit, node }) => ({
    exit, distance: metres(originOffset + steps[node] * STEP + exitOffset(exit, node)),
  })).sort((a, b) => a.distance - b.distance)[0];

  function path(target: Point) {
    const index = grid.node(target);
    if (!reachable(index)) return [];
    const points: Point[] = [target];
    for (let node = index; node >= 0; node = previous[node]) points.push(grid.pointAt(node));
    points.push(origin);
    const distinct = points.reverse().filter((point, i, all) => i === 0 || distance(point, all[i - 1]) > 1e-8);
    return distinct.filter((point, i, all) => {
      if (i === 0 || i === all.length - 1) return true;
      const a = all[i - 1];
      const b = all[i + 1];
      return Math.abs(distance(a, point) + distance(point, b) - distance(a, b)) > 1e-8;
    });
  }

  return { grid, reachable, exitNodes, exitOffset, nearest, path };
}

type RoutingContext = ReturnType<typeof context>;

function assessments(geometry: FloorPlanGeometry, status: SpatialStatus, engine?: RoutingContext) {
  const checkpoints = [...geometry.destinations, ...geometry.desks.map((desk) => ({ id: desk.id, point: desk.approachPoint }))];
  const destinationStatuses = Object.fromEntries(checkpoints.map(({ id, point }) => [
    id, engine ? (engine.reachable(engine.grid.node(point)) ? "reachable" : "unreachable") : status,
  ])) as Record<string, SpatialStatus>;
  const roomCount = geometry.roomDirectory.length;
  const reachableRoomCount = engine ? geometry.roomDirectory.filter(({ destinationId }) => destinationStatuses[destinationId] === "reachable").length : null;
  const reachableCheckpointCount = engine ? Object.values(destinationStatuses).filter((value) => value === "reachable").length : null;
  const metrics: SpatialMetrics = {
    roomCount,
    reachableRoomCount,
    reachableRoomsPercent: reachableRoomCount === null ? null : percent(reachableRoomCount, roomCount),
    unreachableCount: reachableRoomCount === null ? null : roomCount - reachableRoomCount,
    checkpointCount: checkpoints.length,
    reachableCheckpointCount,
    reachabilityPercent: reachableCheckpointCount === null ? null : percent(reachableCheckpointCount, checkpoints.length),
    nearestExitId: engine?.nearest?.exit.id ?? null,
    nearestExitDistanceMetres: engine?.nearest?.distance ?? null,
  };
  return { metrics, destinationStatuses };
}

function heatmap(kind: HeatmapKind, geometry: FloorPlanGeometry, status: SpatialStatus, engine?: RoutingContext): Heatmap {
  const { left, top, right, bottom } = bounds(geometry.boundary);
  const origin: Point = status === "invalid_input" ? [0, 0] : [left, top];
  if (status === "invalid_input") return { kind, origin, cellSizeMetres: HEAT_STEP, grid: [] };
  const exitSearches = engine && kind === "exit_distance" ? engine.exitNodes.map(({ exit, node }) => ({
    steps: engine.grid.search([node]).steps,
    offset: engine.exitOffset(exit, node),
  })) : [];
  const grid = Array.from({ length: Math.ceil((bottom - top) / HEAT_STEP) }, (_, row) =>
    Array.from({ length: Math.ceil((right - left) / HEAT_STEP) }, (_, col) => {
      const point: Point = [left + (col + 0.5) * HEAT_STEP, top + (row + 0.5) * HEAT_STEP];
      if (!inside(point, geometry.boundary)) return null;
      if (!engine) return { status, distanceMetres: null };
      const node = engine.grid.node(point);
      if (kind === "accessibility") return { status: engine.reachable(node) ? "reachable" : "unreachable", distanceMetres: null } as const;
      const distances = exitSearches.flatMap(({ steps, offset }) => node >= 0 && steps[node] >= 0
        ? [steps[node] * STEP + offset + distance(point, engine.grid.pointAt(node))] : []);
      const nearest = Math.min(...distances);
      return Number.isFinite(nearest)
        ? { status: "reachable", distanceMetres: metres(nearest) } as const
        : { status: "unreachable", distanceMetres: null } as const;
    }));
  return { kind, origin, cellSizeMetres: HEAT_STEP, grid };
}

async function post<T extends { geometryRevision: number }>(path: string, request: AnalyzeRequest, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}.`);
  const body = await response.json() as T;
  if (body?.geometryRevision !== request.geometry.geometryRevision) throw new Error(`${path} returned a different geometry revision.`);
  return body;
}

export async function analyzePlan(request: AnalyzeRequest, signal?: AbortSignal): Promise<AnalyzeResponse> {
  if (!USE_MOCK) return post("/analyze", request, signal);
  signal?.throwIfAborted();
  const { geometry } = request;
  const status = validate(request);
  const engine = status === "reachable" ? context(request) : undefined;
  const values = assessments(geometry, status, engine);
  const resultStatus = engine && !values.metrics.reachableCheckpointCount ? "unreachable" : status;
  return {
    geometryRevision: geometry.geometryRevision, status: resultStatus, message: describe(resultStatus),
    ...values,
    heatmaps: {
      accessibility: heatmap("accessibility", geometry, status, engine),
      exit_distance: heatmap("exit_distance", geometry, status, engine),
    },
  };
}

function pathLength(polyline: Point[]) {
  return polyline.length ? metres(polyline.slice(1).reduce((sum, point, index) => sum + distance(point, polyline[index]), 0)) : null;
}

export async function getRoute(request: RouteRequest, signal?: AbortSignal): Promise<RouteResponse> {
  if (!USE_MOCK) return post("/route", request, signal);
  signal?.throwIfAborted();
  const { geometry, originId, destinationId } = request;
  const target = destination(geometry, destinationId);
  const validation = target ? validate(request) : "invalid_input";
  const polyline = validation === "reachable" && target ? context(request).path(target) : [];
  const status = validation === "reachable" && !polyline.length ? "unreachable" : validation;
  return { geometryRevision: geometry.geometryRevision, status, message: describe(status), originId, destinationId, polyline, distanceMetres: pathLength(polyline) };
}

export async function getEvacuation(request: EvacuateRequest, signal?: AbortSignal): Promise<EvacuateResponse> {
  if (!USE_MOCK) return post("/evacuate", request, signal);
  signal?.throwIfAborted();
  const { geometry, originId } = request;
  const validation = validate(request);
  const engine = validation === "reachable" ? context(request) : undefined;
  const exit = engine?.nearest?.exit;
  const polyline = exit && engine ? [...engine.path(exit.approachPoint), exit.point] : [];
  const status = validation === "reachable" && !exit ? "unreachable" : validation;
  return {
    geometryRevision: geometry.geometryRevision, status, originId, exitId: exit?.id ?? null,
    message: status === "unreachable" ? "No enabled exit is reachable from this origin." : describe(status),
    polyline, distanceMetres: pathLength(polyline),
  };
}

function applyChange(geometry: FloorPlanGeometry, change: CandidateChange): FloorPlanGeometry {
  switch (change.kind) {
    case "widen_door":
      if (!geometry.doors.some((door) => door.id === change.doorId && door.widthMetres < change.widthMetres)) return geometry;
      return { ...geometry, doors: geometry.doors.map((door) => door.id === change.doorId ? { ...door, widthMetres: change.widthMetres } : door) };
    case "relocate_obstacle":
      if (!geometry.obstacles.some((obstacle) => obstacle.id === change.obstacleId && obstacle.movable
        && JSON.stringify(obstacle.footprint) !== JSON.stringify(change.footprint))) return geometry;
      return { ...geometry, obstacles: geometry.obstacles.map((obstacle) => obstacle.id === change.obstacleId
        ? { ...obstacle, footprint: change.footprint } : obstacle) };
    case "enable_exit":
      if (!geometry.exits.some((exit) => exit.id === change.exitId && !exit.enabled)) return geometry;
      return { ...geometry, exits: geometry.exits.map((exit) => exit.id === change.exitId ? { ...exit, enabled: true } : exit) };
  }
}

export async function optimizePlan(request: OptimizeRequest, signal?: AbortSignal): Promise<OptimizeResponse> {
  if (!USE_MOCK) return post("/optimize", request, signal);
  signal?.throwIfAborted();
  const { geometry, effortBudget, objective, candidates } = request;
  const validChanges = candidates.every((change) => Number.isFinite(change.effort) && change.effort > 0
    && (change.kind !== "widen_door" || (Number.isFinite(change.widthMetres) && change.widthMetres > 0))
    && (change.kind !== "relocate_obstacle" || (change.footprint.length >= 3 && change.footprint.every((point) => point.every(Number.isFinite)))));
  const status = !Number.isFinite(effortBudget) || effortBudget < 0 || candidates.length > 6 || !validChanges
    || new Set(candidates.map(({ id }) => id)).size !== candidates.length
    || !["accessibility_first", "evacuation_first"].includes(objective) ? "invalid_input" : validate(request);
  const before = assessments(geometry, status, status === "reachable" ? context(request) : undefined).metrics;
  const baseline = { after: before, selectedChanges: [] as CandidateChange[], effortUsed: 0, proposedGeometry: geometry };
  if (status !== "reachable") return { geometryRevision: geometry.geometryRevision, status, message: describe(status), before, ...baseline };
  let best = baseline;

  const score = (metrics: SpatialMetrics, effort: number) => {
    const reach = metrics.reachableCheckpointCount ?? 0;
    const exit = metrics.nearestExitDistanceMetres === null ? -Infinity : -metrics.nearestExitDistanceMetres;
    return objective === "accessibility_first" ? [reach, exit, -effort] : [exit, reach, -effort];
  };
  function evaluate(index: number, plan: FloorPlanGeometry, chosen: CandidateChange[], effort: number) {
    for (let i = index; i < candidates.length; i++) {
      const change = candidates[i];
      const total = effort + change.effort;
      if (total > effortBudget) continue;
      const modified = applyChange(plan, change);
      if (modified === plan) continue;
      const selectedChanges = [...chosen, change];
      const after = assessments(modified, status, context({ ...request, geometry: modified })).metrics;
      const current = score(after, total);
      const previous = score(best.after, best.effortUsed);
      const differing = current.findIndex((value, j) => value !== previous[j]);
      if (differing >= 0 && current[differing] > previous[differing]) {
        best = { after, selectedChanges, effortUsed: total, proposedGeometry: modified };
      }
      evaluate(i + 1, modified, selectedChanges, total);
    }
  }
  evaluate(0, geometry, [], 0);
  return {
    geometryRevision: geometry.geometryRevision, status, before, ...best,
    message: best.selectedChanges.length ? "Found an improvement within the effort budget." : "The selected changes yield no improvement within this budget.",
  };
}
