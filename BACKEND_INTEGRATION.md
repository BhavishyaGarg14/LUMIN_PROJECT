# LUMIN V1 frontend handoff for OpenCV integration

The immediate integration task is to replace LUMIN’s mock extraction provider with a Python service that accepts one floor-plan image and returns the geometry described in [Extraction v1 JSON Schema](contracts/extraction-v1.schema.json). The frontend already validates, reviews, calibrates and renders that geometry. The campus accessibility scenarios are independent of this image-extraction integration.

## Frontend updates

| Area | What is implemented |
| --- | --- |
| Landing page | The default page shows an interactive isometric drawing of the sample campus. Visitors can compare walking and wheelchair routes or open accessibility, evacuation, the redesign optimizer, or the image import screen. |
| Workspace and appearance | `/#workspace` opens the campus demo and `/#import` opens image review. Light and dark modes share a browser-saved preference. |
| Upload and processing | PNG, JPEG and WebP selection, file-size and decoded-dimension checks, processing feedback, an error state, and an empty-result state. A new upload cancels the previous request. A failed replacement leaves the last successful preview available. |
| Geometry review | Source image overlay, feature selection, editable pixel coordinates, manual wall creation, feature removal, and independent reviewer verification. Removing a wall removes its attached doors. |
| Calibration and 2D | Enter the known length of a reference wall to calibrate scale. The workspace supports pan and zoom, fit and reset, a scale bar when calibrated, keyboard and pointer measurement, and full screen. |
| 3D | The same geometry powers the cutaway, with perspective and top-down views, orbit and zoom, wall-height controls, and a 2D fallback if 3D becomes unavailable. Feature selection carries across the views. |
| Campus scenarios | Walking and wheelchair profiles, reachability and exit heatmaps, route overlays, exit rerouting, and an explicit no-route state. Layout proposals can be previewed, applied, discarded and restored. These scenarios use the fictional campus data today. |

## Where to connect the service

| Frontend file | Role |
| --- | --- |
| [src/api/extractPlan.ts](src/api/extractPlan.ts) | Owns preflight and invokes the extraction provider. The optional fourth argument to `extractPlan(file, objectUrl, signal, extractor)` allows the live implementation to replace the default `mockExtractor`. |
| [src/spatial/extraction.ts](src/spatial/extraction.ts) | Validates provider JSON, handles correction rules and maps pixel geometry into the shared floor-plan model. |
| [src/components/ImportWorkspace.tsx](src/components/ImportWorkspace.tsx) | Upload, progress, preview, calibration, correction and verification. The current call supplies the first three arguments, so it uses the mock provider. |
| [src/components/PlanViewport.tsx](src/components/PlanViewport.tsx) | Chooses the 2D drawing or the 3D view while using the same normalized plan. |
| [src/api/client.ts](src/api/client.ts) | Campus analysis, routes, evacuation and optimization. Its `USE_MOCK` flag controls the campus scenario requests independently of image extraction. |

The provider receives the original browser `File`, the browser-decoded `{ width, height }`, and an `AbortSignal`. It returns a promise for untrusted JSON. Keep the existing preflight and validation in the call path. An object URL is used in the browser for decoding and preview. The HTTP request should upload the underlying file bytes.

Agree on the service base URL, endpoint, request field names, response timing, authentication if needed, and browser origin before wiring the real provider. A simple first integration could use a multipart POST with one image and return the extraction JSON when processing finishes. If the service uses asynchronous jobs, the extractor can wait for completion and return the final payload to the existing UI. Forward the abort signal to the upload and any polling. Confirm CORS for the actual Vite origin if the service runs on a different origin. Keep the mock provider available for the offline demo.

## Image and coordinate contract

- Accept one PNG, JPEG or WebP. The browser allows up to **15 MiB** of file data and **25 megapixels** after decoding. Apply equivalent limits and verify the actual image format when decoding on the server.
- Return `schemaVersion: 1` and the exact `image.width` and `image.height` reported by the browser. Coordinate origin is the top left of the oriented image. X increases right and Y increases down. Coordinates are finite `[x, y]` pairs in pixels, including fractional values, within `[0, width] × [0, height]`.
- If OpenCV rotates, resizes, crops or deskews the image internally, map the extracted coordinates back to the original preview grid before returning them. Include an EXIF-rotated JPEG in the integration tests to catch width/height swaps and misplaced overlays.
- Limit results to **2,000 features** and **256 points per feature**. Use unique, nonblank string IDs across all feature kinds. Preserve IDs and references when producing a revised result for the same features.
- The browser uses the full source-image extent as the preview frame. The response has no separate footprint field in v1.

| Feature | Required geometry |
| --- | --- |
| `wall` | Exactly two endpoints forming one wall centerline segment. |
| `door` | Exactly two endpoints marking the limits of the opening. `wallId` must reference a wall in the same response. Snap the endpoints onto that wall segment before serialization. The browser allows 0.01 px tolerance and derives the midpoint and width from these points. Return the uninterrupted host wall. The renderer cuts out the opening. |
| `room` | One simple polygon with at least three vertices in boundary order. Return an implicit closing edge and omit holes. `name` can provide a display label. |
| `obstacle` | One simple footprint polygon with the same rules as rooms. `name` can provide a display label. |

