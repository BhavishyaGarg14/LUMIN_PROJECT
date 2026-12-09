import { ImagePlus, ScanLine } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { extractPlan, imageTypes, useMockExtraction } from "../api/extractPlan";
import { replaceFeature, toFloorPlan, updateFeature, validateExtraction } from "../spatial/extraction";
import type { ExtractedFeature, Extraction } from "../spatial/extraction";
import { segmentBetween } from "../spatial/renderGeometry";
import { MOBILITY_PROFILES } from "../types/spatial";
import type { Point } from "../types/spatial";
import PlanViewport from "./PlanViewport";

const noAction = () => {};
const demos = [
  { file: "01-corner-apartment.png", name: "Corner apartment" },
  { file: "02-courtyard-museum.png", name: "Courtyard museum" },
  { file: "03-outpatient-clinic.png", name: "Outpatient clinic" },
  { file: "04-warehouse-dispatch.png", name: "Warehouse dispatch" },
  { file: "05-iiitd-lhc-second-floor.png", name: "IIIT Delhi LHC, second floor" },
  { file: "06-iiitd-rd-b219.png", name: "IIIT Delhi R&D, B-219", traced: true },
  { file: "07-iiitd-lhc-third-floor.png", name: "IIIT Delhi LHC, third-floor details", traced: true },
  { file: "08-iiitd-lhc-second-floor-interior.png", name: "IIIT Delhi LHC, second-floor interior", traced: true },
];
const names = { detected: "Detected", inferred: "Inferred", corrected: "Manually corrected" };
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Could not open the plan.";

export default function ImportWorkspace() {
  const job = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);
  const [source, setSource] = useState<{ name: string; url: string }>();
  const [extraction, setExtraction] = useState<Extraction>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [revision, setRevision] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [showImage, setShowImage] = useState(true);
  const [referenceId, setReferenceId] = useState("");
  const selected = extraction?.features.find(({ id }) => id === selectedId);
  const geometry = useMemo(() => extraction && toFloorPlan(extraction, revision), [extraction, revision]);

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
      const demo = demos.find(({ file }) => file === input);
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
      const result = await extractPlan(file, url, controller.signal, demo?.traced ? async (_file, _image, signal) => {
        const trace = demo.file.replace(/\.png$/, ".json");
        const response = await fetch(`${import.meta.env.BASE_URL}demo-plans/${trace}`, { signal });
        if (!response.ok) throw new Error("Could not load the traced geometry for this demo plan.");
        return response.json();
      } : undefined);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = url;
      setSource({ name: file.name, url });
      setExtraction(result);
      setReferenceId("");
      setSelectedId(result.features.find(({ kind }) => result.source === "reference_trace" && kind === "room")?.id
        ?? result.features[0]?.id ?? "");
      setRevision((value) => value + 1);
      setFeedback(result.features.length ? "Geometry ready for review." : "No geometry found. Add a wall to start correcting the plan.");
    } catch (error) {
      if (url) URL.revokeObjectURL(url);
      if (!controller.signal.aborted) setError(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function commit(next: Extraction, message: string) {
    try {
      setExtraction(validateExtraction(next, next.image.width, next.image.height));
      setRevision((value) => value + 1);
      setFeedback(message);
      setError("");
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

  const walls = extraction?.features.filter(({ kind }) => kind === "wall") ?? [];
  return <main className="import-workspace">
    <section className="panel import-source" aria-labelledby="import-title">
      <div className="panel-section">
        <h2 className="panel-title" id="import-title"><ImagePlus size={17} aria-hidden="true" /> Import floor plan</h2>
        <label className="field-label" htmlFor="plan-file">Floor plan image</label>
        <input className="image-input" id="plan-file" type="file" accept={imageTypes}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void open(file);
          }} />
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
        <p className="muted-text">PNG, JPEG or WebP, up to 15 MB.
          {useMockExtraction && " Offline demo mode overlays sample geometry on your image."}</p>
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
      {geometry && extraction ? <>
        <PlanViewport key={source?.url} geometry={geometry} profile={MOBILITY_PROFILES.walking} selectedId={selectedId}
          selectedName={selected?.name ?? selected?.id} admin={false} onInspect={setSelectedId}
          onToggleExit={noAction} onToggleObstacle={noAction} sourceImage={showImage ? source?.url : undefined}
          features={extraction.features} />
        <div className="map-legend">
          <label><input type="checkbox" checked={showImage} onChange={(event) => setShowImage(event.currentTarget.checked)} /> Source image in 2D</label>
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
