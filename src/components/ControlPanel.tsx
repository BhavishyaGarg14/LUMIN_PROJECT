import { ArrowRight, ArrowUpRight, Crosshair, DoorOpen, MapPin, Search, SlidersHorizontal } from "lucide-react";
import { useId, useState } from "react";
import type { ReactNode } from "react";
import { MOBILITY_PROFILES } from "../types/spatial";
import type {
  CandidateChange, Desk, FloorPlanGeometry, HeatmapKind, MobilityProfileId, OptimizeObjective,
  OptimizeResponse, Room, SpatialMetrics, SpatialStatus,
} from "../types/spatial";

export type WorkspaceMode = "accessibility" | "evacuation" | "optimizer";
export type Overlay = "none" | HeatmapKind;
export type DirectoryItem = (Room & { kind: "room" }) | (Desk & { kind: "desk" });

export const statusLabels: Record<SpatialStatus, string> = {
  reachable: "Reachable", unreachable: "Blocked", unverified: "Needs review", invalid_input: "Invalid input",
};

export function Status({ status }: { status?: SpatialStatus }) {
  if (!status) return <span className="target-status">—</span>;
  return <span className={`target-status status-${status}`}>{statusLabels[status]}</span>;
}

interface SidebarProps {
  geometry: FloorPlanGeometry;
  items: DirectoryItem[];
  mobility: MobilityProfileId;
  onMobility: (value: MobilityProfileId) => void;
  overlay: Overlay;
  onOverlay: (value: Overlay) => void;
  originId: string;
  destinationId: string;
  selectedId: string;
  onOrigin: (id: string) => void;
  onDestination: (id: string) => void;
  onInspect: (id: string) => void;
  statuses?: Record<string, SpatialStatus>;
  evacuation: boolean;
}

