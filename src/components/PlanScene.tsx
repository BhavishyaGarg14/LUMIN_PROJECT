import { useEffect, useMemo } from "react";
import { CanvasTexture, MathUtils, Shape, SRGBColorSpace } from "three";
import { segmentBetween, splitWall } from "../spatial/renderGeometry";
import { featureColor } from "../spatial/extraction";
import type { ExtractedFeature } from "../spatial/extraction";
import type { ThreeEvent } from "@react-three/fiber";
import type { FloorPlanGeometry, Heatmap, MobilityProfile, Point, Room, SpatialStatus } from "../types/spatial";

export interface PlanSceneProps {
  geometry: FloorPlanGeometry;
  profile: MobilityProfile;
  heatmap?: Heatmap;
  route?: Point[];
  statuses?: Record<string, SpatialStatus>;
  selectedId: string;
  wallHeight: number;
  features?: ExtractedFeature[];
  highlightedIds?: string[];
  onInspect: (id: string) => void;
}

function useShape(points: Point[]) {
  return useMemo(() => {
    const shape = new Shape();
    points.forEach(([x, y], index) => index === 0 ? shape.moveTo(x, -y) : shape.lineTo(x, -y));
    shape.closePath();
    return shape;
  }, [points]);
}

function Footprint({ points, height, color, elevation = 0, receiveShadow = false, castShadow = false, onClick }: {
  points: Point[]; height?: number; color: string; elevation?: number; receiveShadow?: boolean; castShadow?: boolean;
  onClick?: (event: ThreeEvent<MouseEvent>) => void;
}) {
  const shape = useShape(points);
  const args = useMemo(() => [shape, { depth: height, bevelEnabled: false }] as const, [shape, height]);
  return (
    <mesh position-y={elevation} rotation-x={-Math.PI / 2} receiveShadow={receiveShadow} castShadow={castShadow} onClick={onClick}>
      {height === undefined ? <shapeGeometry args={[shape]} /> : <extrudeGeometry args={[...args]} />}
      <meshStandardMaterial color={color} roughness={0.88} metalness={0.04} />
    </mesh>
  );
}

function Segment({ start, end, height, width, elevation, color, flat = false, castShadow = false, receiveShadow = false, onClick }: {
  start: Point; end: Point; height: number; width: number; elevation: number; color: string; flat?: boolean;
  castShadow?: boolean; receiveShadow?: boolean; onClick?: (event: ThreeEvent<MouseEvent>) => void;
}) {
  const { length, rotation, midpoint: [x, z] } = segmentBetween(start, end);
  if (!length) return null;
  return (
    <mesh position={[x, elevation, z]} rotation-y={rotation} castShadow={castShadow} receiveShadow={receiveShadow} onClick={onClick}>
      <boxGeometry args={[length, height, width]} />
      {flat ? <meshBasicMaterial color={color} /> : <meshStandardMaterial color={color} roughness={0.85} metalness={0.05} />}
    </mesh>
  );
}

