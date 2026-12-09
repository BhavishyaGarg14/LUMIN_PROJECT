import { useGSAP } from "@gsap/react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { Focus, Minus, Plus, RotateCcw, RotateCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { OrthographicCamera, PerspectiveCamera, Vector3 } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import PlanScene from "./PlanScene";
import type { PlanSceneProps } from "./PlanScene";
import type { Point, Room } from "../types/spatial";
import { segmentBetween } from "../spatial/renderGeometry";

gsap.registerPlugin(useGSAP, ScrollTrigger);

type CameraAction = "left" | "right" | "closer" | "farther" | "reset" | "focus";
type CameraDispatch = RefObject<((action: CameraAction, point?: Point) => void) | null>;

function SceneCamera({ center, span, dispatch, onUnavailable, topDown, cutaway }: {
  center: Point; span: number; dispatch: CameraDispatch; onUnavailable: () => void; topDown: boolean; cutaway: boolean;
}) {
  const { camera, gl, invalidate, size } = useThree();
  useEffect(() => {
    if (!(camera instanceof OrthographicCamera || camera instanceof PerspectiveCamera)) return;
    const controls = new OrbitControls(camera, gl.domElement);
    const target = new Vector3(center[0], 0, center[1]);
    const fit = Math.max(1, size.height / Math.max(1, size.width));
    const initialOffset = topDown ? new Vector3(0, span * 1.6, span * .001)
      : cutaway ? new Vector3(span * .38, span * .94, span * .66).multiplyScalar(fit * 1.15)
      : new Vector3(span * .58, span * .92, span * .72).multiplyScalar(fit * 1.18);
    const initialZoom = topDown ? Math.min(size.width, size.height) / (span * 1.4) : 1;
    const up = new Vector3(0, 1, 0);
    controls.enableDamping = false;
    controls.enableRotate = !topDown;
    controls.minPolarAngle = topDown ? 0.0001 : 0.18;
    controls.maxPolarAngle = Math.PI / 2.32;
    controls.minZoom = initialZoom * 0.65;
    controls.maxZoom = initialZoom * 3.25;
    controls.minDistance = span * .4;
    controls.maxDistance = initialOffset.length() * 2.5;
    let focusTween: gsap.core.Tween | undefined;
    const stopFocus = () => focusTween?.kill();

    function reset() {
      if (!(camera instanceof OrthographicCamera || camera instanceof PerspectiveCamera)) return;
      controls.target.copy(target);
      camera.position.copy(target).add(initialOffset);
      camera.zoom = initialZoom;
      camera.updateProjectionMatrix();
      controls.update();
      invalidate();
    }

    const onContextLost = (event: Event) => {
      event.preventDefault();
      onUnavailable();
    };
    const onCameraChange = () => invalidate();

    gl.domElement.addEventListener("webglcontextlost", onContextLost);
    controls.addEventListener("change", onCameraChange);
    controls.addEventListener("start", stopFocus);
    reset();
    dispatch.current = (action, point) => {
      stopFocus();
      if (action === "reset") {
        reset();
        return;
      }
      if (action === "focus" && point) {
        const start = controls.target.clone();
        const destination = new Vector3(point[0], 0, point[1]);
        const offset = camera.position.clone().sub(start);
        const move = (fraction: number) => {
          controls.target.lerpVectors(start, destination, fraction);
          camera.position.copy(controls.target).add(offset);
          controls.update();
          invalidate();
        };
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) move(1);
        else {
          const progress = { value: 0 };
          focusTween = gsap.to(progress, { value: 1, duration: .25, ease: "power2.out", onUpdate: () => move(progress.value) });
        }
        return;
      }
      if (action === "left" || action === "right") {
        const delta = action === "left" ? Math.PI / 8 : -Math.PI / 8;
        camera.position.sub(controls.target).applyAxisAngle(up, delta).add(controls.target);
      } else {
        const multiplier = action === "closer" ? 1.2 : 1 / 1.2;
        camera.zoom = Math.min(controls.maxZoom, Math.max(controls.minZoom, camera.zoom * multiplier));
        camera.updateProjectionMatrix();
      }
      controls.update();
      invalidate();
    };

    return () => {
      stopFocus();
      dispatch.current = null;
      controls.removeEventListener("change", onCameraChange);
      controls.removeEventListener("start", stopFocus);
      controls.dispose();
      gl.domElement.removeEventListener("webglcontextlost", onContextLost);
    };
  }, [camera, center, dispatch, gl, invalidate, onUnavailable, size.height, size.width, span, topDown, cutaway]);
  return null;
}