export function Sidebar({
  geometry, items, mobility, onMobility, overlay, onOverlay, originId, destinationId, selectedId, onOrigin,
  onDestination, onInspect, statuses, evacuation,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const id = useId();
  const matches = items.filter((item) => `${item.name} ${item.id} ${item.kind === "desk" ? item.assignee : ""}`
    .toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <aside className="sidebar panel" aria-label="Scenario and directory">
      <div className="panel-section">
        <h2 className="panel-title"><SlidersHorizontal size={16} /> Scenario</h2>
        <fieldset className="profile-group">
          <legend>Mobility profile</legend>
          {Object.values(MOBILITY_PROFILES).map((profile) => (
            <label className="profile-option" key={profile.id}>
              <input type="radio" name={`${id}-profile`} value={profile.id}
                checked={mobility === profile.id} onChange={() => onMobility(profile.id)} />
              <span>{profile.label}</span><span className="profile-size">{profile.diameterMetres.toFixed(2)} m</span>
            </label>
          ))}
        </fieldset>
        <label className="field-label">Heatmap
          <select value={overlay} onChange={(event) => onOverlay(event.currentTarget.value as Overlay)}>
            <option value="none">None</option><option value="accessibility">Accessibility</option>
            <option value="exit_distance">Exit distance</option>
          </select>
        </label>
        <label className="field-label">Origin
          <select value={originId} onChange={(event) => onOrigin(event.currentTarget.value)}>
            <option value={geometry.entrance.id}>{geometry.entrance.name}</option>
            {items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        {evacuation ? <div className="field-label">Destination <span className="read-only-field">Nearest enabled exit</span></div> :
          <label className="field-label">Destination
            <select value={destinationId} onChange={(event) => onDestination(event.currentTarget.value)}>
              {items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>}
      </div>
      <div className="panel-section directory">
        <h2 className="panel-title"><MapPin size={16} /> Room &amp; Desk Directory</h2>
        <label className="search-shell">
          <Search size={15} aria-hidden="true" />
          <input type="search" placeholder="Search rooms or desks" aria-label="Search rooms or desks" value={query}
            onChange={(event) => setQuery(event.currentTarget.value)} />
        </label>
        <ul className="directory-list">
          {matches.map((item) => (
            <li key={item.id}>
              <button type="button" className="directory-row" aria-pressed={item.id === selectedId} onClick={() => onInspect(item.id)}>
                <span><strong>{item.name}</strong>{item.kind === "desk" && <small>{item.assignee}</small>}</span>
                <Status status={statuses?.[item.id]} />
              </button>
            </li>
          ))}
        </ul>
        {!matches.length && <p className="muted-text">No matching rooms or desks.</p>}
      </div>
    </aside>
  );
}

interface ControlPanelProps {
  geometry: FloorPlanGeometry;
  metrics?: SpatialMetrics;
  selected?: DirectoryItem;
  selectionStatus?: SpatialStatus;
  admin: boolean;
  obstacleBlocking: boolean;
  onToggleExit: (id: string) => void;
  onToggleObstacle: (id: string) => void;
  onNavigate: (id: string) => void;
  optimizer?: {
    effort: number;
    objective: OptimizeObjective;
    candidates: CandidateChange[];
    enabled: string[];
    result?: OptimizeResponse;
    busy: boolean;
    preview: boolean;
    canRestore: boolean;
    onBudget: (value: number) => void;
    onObjective: (value: OptimizeObjective) => void;
    onCandidate: (id: string) => void;
    onRun: () => void;
    onPreview: () => void;
    onApply: () => void;
    onDiscard: () => void;
    onRestore: () => void;
  };
}

function KPI({ label, value, unit, caption }: { label: string; value: ReactNode; unit?: string; caption: string }) {
  return <div className="kpi"><dt>{label}</dt><dd>{value}{unit && <span>{unit}</span>}</dd><dd className="kpi-caption">{caption}</dd></div>;
}

const formattedDistance = (value?: number | null) => value == null ? "—" : `${value.toFixed(1)} m`;

export default function ControlPanel({
  geometry, metrics, selected, selectionStatus, admin, obstacleBlocking, onToggleExit, onToggleObstacle, onNavigate, optimizer,
}: ControlPanelProps) {
  const nearest = geometry.exits.find((exit) => exit.id === metrics?.nearestExitId);
  const result = optimizer?.result;
  return (
    <aside className="panel right-panel" aria-label="Analysis and planning controls">
      <section className="panel-section">
        <h2 className="panel-title"><Crosshair size={16} /> Scenario results</h2>
        <dl className="kpi-grid">
          <KPI label="Reachable rooms" value={metrics?.reachableRoomsPercent ?? "—"} unit={metrics?.reachableRoomsPercent == null ? undefined : "%"}
            caption={metrics?.reachableRoomCount == null ? "Rooms assessed" : `${metrics.reachableRoomCount} of ${metrics.roomCount} rooms`} />
          <KPI label="Nearest exit" value={nearest?.id ?? "—"}
            caption={nearest ? `${nearest.name} · ${formattedDistance(metrics?.nearestExitDistanceMetres)}` : metrics?.reachableRoomCount != null ? "No enabled exit reachable" : "Distance from origin"} />
          <KPI label="Unreachable count" value={metrics?.unreachableCount ?? "—"} caption="Rooms blocked from this origin" />
        </dl>
      </section>
      {admin && <section className="panel-section">
        <h2 className="panel-title"><DoorOpen size={16} /> Admin controls</h2>
        <div className="admin-controls">
          {geometry.exits.map((exit) => <button type="button" key={exit.id} className="outline-button" onClick={() => onToggleExit(exit.id)}>
            {exit.enabled ? "Disable" : "Enable"} {exit.id}<span>{exit.enabled ? "Enabled" : "Disabled"}</span>
          </button>)}
          {geometry.obstacles.some(({ id }) => id === "O01") && <button type="button" className="outline-button" onClick={() => onToggleObstacle("O01")}>
            {obstacleBlocking ? "Clear corridor blockage" : "Drop corridor blockage"}
          </button>}
        </div>
      </section>}
      {optimizer && <section className="panel-section optimizer">
        <h2 className="panel-title"><SlidersHorizontal size={16} /> Redesign controls</h2>
        <label className="field-label">
          <span className="range-label">Effort budget <output>{optimizer.effort} units</output></span>
          <input type="range" min="0" max="10" value={optimizer.effort}
            onChange={(event) => optimizer.onBudget(event.currentTarget.valueAsNumber)} />
        </label>
        <label className="field-label">Objective
          <select value={optimizer.objective} onChange={(event) => optimizer.onObjective(event.currentTarget.value as OptimizeObjective)}>
            <option value="accessibility_first">Accessibility-first</option>
            <option value="evacuation_first">Evacuation-first</option>
          </select>
        </label>
        <fieldset className="candidate-controls">
          <legend>Candidate fixes</legend>
          {optimizer.candidates.map((candidate) => (
            <label key={candidate.id} className="candidate-option">
              <input type="checkbox" checked={optimizer.enabled.includes(candidate.id)} onChange={() => optimizer.onCandidate(candidate.id)} />
              <span>{candidate.label}</span><small>{candidate.effort} u</small>
            </label>
          ))}
        </fieldset>
        <button type="button" className="primary-button" onClick={optimizer.onRun} disabled={optimizer.busy}>
          {optimizer.busy ? "Evaluating…" : "Run Optimizer"}<ArrowRight size={16} />
        </button>
        {optimizer.canRestore && <button type="button" className="outline-button" onClick={optimizer.onRestore}>Restore original layout</button>}
        {result && <div className="compare-card" aria-live="polite">
          <h3>Before vs. After</h3>
          <table><thead><tr><th scope="col">Metric</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
            <tbody>
              <tr><th scope="row">Reachability</th><td>{result.before.reachabilityPercent == null ? "—" : `${result.before.reachabilityPercent}%`}</td>
                <td>{result.after.reachabilityPercent == null ? "—" : `${result.after.reachabilityPercent}%`}</td></tr>
              <tr><th scope="row">Rooms reached</th><td>{result.before.reachableRoomCount ?? "—"}</td><td>{result.after.reachableRoomCount ?? "—"}</td></tr>
              <tr><th scope="row">Nearest exit</th><td>{formattedDistance(result.before.nearestExitDistanceMetres)}</td><td>{formattedDistance(result.after.nearestExitDistanceMetres)}</td></tr>
            </tbody>
          </table>
          <p className="muted-text">{geometry.desks.length ? "Reachability covers rooms, desk approaches and corridor checkpoints." : "Reachability covers all detected rooms and checkpoints."}</p>
          {result.selectedChanges.length ? <>
            <p className="effort-used">{result.effortUsed} effort units used</p>
            <ul className="fix-results">{result.selectedChanges.map((change) => <li key={change.id}>{change.label}</li>)}</ul>
            <button className="outline-button" type="button" onClick={optimizer.onPreview} aria-pressed={optimizer.preview}>
              {optimizer.preview ? "Show base plan" : "Preview proposed layout"}
            </button>
            <button className="primary-button" type="button" onClick={optimizer.onApply}>Apply proposal</button>
            <button className="outline-button" type="button" onClick={optimizer.onDiscard}>Discard proposal</button>
          </> : <p className="muted-text">{result.message}</p>}
        </div>}
      </section>}
      {selected && <section className="panel-section details" aria-label="Selected location details">
        <div className="details-meta"><span>{selected.kind === "room" ? "Room" : "Desk"} · {selected.id}</span><Status status={selectionStatus} /></div>
        <h2>{selected.name}</h2>
        <p>{selected.kind === "room" ? selected.description : `${selected.assignee}, PhD student · ${geometry.roomDirectory.find((room) => room.id === selected.roomId)?.name ?? "Room directory"}`}</p>
        <button type="button" className="outline-button" onClick={() => onNavigate(selected.id)}>
          {selected.kind === "desk" ? "Navigate to Approach Point" : "Navigate here"}<ArrowUpRight size={15} />
        </button>
      </section>}
    </aside>
  );
}
