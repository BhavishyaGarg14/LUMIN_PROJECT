import { ImagePlus, ScanLine } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { loadDemoTrace } from "../api/demoTrace";
import { extractPlan, imageTypes, useMockExtraction } from "../api/extractPlan";
import { getSavedPlan, listSavedPlans, saveNewPlan, updateSavedPlan } from "../api/planStorage";
import type { SavedPlanSummary } from "../api/planStorage";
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
  const pendingSaves = useRef(0);
  const [source, setSource] = useState<{ name: string; url: string }>();
  const [sourceFile, setSourceFile] = useState<Blob>();
  const [planId, setPlanId] = useState("");
  const [savedPlans, setSavedPlans] = useState<SavedPlanSummary[]>([]);
  const [extraction, setExtraction] = useState<Extraction>();
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [revision, setRevision] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [showImage, setShowImage] = useState(true);
  const [referenceId, setReferenceId] = useState("");
  const [addingDoor, setAddingDoor] = useState(false);
  const selected = extraction?.features.find(({ id }) => id === selectedId);
  const geometry = useMemo(() => extraction && toFloorPlan(extraction, revision), [extraction, revision]);

  useEffect(() => () => {
    job.current?.abort();
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
  }, []);

  useEffect(() => {
    let active = true;
    listSavedPlans().then((plans) => {
      if (!active) return;
      setSavedPlans((current) => {
        const existing = new Set(current.map(({ id }) => id));
        return [...current, ...plans.filter(({ id }) => !existing.has(id))];
      });
    }).catch((error: unknown) => {
      if (active) setError(`Could not load saved plans: ${errorMessage(error)}`);
    });
    return () => { active = false; };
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
        const response = await fetch(`${import.meta.env.BASE_URL}demo-plans/${encodeURIComponent(input)}`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Could not load the demo floor plan (HTTP ${response.status}).`);
        const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
        if (contentType !== "image/png") {
          throw new Error(`The demo floor plan endpoint returned ${contentType || "no content type"} instead of an image. Check that the demo asset path is served correctly.`);
        }
        file = new File([await response.blob()], input, { type: "image/png" });
      } else {
        file = input;
      }
      controller.signal.throwIfAborted();
      url = URL.createObjectURL(file);
      const result = await extractPlan(file, url, controller.signal, demo?.traced ? async (_file, _image, signal) => {
        const trace = demo.file.replace(/\.png$/, ".json");
        return loadDemoTrace(trace, signal);
      } : undefined);
      controller.signal.throwIfAborted();
      let savedId = "";
      let saveError = "";
      try {
        const saved = await saveNewPlan(file.name, file, result, "");
        savedId = saved.id;
        setSavedPlans((plans) => [{ id: saved.id, name: saved.name, updatedAt: saved.updatedAt },
          ...plans.filter(({ id }) => id !== saved.id)]);
      } catch (error) {
        if (controller.signal.aborted) throw error;
        saveError = `Plan opened but could not be saved locally: ${errorMessage(error)}`;
      }
      controller.signal.throwIfAborted();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = url;
      setSource({ name: file.name, url });
      setSourceFile(file);
      setPlanId(savedId);
      setExtraction(result);
      setReferenceId("");
      setSelectedId(result.features.find(({ kind }) => result.source === "reference_trace" && kind === "room")?.id
        ?? result.features[0]?.id ?? "");
      setRevision((value) => value + 1);
      setError(saveError);
      setFeedback(result.features.length ? "Geometry ready for review." : "No geometry found. Add a wall to start correcting the plan.");
    } catch (error) {
      if (url) URL.revokeObjectURL(url);
      if (!controller.signal.aborted) setError(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function restoreSavedPlan(id: string) {
    job.current?.abort();
    const controller = new AbortController();
    job.current = controller;
    let url: string | undefined;
    setBusy(true);
    setError("");
    setFeedback("");
    try {
      const saved = await getSavedPlan(id);
      const file = new File([saved.image], saved.name, { type: saved.image.type || "image/png" });
      url = URL.createObjectURL(file);
      const image = new Image();
      image.src = url;
      await image.decode().catch(() => { throw new Error("The saved plan image could not be read."); });
      const result = validateExtraction(saved.extraction, image.naturalWidth, image.naturalHeight);
      controller.signal.throwIfAborted();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = url;
      setSource({ name: saved.name, url });
      setSourceFile(saved.image);
      setPlanId(saved.id);
      setExtraction(result);
      setReferenceId(saved.referenceId);
      setSelectedId(result.features.find(({ kind }) => result.source === "reference_trace" && kind === "room")?.id
        ?? result.features[0]?.id ?? "");
      setRevision((value) => value + 1);
      setFeedback("Saved plan restored.");
    } catch (error) {
      if (url) URL.revokeObjectURL(url);
      if (!controller.signal.aborted) setError(errorMessage(error));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function commit(next: Extraction, message: string, nextReferenceId = referenceId) {
    try {
      const validated = validateExtraction(next, next.image.width, next.image.height);
      setExtraction(validated);
      setRevision((value) => value + 1);
      setFeedback(message);
      setError("");
      setReferenceId(nextReferenceId);
      if (planId && source && sourceFile) {
        pendingSaves.current += 1;
        setSaving(true);
        void updateSavedPlan(planId, source.name, sourceFile, validated, nextReferenceId).then((saved) => {
          setSavedPlans((plans) => [{ id: saved.id, name: saved.name, updatedAt: saved.updatedAt },
            ...plans.filter(({ id }) => id !== saved.id)]);
        }).catch((error: unknown) => {
          setError(`Changes are active, but could not be saved locally: ${errorMessage(error)}`);
        }).finally(() => {
          pendingSaves.current -= 1;
          setSaving(pendingSaves.current > 0);
        });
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
    commit({ ...extraction, metresPerPixel }, "Scale calibrated from the reference wall.", wall.id);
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
    commit({ ...extraction, metresPerPixel: affectsScale ? null : extraction.metresPerPixel,
      features: replaceFeature(extraction.features, selected, next) },
    affectsScale ? "Correction saved. Recalibrate the scale using the updated wall." : "Correction saved.",
    affectsScale ? "" : referenceId);
  }

  function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!extraction || !selected) return;
    const name = String(new FormData(event.currentTarget).get("featureName") ?? "").trim();
    if (!name) {
      setError("Enter a label for this feature.");
      return;
    }
    const next = { ...selected, name, origin: "corrected" as const, verified: false };
    commit({ ...extraction, features: replaceFeature(extraction.features, selected, next) }, "Label updated.");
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

  function addDoor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!extraction) return;
    const fields = new FormData(event.currentTarget);
    const wallId = String(fields.get("doorWall") ?? "");
    if (!walls.some(({ id }) => id === wallId)) {
      setError("Choose a host wall for the doorway.");
      return;
    }
    const feature: ExtractedFeature = {
      id: `door-${crypto.randomUUID()}`, name: "Door", kind: "door", wallId,
      origin: "corrected", verified: false,
      points: [0, 1].map((index): Point => [
        Number(fields.get(`doorX${index}`)), Number(fields.get(`doorY${index}`)),
      ]),
    };
    if (commit({ ...extraction, features: [...extraction.features, feature] }, "Door added. Review and verify the opening.")) {
      setSelectedId(feature.id);
      setAddingDoor(false);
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
        {savedPlans.length > 0 && <label className="field-label">Saved plans
          <select className="saved-plan-select" defaultValue="" onChange={(event) => {
            const id = event.currentTarget.value;
            event.currentTarget.value = "";
            if (id) void restoreSavedPlan(id);
          }}>
            <option value="" disabled>Choose a saved plan</option>
            {savedPlans.map(({ id, name }) => <option key={id} value={id}>{name} · {id.slice(0, 8)}</option>)}
          </select>
        </label>}
        <label className="field-label">Try a demo plan
          <select className="demo-plan-select" defaultValue="" onChange={(event) => {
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
        <p className="muted-text" role="status">{busy ? "Extracting floor plan geometry…" :
          saving ? "Saving plan changes locally…" : feedback}</p>
        {error && <p className="import-error" role="alert">{error}</p>}
      </div>
    </section>

    <section className="map-panel import-map" aria-label="Geometry preview" aria-busy={busy}>
      <div className="map-header">
        <div><h2>Geometry preview</h2>{source && <p className="muted-text">{source.name}</p>}
          {planId && <p className="muted-text" data-plan-id={planId}>Saved locally · Plan ID {planId}</p>}</div>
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
        onClick={() => commit({ ...extraction, metresPerPixel: null }, "Scale cleared.", "")}>Clear scale</button>}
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
        <div className="review-actions">
          <button className="outline-button" type="button" onClick={addWall}>Add wall</button>
          <button className="outline-button" type="button" disabled={!walls.length} onClick={() => setAddingDoor((value) => !value)}>
            {addingDoor ? "Cancel door" : "Add door"}
          </button>
        </div>
        {addingDoor && <form className="panel-section" onSubmit={addDoor}>
          <label className="field-label">Host wall<select name="doorWall" required>
            {walls.map(({ id }) => <option key={id} value={id}>{id}</option>)}
          </select></label>
          <fieldset className="coordinate-fields"><legend>Door opening endpoints (image px)</legend>
            {[0, 1].map((index) => <div key={index}>
              <label className="field-label">Point {index + 1} X<input type="number" name={`doorX${index}`} step="any"
                required min="0" max={extraction.image.width} /></label>
              <label className="field-label">Point {index + 1} Y<input type="number" name={`doorY${index}`} step="any"
                required min="0" max={extraction.image.height} /></label>
            </div>)}
          </fieldset>
          <button className="primary-button" type="submit">Save door</button>
        </form>}
      </div>
      {selected && <div className="panel-section" key={`${selected.id}-${revision}`}>
        <h3 className="panel-title">{selected.name ?? selected.id}</h3>
        <p className="muted-text">{names[selected.origin]} · {selected.verified ? "Verified by reviewer" : "Needs review"}</p>
        <form onSubmit={rename}>
          <label className="field-label">Feature label<input type="text" name="featureName"
            defaultValue={selected.name ?? selected.id} maxLength={100} required /></label>
          <button className="outline-button" type="submit">Save label</button>
        </form>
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
              selected.kind === "wall" ? "Wall and any attached doors removed." : "Feature removed.",
            affectsScale ? "" : referenceId)) {
              setSelectedId("");
            }
          }}>{selected.kind === "wall" ? "Remove wall and attached doors" : "Remove feature"}</button>
        </div>
      </div>}
    </aside>}
  </main>;
}
