import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ArrowDown, ArrowRight, Box, DoorOpen, Layers3, Route, ScanLine } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getRoute } from "../api/client";
import { samplePlan } from "../data/samplePlan";
import type { RouteResponse } from "../types/spatial";
import CampusCutaway from "./CampusCutaway";
import type { WorkspaceMode } from "./ControlPanel";

gsap.registerPlugin(useGSAP);

const profiles = [
  { id: "walking", label: "Walking" },
  { id: "manual_wheelchair", label: "Manual wheelchair" },
] as const;

export default function Overview({ onDemo, onImport }: { onDemo: (mode?: WorkspaceMode) => void; onImport: () => void }) {
  const rootRef = useRef<HTMLElement>(null);
  const [profile, setProfile] = useState<(typeof profiles)[number]["id"]>("walking");
  const [result, setResult] = useState<{ profile: typeof profile; route?: RouteResponse }>();
  const route = result?.profile === profile ? result.route : undefined;
  const blocked = route?.status === "unreachable";
  const feedback = result?.profile !== profile ? "Checking the route…"
    : blocked ? "The 0.70 m doorway blocks this wheelchair profile."
    : route?.distanceMetres != null ? `${route.distanceMetres.toFixed(1)} m from the west entrance to Lab 204.`
    : route?.message ?? "Route unavailable. Try switching profiles.";

  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      gsap.from(".overview-hero-stagger", {
        y: 16,
        opacity: 0,
        duration: 0.55,
        stagger: 0.06,
        ease: "power3.out",
        clearProps: "transform,opacity",
      });
      gsap.from(".cutaway-panel", {
        y: 14,
        opacity: 0,
        duration: 0.6,
        delay: 0.12,
        ease: "power3.out",
        clearProps: "transform,opacity",
      });
    });
    return () => mm.revert();
  }, { scope: rootRef });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getRoute({ geometry: samplePlan, mobilityProfile: profile, originId: samplePlan.entrance.id, destinationId: "R03" }, signal)
      .then((route) => { if (!signal.aborted) setResult({ profile, route }); })
      .catch(() => { if (!signal.aborted) setResult({ profile }); });
    return () => controller.abort();
  }, [profile]);

  return <main className="overview" id="landing" ref={rootRef}>
    <section className="overview-hero" aria-labelledby="landing-title">
      <div className="overview-intro">
        <h1 id="landing-title" className="overview-hero-stagger">Plan spaces more people can use.</h1>
        <p className="overview-hero-stagger">See who can reach a room, find another way out, and compare layout changes on the same floor plan.</p>
        <div className="overview-actions overview-hero-stagger">
          <button className="overview-primary" type="button" onClick={() => onDemo()}>Open workspace <ArrowRight size={19} aria-hidden="true" /></button>
          <a className="overview-link" href="#how-it-works">Explore the tools <ArrowDown size={16} aria-hidden="true" /></a>
        </div>
      </div>
      <div className="cutaway-panel" id="campus-preview">
        <div className="cutaway-head">
          <div><Layers3 size={17} aria-hidden="true" /><strong>Campus research building</strong></div>
          <span>Sample floor</span>
        </div>
        <CampusCutaway key={profile} route={route?.polyline ?? []} blocked={blocked} />
        <div className="cutaway-controls">
          <div role="group" aria-label="Preview mobility profile">
            {profiles.map(({ id, label }) => <button key={id} type="button" aria-pressed={id === profile}
              onClick={() => setProfile(id)}>{label}</button>)}
          </div>
          <p role="status" data-blocked={blocked || undefined}><span aria-hidden="true" />{feedback}</p>
        </div>
      </div>
    </section>

    <section className="overview-tools" id="how-it-works" aria-labelledby="tools-title">
      <h2 id="tools-title">Run a scenario before moving a wall.</h2>
      <div className="overview-tool-list">
        <div className="overview-tool"><Route aria-hidden="true" /><h3>Check access</h3>
          <p>Compare walking and wheelchair routes and find where a doorway or an obstacle blocks the path.</p>
          <button className="overview-link" type="button" onClick={() => onDemo("accessibility")}>Open accessibility <ArrowRight size={17} aria-hidden="true" /></button>
        </div>
        <div className="overview-tool"><DoorOpen aria-hidden="true" /><h3>Test another exit</h3>
          <p>Close an exit in the campus demo and see how the available routes change.</p>
          <button className="overview-link" type="button" onClick={() => onDemo("evacuation")}>Open evacuation <ArrowRight size={17} aria-hidden="true" /></button>
        </div>
        <div className="overview-tool"><Box aria-hidden="true" /><h3>Compare a redesign</h3>
          <p>Preview a proposed change in 2D or 3D and compare how many rooms people can reach.</p>
          <button className="overview-link" type="button" onClick={() => onDemo("optimizer")}>Open the optimizer <ArrowRight size={17} aria-hidden="true" /></button>
        </div>
      </div>
    </section>

    <section className="overview-import" aria-labelledby="import-heading">
      <div className="overview-trace">
        <svg viewBox="0 0 440 300" role="img" aria-label="Measured plan detail with a doorway, two rooms, and a corridor">
          <path className="trace-grid" d="M20 76h400M20 116h400M20 156h400M20 196h400M20 236h400M60 30v240M100 30v240M140 30v240M180 30v240M220 30v240M260 30v240M300 30v240M340 30v240M380 30v240" />
          <path d="M90 77h260v134H90z" fill="#d9e8ec" />
          <path d="M90 77h260v134H90V77m130 0v50m0 34v50m0-84a34 34 0 0 1 34 34h-34"
            fill="none" stroke="#063b52" strokeWidth="3" />
          <path d="M90 208v38m260-38v38M90 238h260m-260 0 7-4m-7 4 7 4m253-4-7-4m7 4-7 4"
            fill="none" stroke="#007b7f" strokeWidth="1.4" />
          <rect x="187" y="227" width="66" height="22" fill="#edf3f5" />
          <text x="220" y="242" textAnchor="middle" fill="#063b52" fontSize="14" fontWeight="600">Set scale</text>
          <circle cx="90" cy="238" r="5" fill="#edf3f5" stroke="#007b7f" strokeWidth="2" />
          <circle cx="350" cy="238" r="5" fill="#edf3f5" stroke="#007b7f" strokeWidth="2" />
        </svg>
      </div>
      <div>
        <h2 id="import-heading">Start with your own floor plan.</h2>
        <p>Upload an image, set its scale from a known wall length, then review and correct the geometry. The import demo uses sample geometry.</p>
        <button className="overview-primary" type="button" onClick={onImport}><ScanLine size={18} aria-hidden="true" />Import a floor plan</button>
      </div>
    </section>

    <footer className="overview-footer">
      <strong>LUMIN</strong>
      <p>Planning aid. Scenario results are simulated and do not certify accessibility or safety.</p>
    </footer>
  </main>;
}
