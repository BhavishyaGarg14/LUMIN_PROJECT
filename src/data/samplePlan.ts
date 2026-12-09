import type { CandidateChange, Door, FloorPlanGeometry, Point } from "../types/spatial";

function rectangle(left: number, top: number, right: number, bottom: number): Point[] {
  return [[left, top], [right, top], [right, bottom], [left, bottom]];
}

const rooms = [
  { id: "R01", name: "Room A", description: "Project meeting and small-group work.", bounds: rectangle(0, 0, 5.2, 4.8), labelPoint: [2.6, 1.8], destinationId: "R01" },
  { id: "R02", name: "Materials Lab", description: "Shared equipment and materials research.", bounds: rectangle(5.2, 0, 10.8, 4.8), labelPoint: [8, 1.8], destinationId: "R02" },
  { id: "R03", name: "Lab 204", description: "Doctoral research lab with a 0.70 m doorway in the base plan.", bounds: rectangle(10.8, 0, 16, 4.8), labelPoint: [13.4, 1.8], destinationId: "R03" },
  { id: "R04", name: "Study Room", description: "Quiet study and doctoral workstations.", bounds: rectangle(0, 7.2, 5.2, 12), labelPoint: [2.6, 9.8], destinationId: "R04" },
  { id: "R05", name: "Seminar Room", description: "Small seminars and research presentations.", bounds: rectangle(5.2, 7.2, 10.8, 12), labelPoint: [8, 9.8], destinationId: "R05" },
  { id: "R06", name: "Commons", description: "Shared lounge and visiting-researcher workstation.", bounds: rectangle(10.8, 7.2, 16, 12), labelPoint: [13.4, 9.8], destinationId: "R06" },
] satisfies FloorPlanGeometry["roomDirectory"];

const roomDoors: Door[] = rooms.map((room, index) => ({
  id: `DR0${index + 1}`,
  wallId: index < 3 ? "W05" : "W06",
  center: [room.labelPoint[0], index < 3 ? 4.8 : 7.2],
  widthMetres: index === 0 || index === 2 ? 0.7 : 1.0,
}));

export const corridorObstacleParked = rectangle(5.2, 4.85, 7.5, 5.15);
export const corridorObstacleBlocking = rectangle(6.2, 4.85, 6.5, 7.15);

export const samplePlan: FloorPlanGeometry = {
  version: "1.0",
  units: "metres",
  geometryRevision: 1,
  scaleConfirmed: true,
  geometryConfirmed: true,
  boundary: rectangle(0, 0, 16, 12),
  walls: [
    { id: "W01", start: [0, 0], end: [16, 0] },
    { id: "W02", start: [16, 0], end: [16, 12] },
    { id: "W03", start: [0, 12], end: [16, 12] },
    { id: "W04", start: [0, 0], end: [0, 12] },
    { id: "W05", start: [0, 4.8], end: [16, 4.8] },
    { id: "W06", start: [0, 7.2], end: [16, 7.2] },
    { id: "W07", start: [5.2, 0], end: [5.2, 4.8] },
    { id: "W08", start: [10.8, 0], end: [10.8, 4.8] },
    { id: "W09", start: [5.2, 7.2], end: [5.2, 12] },
    { id: "W10", start: [10.8, 7.2], end: [10.8, 12] },
  ],
  doors: [
    ...roomDoors,
    { id: "DE01", wallId: "W04", center: [0, 6], widthMetres: 1.2 },
    { id: "DE02", wallId: "W02", center: [16, 6], widthMetres: 1.2 },
  ],
  obstacles: [
    { id: "O01", name: "Mobile display screens", footprint: corridorObstacleParked, movable: true },
    { id: "O02", name: "Fixed storage counter", footprint: rectangle(14.4, 10.45, 15.8, 10.9), movable: false },
    { id: "O03", name: "Equipment trolley", footprint: rectangle(7, 2.6, 7.65, 3.2), movable: true },
  ],
  destinations: [
    ...rooms.map((room, index) => ({
      id: room.destinationId,
      name: room.name,
      point: [room.labelPoint[0], index < 3 ? 3.6 : 8.4] as Point,
    })),
    { id: "C01", name: "East corridor junction", point: [11.2, 6] },
  ],
  roomDirectory: rooms,
  desks: [
    { id: "D01", name: "Desk 01", assignee: "Drishti Rao", roomId: "R03", point: [14.4, 3.15], approachPoint: [14.4, 3.8] },
    { id: "D02", name: "Desk 02", assignee: "Kabir Sethi", roomId: "R04", point: [1.4, 10.6], approachPoint: [1.4, 10] },
    { id: "D03", name: "Desk 03", assignee: "Maya Dutta", roomId: "R06", point: [15.2, 11.65], approachPoint: [15.2, 11.22] },
  ],
  entrance: { id: "IN01", name: "West entrance", point: [1.2, 6] },
  exits: [
    { id: "E01", name: "West exit", doorId: "DE01", point: [0, 6], approachPoint: [0.6, 6], enabled: true },
    { id: "E02", name: "East exit", doorId: "DE02", point: [16, 6], approachPoint: [15.4, 6], enabled: true },
  ],
};

export const sampleCandidates: CandidateChange[] = [
  { id: "F01", label: "Widen Lab 204 to 1.00 m", effort: 3, kind: "widen_door", doorId: "DR03", widthMetres: 1 },
  { id: "F02", label: "Widen Room A to 1.00 m", effort: 2, kind: "widen_door", doorId: "DR01", widthMetres: 1 },
  { id: "F03", label: "Park the corridor screens", effort: 1, kind: "relocate_obstacle", obstacleId: "O01", footprint: corridorObstacleParked },
  { id: "F04", label: "Reopen west exit", effort: 1, kind: "enable_exit", exitId: "E01" },
  { id: "F05", label: "Reopen east exit", effort: 1, kind: "enable_exit", exitId: "E02" },
  { id: "F06", label: "Move the equipment trolley", effort: 1, kind: "relocate_obstacle", obstacleId: "O03", footprint: rectangle(5.35, 1, 6, 1.6) },
];