function makeHeatTexture(heatmap: Heatmap, boundary: Point[]) {
  const columns = Math.max(0, ...heatmap.grid.map((row) => row.length));
  const rows = heatmap.grid.length;
  if (!columns || !rows) return undefined;
  const tile = Math.max(1, Math.min(16, Math.floor(1536 / Math.max(columns, rows))));
  const image = document.createElement("canvas");
  image.width = columns * tile;
  image.height = rows * tile;
  const ctx = image.getContext("2d");
  if (!ctx) return undefined;
  const [ox, oy] = heatmap.origin;
  const size = heatmap.cellSizeMetres;
  ctx.beginPath();
  boundary.forEach(([x, y], i) => {
    const px = (x - ox) / size * tile;
    const py = (y - oy) / size * tile;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.clip();
  heatmap.grid.forEach((row, y) => row.forEach((cell, x) => {
    if (!cell) return;
    const left = x * tile;
    const top = y * tile;
    if (cell.status === "reachable") {
      const alpha = cell.distanceMetres === null ? 0.28 : MathUtils.clamp(0.58 - cell.distanceMetres * 0.027, 0.12, 0.58);
      ctx.fillStyle = `rgba(44, 163, 148, ${alpha})`;
      ctx.fillRect(left, top, tile, tile);
      return;
    }
    const blocked = cell.status === "unreachable";
    ctx.fillStyle = blocked ? "#e9c7ca" : "#f1d9a7";
    ctx.fillRect(left, top, tile, tile);
    ctx.strokeStyle = blocked ? "#ad565d" : "#a36d30";
    ctx.beginPath();
    if (blocked) {
      ctx.moveTo(left + tile * 0.2, top + tile * 0.8);
      ctx.lineTo(left + tile * 0.8, top + tile * 0.2);
    } else {
      ctx.arc(left + tile / 2, top + tile / 2, Math.max(0.5, tile * 0.08), 0, Math.PI * 2);
    }
    ctx.stroke();
  }));
  return { image, width: columns * size, depth: rows * size };
}

function HeatLayer({ heatmap, boundary }: { heatmap: Heatmap; boundary: Point[] }) {
  const texture = useMemo(() => makeHeatTexture(heatmap, boundary), [heatmap, boundary]);
  if (!texture) return null;
  const [x, y] = heatmap.origin;
  return (
    <mesh rotation-x={-Math.PI / 2} position={[x + texture.width / 2, 0.022, y + texture.depth / 2]}>
      <planeGeometry args={[texture.width, texture.depth]} />
      <meshBasicMaterial transparent depthWrite={false} toneMapped={false}>
        <canvasTexture attach="map" args={[texture.image]} colorSpace={SRGBColorSpace} />
      </meshBasicMaterial>
    </mesh>
  );
}

const markerColors = {
  reachable: "#067a72",
  unreachable: "#a73747",
  unverified: "#956018",
  invalid_input: "#956018",
};

const ROOM_PALETTE = [
  "#cde5dc",
  "#d1e1f0",
  "#ebe0c8",
  "#dfdaf0",
  "#cbe4ea",
  "#ead5d1",
  "#dce8cb",
  "#e6dce6",
];

function polygonArea(points: Point[]) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    sum += x1 * y2 - y1 * x2;
  }
  return Math.abs(sum) / 2;
}

function roomBoundsSpan(points: Point[]) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return {
    width: Math.max(0.5, Math.max(...xs) - Math.min(...xs)),
    depth: Math.max(0.5, Math.max(...ys) - Math.min(...ys)),
  };
}