The runtime validator checks dimensions, ID uniqueness, bounds, feature lengths or signed polygon area, scale bounds, and door references and alignment. The provider should produce simple, non-self-intersecting polygons because the frontend does not perform a complete polygon topology check. A valid response with `features: []` means the image was processed and no features were returned. The frontend keeps the image available for manual review.

### Example successful response

For an image decoded as 800 × 400 px, this sample shows how a wall, a door opening, an inferred room and an obstacle fit together. The scale of `0.01` makes the 90 px opening **0.90 m** wide.

```json
{
  "schemaVersion": 1,
  "image": { "width": 800, "height": 400 },
  "metresPerPixel": 0.01,
  "features": [
    {
      "id": "wall-01",
      "kind": "wall",
      "points": [[100, 120], [500, 120]],
      "origin": "detected",
      "verified": false
    },
    {
      "id": "door-01",
      "kind": "door",
      "wallId": "wall-01",
      "points": [[200, 120], [290, 120]],
      "origin": "detected",
      "verified": false
    },
    {
      "id": "room-01",
      "kind": "room",
      "name": "Review room",
      "points": [[100, 120], [500, 120], [500, 340], [100, 340]],
      "origin": "inferred",
      "verified": false
    },
    {
      "id": "obstacle-01",
      "kind": "obstacle",
      "points": [[420, 235], [470, 235], [470, 275], [420, 275]],
      "origin": "detected",
      "verified": false
    }
  ]
}
```

## Scale, provenance and edits

- Supply a positive `metresPerPixel` only when there is reliable scale evidence. Return explicit `null` otherwise. The browser defers physical readings and mobility judgments for uncalibrated imports. The user can set scale using one known wall length in metres divided by its pixel length. The validator rejects any value that would make the larger image dimension exceed 10,000 m.
- Use `origin: "detected"` for observed geometry and `origin: "inferred"` for suggested geometry. The browser assigns `"corrected"` when a person edits a feature. Start automated results with `verified: false`. Verification records a review decision separate from the origin.
- Editing a feature clears its verification. Moving a wall proportionally moves the openings that reference it and clears their verification. Changing or removing the wall used for manual scale calibration clears that calibration.
- Uploaded images and edits live in browser memory for the current page. The current UI has no writeback API for corrections. Additional provider fields, such as model confidence, are ignored by the current normalizer. A future detector or segmentation model can still return the same supported vector shapes.

## Failures and live rollout

The proposed HTTP error body is `{ "code": "invalid_image", "message": "Choose a readable floor plan image." }`. Agree on stable codes and suitable HTTP statuses for invalid input, unsupported media, size limits, processing failures and temporary unavailability. The live extractor should convert HTTP failures into errors with a concise user-facing message. The v1 UI currently displays the extractor’s thrown message, so an HTTP error body needs explicit handling in the adapter.

Before enabling live mode, verify that:

1. A real extraction validates against the shared schema and lines up with the uploaded image in 2D. The same features appear in 3D.
2. A rotated JPEG and a file that the pipeline resizes or deskews still align in the original preview.
3. A known-scale response yields the expected distance and door width. An unknown-scale response allows manual calibration.
4. An empty result leaves the original image open. An invalid payload, mismatched image size, or detached door produces an error instead of replacing the last good preview.
5. Starting upload B before upload A finishes leaves only B’s result active. Confirm how server-side processing behaves when the client cancels.
6. Editing a wall keeps its openings attached, and calibration and verification respond to changes. Refresh behavior matches the current in-memory editing model.

## Campus simulation and optimization

[src/types/spatial.ts](src/types/spatial.ts) defines the existing simulation request and response shapes. The path names below are development stubs. The extraction provider can ship independently.

| Operation | Existing stub | Expected behavior |
| --- | --- | --- |
| Analysis | `/analyze` | Accept the plan revision, mobility profile and origin. Return destination reachability, metrics and heatmaps. |
| Navigation | `/route` | Accept the analysis inputs and destination ID. Return route status, ordered points and distance in metres when available. |
| Evacuation | `/evacuate` | Use enabled exits from the plan. Return the chosen exit or `null`, plus route status, points and distance. |
| Optimization | `/optimize` | Accept objective, budget and candidate changes. Return before/after metrics, selected changes, effort used and a complete proposed geometry snapshot. |

Simulation requests use normalized `[x, y]` coordinates in metres. The 3D renderer maps those points to `[x, 0, y]` before applying elevation. Heatmap rows run along Y and columns along X from `origin`, using `cellSizeMetres`. Null grid cells are outside the analyzed floor. Echo the input `geometryRevision` and keep all IDs consistent. A missing route uses an empty polyline and null distance. Supported statuses are `reachable`, `unreachable`, `unverified` and `invalid_input`.

An imported plan currently has no navigable floor boundary, entry, exit or destination topology. Agree on that additional data before enabling campus-style accessibility analysis on extracted plans. A detected door alone does not identify an exit.

## Run and verify locally

```powershell
npm.cmd install
npm.cmd run dev
node --test tests/import.test.mjs
node tests/browser.mjs
npm.cmd run build
```

Use the URL printed by Vite and open **Import plan** or add `#import` to the URL. With mock extraction, the preview uses deterministic sample vectors sized to the image. The [completion report](V1_COMPLETION_REPORT.md) records the production build, four extraction tests, and Chrome checks for the landing, workspace, and import flow. The real OpenCV service has yet to be tested against this frontend.
