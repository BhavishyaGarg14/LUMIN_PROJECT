import { useMemo } from "react";
import { MathUtils, Shape, SRGBColorSpace } from "three";
import { segmentBetween, splitWall } from "../spatial/renderGeometry";
import { featureColor } from "../spatial/extraction";
import type { ExtractedFeature } from "../spatial/extraction";
import type { ThreeEvent } from "@react-three/fiber";
import type { FloorPlanGeometry, Heatmap, MobilityProfile, Point, SpatialStatus } from "../types/spatial";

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

function Footprint({ points, height, color, elevation = 0, onClick }: {
  points: Point[]; height?: number; color: string; elevation?: number; onClick?: (event: ThreeEvent<MouseEvent>) => void;
}) {
  const shape = useShape(points);
  const args = useMemo(() => [shape, { depth: height, bevelEnabled: false }] as const, [shape, height]);
  return (
    <mesh position-y={elevation} rotation-x={-Math.PI / 2} onClick={onClick}>
      {height === undefined ? <shapeGeometry args={[shape]} /> : <extrudeGeometry args={[...args]} />}
      <meshStandardMaterial color={color} roughness={0.92} />
    </mesh>
  );
}

function Segment({ start, end, height, width, elevation, color, flat = false, onClick }: {
  start: Point; end: Point; height: number; width: number; elevation: number; color: string; flat?: boolean;
  onClick?: (event: ThreeEvent<MouseEvent>) => void;
}) {
  const { length, rotation, midpoint: [x, z] } = segmentBetween(start, end);
  if (!length) return null;
  return (
    <mesh position={[x, elevation, z]} rotation-y={rotation} onClick={onClick}>
      <boxGeometry args={[length, height, width]} />
      {flat ? <meshBasicMaterial color={color} /> : <meshStandardMaterial color={color} roughness={0.9} />}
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

export default function PlanScene({ geometry, profile, heatmap, route, statuses, selectedId, wallHeight, onInspect, features, highlightedIds }: PlanSceneProps) {
  const cutaway = !!geometry.displayFootprint;
  const segments = useMemo(() => geometry.walls.flatMap((wall) =>
    splitWall(wall, geometry).map(([start, end], index) => ({ key: `${wall.id}-${index}`, id: wall.id, start, end }))), [geometry]);
  const wallsById = useMemo(() => new Map(geometry.walls.map((wall) => [wall.id, wall])), [geometry.walls]);
  const featuresById = useMemo(() => new Map(features?.map((feature) => [feature.id, feature])), [features]);
  const color = (id: string, fallback: string) => {
    if (id === selectedId) return "#45ae9b";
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

  return (
    <>
      <ambientLight intensity={1.65} />
      <directionalLight position={[-5, 13, -6]} intensity={2} />
      <directionalLight position={[14, 8, 10]} intensity={0.55} />
      <Footprint points={geometry.displayFootprint ?? geometry.boundary} color="#aab7b1" height={0.3} elevation={-0.3} />
      {geometry.roomDirectory.map((room) => (
        <Footprint key={room.id} points={room.bounds} color={color(room.id, cutaway ? "#d9e9e2" : "#e1e6df")} elevation={0.012} onClick={inspect(room.id)} />
      ))}
      {heatmap && <HeatLayer heatmap={heatmap} boundary={geometry.boundary} />}
      {segments.map(({ key, id, start, end }) => (
        <Segment key={key} start={start} end={end} height={wallHeight} width={cutaway ? 0.09 : 0.14} elevation={wallHeight / 2}
          color={color(id, "#778e8d")} onClick={features ? inspect(id) : undefined} />
      ))}
      {geometry.doors.map((door) => {
        const wall = wallsById.get(door.wallId);
        if (!wall) return null;
        const narrow = geometry.scaleConfirmed && door.widthMetres < profile.diameterMetres;
        return (
          <mesh key={door.id} position={[door.center[0], 0.044, door.center[1]]} rotation-y={segmentBetween(wall.start, wall.end).rotation}
            onClick={features ? inspect(door.id) : undefined}>
            <boxGeometry args={[door.widthMetres, 0.028, 0.17]} />
            <meshBasicMaterial color={color(door.id, narrow ? "#ad5039" : "#347974")} />
          </mesh>
        );
      })}
      {geometry.obstacles.map((obstacle) => (
        <Footprint key={obstacle.id} points={obstacle.footprint} height={obstacle.movable ? 0.56 : 0.85}
          color={color(obstacle.id, obstacle.movable ? "#bd8a53" : "#889a9d")} onClick={features ? inspect(obstacle.id) : undefined} />
      ))}
      {route?.slice(1).map((end, index) => (
        <Segment key={index} start={route[index]} end={end} height={0.037} width={0.14}
          elevation={0.085} color="#057c72" flat />
      ))}
      {route && route.length > 0 && [route[0], route[route.length - 1]].map(([x, y], index) => (
        <mesh key={index} position={[x, 0.14 + index * 0.04, y]}>
          <sphereGeometry args={[index ? 0.14 : 0.105, 12, 8]} />
          <meshBasicMaterial color={index ? "#057c72" : "#ffffff"} />
        </mesh>
      ))}
      {!cutaway && markers.map(({ id, point: [x, y], status, desk }) => (
        <mesh key={id} position={[x, desk ? 0.31 : 0.09, y]}
          onClick={inspect(id)}>
          <cylinderGeometry args={[id === selectedId ? 0.31 : 0.21, 0.23, desk ? 0.55 : 0.14, desk ? 4 : 16]} />
          <meshBasicMaterial color={markerColors[status ?? "unverified"]} />
        </mesh>
      ))}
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