function RoomFloorPlaque({ room, scaleConfirmed, status, selected, onClick }: {
  room: Room; scaleConfirmed: boolean; status?: SpatialStatus; selected: boolean; onClick: (event: ThreeEvent<MouseEvent>) => void;
}) {
  const area = useMemo(() => polygonArea(room.bounds), [room.bounds]);
  const span = useMemo(() => roomBoundsSpan(room.bounds), [room.bounds]);
  const subtitle = useMemo(() => {
    const parts: string[] = [];
    if (scaleConfirmed && area > 0.2) parts.push(`${area.toFixed(1)} m²`);
    if (status === "reachable") parts.push("REACHABLE");
    else if (status === "unreachable") parts.push("BLOCKED");
    return parts.join(" · ");
  }, [area, scaleConfirmed, status]);

  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 192;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Rounded pill plaque background
    const pad = 16;
    const w = canvas.width - pad * 2;
    const h = canvas.height - pad * 2;
    const r = 28;
    ctx.beginPath();
    ctx.roundRect(pad, pad, w, h, r);
    ctx.fillStyle = selected ? "rgba(18, 72, 64, 0.92)" : "rgba(255, 255, 255, 0.88)";
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = status === "unreachable" ? "#b83b4a" : selected ? "#70dbc9" : "rgba(38, 74, 70, 0.35)";
    ctx.stroke();

    // Room name
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = selected ? "#ffffff" : "#163537";
    const nameText = room.name.length > 22 ? `${room.name.slice(0, 20)}…` : room.name;
    ctx.font = "700 44px 'Segoe UI', system-ui, sans-serif";
    ctx.fillText(nameText, canvas.width / 2, subtitle ? 76 : canvas.height / 2);

    if (subtitle) {
      ctx.font = "700 28px 'Consolas', monospace";
      ctx.fillStyle = selected ? "#b7f0e4" : status === "unreachable" ? "#a33340" : status === "reachable" ? "#0a7068" : "#496462";
      ctx.fillText(subtitle, canvas.width / 2, 132);
    }

    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    return tex;
  }, [room.name, subtitle, selected, status]);

  useEffect(() => () => texture?.dispose(), [texture]);
  if (!texture) return null;

  const plaqueWidth = Math.min(2.6, Math.max(1.05, span.width * 0.68));
  const plaqueHeight = plaqueWidth * (192 / 512);
  return (
    <mesh
      position={[room.labelPoint[0], selected ? 0.032 : 0.025, room.labelPoint[1]]}
      rotation-x={-Math.PI / 2}
      onClick={onClick}
    >
      <planeGeometry args={[plaqueWidth, plaqueHeight]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

function RouteChevrons({ route }: { route: Point[] }) {
  const chevrons = useMemo(() => {
    const items: { x: number; z: number; rotation: number }[] = [];
    for (let i = 1; i < route.length; i++) {
      const start = route[i - 1];
      const end = route[i];
      const { length, rotation } = segmentBetween(start, end);
      if (length < 0.7) continue;
      const count = Math.min(6, Math.max(1, Math.floor(length / 1.8)));
      for (let step = 1; step <= count; step++) {
        const t = step / (count + 1);
        items.push({
          x: start[0] + (end[0] - start[0]) * t,
          z: start[1] + (end[1] - start[1]) * t,
          rotation,
        });
      }
    }
    return items;
  }, [route]);

  return (
    <>
      {chevrons.map(({ x, z, rotation }, index) => (
        <group key={index} position={[x, 0.118, z]} rotation-y={rotation}>
          <mesh position={[-0.04, 0, -0.05]} rotation-y={Math.PI / 4}>
            <boxGeometry args={[0.14, 0.022, 0.036]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
          <mesh position={[-0.04, 0, 0.05]} rotation-y={-Math.PI / 4}>
            <boxGeometry args={[0.14, 0.022, 0.036]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
        </group>
      ))}
    </>
  );
}

export default function PlanScene({ geometry, profile, heatmap, route, statuses, selectedId, wallHeight, onInspect, features, highlightedIds }: PlanSceneProps) {
  const cutaway = !!geometry.displayFootprint;
  const basePoints = geometry.displayFootprint ?? geometry.boundary;
  const { center, span } = useMemo(() => {
    const pts = basePoints.length ? basePoints : [[0, 0], [16, 12]] as Point[];
    const xs = pts.map(([x]) => x);
    const ys = pts.map(([, y]) => y);
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    return {
      center: [(left + right) / 2, (top + bottom) / 2] as Point,
      span: Math.max(4, right - left, bottom - top),
    };
  }, [basePoints]);
  const gridSize = useMemo(() => Math.ceil(span * 1.15), [span]);
  const gridDivisions = useMemo(() => Math.max(8, Math.min(48, Math.round(gridSize))), [gridSize]);

  const segments = useMemo(() => geometry.walls.flatMap((wall) =>
    splitWall(wall, geometry).map(([start, end], index) => ({ key: `${wall.id}-${index}`, id: wall.id, start, end }))), [geometry]);
  const wallsById = useMemo(() => new Map(geometry.walls.map((wall) => [wall.id, wall])), [geometry.walls]);
  const featuresById = useMemo(() => new Map(features?.map((feature) => [feature.id, feature])), [features]);
  const color = (id: string, fallback: string) => {
    if (id === selectedId) return "#3da895";
    if (highlightedIds?.includes(id)) return "#a57335";
    if (cutaway) return fallback;
    const feature = featuresById.get(id);
    return feature ? featureColor[feature.verified ? "verified" : feature.origin] : fallback;
  };
  const inspect = (id: string) => (event: ThreeEvent<MouseEvent>) => {
    if (event.delta < 5) { event.stopPropagation(); onInspect(id); }
  };
  const markers = [
    ...geometry.roomDirectory.map((room) => ({ id: room.id, point: room.labelPoint, status: statuses?.[room.destinationId], desk: false })),
    ...geometry.desks.map((desk) => ({ id: desk.id, point: desk.point, status: statuses?.[desk.id], desk: true })),
  ];
  const wallThickness = features ? 0.11 : 0.15;

  return (
    <>
      <ambientLight intensity={0.95} />
      <hemisphereLight args={["#f8fcfa", "#9bb0aa", 0.55]} />
      <directionalLight
        position={[center[0] - span * 0.55, span * 1.15, center[1] - span * 0.55]}
        intensity={1.35}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-bias={-0.0005}
        shadow-camera-left={-span}
        shadow-camera-right={span}
        shadow-camera-top={span}
        shadow-camera-bottom={-span}
        shadow-camera-near={0.5}
        shadow-camera-far={span * 4}
      />
      <directionalLight position={[center[0] + span * 0.75, span * 0.6, center[1] + span * 0.65]} intensity={0.45} />

      {/* Two-tier architectural presentation plinth & floor deck */}
      <Footprint points={basePoints} color="#344a4d" height={0.14} elevation={-0.38} receiveShadow />
      <Footprint points={basePoints} color="#aebdbb" height={0.22} elevation={-0.24} receiveShadow />
      <Footprint points={basePoints} color="#f2f6f4" height={0.02} elevation={-0.02} receiveShadow />
      <gridHelper args={[gridSize, gridDivisions, "#c5d4cf", "#dee7e3"]} position={[center[0], 0.003, center[1]]} />

      {/* Room floor tiles & engraved 3D room nameplates */}
      {geometry.roomDirectory.map((room, index) => {
        const isSelected = room.id === selectedId;
        const roomStatus = statuses?.[room.destinationId];
        const baseColor = isSelected
          ? "#65bfa9"
          : roomStatus === "unreachable"
            ? "#ecd3d5"
            : ROOM_PALETTE[index % ROOM_PALETTE.length];
        return (
          <group key={room.id}>
            <Footprint
              points={room.bounds}
              color={baseColor}
              height={isSelected ? 0.022 : 0.014}
              elevation={0.004}
              receiveShadow
              onClick={inspect(room.id)}
            />
            <RoomFloorPlaque
              room={room}
              scaleConfirmed={geometry.scaleConfirmed}
              status={roomStatus}
              selected={isSelected}
              onClick={inspect(room.id)}
            />
          </group>
        );
      })}

      {heatmap && <HeatLayer heatmap={heatmap} boundary={geometry.boundary} />}

      {/* Two-tone architectural cutaway walls (baseboard + plaster body + dark cutaway cap) */}
      {segments.map(({ key, id, start, end }) => {
        const isSelected = id === selectedId;
        const isHighlighted = highlightedIds?.includes(id);
        const capColor = isSelected ? "#1d7a6b" : isHighlighted ? "#a57335" : features ? color(id, "#2a4346") : "#283f42";
        const bodyColor = isSelected ? "#58bca7" : isHighlighted ? "#d5a76d" : "#dce4e2";
        return (
          <group key={key}>
            <Segment
              start={start}
              end={end}
              height={0.055}
              width={wallThickness + 0.025}
              elevation={0.028}
              color="#99acab"
              receiveShadow
              onClick={features ? inspect(id) : undefined}
            />
            <Segment
              start={start}
              end={end}
              height={wallHeight}
              width={wallThickness}
              elevation={wallHeight / 2}
              color={bodyColor}
              castShadow
              receiveShadow
              onClick={features ? inspect(id) : undefined}
            />
            <Segment
              start={start}
              end={end}
              height={0.036}
              width={wallThickness + 0.012}
              elevation={wallHeight + 0.018}
              color={capColor}
              castShadow
              onClick={features ? inspect(id) : undefined}
            />
          </group>
        );
      })}

      {/* Architectural doorways with threshold, jambs, lintel, open leaf, floor swing arc & narrow-door beacon */}
      {geometry.doors.map((door) => {
        const wall = wallsById.get(door.wallId);
        if (!wall) return null;
        const { rotation } = segmentBetween(wall.start, wall.end);
        const narrow = geometry.scaleConfirmed && door.widthMetres < profile.diameterMetres;
        const isSelected = door.id === selectedId;
        const thresholdColor = isSelected ? "#3da895" : highlightedIds?.includes(door.id) ? "#a57335" : narrow ? "#c94335" : "#1d7a72";
        const frameColor = isSelected ? "#267a6b" : narrow ? "#b8382c" : "#2f4d50";
        const leafColor = narrow ? "#c94335" : "#9c734b";
        const jambHeight = Math.max(0.35, wallHeight * 0.92);
        const halfWidth = door.widthMetres / 2;
        const leafWidth = Math.max(0.3, door.widthMetres * 0.88);
        return (
          <group
            key={door.id}
            position={[door.center[0], 0, door.center[1]]}
            rotation-y={rotation}
            onClick={features ? inspect(door.id) : undefined}
          >
            {/* Floor threshold */}
            <mesh position={[0, 0.02, 0]} receiveShadow>
              <boxGeometry args={[door.widthMetres, 0.036, wallThickness + 0.06]} />
              <meshStandardMaterial color={thresholdColor} roughness={0.55} />
            </mesh>
            {/* Left & right jamb posts */}
            <mesh position={[-halfWidth, jambHeight / 2, 0]} castShadow>
              <boxGeometry args={[0.055, jambHeight, wallThickness + 0.03]} />
              <meshStandardMaterial color={frameColor} roughness={0.75} />
            </mesh>
            <mesh position={[halfWidth, jambHeight / 2, 0]} castShadow>
              <boxGeometry args={[0.055, jambHeight, wallThickness + 0.03]} />
              <meshStandardMaterial color={frameColor} roughness={0.75} />
            </mesh>
            {/* Overhead lintel */}
            <mesh position={[0, jambHeight + 0.03, 0]} castShadow>
              <boxGeometry args={[door.widthMetres + 0.07, 0.055, wallThickness + 0.03]} />
              <meshStandardMaterial color={frameColor} roughness={0.75} />
            </mesh>
            {/* Open door leaf */}
            <group position={[-halfWidth, 0, 0]} rotation-y={-Math.PI / 3}>
              <mesh position={[leafWidth / 2, jambHeight * 0.46, 0]} castShadow>
                <boxGeometry args={[leafWidth, jambHeight * 0.88, 0.035]} />
                <meshStandardMaterial color={leafColor} roughness={0.68} />
              </mesh>
            </group>
            {/* Floor swing arc */}
            <mesh position={[-halfWidth, 0.019, 0]} rotation-x={-Math.PI / 2}>
              <ringGeometry args={[Math.max(0.1, leafWidth - 0.035), leafWidth, 24, 1, 0, Math.PI / 2]} />
              <meshBasicMaterial color={narrow ? "#c94335" : "#4b7f7b"} transparent opacity={0.48} />
            </mesh>
            {/* Narrow-doorway warning beacon */}
            {narrow && (
              <mesh position={[0, jambHeight + 0.2, 0]} rotation={[0, Math.PI / 4, Math.PI / 4]}>
                <boxGeometry args={[0.14, 0.14, 0.14]} />
                <meshBasicMaterial color="#c94335" />
              </mesh>
            )}
          </group>
        );
      })}

      {/* Obstacles */}
      {geometry.obstacles.map((obstacle) => (
        <Footprint
          key={obstacle.id}
          points={obstacle.footprint}
          height={obstacle.movable ? 0.56 : 0.85}
          color={color(obstacle.id, obstacle.movable ? "#bd8a53" : "#889a9d")}
          castShadow
          receiveShadow
          onClick={features ? inspect(obstacle.id) : undefined}
        />
      ))}

      {/* Clearer elevated pathway ribbon + directional chevrons + start/destination markers */}
      {route?.slice(1).map((end, index) => (
        <group key={index}>
          <Segment
            start={route[index]}
            end={end}
            height={0.024}
            width={0.26}
            elevation={0.058}
            color="#ffffff"
            flat
          />
          <Segment
            start={route[index]}
            end={end}
            height={0.042}
            width={0.14}
            elevation={0.082}
            color="#007e77"
            flat
          />
        </group>
      ))}
      {route && route.length > 1 && <RouteChevrons route={route} />}
      {route && route.length > 0 && (
        <group position={[route[0][0], 0, route[0][1]]}>
          <mesh position={[0, 0.08, 0]}>
            <cylinderGeometry args={[0.2, 0.23, 0.08, 20]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
          <mesh position={[0, 0.15, 0]}>
            <cylinderGeometry args={[0.12, 0.12, 0.08, 18]} />
            <meshBasicMaterial color="#007e77" />
          </mesh>
        </group>
      )}
      {route && route.length > 1 && (
        <group position={[route[route.length - 1][0], 0, route[route.length - 1][1]]}>
          <mesh position={[0, 0.08, 0]}>
            <cylinderGeometry args={[0.24, 0.27, 0.07, 20]} />
            <meshBasicMaterial color="#007e77" />
          </mesh>
          <mesh position={[0, 0.34, 0]}>
            <cylinderGeometry args={[0.045, 0.045, 0.48, 12]} />
            <meshBasicMaterial color="#007e77" />
          </mesh>
          <mesh position={[0, 0.62, 0]}>
            <sphereGeometry args={[0.16, 16, 12]} />
            <meshBasicMaterial color="#089c92" />
          </mesh>
        </group>
      )}

      {/* Room & desk status markers */}
      {!cutaway && markers.map(({ id, point: [x, y], status, desk }) => (
        <mesh
          key={id}
          position={[x, desk ? 0.31 : 0.1, y]}
          onClick={inspect(id)}
        >
          <cylinderGeometry args={[id === selectedId ? 0.3 : 0.2, 0.22, desk ? 0.55 : 0.14, desk ? 4 : 16]} />
          <meshBasicMaterial color={markerColors[status ?? "unverified"]} />
        </mesh>
      ))}

      {/* Exits */}
      {geometry.exits.map(({ id, point: [x, y], enabled }) => (
        <group key={id} position={[x, 0.055, y]}>
          <mesh>
            <boxGeometry args={[0.66, 0.1, 0.66]} />
            <meshBasicMaterial color={color(id, enabled ? "#183c42" : "#a33743")} />
          </mesh>
          {(enabled ? [0] : [-Math.PI / 4, Math.PI / 4]).map((angle) => (
            <mesh key={angle} position-y={0.06} rotation-y={angle}>
              <boxGeometry args={[0.36, 0.018, 0.05]} />
              <meshBasicMaterial color="#ffffff" />
            </mesh>
          ))}
        </group>
      ))}
    </>
  );
}
