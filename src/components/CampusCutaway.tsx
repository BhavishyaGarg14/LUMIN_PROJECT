import { useId } from "react";
import { samplePlan } from "../data/samplePlan";
import { splitWall } from "../spatial/renderGeometry";
import type { Point } from "../types/spatial";

const project = ([x, y]: Point, height = 0) => [345 + (x - y) * 23, 91 + (x + y) * 12 - height * 30];
const projected = (points: Point[], height = 0) => points.map((point) => project(point, height).join(",")).join(" ");
const perimeter = samplePlan.boundary;
const walls = samplePlan.walls.flatMap((wall) => {
  const back = wall.start[0] === wall.end[0] && wall.start[0] === 0
    || wall.start[1] === wall.end[1] && wall.start[1] === 0;
  return splitWall(wall, samplePlan).map(([start, end], index) => ({
    start, end, id: `${wall.id}-${index}`, height: back ? 1.65 : .65,
  }));
}).sort((a, b) => a.start[0] + a.start[1] + a.end[0] + a.end[1] - b.start[0] - b.start[1] - b.end[0] - b.end[1]);

function face(a: Point, b: Point, top: number, bottom = 0) {
  return [project(a, bottom), project(b, bottom), project(b, top), project(a, top)].map((point) => point.join(",")).join(" ");
}

function Block({ points, height, color }: { points: Point[]; height: number; color: string }) {
  return <g>
    {points.map((point, index) => <polygon key={index} points={face(point, points[(index + 1) % points.length], height)}
      fill={index === 1 ? "#465a55" : "#5b7268"} />)}
    <polygon points={projected(points, height)} fill={color} stroke="#142e2a" strokeWidth=".7" />
  </g>;
}

export default function CampusCutaway({ route, blocked }: { route: Point[]; blocked: boolean }) {
  const grid = useId();
  const [targetX, targetY] = project(samplePlan.destinations.find(({ id }) => id === "R03")!.point, .36);
  const [startX, startY] = project(samplePlan.entrance.point, .28);
  return <svg className="campus-cutaway" viewBox="15 15 730 450" role="img"
    aria-label="Isometric campus floor plan with the west entrance and Lab 204 marked">
    <defs>
      <pattern id={grid} width="46" height="24" patternUnits="userSpaceOnUse">
        <path d="M-23 12 23 36M0 0 46 24M23-12 69 12M-23 12 23-12M0 24 46 0M23 36 69 12"
          fill="none" stroke="#81ad9d" strokeOpacity=".17" strokeWidth=".7" />
      </pattern>
    </defs>
    <rect x="15" y="15" width="730" height="450" fill={`url(#${grid})`} />
    <polygon points={projected(perimeter, -.75)} fill="#041218" opacity=".65" transform="translate(0 8)" />
    <polygon points={face(perimeter[1], perimeter[2], 0, -.55)} fill="#2e5a68" />
    <polygon points={face(perimeter[2], perimeter[3], 0, -.55)} fill="#1a404d" />
    <polygon points={projected(perimeter)} fill="#cbdadd" stroke="#5b8491" />
    {samplePlan.roomDirectory.map((room, index) => <polygon key={room.id} points={projected(room.bounds)}
      fill={blocked && room.id === "R03" ? "#e5a98b" : index % 2 ? "#a8c7cf" : "#c5dde2"} stroke="#5b8491" strokeWidth="1" />)}
    {samplePlan.desks.map(({ id, point: [x, y] }) => <Block key={id} height={.48} color="#edf0d9"
      points={[[x - .43, y - .23], [x + .43, y - .23], [x + .43, y + .23], [x - .43, y + .23]]} />)}
    {samplePlan.obstacles.map(({ id, footprint }) => <Block key={id} height={.42} color="#a39367" points={footprint} />)}
    {walls.map(({ start, end, id, height }) => {
      const x = end[0] - start[0];
      const y = end[1] - start[1];
      const halfWidth = .07 / Math.hypot(x, y);
      const offset = ([px, py]: Point): Point => [px - y * halfWidth, py + x * halfWidth];
      return <g key={id}>
        <polygon points={face(start, end, height)} fill={Math.abs(x) > Math.abs(y) ? "#769489" : "#547b70"} />
        <polygon points={projected([start, end, offset(end), offset(start)], height)}
          stroke="#d7e6d5" strokeWidth="1.3" fill="#d7e6d5" />
      </g>;
    })}
    {!!route.length && <g fill="none" strokeLinejoin="round" strokeLinecap="round">
      <polyline points={projected(route, .28)} stroke="#06222e" strokeWidth="8" />
      <polyline className="cutaway-route" pathLength="1" points={projected(route, .28)} stroke="#c8f169" strokeWidth="4" />
    </g>}
    <circle cx={startX} cy={startY} r="6" fill="#c8f169" stroke="#06222e" strokeWidth="2" />
    <path d={`M${targetX} ${targetY}v-35h14`} fill="none" stroke="#e6f2f5" strokeWidth="1.2" />
    <circle cx={targetX} cy={targetY} r="6" fill={blocked ? "#efb38b" : "#c8f169"} stroke="#06222e" strokeWidth="2" />
    <rect x={targetX + 14} y={targetY - 48} width="89" height="26" rx="4" fill="#06222e" stroke="#6c99a6" strokeWidth="1" />
    <text x={targetX + 58.5} y={targetY - 30} textAnchor="middle" fill="#f3f6e8" fontSize="13" fontWeight="650">Lab 204</text>
  </svg>;
}