function ProjectRoomLabels({ layer, rooms, wallHeight, selectedId }: {
  layer: RefObject<HTMLDivElement | null>; rooms: Room[]; wallHeight: number; selectedId: string;
}) {
  const { invalidate } = useThree();
  const position = useMemo(() => new Vector3(), []);

  useEffect(() => {
    const id = requestAnimationFrame(() => invalidate());
    return () => cancelAnimationFrame(id);
  }, [invalidate, rooms, wallHeight, selectedId]);

  useFrame(({ camera, size }) => {
    const labels = layer.current?.children;
    if (!labels) return;
    camera.updateMatrixWorld();
    const placed: { left: number; right: number; top: number; bottom: number }[] = [];
    const order = rooms.map((room, index) => ({ room, index }));
    order.sort((a, b) => Number(b.room.id === selectedId) - Number(a.room.id === selectedId));
    for (const { room: { labelPoint: [x, y] }, index } of order) {
      const label = labels[index]?.firstElementChild;
      const leader = labels[index]?.lastElementChild;
      if (!(label instanceof HTMLButtonElement) || !(leader instanceof HTMLElement)) continue;
      label.style.visibility = leader.style.visibility = "hidden";
      position.set(x, wallHeight + 0.08, y).project(camera);
      if (Math.abs(position.x) >= 1.05 || Math.abs(position.y) >= 1.05 || Math.abs(position.z) >= 1) continue;

      const centerX = Math.max(40, Math.min(size.width - 40, (position.x + 1) * size.width / 2));
      const anchorY = (1 - position.y) * size.height / 2;
      const halfWidth = Math.max(24, label.offsetWidth / 2) + 2;
      const halfHeight = Math.max(10, label.offsetHeight / 2) + 2;
      const step = halfHeight * 2;
      const candidates: [number, number][] = [
        [0, 0], [0, -step], [0, step], [0, -2 * step], [0, 2 * step],
        [-halfWidth, -step], [halfWidth, -step], [-halfWidth, step], [halfWidth, step],
        [0, -3 * step], [0, 3 * step],
      ];

      for (const [dx, offset] of candidates) {
        const cx = centerX + dx;
        const left = cx - halfWidth;
        const right = cx + halfWidth;
        const centerY = anchorY + offset;
        const top = centerY - halfHeight;
        const bottom = centerY + halfHeight;
        if (left < 4 || right > size.width - 4 || top < 4 || bottom > size.height - 34
          || placed.some((box) => left < box.right && right > box.left && top < box.bottom && bottom > box.top)) continue;

        placed.push({ left, right, top, bottom });
        label.style.left = `${cx}px`;
        label.style.top = `${centerY}px`;
        label.style.visibility = "visible";
        if (offset !== 0 && dx === 0) {
          leader.style.left = label.style.left;
          leader.style.top = `${Math.min(anchorY, centerY)}px`;
          leader.style.height = `${Math.abs(offset)}px`;
          leader.style.visibility = "visible";
        }
        break;
      }
    }
  });
  return null;
}

