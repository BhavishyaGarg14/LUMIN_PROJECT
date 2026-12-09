import { ArrowUpRight, Layers3, Maximize2, Moon, Route, ShieldAlert, Sun } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { analyzePlan, getEvacuation, getRoute, optimizePlan } from "./api/client";
import { useMockExtraction } from "./api/extractPlan";
import ControlPanel, { Sidebar } from "./components/ControlPanel";
import type { DirectoryItem, Overlay, WorkspaceMode } from "./components/ControlPanel";
import PlanViewport from "./components/PlanViewport";
import { corridorObstacleBlocking, corridorObstacleParked, sampleCandidates, samplePlan } from "./data/samplePlan";
import { MOBILITY_PROFILES } from "./types/spatial";
import type {
  AnalyzeResponse, CandidateChange, EvacuateResponse, FloorPlanGeometry, MobilityProfileId,
  OptimizeObjective, OptimizeResponse, RouteResponse,
} from "./types/spatial";
import type { Extraction } from "./spatial/extraction";
import "./components/overview.css";

const ImportWorkspace = lazy(() => import("./components/ImportWorkspace"));
const Overview = lazy(() => import("./components/Overview"));

const modes: { id: WorkspaceMode; label: string }[] = [
  { id: "accessibility", label: "Accessibility" },
  { id: "evacuation", label: "Evacuation" },
  { id: "optimizer", label: "Redesign Optimizer" },
];

function buildCandidates(geometry: FloorPlanGeometry, isSample: boolean): CandidateChange[] {
  if (isSample) return sampleCandidates;
  const doorFixes: CandidateChange[] = geometry.doors
    .filter((door) => door.widthMetres < 0.95)
    .slice(0, 5)
    .map((door) => ({
      id: `widen-${door.id}`,
      label: `Widen ${door.id} (${door.widthMetres.toFixed(2)} → 0.95 m)`,
      effort: 2,
      kind: "widen_door",
      doorId: door.id,
      widthMetres: 0.95,
    }));
  const exitFixes: CandidateChange[] = geometry.exits
    .filter((exit) => !exit.enabled)
    .map((exit) => ({
      id: `exit-${exit.id}`,
      label: `Enable ${exit.name}`,
      effort: 1,
      kind: "enable_exit",
      exitId: exit.id,
    }));
  return [...doorFixes, ...exitFixes];
}

function planDimensions(geometry: FloorPlanGeometry) {
  const pts = geometry.displayFootprint ?? geometry.boundary;
  if (!pts.length) return "—";
  const xs = pts.map(([x]) => x);
  const ys = pts.map(([, y]) => y);
  return `${(Math.max(...xs) - Math.min(...xs)).toFixed(1)} × ${(Math.max(...ys) - Math.min(...ys)).toFixed(1)} m`;
}

type Results = { analysis: AnalyzeResponse; route: RouteResponse | EvacuateResponse };
type QueryState<Key, Data> = { key: Key } & ({ data: Data; error?: never } | { data?: never; error: string });
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Could not load the scenario.";

type Surface = "landing" | "workspace" | "import";
function currentSurface(): Surface {
  if (window.location.hash === "#workspace") return "workspace";
  if (window.location.hash === "#import") return "import";
  return "landing";
}

