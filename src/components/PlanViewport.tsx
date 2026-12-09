import { Box, Map, Maximize2 } from "lucide-react";
import { Component, lazy, Suspense, useCallback, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import FloorPlan2D from "./FloorPlan2D";

const FloorPlan3D = lazy(() => import("./FloorPlan3D"));

class SpatialRenderBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export default function PlanViewport({ selectedName, initialView = "2d", ...props }: ComponentProps<typeof FloorPlan2D> & { selectedName?: string; initialView?: "2d" | "3d" }) {
  const [view, setView] = useState<"2d" | "3d">(initialView);
  const [unavailable, setUnavailable] = useState(false);
  const [fullscreenError, setFullscreenError] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const onUnavailable = useCallback(() => setUnavailable(true), []);
  const canRender3D = props.features ? props.features.length > 0 : props.geometry.scaleConfirmed && props.geometry.geometryConfirmed;
  const plan = <FloorPlan2D {...props} />;
  const withStatus = (message: string) => (
    <>{plan}<div className="viewport-status" role="status">{message}</div></>
  );

  return (
    <div className="plan-stage" ref={stage}>
      <div className="viewport-switch" role="group" aria-label="Floor plan view">
        <button type="button" aria-pressed={view === "2d"} onClick={() => setView("2d")}><Map size={14} aria-hidden="true" />2D</button>
        <button type="button" aria-pressed={view === "3d"} onClick={() => { setUnavailable(false); setView("3d"); }}>
          <Box size={14} aria-hidden="true" />3D
        </button>
        <button type="button" aria-label="Toggle full screen" title="Toggle full screen" onClick={() => {
          if (!stage.current?.requestFullscreen) { setFullscreenError(true); return; }
          const request = document.fullscreenElement ? document.exitFullscreen() : stage.current.requestFullscreen();
          request.then(() => setFullscreenError(false), () => setFullscreenError(true));
        }}><Maximize2 size={15} /></button>
      </div>
      {view === "2d" ? plan : !canRender3D ? withStatus(props.features ? "Add geometry to open the 3D view." : "Confirm scale and geometry to open the 3D view.") :
        unavailable ? withStatus("3D unavailable. Showing the 2D plan.") :
          <SpatialRenderBoundary fallback={withStatus("3D unavailable. Showing the 2D plan.")}>
            <Suspense fallback={withStatus("Loading the 3D view…")}>
              <FloorPlan3D geometry={props.geometry} profile={props.profile} heatmap={props.heatmap} route={props.route}
                selectedId={props.selectedId} selectedName={selectedName} statuses={props.destinationStatuses}
                onInspect={props.onInspect} onUnavailable={onUnavailable} features={props.features}
                highlightedIds={props.highlightedIds} />
            </Suspense>
          </SpatialRenderBoundary>}
      {fullscreenError && <div className="viewport-status" role="status">Full screen is unavailable in this browser.</div>}
    </div>
  );
}
