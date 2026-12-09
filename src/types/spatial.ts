export type Point = [number, number];

export interface Wall {
  id: string;
  start: Point;
  end: Point;
}

export interface Door {
  id: string;
  wallId: string;
  center: Point;
  widthMetres: number;
}

export interface Obstacle {
  id: string;
  name: string;
  footprint: Point[];
  movable: boolean;
}

export interface Destination {
  id: string;
  name: string;
  point: Point;
}

export interface Room {
  id: string;
  name: string;
  description: string;
  bounds: Point[];
  labelPoint: Point;
  destinationId: string;
}

export interface Desk {
  id: string;
  name: string;
  assignee: string;
  roomId: string;
  point: Point;
  approachPoint: Point;
}

export interface Exit extends Destination {
  doorId: string;
  approachPoint: Point;
  enabled: boolean;
}

export interface FloorPlanGeometry {
  version: string;
  units: "metres";
  geometryRevision: number;
  scaleConfirmed: boolean;
  geometryConfirmed: boolean;
  boundary: Point[];
  displayFootprint?: Point[];
  sourceImageSize?: { width: number; height: number };
  walls: Wall[];
  doors: Door[];
  obstacles: Obstacle[];
  destinations: Destination[];
  roomDirectory: Room[];
  desks: Desk[];
  entrance: Destination;
  exits: Exit[];
}

export const MOBILITY_PROFILES = {
  walking: { id: "walking", label: "Walking", diameterMetres: 0.45 },
  manual_wheelchair: { id: "manual_wheelchair", label: "Manual wheelchair", diameterMetres: 0.75 },
  power_wheelchair: { id: "power_wheelchair", label: "Power wheelchair", diameterMetres: 0.85 },
} as const;

export type MobilityProfileId = keyof typeof MOBILITY_PROFILES;
export type MobilityProfile = (typeof MOBILITY_PROFILES)[MobilityProfileId];
export type SpatialStatus = "reachable" | "unreachable" | "invalid_input" | "unverified";
export type HeatmapKind = "accessibility" | "exit_distance";
export type HeatmapCell = { status: SpatialStatus; distanceMetres: number | null } | null;

export interface Heatmap {
  kind: HeatmapKind;
  origin: Point;
  cellSizeMetres: number;
  /** Rows increase in y, columns increase in x. Null cells are outside the floor. */
  grid: HeatmapCell[][];
}

export interface SpatialMetrics {
  reachableRoomCount: number | null;
  roomCount: number;
  reachableRoomsPercent: number | null;
  unreachableCount: number | null;
  reachableCheckpointCount: number | null;
  checkpointCount: number;
  reachabilityPercent: number | null;
  nearestExitId: string | null;
  nearestExitDistanceMetres: number | null;
}

export interface SpatialResult {
  geometryRevision: number;
  status: SpatialStatus;
  message: string;
}

export interface AnalyzeRequest {
  geometry: FloorPlanGeometry;
  mobilityProfile: MobilityProfileId;
  originId: string;
}

export interface AnalyzeResponse extends SpatialResult {
  metrics: SpatialMetrics;
  heatmaps: Record<HeatmapKind, Heatmap>;
  destinationStatuses: Record<string, SpatialStatus>;
}

export interface RouteRequest extends AnalyzeRequest {
  destinationId: string;
}

export interface RouteResponse extends SpatialResult {
  originId: string;
  destinationId: string;
  polyline: Point[];
  distanceMetres: number | null;
}

export type EvacuateRequest = AnalyzeRequest;

export interface EvacuateResponse extends SpatialResult {
  originId: string;
  exitId: string | null;
  polyline: Point[];
  distanceMetres: number | null;
}

export type OptimizeObjective = "accessibility_first" | "evacuation_first";

export type CandidateChange = {
  id: string;
  label: string;
  effort: number;
} & (
  | { kind: "widen_door"; doorId: string; widthMetres: number }
  | { kind: "relocate_obstacle"; obstacleId: string; footprint: Point[] }
  | { kind: "enable_exit"; exitId: string }
);

export interface OptimizeRequest extends AnalyzeRequest {
  effortBudget: number;
  objective: OptimizeObjective;
  candidates: CandidateChange[];
}

export interface OptimizeResponse extends SpatialResult {
  before: SpatialMetrics;
  after: SpatialMetrics;
  selectedChanges: CandidateChange[];
  effortUsed: number;
  proposedGeometry: FloorPlanGeometry;
}
