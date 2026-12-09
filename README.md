# LUMIN

**Interactive 2D/3D floor plan review, accessibility routing, and evacuation planning workspace.**

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=flat-square&logo=vite&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.12%20%7C%203.13-3776AB?style=flat-square&logo=python&logoColor=white)
![OpenCV](https://img.shields.io/badge/OpenCV-5C3EE8?style=flat-square&logo=opencv&logoColor=white)
![WebGL](https://img.shields.io/badge/3D-WebGL-990000?style=flat-square&logo=webgl&logoColor=white)

> [!IMPORTANT]
> **Planning Aid Only — Not Certified Safety Guidance.**
> LUMIN is a design review and accessibility simulation prototype. Always verify clearances, egress paths, and life-safety compliance with certified architects and local building codes.

---

## Key Features

* **Synchronized 2D & 3D Workspace:** Inspect plans in 2D or orbit a live 3D cutaway with synchronized room selection, calibrated measurements, and automatic 2D fallback if WebGL is unavailable.
* **Clearance-Aware Mobility Routing:** Compare walking and manual wheelchair paths across a 0.2 m routing grid to surface doorway and corridor bottlenecks.
* **Evacuation & Exit Failure Simulation:** Toggle exits offline in Admin Mode to test rerouting behavior and identify unreachable zones.
* **Redesign Optimizer:** Allocate an effort budget to generate and preview targeted layout modifications (such as doorway widening) that maximize accessibility coverage.
* **Floor Plan Import & OpenCV Extraction:** Upload PNG, JPEG, or WebP floor plans for automated wall detection, reference-wall scale calibration, and manual coordinate verification.
* **Zero-Install Portable Build:** Ships as a single self-contained HTML file (`LUMIN-explorer.html`) with five embedded plans and the full 3D viewer.

---

## Try It Immediately (Standalone Demo)

No setup or backend required:

1. Download and open **`LUMIN-explorer.html`** from the release in **Edge** or **Chrome**.
2. The viewer launches on the traced **IIIT Delhi Lecture Hall Complex** reference plan, with four additional synthetic demo plans embedded.
3. Pick a room from the directory, rotate the 3D cutaway, or toggle **2D** to compare against the source drawing.

*Edits in the standalone viewer persist for the current view and reset when a plan is reopened. To upload and extract custom floor plan images, use the local app below.*

To rebuild the standalone bundle after frontend or extractor changes:

```powershell
node scripts/portable.mjs
```

---

## 2-Minute Demo Walkthrough

Follow this sequence on the fictional **16 × 12 m campus demo** to see the full workflow:

1. **Accessibility Bottleneck (Mobility):** Start on the **Manual Wheelchair** profile and select **Lab 204** to highlight the **0.70 m** doorway bottleneck. Switch to **Walking** to watch the route appear, then switch back to **Manual Wheelchair**.
2. **Exit Failure Stress-Test (Evacuation):** Switch to **Evacuation** and enable **Admin Mode**. Disable **E01** to observe automatic rerouting to **E02**, then disable **E02** to trigger the explicit unreachable failure state. Restore both exits.
3. **Budgeted Fix Preview (Redesign Optimizer):** Open **Redesign Optimizer**, set the effort budget to **5**, and run the accessibility-first analysis. Coverage jumps from **60% → 90%** with two widened doors highlighted in preview. Apply the proposal, then restore the original layout.

---

## Run Locally

### Prerequisites
* **Node.js 22+**
* **Python 3.12 or 3.13**
* **Windows PowerShell** (commands below)

### 1. Clone and install dependencies (one-time)

```powershell
git clone [https://github.com/BhavishyaGarg14/LUMIN_PROJECT.git](https://github.com/BhavishyaGarg14/LUMIN_PROJECT.git)
cd LUMIN_PROJECT

npm.cmd install
python -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements-test.txt
```

### 2. Start the frontend and OpenCV service

```powershell
npm.cmd run dev
```

The launcher waits for the Python extraction service to report its OpenCV version, then starts Vite. LUMIN opens on the landing page—try the walking/wheelchair preview and click **Open the campus demo** (or append `#workspace` to the local URL to jump straight into the workspace).

<details>
<summary><strong>Advanced run modes (separate terminals, mock extraction, production build)</strong></summary>

* **Separate terminals:**
  Run `npm.cmd run dev:frontend` in one terminal, and start the FastAPI/Uvicorn app (`app.main:app`) on port `8000` from the `backend` directory in a second terminal.
* **Mock extraction mode (no OpenCV backend):**
  ```powershell
  $env:VITE_LUMIN_MOCK_EXTRACTION = '1'
  npm.cmd run dev:frontend
  ```
* **TypeScript check & production build:**
  ```powershell
  npm run build
  ```

> **Routing & Deployment Note:** The browser sends `/extract` to Vite (proxied to Python) and calls four same-origin `/api` routes served by Vite dev/preview. A static deployment requires a server to host `/api` routes and proxy `/extract`.

</details>

---

## Importing & Reviewing Floor Plans

Open **Import plan** and select a **PNG, JPEG, or WebP** file—or pick one of the built-in presets (four synthetic layouts plus the [IIIT Delhi LHC 2nd-floor reference drawing](https://www.iiitd.ac.in/sites/default/files/docs/tenders/2025/HVAC%20WORKS%20FOR%202ND%20AND%203RD%20FLOOR%20OF%20LHC%20FOR%20PLACEMENT%20INTERVIEW%20ROOMS.pdf#page=54)).

* **Wall Detection:** The IIIT Delhi reference loads a traced cutaway with named rooms, door openings, and curved walls (matching PNG and recompressed WebP copies are automatically recognized). Arbitrary uploads run through OpenCV wall detection and assign editable numbered labels to enclosed spaces.
* **Calibration & Verification:** Select a reference wall and enter its real-world length to calibrate scale in metres. Click any detected feature to adjust pixel coordinates and mark it verified. All imported images and edits stay in browser memory for the current session.
* **Theme:** Toggle light/dark mode via the header sun/moon button (saved in browser storage). Both themes keep a light drawing canvas for blueprint readability.

### Simulation Model & Backend Docs
* **Grid & Checkpoints:** Uses a clearance-aware **0.2 m** routing grid across 10 checkpoints (6 room destinations, 3 desk approaches, and 1 corridor junction). The room KPI counts the 6 rooms; effort units represent relative mock costs.
* **API Contract:** See [`BACKEND_INTEGRATION.md`](BACKEND_INTEGRATION.md) for the OpenCV extraction schema, simulation payloads, and integration steps.

---

## Workspace Controls

| View | Interaction | Action |
| :--- | :--- | :--- |
| **2D Plan** | Drag / Scroll wheel | Pan and zoom the drawing |
| **2D Plan** | Double-click room | Focus camera on that campus room |
| **2D Plan** | Ruler tool (`Click` × 2 or `Tab` + `Enter` on labels) | Measure distance (in metres when calibrated) |
| **3D Cutaway** | Left-drag / Right-drag | Orbit camera / Pan scene |
| **3D Cutaway** | Camera & Wall controls | Switch perspective vs. top-down view or adjust wall height |
| **Both** | Click room label | Synchronized selection across 2D and 3D views |

---

## Running Checks & Tests

```powershell
node --test tests/import.test.mjs tests/liveExtractor.test.mjs
node tests/browser.mjs
npm run build
```

* `tests/browser.mjs` requires **Node.js 22+** and an installed **Chromium** browser; it spins up its own localhost Vite server with a fresh profile and a generated floor plan.
* Start the Python backend before running browser checks in live mode.
* Optional environment variables:
  * `LUMIN_CHROME` — Custom path to your Chromium executable.
  * `LUMIN_SCREENSHOTS` — Output directory for saving test screenshots.
