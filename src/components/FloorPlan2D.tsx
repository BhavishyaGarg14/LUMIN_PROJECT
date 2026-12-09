import { Focus, Minus, Plus, RotateCcw, Ruler } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, ReactNode } from "react";
import { splitWall, segmentBetween } from "../spatial/renderGeometry";
import { featureColor } from "../spatial/extraction";
import type { ExtractedFeature } from "../spatial/extraction";
import type { FloorPlanGeometry, Heatmap, MobilityProfile, Point, SpatialStatus } from "../types/spatial";

interface FloorPlan2DProps {
  geometry: FloorPlanGeometry;
  profile: MobilityProfile;
  heatmap?: Heatmap;
  route?: Point[];
  destinationStatuses?: Record<string, SpatialStatus>;
  selectedId: string;
  admin: boolean;
  onInspect: (id: string) => void;
  onToggleExit: (id: string) => void;
  onToggleObstacle: (id: string) => void;
  sourceImage?: string;
  features?: ExtractedFeature[];
  highlightedIds?: string[];
}

const palette = {
  reachable: "#4bb5ab",
  unreachable: "#bc4e53",
  unverified: "#d99a3b",
  invalid_input: "#d99a3b",
};
const textColor = { reachable: "#164843", unreachable: "#943c42", unverified: "#8c5416", invalid_input: "#8c5416" };
const coordinates = (points: Point[]) => points.map((point) => point.join(",")).join(" ");
const clampZoom = (zoom: number) => Math.max(1, Math.min(3.5, zoom));

function MapControl({ label, action, children, pressed, onFocusRoom }: {
  label: string; action: () => void; children: ReactNode; pressed?: boolean; onFocusRoom?: () => void;
}) {
  function onKeyDown(event: KeyboardEvent<SVGGElement>) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    action();
  }
  return (
    <g className="map-control" role="button" tabIndex={0} aria-label={label} aria-pressed={pressed}
      onKeyDown={onKeyDown} onClick={action} onDoubleClick={onFocusRoom}>
      <title>{label}</title>
      {children}
    </g>
  );
}

