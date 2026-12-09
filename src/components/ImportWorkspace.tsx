import { ImagePlus, ScanLine } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { extractPlan, imageTypes, useMockExtraction } from "../api/extractPlan";
import { analyzePlan as fetchAnalyzePlan, getRoute } from "../api/client";
import { analyzePlan as getOfflineAnalysis, getRoute as getOfflineRoute } from "../spatial/planning";
import type { AnalyzeResponse, FloorPlanGeometry, MobilityProfileId, Point, RouteResponse } from "../types/spatial";
import type { WorkspaceMode } from "./ControlPanel";
import { replaceFeature, toFloorPlan, updateFeature, validateExtraction } from "../spatial/extraction";
import type { ExtractedFeature, Extraction } from "../spatial/extraction";
import { segmentBetween } from "../spatial/renderGeometry";
import { MOBILITY_PROFILES } from "../types/spatial";
import PlanViewport from "./PlanViewport";

const noAction = () => {};
const demos = [
  { file: "01-corner-apartment.png", name: "Corner apartment" },
  { file: "02-courtyard-museum.png", name: "Courtyard museum" },
  { file: "03-outpatient-clinic.png", name: "Outpatient clinic" },
  { file: "04-warehouse-dispatch.png", name: "Warehouse dispatch" },
  { file: "05-iiitd-lhc-second-floor.png", name: "IIIT Delhi LHC, second floor" },
];
const names = { detected: "Detected", inferred: "Inferred", corrected: "Manually corrected" };
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Could not open the plan.";

type DemoPack = Record<string, { url: string; result: Extraction }>;
type ImportedPlanPayload = { name: string; geometry: FloorPlanGeometry; extraction: Extraction; activate?: boolean };