export default function App() {
  const [basePlan, setBasePlan] = useState(samplePlan);
  const [importedPlan, setImportedPlan] = useState<{ name: string; geometry: FloorPlanGeometry; extraction: Extraction }>();
  const [usingImported, setUsingImported] = useState(false);
  const [beforeApply, setBeforeApply] = useState<FloorPlanGeometry>();
  const [surface, setSurface] = useState(currentSurface);
  const [importVisited, setImportVisited] = useState(() => currentSurface() === "import");
  const overview = surface === "landing";
  const importOpen = surface === "import";
  const BrandHeading = overview ? "div" : "h1";
  const [dark, setDark] = useState(() => {
    try { return localStorage.getItem("lumin-theme") === "dark"; }
    catch { return false; }
  });
  const [mode, setMode] = useState<WorkspaceMode>("accessibility");
  const [admin, setAdmin] = useState(false);
  const [mobility, setMobility] = useState<MobilityProfileId>("manual_wheelchair");
  const [overlay, setOverlay] = useState<Overlay>("accessibility");
  const [originId, setOriginId] = useState(samplePlan.entrance.id);
  const [destinationId, setDestinationId] = useState("R03");
  const [selectedId, setSelectedId] = useState("R03");
  const [effort, setEffort] = useState(5);
  const [objective, setObjective] = useState<OptimizeObjective>("accessibility_first");
  const [enabled, setEnabled] = useState(sampleCandidates.map(({ id }) => id));
  const [run, setRun] = useState(0);
  const [preview, setPreview] = useState(false);
  const [retry, setRetry] = useState(0);

  const items: DirectoryItem[] = useMemo(() => [
    ...basePlan.roomDirectory.map((room) => ({ ...room, kind: "room" as const })),
    ...basePlan.desks.map((desk) => ({ ...desk, kind: "desk" as const })),
  ], [basePlan]);

  const activeCandidates = useMemo(() => buildCandidates(basePlan, !usingImported), [basePlan, usingImported]);

  function activatePlan(next: FloorPlanGeometry, imported: boolean) {
    setBasePlan(next);
    setUsingImported(imported);
    setBeforeApply(undefined);
    setPreview(false);
    setRun(0);
    const firstOrigin = next.entrance.id || next.destinations[0]?.id || "";
    const firstDest = next.destinations[1]?.id ?? next.destinations[0]?.id ?? "";
    setOriginId(firstOrigin);
    setDestinationId(firstDest);
    setSelectedId(firstDest);
    setEnabled(buildCandidates(next, !imported).map(({ id }) => id));
  }

  function handleImportedPlan(plan: { name: string; geometry: FloorPlanGeometry; extraction: Extraction; activate?: boolean } | undefined) {
    if (!plan) return;
    const runnable: FloorPlanGeometry = {
      ...plan.geometry,
      scaleConfirmed: true,
      geometryConfirmed: true,
    };
    setImportedPlan({ name: plan.name, geometry: runnable, extraction: plan.extraction });
    if (plan.activate) {
      activatePlan(runnable, true);
    } else if (usingImported) {
      setBasePlan(runnable);
      setEnabled(buildCandidates(runnable, false).map(({ id }) => id));
    }
  }

  const optimizationQuery = useMemo(() => ({ run, retry, payload: {
    geometry: basePlan, mobilityProfile: mobility, originId, effortBudget: effort, objective,
    candidates: activeCandidates.filter(({ id }) => enabled.includes(id)),
  } }), [run, retry, basePlan, mobility, originId, effort, objective, activeCandidates, enabled]);
  const [optimization, setOptimization] = useState<QueryState<typeof optimizationQuery, OptimizeResponse>>();
  const activeOptimization = optimization?.key === optimizationQuery ? optimization : undefined;
  const proposal = activeOptimization?.data;
  const showingProposal = mode === "optimizer" && preview && !!proposal?.selectedChanges.length;
  const geometry = showingProposal && proposal ? proposal.proposedGeometry : basePlan;
  const highlightedIds = showingProposal ? proposal?.selectedChanges.map((change) => {
    if (change.kind === "widen_door") return change.doorId;
    if (change.kind === "enable_exit") return change.exitId;
    return change.obstacleId;
  }) : undefined;

  const resultsQuery = useMemo(() => ({
    request: { geometry, mobilityProfile: mobility, originId }, destinationId, evacuation: mode === "evacuation", retry,
  }), [geometry, mobility, originId, destinationId, mode, retry]);
  const [results, setResults] = useState<QueryState<typeof resultsQuery, Results>>();
  const activeResults = results?.key === resultsQuery ? results : undefined;
  const { analysis, route } = activeResults?.data ?? {};

  useEffect(() => {
    function updateSurface() {
      const next = currentSurface();
      setSurface(next);
      if (next === "import") setImportVisited(true);
    }
    window.addEventListener("hashchange", updateSurface);
    return () => window.removeEventListener("hashchange", updateSurface);
  }, []);

  useEffect(() => {
    if (surface !== "workspace") return;
    const { request, destinationId, evacuation } = resultsQuery;
    const controller = new AbortController();
    const signal = controller.signal;
    Promise.all([
      analyzePlan(request, signal),
      evacuation ? getEvacuation(request, signal) : getRoute({ ...request, destinationId }, signal),
    ]).then(([analysis, route]) => {
      if (!signal.aborted) setResults({ key: resultsQuery, data: { analysis, route } });
    }).catch((error: unknown) => {
      if (!signal.aborted) setResults({ key: resultsQuery, error: errorMessage(error) });
    });
    return () => controller.abort();
  }, [resultsQuery, surface]);

  useEffect(() => {
    if (surface !== "workspace" || mode !== "optimizer" || !optimizationQuery.run) return;
    const controller = new AbortController();
    const signal = controller.signal;
    optimizePlan(optimizationQuery.payload, signal).then((data) => {
      if (!signal.aborted) setOptimization({ key: optimizationQuery, data });
    }).catch((error: unknown) => {
      if (!signal.aborted) setOptimization({ key: optimizationQuery, error: errorMessage(error) });
    });
    return () => controller.abort();
  }, [mode, optimizationQuery, surface]);

  function changeMode(next: WorkspaceMode) {
    setMode(next);
    setOverlay(next === "evacuation" ? "exit_distance" : "accessibility");
  }

  function openSurface(next: Surface) {
    if (next === "import") setImportVisited(true);
    if (window.location.hash !== `#${next}`) window.location.hash = next;
    setSurface(next);
    window.scrollTo(0, 0);
  }

  function openDemo(next: WorkspaceMode = "accessibility") {
    changeMode(next);
    openSurface("workspace");
  }

  function navigate(id: string) {
    setSelectedId(id);
    setDestinationId(id);
    if (mode === "evacuation") changeMode("accessibility");
  }

  function toggleExit(id: string) {
    setPreview(false);
    setBasePlan((plan) => ({
      ...plan, geometryRevision: plan.geometryRevision + 1,
      exits: plan.exits.map((exit) => exit.id === id ? { ...exit, enabled: !exit.enabled } : exit),
    }));
  }

  function toggleObstacle(id: string) {
    setPreview(false);
    setBasePlan((plan) => {
      const source = samplePlan.obstacles.find((obstacle) => obstacle.id === id);
      const target = plan.obstacles.find((obstacle) => obstacle.id === id && obstacle.movable);
      if (!source || !target) return plan;
      const alternate = id === "O01" ? corridorObstacleBlocking : sampleCandidates.find(
        (fix) => fix.kind === "relocate_obstacle" && fix.obstacleId === id,
      );
      const moved = Array.isArray(alternate) ? alternate : alternate?.kind === "relocate_obstacle" ? alternate.footprint : source.footprint;
      const original = JSON.stringify(target.footprint) === JSON.stringify(source.footprint);
      return {
        ...plan, geometryRevision: plan.geometryRevision + 1,
        obstacles: plan.obstacles.map((obstacle) => obstacle.id === id
          ? { ...obstacle, footprint: original ? moved : source.footprint } : obstacle),
      };
    });
  }

  const selected = items.find(({ id }) => id === selectedId);
  const status = route?.status;
  const routeTitle = mode === "evacuation"
    ? "Nearest enabled exit"
    : items.find(({ id }) => id === destinationId)?.name ?? "Selected destination";
  const routeFeedback = activeResults?.error ?? route?.message ?? "Calculating scenario…";
  const error = activeResults?.error ?? (mode === "optimizer" ? activeOptimization?.error : undefined);
  const obstacleBlocking = JSON.stringify(basePlan.obstacles.find(({ id }) => id === "O01")?.footprint)
    !== JSON.stringify(corridorObstacleParked);

  return (
    <div className="app-shell" data-theme={dark ? "dark" : "light"}>
      <header className={`top-bar${overview ? " landing-header" : ""}`}>
        <BrandHeading className="brand"><button type="button" aria-label="LUMIN overview"
          onClick={() => openSurface("landing")}>
          <span className="brand-mark" aria-hidden="true"><Layers3 size={22} /></span>LUMIN
        </button></BrandHeading>
        {overview ? <nav className="landing-nav" aria-label="Main navigation">
          <a href="#campus-preview">Try the preview</a>
          <a href="#how-it-works">How it works</a>
          <button type="button" onClick={() => openDemo()}>Workspace</button>
        </nav> : <nav className="mode-nav" aria-label="Planning mode">
          {modes.map(({ id, label }) => <button key={id} type="button" aria-pressed={!overview && !importOpen && mode === id}
            onClick={() => openDemo(id)}>{label}</button>)}
          <button type="button" aria-pressed={importOpen} onClick={() => openSurface("import")}>Import plan</button>
        </nav>}
        <div className="top-actions">
          <button className="theme-toggle" type="button" aria-label="Dark mode" aria-pressed={dark}
            title={dark ? "Switch to light mode" : "Switch to dark mode"} onClick={() => {
              const next = !dark;
              setDark(next);
              try { localStorage.setItem("lumin-theme", next ? "dark" : "light"); }
              catch { /* The current session still has the selected theme. */ }
            }}>{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
          {!overview && <span className="api-badge"><i aria-hidden="true" />
            {importOpen ? (useMockExtraction ? "Offline demo" : "Live extraction")
              : usingImported && importedPlan ? `Uploaded: ${importedPlan.name}` : "Campus simulation"}
          </span>}
          {!overview && !importOpen && <label className="admin-switch"><input type="checkbox" role="switch" checked={admin}
            onChange={(event) => setAdmin(event.currentTarget.checked)} /><span className="switch-track" aria-hidden="true" />Admin Mode</label>}
        </div>
        {!overview && <div className="planning-pill"><ShieldAlert size={15} aria-hidden="true" />Planning Aid Only — Not Certified Safety Guidance</div>}
      </header>

      {importVisited && <div hidden={!importOpen}>
        <Suspense fallback={<main className="panel-section" role="status">Opening plan import…</main>}>
          <ImportWorkspace onPlanChange={handleImportedPlan} onOpenWorkspace={(nextMode) => {
            if (importedPlan) activatePlan(importedPlan.geometry, true);
            openDemo(nextMode);
          }} />
        </Suspense>
      </div>}
      {overview && <Suspense fallback={<main className="panel-section" role="status">Opening overview…</main>}>
        <Overview onDemo={openDemo} onImport={() => openSurface("import")} />
      </Suspense>}
      {!overview && !importOpen && <main className="workspace">
        <Sidebar geometry={geometry} items={items} mobility={mobility} onMobility={setMobility} overlay={overlay} onOverlay={setOverlay}
          originId={originId} destinationId={destinationId} selectedId={selectedId} onOrigin={setOriginId} onDestination={navigate}
          onInspect={setSelectedId} statuses={analysis?.destinationStatuses} evacuation={mode === "evacuation"} />

        <section className="map-panel" aria-label="Floor plan workspace">
          <div className="map-header">
            <div>
              <div className="map-context">
                <span className="live-dot" />
                {usingImported && importedPlan ? "Imported floor plan" : "Campus Research Building"}
                {usingImported ? (
                  <button type="button" className="switch-plan-btn" onClick={() => activatePlan(samplePlan, false)}>Switch to Campus demo</button>
                ) : importedPlan ? (
                  <button type="button" className="switch-plan-btn" onClick={() => activatePlan(importedPlan.geometry, true)}>Use {importedPlan.name}</button>
                ) : null}
              </div>
              <h2>{usingImported && importedPlan ? importedPlan.name : "Ground floor"}</h2>
            </div>
            <div className="plan-metadata"><Maximize2 size={14} /> {planDimensions(geometry)} <span>·</span> {showingProposal ? "Proposed layout" : `Revision ${geometry.geometryRevision}`}</div>
          </div>

          <PlanViewport geometry={geometry} profile={MOBILITY_PROFILES[mobility]}
            heatmap={overlay === "none" ? undefined : analysis?.heatmaps[overlay]} route={route?.polyline}
            destinationStatuses={analysis?.destinationStatuses} selectedId={selectedId} selectedName={selected?.name} admin={admin && !showingProposal}
            onInspect={setSelectedId} onToggleExit={toggleExit} onToggleObstacle={toggleObstacle} highlightedIds={highlightedIds} />

          <div className="map-legend" aria-label="Floor plan legend">
            <span><i className="legend-available" />{overlay === "exit_distance" ? "Reachable exit · darker is nearer" : "Reachable"}</span>
            <span><i className="legend-review" />Constrained or unverified</span>
            <span><i className="legend-blocked" />Unreachable</span>
            <span><i className="legend-route" />Active route</span>
            {showingProposal && <span><i className="legend-change" />Proposed change</span>}
          </div>
          <div className="route-summary" aria-live="polite">
            <div className={`route-icon status-${status ?? "unverified"}`}><Route size={19} /></div>
            <div><strong>{routeTitle}</strong><p>{routeFeedback}</p></div>
            {route?.distanceMetres != null && <span className="route-distance">{route.distanceMetres.toFixed(1)} m <ArrowUpRight size={15} /></span>}
          </div>
          {error && <div className="error-bar" role="alert"><span>{error}</span>
            <button type="button" className="outline-button" onClick={() => setRetry((count) => count + 1)}>Retry</button>
          </div>}
        </section>

        <ControlPanel geometry={basePlan} metrics={analysis?.metrics} selected={selected} selectionStatus={analysis?.destinationStatuses[selectedId]}
          admin={admin} obstacleBlocking={obstacleBlocking} onToggleExit={toggleExit} onToggleObstacle={toggleObstacle} onNavigate={navigate}
          optimizer={mode === "optimizer" ? {
            effort, objective, candidates: activeCandidates, enabled, result: proposal,
            busy: !!run && !activeOptimization, preview: showingProposal, canRestore: !!beforeApply,
            onBudget: setEffort, onObjective: setObjective,
            onCandidate: (id) => setEnabled((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]),
            onRun: () => setRun((value) => value + 1), onPreview: () => setPreview((value) => !value),
            onApply: () => {
              if (!proposal) return;
              setBeforeApply((original) => original ?? basePlan);
              setBasePlan({ ...proposal.proposedGeometry, geometryRevision: basePlan.geometryRevision + 1 });
              setPreview(false);
              setRun(0);
            },
            onDiscard: () => { setPreview(false); setRun(0); },
            onRestore: () => {
              if (!beforeApply) return;
              setBasePlan({ ...beforeApply, geometryRevision: basePlan.geometryRevision + 1 });
              setBeforeApply(undefined);
              setPreview(false);
              setRun(0);
            },
          } : undefined} />
      </main>}
    </div>
  );
}