export default function FloorPlan2D({
  geometry, profile, heatmap, route = [], destinationStatuses = {}, selectedId, admin,
  onInspect, onToggleExit, onToggleObstacle, sourceImage, features, highlightedIds,
}: FloorPlan2DProps) {
  const id = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const moved = useRef(false);
  const [measuring, setMeasuring] = useState(false);
  const [measure, setMeasure] = useState<Point[]>([]);
  const [camera, setCamera] = useState<{ zoom: number; center: Point | null }>({ zoom: 1, center: null });
  const [panning, setPanning] = useState(false);
  const xs = geometry.boundary.map(([x]) => x);
  const ys = geometry.boundary.map(([, y]) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const right = Math.max(...xs);
  const bottom = Math.max(...ys);
  const width = right - left + 3.2;
  const height = bottom - top + 3.2;
  const center: Point = camera.center ?? [(left + right) / 2, (top + bottom) / 2];
  const view = [center[0] - width / 2 / camera.zoom, center[1] - height / 2 / camera.zoom, width / camera.zoom, height / camera.zoom];

  function screenPoint(svg: SVGSVGElement, x: number, y: number) {
    const matrix = svg.getScreenCTM();
    return matrix && new DOMPoint(x, y).matrixTransform(matrix.inverse());
  }

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const anchor = screenPoint(svg, event.clientX, event.clientY);
      setCamera((current) => {
        const next = clampZoom(current.zoom * Math.exp(-event.deltaY * 0.0015));
        const [cx, cy] = current.center ?? center;
        const ratio = current.zoom / next;
        return { zoom: next, center: anchor
          ? [anchor.x + (cx - anchor.x) * ratio, anchor.y + (cy - anchor.y) * ratio] : [cx, cy] };
      });
    };
    svg.addEventListener("wheel", wheel, { passive: false });
    return () => svg.removeEventListener("wheel", wheel);
  }, [center[0], center[1]]);

  function pointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || (!measuring && event.pointerType !== "touch" && (event.target as Element).closest(".map-control"))) return;
    if (!pointers.current.size) moved.current = false;
    pointers.current.set(event.pointerId, [event.clientX, event.clientY]);
    if (!measuring && pointers.current.size > 1) event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: PointerEvent<SVGSVGElement>) {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    const next: Point = [event.clientX, event.clientY];
    if (!moved.current && segmentBetween(previous, next).length < 4) return;
    moved.current = true;
    pointers.current.set(event.pointerId, next);
    if (measuring) return;
    const svg = event.currentTarget;
    svg.setPointerCapture(event.pointerId);
    setPanning(true);
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    const before = other ? segmentBetween(previous, other) : undefined;
    const after = other ? segmentBetween(next, other) : undefined;
    const oldPoint = screenPoint(svg, ...(before?.midpoint ?? previous));
    const newPoint = screenPoint(svg, ...(after?.midpoint ?? next));
    if (!oldPoint || !newPoint) return;
    setCamera((current) => {
      const zoom = clampZoom(current.zoom * (before && after ? after.length / Math.max(1, before.length) : 1));
      const [x, y] = current.center ?? center;
      const ratio = current.zoom / zoom;
      return { zoom, center: [oldPoint.x + (x - newPoint.x) * ratio, oldPoint.y + (y - newPoint.y) * ratio] };
    });
  }

  function pointerUp(event: PointerEvent<SVGSVGElement>) {
    if (pointers.current.delete(event.pointerId) && measuring && !moved.current && event.type === "pointerup") {
      const point = screenPoint(event.currentTarget, event.clientX, event.clientY);
      if (point && point.x >= left && point.x <= right && point.y >= top && point.y <= bottom) {
        pickMeasurementPoint([point.x, point.y]);
      }
    }
    if (!pointers.current.size) setPanning(false);
  }

  function pickMeasurementPoint(point: Point) {
    setMeasure((current) => current.length === 1 ? [...current, point] : [point]);
  }

  const start = route[0];
  const finish = route.at(-1);
  const zoom = (factor: number) => setCamera((current) => ({ ...current, zoom: clampZoom(current.zoom * factor) }));
  const fit = () => setCamera({ zoom: 1, center: null });
  const length = measure.length === 2 ? segmentBetween(measure[0], measure[1]).length : null;
  const scaleLength = view[2] / 7;
  const scaleX = view[0] + view[2] * .05;
  const scaleY = view[1] + view[3] * .96;

  return (
    <div className="map-viewport relative min-h-0 overflow-hidden">
      <div className="map-tools absolute z-10 flex items-center gap-1" aria-label="Map view controls">
        <button type="button" title="Zoom in" aria-label="Zoom in" onClick={() => zoom(1.25)} disabled={camera.zoom >= 3.5}><Plus size={16} /></button>
        <button type="button" title="Zoom out" aria-label="Zoom out" onClick={() => zoom(0.8)} disabled={camera.zoom <= 1}><Minus size={16} /></button>
        <button type="button" aria-label="Fit to screen" title="Fit to screen" onClick={fit}><Focus size={16} /></button>
        <button type="button" aria-label="Reset view" title="Reset view" onClick={() => { fit(); setMeasure([]); setMeasuring(false); }}><RotateCcw size={14} /></button>
        <button type="button" aria-label="Measure distance" title="Measure distance" aria-pressed={measuring}
          onClick={() => { setMeasuring(!measuring); setMeasure([]); }}><Ruler size={16} /></button>
      </div>
      <svg ref={svgRef} viewBox={view.join(" ")} className={`floor-svg ${panning ? "is-panning" : ""} ${measuring ? "is-measuring" : ""}`}
        role="group" aria-labelledby={`${id}-title`} aria-describedby={`${id}-desc`}
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
        onPointerCancel={pointerUp} onLostPointerCapture={pointerUp} onPointerLeave={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) pointerUp(event);
        }}>
        <title id={`${id}-title`}>{features ? "Imported floor plan" : "Campus building floor plan"}</title>
        <desc id={`${id}-desc`}>{features ? "Geometry preview in source image coordinates." : "A scaled plan showing rooms, desks, door clearances and exits."}</desc>
        <defs>
          <clipPath id={`${id}-floor`}><polygon points={coordinates(geometry.boundary)} /></clipPath>
          <pattern id={`${id}-grid`} width="1" height="1" patternUnits="userSpaceOnUse">
            <path d="M1 0H0V1" fill="none" stroke="#a8b8ba" strokeWidth=".023" />
          </pattern>
          <pattern id={`${id}-blocked`} width=".25" height=".25" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width=".25" height=".25" fill="#c75358" fillOpacity=".14" />
            <path d="M0 0V.25" stroke="#ab4147" strokeWidth=".045" strokeOpacity=".54" />
          </pattern>
          <pattern id={`${id}-review`} width=".24" height=".24" patternUnits="userSpaceOnUse">
            <rect width=".24" height=".24" fill="#e9bf75" fillOpacity=".25" />
            <circle cx=".12" cy=".12" r=".026" fill="#a86620" />
          </pattern>
        </defs>

        <g clipPath={`url(#${id}-floor)`}>
          <polygon points={coordinates(geometry.boundary)} fill="#f8faf9" />
          {sourceImage && <image href={sourceImage} x={geometry.sourceImageSize ? 0 : left} y={geometry.sourceImageSize ? 0 : top}
            width={geometry.sourceImageSize?.width ?? right - left} height={geometry.sourceImageSize?.height ?? bottom - top} opacity=".65" />}
          {!features && geometry.roomDirectory.map((room, index) => <polygon key={room.id} points={coordinates(room.bounds)} fill={index % 2 ? "#f1f5f3" : "#f6f8f7"} />)}
          {heatmap?.grid.map((row, y) => row.map((cell, x) => {
            if (!cell) return null;
            const [ox, oy] = heatmap.origin;
            const size = heatmap.cellSizeMetres;
            const fill = cell.status === "unreachable" ? `url(#${id}-blocked)` :
              cell.status === "reachable" ? palette.reachable : `url(#${id}-review)`;
            const opacity = cell.status === "reachable" ? cell.distanceMetres === null ? 0.2 : Math.max(0.12, 0.52 - cell.distanceMetres * 0.025) : 1;
            return <rect key={`${x}-${y}`} x={ox + x * size} y={oy + y * size} width={size + 0.002}
              height={size + 0.002} fill={fill} opacity={opacity} />;
          }))}
          <rect x={left} y={top} width={right - left} height={bottom - top} fill={`url(#${id}-grid)`} pointerEvents="none" />
        </g>

        {!features && geometry.walls.flatMap((wall) => splitWall(wall, geometry).map(([[x1, y1], [x2, y2]], i) =>
          <line key={`${wall.id}-${i}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#283c43" strokeWidth=".105" />))}
        {!features && geometry.doors.map((door) => {
          const wall = geometry.walls.find(({ id: wallId }) => wallId === door.wallId);
          if (!wall) return null;
          const [x, y] = door.center;
          const vertical = Math.abs(wall.end[1] - wall.start[1]) > Math.abs(wall.end[0] - wall.start[0]);
          const narrow = door.widthMetres < profile.diameterMetres;
          const changed = highlightedIds?.includes(door.id);
          const half = door.widthMetres / 2;
          return (
            <g key={door.id} transform={`translate(${x} ${y})`}>
              <title>{door.id}: {door.widthMetres.toFixed(2)} m{narrow ? ", narrower than the selected profile" : ""}</title>
              <line x1={vertical ? 0 : -half} x2={vertical ? 0 : half} y1={vertical ? -half : 0} y2={vertical ? half : 0}
                stroke={changed ? "#744615" : narrow ? "#b24d35" : "#3e827f"} strokeWidth={changed ? ".15" : ".058"} strokeDasharray=".09 .06" />
              <text x={vertical ? (x === left ? 0.37 : -0.37) : 0} y={vertical ? -0.65 : (y < (top + bottom) / 2 ? -0.2 : 0.32)}
                textAnchor={vertical ? (x === left ? "start" : "end") : "middle"}
                className="map-numeric" fill={narrow ? "#91452b" : "#3d5860"} fontSize=".247" fontWeight={narrow ? 800 : 600}>
                {door.widthMetres.toFixed(2)}m{narrow ? " !" : ""}
              </text>
            </g>
          );
        })}

        {!features && geometry.obstacles.map((obstacle) => {
          const markup = <polygon className="map-hit" points={coordinates(obstacle.footprint)}
            fill={obstacle.movable ? `url(#${id}-review)` : "#acb9bd"} stroke={obstacle.movable ? "#ae702b" : "#6b8188"}
            strokeWidth={highlightedIds?.includes(obstacle.id) ? ".13" : ".048"} strokeDasharray={obstacle.movable ? ".11 .06" : undefined} />;
          return admin && obstacle.movable
            ? <MapControl key={obstacle.id} label={`Move ${obstacle.name}`} action={() => onToggleObstacle(obstacle.id)}>{markup}</MapControl>
            : <g key={obstacle.id}><title>{obstacle.name}</title>{markup}</g>;
        })}

        {!!route.length && <g pointerEvents="none">
          <polyline points={coordinates(route)} fill="none" stroke="#ffffff" strokeWidth={features ? width / 160 : ".28"} strokeOpacity="0.92" strokeLinejoin="round" strokeLinecap="round" />
          <polyline className="route-trace" points={coordinates(route)} fill="none" stroke="#007e77" strokeWidth={features ? width / 260 : ".14"}
            strokeDasharray={features ? `${width / 180} ${width / 280}` : ".24 .14"} strokeLinejoin="round" strokeLinecap="round" />
          {start && <g transform={`translate(${start[0]} ${start[1]})`}>
            <circle r={features ? width / 110 : ".2"} fill="#ffffff" stroke="#007e77" strokeWidth={features ? width / 320 : ".07"} />
            <circle r={features ? width / 240 : ".08"} fill="#007e77" />
          </g>}
          {finish && route.length > 1 && <g transform={`translate(${finish[0]} ${finish[1]})`}>
            <circle r={features ? width / 95 : ".24"} fill="#007e77" stroke="#ffffff" strokeWidth={features ? width / 320 : ".06"} />
            <circle r={features ? width / 220 : ".09"} fill="#ffffff" />
          </g>}
        </g>}

        {features?.slice().sort((a, b) => Number(b.points.length > 2) - Number(a.points.length > 2)).map((feature) => {
          const wall = geometry.walls.find(({ id }) => id === feature.id);
          const door = geometry.doors.find(({ id }) => id === feature.id);
          const room = geometry.roomDirectory.find(({ id }) => id === feature.id);
          const obstacle = geometry.obstacles.find(({ id }) => id === feature.id);
          const color = featureColor[feature.verified ? "verified" : feature.origin];
          const narrowDoor = !!(door && geometry.scaleConfirmed && door.widthMetres < profile.diameterMetres);
          const roomStatus = room ? destinationStatuses[room.destinationId] : undefined;
          const segments = wall ? splitWall(wall, geometry) : feature.kind === "door" && door ? [
            feature.points.map(([x, y]) => {
              const ratio = door.widthMetres / segmentBetween(feature.points[0], feature.points[1]).length;
              return [x * ratio, y * ratio] as Point;
            }),
          ] : [];
          const polygon = room?.bounds ?? obstacle?.footprint;
          const label = `${feature.name ?? feature.id}, ${feature.verified ? "verified" : feature.origin}`;
          return <MapControl key={feature.id} label={label} pressed={selectedId === feature.id} action={() => {
            const point = room?.labelPoint ?? door?.center ?? polygon?.[0]
              ?? (wall && segmentBetween(wall.start, wall.end).midpoint);
            if (measuring && point) pickMeasurementPoint(point);
            if (!measuring) onInspect(feature.id);
          }}>
            {polygon && <polygon className="extracted-hit" points={coordinates(polygon)}
              fill={roomStatus === "unreachable" ? "#bc4e53" : color}
              fillOpacity={selectedId === feature.id ? ".28" : roomStatus === "unreachable" ? ".18" : ".11"}
              stroke={narrowDoor ? "#b24d35" : color} strokeWidth={selectedId === feature.id ? 3 : 1} vectorEffect="non-scaling-stroke" />}
            {room && <g pointerEvents="none">
              <text x={room.labelPoint[0]} y={room.labelPoint[1]}
                textAnchor="middle" dominantBaseline="middle" fontSize={width / 85} fontWeight="750"
                fill="#183c42" stroke="white" strokeWidth={width / 280} paintOrder="stroke">{room.name}</text>
              {roomStatus && <text x={room.labelPoint[0]} y={room.labelPoint[1] + width / 65}
                textAnchor="middle" dominantBaseline="middle" fontSize={width / 130} fontWeight="750"
                fill={textColor[roomStatus]} stroke="white" strokeWidth={width / 380} paintOrder="stroke">
                {roomStatus === "unreachable" ? "× BLOCKED" : roomStatus === "reachable" ? "✓ REACHABLE" : "· REVIEW"}
              </text>}
            </g>}
            {door && geometry.scaleConfirmed && <text x={door.center[0]} y={door.center[1] - width / 110} pointerEvents="none"
              textAnchor="middle" className="map-numeric" fontSize={width / 120} fontWeight={narrowDoor ? "800" : "650"}
              fill={narrowDoor ? "#b24d35" : "#185b53"} stroke="white" strokeWidth={width / 350} paintOrder="stroke">
              {door.widthMetres.toFixed(2)}m{narrowDoor ? " !" : ""}
            </text>}
            {segments.map((points, index) => <g key={index}>
              <polyline points={coordinates(points)} fill="none" stroke="transparent" strokeWidth="16" vectorEffect="non-scaling-stroke" />
              <polyline className="extracted-hit" points={coordinates(points)} fill="none" stroke={narrowDoor ? "#b24d35" : color}
                strokeWidth={selectedId === feature.id ? 5 : narrowDoor ? 4 : 3} strokeDasharray={door || feature.origin === "inferred" ? "5 4" : undefined}
                vectorEffect="non-scaling-stroke" />
            </g>)}
          </MapControl>;
        })}
        {!features && geometry.roomDirectory.map((room) => {
          const [x, y] = room.labelPoint;
          const status = destinationStatuses[room.destinationId];
          const selected = room.id === selectedId;
          return (
            <MapControl key={room.id} label={room.name} pressed={selected} action={() => {
              if (measuring) pickMeasurementPoint(room.labelPoint);
              else onInspect(room.id);
            }}
              onFocusRoom={() => { if (!measuring) setCamera({ zoom: 2.5, center: room.labelPoint }); }}>
              <rect className="map-hit" x={x - 1.94} y={y - 0.42} width="3.88" height=".86" rx=".14"
                fill={selected ? "#e2efeb" : "#f8faf9"} fillOpacity={selected ? 0.96 : 0.83}
                stroke={selected ? "#33988f" : "transparent"} strokeWidth=".046" />
              <text x={x} y={y - 0.04} textAnchor="middle" className="map-name" fill="#20383d" fontSize=".35" fontWeight="750">{room.name}</text>
              <text x={x} y={y + 0.25} textAnchor="middle" className="map-numeric" fill={status ? textColor[status] : "#4b6269"} fontSize=".185">
                {status === "unreachable" ? "× BLOCKED" : status === "reachable" ? "+ REACHABLE" : "· REVIEW"}
              </text>
            </MapControl>
          );
        })}

        {geometry.desks.map((desk) => (
          <MapControl key={desk.id} label={`${desk.name}, ${desk.assignee}`} pressed={desk.id === selectedId}
            action={() => measuring ? pickMeasurementPoint(desk.point) : onInspect(desk.id)}>
            <rect className="map-hit" x={desk.point[0] - 0.42} y={desk.point[1] - 0.25} width=".84" height=".5"
              rx=".07" fill={desk.id === selectedId ? "#d0eeea" : "#fff"} stroke="#63818a" strokeWidth=".05" />
            <text x={desk.point[0]} y={desk.point[1] + 0.07} textAnchor="middle" className="map-numeric" fill="#283c43" fontSize=".21">{desk.id}</text>
          </MapControl>
        ))}

        {geometry.exits.map((exit) => {
          const [x, y] = exit.point;
          const exitX = x === left ? x - 0.68 : x + 0.68;
          const badge = <g transform={`translate(${exitX} ${y})`}>
            <rect className="map-hit" x="-.43" y="-.29" width=".86" height=".58" rx=".1"
              fill={highlightedIds?.includes(exit.id) ? "#744615" : exit.enabled ? "#183c42" : "#a33c45"} stroke="#fff" strokeWidth=".035" />
            <text y=".07" textAnchor="middle" className="map-numeric" fontSize=".21" fontWeight="800" fill="#fff">{exit.enabled ? exit.id : "× " + exit.id}</text>
          </g>;
          return admin ? <MapControl key={exit.id} label={`${exit.enabled ? "Disable" : "Enable"} ${exit.id} ${exit.name}`}
            pressed={exit.enabled} action={() => onToggleExit(exit.id)}>{badge}</MapControl> : <g key={exit.id}><title>{exit.name}</title>{badge}</g>;
        })}

        {!!measure.length && <g pointerEvents="none" stroke="#122f36" fill="#fff">
          <polyline points={coordinates(measure)} fill="none" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          {measure.map(([x, y], index) => <circle key={index} cx={x} cy={y} r={width / camera.zoom / 110} strokeWidth="2" vectorEffect="non-scaling-stroke" />)}
        </g>}
        {geometry.scaleConfirmed && <g transform={`translate(${scaleX} ${scaleY})`} fill="#213638" pointerEvents="none">
          <line x2={scaleLength} stroke="#213638" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          <text y={-view[2] / 80} fontSize={view[2] / 49} className="map-numeric">
            {scaleLength.toLocaleString(undefined, { maximumSignificantDigits: 3 })} m
          </text>
        </g>}
      </svg>
      <div className="map-readout">
        <span>{Math.round(camera.zoom * 100)}%</span>
        {!geometry.scaleConfirmed && <span>Uncalibrated</span>}
        {measuring && <output aria-live="polite">{!geometry.scaleConfirmed ? "Set scale to measure in metres." :
          length === null ? (measure.length ? "Pick end point" : "Pick start point") : `${length.toFixed(2)} m`}</output>}
      </div>
    </div>
  );
}