export default function ImportWorkspace({
  pack,
  onPlanChange,
  onOpenWorkspace,
}: {
  pack?: DemoPack;
  onPlanChange?: (plan: ImportedPlanPayload | undefined) => void;
  onOpenWorkspace?: (mode: WorkspaceMode) => void;
}) {
  const initialFile = demos[demos.length - 1].file;
  const initial = pack?.[initialFile];
  const job = useRef<AbortController | null>(null);
  const routeJob = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);
  const [source, setSource] = useState<{ name: string; url: string } | undefined>(initial && { name: initialFile, url: initial.url });
  const [extraction, setExtraction] = useState<Extraction | undefined>(initial?.result);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [revision, setRevision] = useState(0);
  const [selectedId, setSelectedId] = useState(initial?.result.features.find(f => f.kind === "room")?.id ?? "");
  const [showImage, setShowImage] = useState(true);
  const [previewAccess, setPreviewAccess] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [mobilityProfile, setMobilityProfile] = useState<MobilityProfileId>("manual_wheelchair");
  const [routeFrom, setRouteFrom] = useState("");
  const [routeTo, setRouteTo] = useState("");
  const [analysis, setAnalysis] = useState<AnalyzeResponse>();
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [routeResult, setRouteResult] = useState<RouteResponse>();
  const [routeBusy, setRouteBusy] = useState(false);
  const [routeError, setRouteError] = useState("");
  const [referenceId, setReferenceId] = useState("");
  const selected = extraction?.features.find(({ id }) => id === selectedId);
  const geometry = useMemo(() => extraction && toFloorPlan(extraction, revision), [extraction, revision]);
  const isEstimated = !!geometry && (!geometry.scaleConfirmed || !geometry.geometryConfirmed);
  const analysisGeometry = useMemo(() => {
    if (!geometry) return undefined;
    if (geometry.scaleConfirmed && geometry.geometryConfirmed) return geometry;
    if (!previewAccess) return geometry;
    return { ...geometry, scaleConfirmed: true, geometryConfirmed: true };
  }, [geometry, previewAccess]);
  const analysisOrigin = routeFrom || analysisGeometry?.destinations[0]?.id || "";

  useEffect(() => {
    const destinations = geometry?.destinations ?? [];
    if (!destinations.some(({ id }) => id === routeFrom)) setRouteFrom(destinations[0]?.id ?? "");
    if (!destinations.some(({ id }) => id === routeTo) || routeTo === routeFrom) {
      setRouteTo(destinations.find(({ id }) => id !== routeFrom)?.id ?? "");
    }
    setRouteResult(undefined);
    setRouteError("");
    setRouteBusy(false);
    return () => routeJob.current?.abort();
  }, [geometry, mobilityProfile, routeFrom, routeTo]);

  useEffect(() => {
    if (!analysisGeometry || !analysisOrigin || !analysisGeometry.scaleConfirmed || !analysisGeometry.geometryConfirmed) {
      setAnalysis(undefined);
      setAnalysisBusy(false);
      return;
    }
    const controller = new AbortController();
    setAnalysisBusy(true);
    const runAnalysis = pack ? getOfflineAnalysis : fetchAnalyzePlan;
    runAnalysis({ geometry: analysisGeometry, mobilityProfile, originId: analysisOrigin }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setAnalysis(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setAnalysis(undefined);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAnalysisBusy(false);
      });
    return () => controller.abort();
  }, [analysisGeometry, analysisOrigin, mobilityProfile, pack]);

  useEffect(() => () => {
    job.current?.abort();
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
  }, []);

  async function open(input: File | string) {
    job.current?.abort();
    const controller = new AbortController();
    job.current = controller;
    let url: string | undefined;
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const bundled = typeof input === "string" && pack?.[input];
      if (bundled && typeof input === "string") {
        setSource({ name: input, url: bundled.url });
        setExtraction(bundled.result);
        setSelectedId(bundled.result.features.find(f => f.kind === "room")?.id ?? "");
        setReferenceId("");
        const nextRev = revision + 1;
        setRevision(nextRev);
        setFeedback("Geometry ready for review.");
        onPlanChange?.({ name: input, geometry: toFloorPlan(bundled.result, nextRev), extraction: bundled.result, activate: true });
        return;
      }
      let file: File;
      if (typeof input === "string") {
        const response = await fetch(`${import.meta.env.BASE_URL}demo-plans/${input}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Could not load the demo floor plan.");
        file = new File([await response.blob()], input, { type: "image/png" });
      } else {
        file = input;
      }
      controller.signal.throwIfAborted();
      url = URL.createObjectURL(file);
      const result = await extractPlan(file, url, controller.signal);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = url;
      setSource({ name: file.name, url });
      setExtraction(result);
      setReferenceId("");
      setSelectedId(result.features.find(({ kind }) => result.source === "reference_trace" && kind === "room")?.id
        ?? result.features[0]?.id ?? "");
      const nextRev = revision + 1;
      setRevision(nextRev);
      setFeedback(result.features.length ? "Geometry ready for review." : "No geometry found. Add a wall to start correcting the plan.");
      onPlanChange?.({ name: file.name, geometry: toFloorPlan(result, nextRev), extraction: result, activate: true });
    } catch (error) {
      if (url) URL.revokeObjectURL(url);
      if (!controller.signal.aborted) setError(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function commit(next: Extraction, message: string) {
    try {
      const validated = validateExtraction(next, next.image.width, next.image.height);
      const nextRev = revision + 1;
      setExtraction(validated);
      setRevision(nextRev);
      setFeedback(message);
      setError("");
      if (source) {
        onPlanChange?.({ name: source.name, geometry: toFloorPlan(validated, nextRev), extraction: validated, activate: false });
      }
      return true;
    } catch (error) {
      setError(errorMessage(error));
      return false;
    }
  }

  function calibrate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!extraction) return;
    const fields = new FormData(event.currentTarget);
    const wall = extraction.features.find(({ id }) => id === fields.get("reference"));
    if (!wall) return;
    const metresPerPixel = Number(fields.get("distance")) / segmentBetween(wall.points[0], wall.points[1]).length;
    if (commit({ ...extraction, metresPerPixel }, "Scale calibrated from the reference wall.")) setReferenceId(wall.id);
  }

  function correct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!extraction || !selected) return;
    const fields = new FormData(event.currentTarget);
    const points = selected.points.map((_, index): Point => [
      Number(fields.get(`x${index}`)), Number(fields.get(`y${index}`)),
    ]);
    const next = updateFeature(selected, points);
    if (selected.kind === "room") {
      const name = String(fields.get("roomName") ?? "").trim();
      if (!name) { setError("Enter a room name."); return; }
      next.name = name;
    }
    const affectsScale = selected.id === referenceId;
    if (commit({ ...extraction, metresPerPixel: affectsScale ? null : extraction.metresPerPixel,
      features: replaceFeature(extraction.features, selected, next) },
    affectsScale ? "Correction saved. Recalibrate the scale using the updated wall." : "Correction saved.") && affectsScale) setReferenceId("");
  }

  function addWall() {
    if (!extraction) return;
    const { width, height } = extraction.image;
    const id = `Wall ${revision + 10}`;
    const feature: ExtractedFeature = { id, kind: "wall", origin: "corrected", verified: false,
      points: [[width * .25, height * .5], [width * .75, height * .5]] };
    if (commit({ ...extraction, features: [...extraction.features, feature] }, "Wall added. Set its endpoints in the inspector.")) {
      setSelectedId(id);
    }
  }

  async function findAccessibleRoute() {
    if (!analysisGeometry?.geometryConfirmed || !analysisGeometry.scaleConfirmed || !routeFrom || !routeTo || routeFrom === routeTo) return;
    routeJob.current?.abort();
    const controller = new AbortController();
    routeJob.current = controller;
    setRouteBusy(true);
    setRouteError("");
    setRouteResult(undefined);
    try {
      const route = pack ? getOfflineRoute : getRoute;
      const result = await route({ geometry: analysisGeometry, mobilityProfile, originId: routeFrom, destinationId: routeTo }, controller.signal);
      if (!controller.signal.aborted) setRouteResult(result);
    } catch (error) {
      if (!controller.signal.aborted) setRouteError(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setRouteBusy(false);
    }
  }

  function verifyAll() {
    if (!extraction) return;
    commit({
      ...extraction,
      features: extraction.features.map((feature) => ({ ...feature, verified: true })),
    }, "All extracted features marked verified.");
  }

  const walls = extraction?.features.filter(({ kind }) => kind === "wall") ?? [];
  const pendingReview = extraction?.features.filter(feature => !feature.verified) ?? [];
  const profile = MOBILITY_PROFILES[mobilityProfile];
  const doors = analysisGeometry?.doors ?? [];
  const clearDoors = doors.filter((door) => door.widthMetres >= profile.diameterMetres);
  const narrowDoors = doors.filter((door) => door.widthMetres < profile.diameterMetres);
  return <main className="import-workspace">
    <section className="panel import-source" aria-labelledby="import-title">
      <div className="panel-section">
        <h2 className="panel-title" id="import-title"><ImagePlus size={17} aria-hidden="true" /> {pack ? "LUMIN floor plans" : "Import floor plan"}</h2>
        {!pack && <><label className="field-label" htmlFor="plan-file">Floor plan image</label>
        <input className="image-input" id="plan-file" type="file" accept={imageTypes}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void open(file);
          }} /></>}
        <label className="field-label">Try a demo plan
          <select defaultValue="" onChange={(event) => {
            const file = event.currentTarget.value;
            event.currentTarget.value = "";
            if (file) void open(file);
          }}>
            <option value="" disabled>Choose a demo plan</option>
            {demos.map(({ file, name }) => <option key={file} value={file}>{name}</option>)}
          </select>
        </label>
        {!pack && <p className="muted-text">PNG, JPEG or WebP, up to 15 MB.
          {useMockExtraction && " Offline demo mode overlays sample geometry on your image."}</p>}
        {geometry && geometry.roomDirectory.length > 0 && <div className="import-room-list">
          <h3>Rooms <small>({geometry.roomDirectory.length})</small></h3>
          <div role="group" aria-label="Select a room">
            {geometry.roomDirectory.map(({ id, name, destinationId }) => {
              const status = analysis?.destinationStatuses[destinationId];
              return (
                <button key={id} type="button" aria-pressed={id === selectedId} onClick={() => setSelectedId(id)}>
                  <span>{name}</span>
                  {status && <small className={`room-pill status-${status}`}>{status === "reachable" ? "Reachable" : status === "unreachable" ? "Blocked" : "Review"}</small>}
                </button>
              );
            })}
          </div>
        </div>}
        <p className="muted-text" role="status">{busy ? "Extracting floor plan geometry…" : feedback}</p>
        {error && <p className="import-error" role="alert">{error}</p>}
      </div>
    </section>

    <section className="map-panel import-map" aria-label="Geometry preview" aria-busy={busy}>
      <div className="map-header">
        <div><h2>Geometry preview</h2>{source && <p className="muted-text">{source.name}</p>}</div>
        {geometry && <span className="plan-metadata">{extraction?.source === "reference_trace" && "Traced reference · "}
          {geometry.scaleConfirmed ? "Calibrated scale" : "Uncalibrated scale"}</span>}
      </div>
      {analysisGeometry && extraction ? <>
        <PlanViewport key={source?.url} geometry={analysisGeometry} profile={profile}
          heatmap={showHeatmap ? analysis?.heatmaps.accessibility : undefined}
          destinationStatuses={analysis?.destinationStatuses}
          route={routeResult?.status === "reachable" ? routeResult.polyline : undefined} selectedId={selectedId}
          selectedName={selected?.name ?? selected?.id} initialView="3d" admin={false} onInspect={setSelectedId}
          onToggleExit={noAction} onToggleObstacle={noAction} sourceImage={showImage ? source?.url : undefined}
          features={extraction.features} />
        <div className="map-legend">
          <label><input type="checkbox" checked={showImage} onChange={(event) => setShowImage(event.currentTarget.checked)} /> Source image in 2D</label>
          <label><input type="checkbox" checked={showHeatmap} onChange={(event) => setShowHeatmap(event.currentTarget.checked)} /> Accessibility heatmap</label>
          <span>Detected</span><span>Inferred</span><span>Manually corrected</span><span>Verified</span>
        </div>
      </> : <div className="import-empty"><ScanLine size={32} aria-hidden="true" />
        <p>{busy ? "Reading the image…" : "Choose a floor plan image to open its preview."}</p></div>}
    </section>

    {extraction && <section className="panel panel-section import-calibration" aria-labelledby="scale-heading">
      <h2 className="panel-title" id="scale-heading">Set physical scale</h2>
      {walls.length ? <form onSubmit={calibrate}>
        <label className="field-label">Reference wall<select name="reference" required>
          {walls.map(({ id, points }) => <option key={id} value={id}>{id} · {segmentBetween(points[0], points[1]).length.toFixed(1)} px</option>)}
        </select></label>
        <label className="field-label">Known length (m)<input type="number" name="distance" min=".001" step="any" required /></label>
        <button className="primary-button" type="submit">Calibrate scale</button>
      </form> : <p className="muted-text">Add a wall with a known length before calibrating.</p>}
      {extraction.metresPerPixel !== null && <button className="outline-button" type="button"
        onClick={() => { if (commit({ ...extraction, metresPerPixel: null }, "Scale cleared.")) setReferenceId(""); }}>Clear scale</button>}
    </section>}

    {extraction && <section className="panel panel-section import-accessibility" aria-labelledby="access-heading">
      <h2 className="panel-title" id="access-heading">Accessibility &amp; route</h2>
      {isEstimated && <label className="preview-toggle">
        <input type="checkbox" checked={previewAccess} onChange={(event) => setPreviewAccess(event.currentTarget.checked)} />
        <span>Preview accessibility (estimated)</span>
      </label>}
      {isEstimated && previewAccess && <p className="muted-text estimated-note">
        Estimated preview: using {geometry?.geometryConfirmed ? "verified" : "inferred"} geometry
        {!geometry?.scaleConfirmed ? " and assumed 16 m span" : ""}. Confirm scale and verify features before relying on results.
      </p>}
      <label className="field-label">Mobility profile
        <select value={mobilityProfile} onChange={event => { setMobilityProfile(event.currentTarget.value as MobilityProfileId); setRouteResult(undefined); }}>
          {Object.values(MOBILITY_PROFILES).map(item => <option key={item.id} value={item.id}>{item.label} ({item.diameterMetres.toFixed(2)} m)</option>)}
        </select>
      </label>
      {analysis && <dl className="import-kpis">
        <div>
          <dt>Reachable rooms</dt>
          <dd>{analysis.metrics.reachableRoomCount ?? 0} / {analysis.metrics.roomCount}
            {analysis.metrics.reachableRoomsPercent !== null && <small> ({analysis.metrics.reachableRoomsPercent}%)</small>}
          </dd>
        </div>
        <div>
          <dt>Clear doorways</dt>
          <dd>{clearDoors.length} / {doors.length}</dd>
        </div>
      </dl>}
      {analysisBusy && <p className="muted-text">Analyzing floor reachability…</p>}
      <label className="field-label">From
        <select value={routeFrom} onChange={event => { setRouteFrom(event.currentTarget.value); setRouteResult(undefined); }}>
          {geometry?.destinations.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <label className="field-label">To
        <select value={routeTo} onChange={event => { setRouteTo(event.currentTarget.value); setRouteResult(undefined); }}>
          {geometry?.destinations.filter(({ id }) => id !== routeFrom).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <button className="primary-button" type="button" disabled={!analysisGeometry?.scaleConfirmed || !analysisGeometry.geometryConfirmed || !routeFrom || !routeTo || routeFrom === routeTo || routeBusy}
        onClick={() => void findAccessibleRoute()}>{routeBusy ? "Finding route..." : "Find accessible route"}</button>
      {onOpenWorkspace && <button className="outline-button" type="button" disabled={!analysisGeometry?.destinations.length}
        onClick={() => onOpenWorkspace("accessibility")}>Open in Accessibility Suite</button>}
      {!analysisGeometry?.scaleConfirmed && <p className="muted-text">Enable preview or calibrate the floor plan first so doorway clearance uses real dimensions.</p>}
      {doors.length > 0 && (analysisGeometry?.scaleConfirmed) && <div className="door-clearance-list">
        <h3>Doorway clearances <small>({narrowDoors.length ? `${narrowDoors.length} narrow` : "all clear"})</small></h3>
        <ul>
          {doors.map((door) => {
            const narrow = door.widthMetres < profile.diameterMetres;
            return (
              <li key={door.id}>
                <button type="button" className={narrow ? "is-narrow" : "is-clear"} onClick={() => setSelectedId(door.id)}>
                  <span>{door.id}</span>
                  <span>{door.widthMetres.toFixed(2)} m · {narrow ? "Narrow" : "Pass"}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>}
      {pendingReview.length > 0 && <div className="review-batch">
        <button className="outline-button" type="button" onClick={() => {
          setSelectedId(pendingReview[0].id);
          document.querySelector<HTMLSelectElement>(".import-inspector select")?.focus();
        }}>Review remaining ({pendingReview.length})</button>
        <button className="outline-button" type="button" onClick={verifyAll}>Verify all features</button>
      </div>}
      {(geometry?.destinations.length ?? 0) < 2 && <p className="muted-text">Routing needs two rooms with destinations.</p>}
      {routeResult && <p className="route-summary" role="status">
        {routeResult.status === "reachable"
          ? `Accessible route · ${routeResult.distanceMetres?.toFixed(1) ?? "—"} m${isEstimated ? " (estimated)" : ""}`
          : routeResult.status === "unreachable" ? "No route fits this mobility profile. Check narrow doorways and wall openings."
          : "The route could not be checked. Review the scale and geometry."}
      </p>}
      {routeError && <p className="import-error" role="alert">{routeError}</p>}
    </section>}

    {extraction && <aside className="panel import-inspector" aria-label="Geometry inspector">
      <div className="panel-section">
        <h2 className="panel-title">Review geometry</h2>
        <label className="field-label">Feature<select value={selectedId} onChange={(event) => setSelectedId(event.currentTarget.value)}>
          {!selected && <option value="">Select a feature</option>}
          {extraction.features.map((feature) => <option key={feature.id} value={feature.id}>
            {feature.name ?? feature.id} · {names[feature.origin]}{feature.verified ? " · Verified" : ""}
          </option>)}
        </select></label>
        <button className="outline-button" type="button" onClick={addWall}>Add wall</button>
      </div>
      {selected && <div className="panel-section" key={`${selected.id}-${revision}`}>
        <h3 className="panel-title">{selected.name ?? selected.id}</h3>
        <p className="muted-text">{names[selected.origin]} · {selected.verified ? "Verified by reviewer" : "Needs review"}</p>
        <form onSubmit={correct}>
          {selected.kind === "room" && <label className="field-label">Room name
            <input name="roomName" defaultValue={selected.name ?? selected.id} required maxLength={100} />
          </label>}
          <fieldset className="coordinate-fields"><legend>Image coordinates (px)</legend>
            {selected.points.map(([x, y], index) => <div key={index}>
              <label className="field-label">Point {index + 1} X<input type="number" name={`x${index}`} defaultValue={x} step="any" required min="0" max={extraction.image.width} /></label>
              <label className="field-label">Point {index + 1} Y<input type="number" name={`y${index}`} defaultValue={y} step="any" required min="0" max={extraction.image.height} /></label>
            </div>)}
          </fieldset>
          <button className="primary-button" type="submit">Save correction</button>
        </form>
        <div className="review-actions">
          <button className="outline-button" type="button" onClick={() => commit({
            ...extraction, features: extraction.features.map((feature) => feature.id === selected.id
              ? { ...feature, verified: !feature.verified } : feature),
          }, selected.verified ? "Verification cleared." : "Feature marked verified.")}>
            {selected.verified ? "Clear verification" : "Mark verified"}
          </button>
          <button className="outline-button" type="button" onClick={() => {
            const affectsScale = selected.id === referenceId;
            if (commit({ ...extraction, metresPerPixel: affectsScale ? null : extraction.metresPerPixel,
              features: extraction.features.filter(({ id, wallId }) => id !== selected.id && wallId !== selected.id) },
            affectsScale ? "Reference wall removed. Recalibrate the scale." :
              selected.kind === "wall" ? "Wall and any attached doors removed." : "Feature removed.")) {
              setSelectedId("");
              if (affectsScale) setReferenceId("");
            }
          }}>{selected.kind === "wall" ? "Remove wall and attached doors" : "Remove feature"}</button>
        </div>
      </div>}
    </aside>}
  </main>;
}