export default function FloorPlan3D({ onUnavailable, selectedName, ...scene }: Omit<PlanSceneProps, "wallHeight"> & {
  onUnavailable: () => void; selectedName?: string;
}) {
  const preview = !!scene.features;
  const cutaway = !!scene.geometry.displayFootprint;
  const rooms = scene.geometry.roomDirectory;
  const [wallHeight, setWallHeight] = useState(preview ? 0.8 : 1.2);
  const [showLabels, setShowLabels] = useState(true);
  const labelLayer = useRef<HTMLDivElement>(null);
  const [topDown, setTopDown] = useState(false);
  const cameraDispatch: CameraDispatch = useRef(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const footprint = useMemo(() => {
    if (scene.geometry.displayFootprint) return scene.geometry.displayFootprint;
    if (preview && scene.geometry.walls.length) {
      return scene.geometry.walls.flatMap(wall => [wall.start, wall.end])
        .concat(scene.geometry.roomDirectory.flatMap(room => room.bounds),
          scene.geometry.obstacles.flatMap(obstacle => obstacle.footprint));
    }
    return scene.geometry.boundary;
  }, [scene.geometry, preview]);
  const bounds = useMemo(() => {
    const xs = footprint.map(([x]) => x);
    const ys = footprint.map(([, y]) => y);
    const left = Math.min(...xs);
    const right = Math.max(...xs);
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    return {
      center: [(left + right) / 2, (top + bottom) / 2] as [number, number],
      span: Math.max(1, right - left, bottom - top),
    };
  }, [footprint]);
  const wall = scene.geometry.walls.find(({ id }) => id === scene.selectedId);
  const obstacle = scene.geometry.obstacles.find(({ id }) => id === scene.selectedId);
  const selectedPoint = scene.geometry.roomDirectory.find(({ id }) => id === scene.selectedId)?.labelPoint
    ?? scene.geometry.desks.find(({ id }) => id === scene.selectedId)?.point
    ?? scene.geometry.doors.find(({ id }) => id === scene.selectedId)?.center
    ?? (wall && segmentBetween(wall.start, wall.end).midpoint) ?? obstacle?.footprint[0];

  useGSAP(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.from(canvas, {
        opacity: 0.76, y: 6, duration: 0.32, ease: "power2.out", clearProps: "opacity,transform",
        scrollTrigger: { trigger: stage, start: "top 94%", once: true },
      });
    });
    return () => media.revert();
  }, { scope: stageRef });

  return (
    <div ref={stageRef} className="volumetric-stage">
      <div ref={canvasRef} className="volumetric-canvas" aria-hidden="true">
        <Canvas key={String(topDown)} orthographic={topDown} frameloop="demand" shadows dpr={[1, 1.5]}
          gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
          camera={{ fov: 45, near: 0.05, far: bounds.span * 20, position: [0, bounds.span, bounds.span] }}
          fallback="This browser does not support the 3D canvas.">
          <SceneCamera {...bounds} dispatch={cameraDispatch} onUnavailable={onUnavailable} topDown={topDown} cutaway={cutaway} />
          <PlanScene {...scene} wallHeight={wallHeight} />
          {showLabels && rooms.length > 0 && <ProjectRoomLabels layer={labelLayer} rooms={rooms} wallHeight={wallHeight} selectedId={scene.selectedId} />}
        </Canvas>
      </div>
      {showLabels && rooms.length > 0 && <div ref={labelLayer} className="volume-room-labels" aria-label="Rooms in the 3D plan">
        {rooms.map(({ id, name, destinationId }) => {
          const roomStatus = scene.statuses?.[destinationId];
          return (
            <div key={id}>
              <button type="button" data-status={roomStatus} aria-pressed={scene.selectedId === id} onClick={() => scene.onInspect(id)}>
                {roomStatus && <i className="volume-room-dot" aria-hidden="true" />}
                {name}
              </button>
              <span aria-hidden="true" className="volume-room-leader" />
            </div>
          );
        })}
      </div>}
      <div className="volume-caption">
        <span>{preview ? "Geometry preview" : "Cutaway"}</span>
        {selectedName && <strong>{selectedName}</strong>}
      </div>
      <div className="volume-tools">
        <label className="volume-height">
          Wall height
          <input type="range" min={0.6} max={2.8} step={0.1} value={wallHeight}
            onChange={(event) => setWallHeight(event.currentTarget.valueAsNumber)} />
          <output aria-hidden="true">{scene.geometry.scaleConfirmed ? `${wallHeight.toFixed(1)} m` : "Relative"}</output>
        </label>
        <div className="volume-camera" role="group" aria-label="Camera controls">
          {rooms.length > 0 && <button type="button" aria-pressed={showLabels} onClick={() => setShowLabels((value) => !value)}>Room labels</button>}
          <button type="button" disabled={topDown} aria-label="Rotate left" title="Rotate left" onClick={() => cameraDispatch.current?.("left")}><RotateCcw size={15} /></button>
          <button type="button" disabled={topDown} aria-label="Rotate right" title="Rotate right" onClick={() => cameraDispatch.current?.("right")}><RotateCw size={15} /></button>
          <button type="button" aria-label="Zoom in" title="Zoom in" onClick={() => cameraDispatch.current?.("closer")}><Plus size={16} /></button>
          <button type="button" aria-label="Zoom out" title="Zoom out" onClick={() => cameraDispatch.current?.("farther")}><Minus size={16} /></button>
          <button type="button" onClick={() => cameraDispatch.current?.("reset")}>Reset view</button>
          <button type="button" aria-pressed={topDown} onClick={() => setTopDown(!topDown)}>{topDown ? "Perspective" : "Top down"}</button>
          <button type="button" aria-label="Focus selection" title="Focus selection" disabled={!selectedPoint}
            onClick={() => cameraDispatch.current?.("focus", selectedPoint)}><Focus size={15} /></button>
        </div>
      </div>
    </div>
  );
}
