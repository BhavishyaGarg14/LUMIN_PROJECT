# LUMIN

LUMIN is a floor plan review and accessibility planning workspace. The fictional 16 × 12 m campus demo compares mobility routes, exit availability and layout changes. **Planning Aid Only — Not Certified Safety Guidance.**

## Run locally

From the repository root, install the frontend and Python dependencies once. Use Python 3.12 or 3.13 for a fresh setup.

```powershell
npm.cmd install
python -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements-test.txt
```

Start the frontend and OpenCV service together:

```powershell
npm.cmd run dev
```

The launcher waits for the extraction service to report its OpenCV version. The browser sends `/extract` to Vite, which proxies to Python. The campus simulator calls four same-origin `/api` routes served by the Vite server. Vite preview also exposes those routes. A static deployment needs a server to host the routes and proxy extraction.

For separate terminals, run `npm.cmd run dev:frontend` and start `app.main:app` through Uvicorn from `backend` on port 8000. To use fixture extraction on purpose, set `$env:VITE_LUMIN_MOCK_EXTRACTION = '1'` before running `dev:frontend` or building the frontend.

Use `npm run build` for the TypeScript check and production bundle.

LUMIN opens on the landing page. Try the walking and wheelchair preview there, then select **Open workspace** to enter the workspace. You can also open the workspace directly by adding `#workspace` to the local URL.

## Import and review a plan

Open **Import plan** and choose a PNG, JPEG or WebP file. The extraction service overlays wall candidates and enclosed-room candidates on the image for review. The demo picker includes four synthetic layouts and the [IIIT Delhi Lecture Hall Complex second-floor reference drawing](https://www.iiitd.ac.in/sites/default/files/docs/tenders/2025/HVAC%20WORKS%20FOR%202ND%20AND%203RD%20FLOOR%20OF%20LHC%20FOR%20PLACEMENT%20INTERVIEW%20ROOMS.pdf#page=54). The IIIT Delhi crop includes a traced cutaway with named rooms, visible door openings and curved walls. The server recognizes matching PNG and recompressed WebP copies. Other images use OpenCV wall and enclosed-room detection; rooms without supported semantic evidence are labeled **Unclassified Room**. You can rename labels, add door openings by entering endpoints on a host wall, correct geometry, calibrate scale and verify features. Plans, source images and edits are stored locally in this browser under unique IDs; they are not uploaded or synchronized. No trained semantic model or model weights are bundled, so arbitrary room types, doors, windows, exits and obstacles are not automatically recognized. Imported-plan accessibility routing and heatmaps are not enabled because OpenCV does not establish a confirmed floor boundary or entrance/exit topology. In 3D, select a room label to inspect it. Select **LUMIN** in the header to open the product overview.

Three more picker entries use bundled hand-traces: [R&D room B-219](https://www.iiitd.ac.in/sites/default/files/docs/tenders/NIQ%20for%20modular%20furniture%20at%202nd%20floor%20of%20R%20%26D%20Block.pdf#page=8), the [LHC third-floor details](https://iiitd.ac.in/sites/default/files/docs/tenders/2025/HVAC%20WORKS%20FOR%202ND%20AND%203RD%20FLOOR%20OF%20LHC%20FOR%20PLACEMENT%20INTERVIEW%20ROOMS.pdf#page=54), and the [LHC second-floor interior detail](https://iiitd.ac.in/sites/default/files/docs/tenders/2025/Tender%20for%20Interior%20works%202nd%20and%203rd%20floor%20of%20LHC.pdf#page=33). Choose them from **Try a demo plan** to see traced walls and openings, the original labeled drawing in 2D, and selectable room names in 3D. These entries load without the extraction service and cover the areas shown in the tender drawings.

Use the moon or sun button in the header to switch between light and dark modes. The preference is saved in this browser. Both modes keep a light drawing surface for the plan.

The [backend integration guide](BACKEND_INTEGRATION.md) covers the proposed OpenCV response, simulation inputs and integration steps.

The fixture uses a clearance-aware 0.2 m routing grid. The optimizer compares reachable checkpoints across six room destinations, three desk approaches, and one corridor junction. The room KPI counts only the six rooms. Effort units are relative mock costs.

## 2D and 3D views

In **2D**, drag to pan, zoom with the wheel or controls, and double-click a campus room to focus. To measure, choose the ruler and pick two points on the drawing or use Tab and Enter on two map labels. Calibrated plans report metres. In **3D**, drag to orbit, right-drag to pan, switch between perspective and top-down cameras, or change the wall height. Selection stays synchronized across both views. The 3D scene loads on demand and falls back to the 2D drawing if WebGL is unavailable.

## Run checks

```powershell
node --test tests/import.test.mjs tests/liveExtractor.test.mjs tests/demoTrace.test.mjs
node tests/browser.mjs
npm run build
```

The browser runner uses Node.js 22+ and installed Chromium and starts its own localhost Vite server. Set `LUMIN_CHROME` if Chromium is installed in a custom location and `LUMIN_SCREENSHOTS` to save screenshots. It uses a fresh browser profile and a generated floor plan. Start the backend before running the browser checks in live mode.

## Frontend schedule for a 12-hour hackathon

| Time | Frontend deliverable | Done when |
| --- | --- | --- |
| 0–1 h | Agree on the API contract, fixture, and verified demo sequence with the backend owner | Both sides use the same payload examples, revision handling, and empty states |
| 1–3 h | Build the map, room directory, and first route | Lab 204 updates when switching from wheelchair to walking |
| 3–5 h | Finish admin and evacuation interactions | Disabling E01 reroutes to E02. Disabling E02 shows an explicit unreachable state |
| 5–7 h | Wire the effort budget, candidate fixes, and layout preview | A five-unit accessibility run moves from 60% to 90%, with two widened doors visible in preview |
| 7–9 h | Refine hierarchy, map annotation, and feedback | The map remains dominant and the full flow is readable at presentation size and on a narrow viewport |
| 9–10 h | Integrate or stabilize the demo path | Verify all four live requests if the backend is available. Keep the mock build ready for the demo |
| 10–12 h | Rehearse, fix usability issues, and freeze | Check keyboard focus, empty and unverified states, console errors, and the demo from a cold start |

## Judge demo

1. Start on the manual wheelchair profile. Select **Lab 204**, point out the **0.70 m** opening, then switch to walking to show the route appear. Return to manual wheelchair.
2. Switch to **Evacuation** and enable Admin Mode. Disable **E01** to reroute to **E02**. Disable **E02** to show the failure state. Restore both exits.
3. Switch to **Redesign Optimizer**, set the budget to **5**, and run the accessibility-first analysis. Show **60% → 90%** and preview the widened doors. Apply the proposal, then restore the original layout.

## ECC skill sequence

- **contract-first** for coordinating request and response shapes with the backend owner.
- **design-system** for map colors, typography, hierarchy, and a visual consistency pass.
- **accessibility** for keyboard interaction, readable status patterns, focus, and reduced motion.
- **browser-qa** for the demo path, console errors, and desktop and mobile checks.
