# LUMIN V1 completion report

## Delivered

- Local image import with type, size and decode checks, a processing state, recovery after a failed replacement, an image overlay and fixture geometry.
- Feature inspection, coordinate corrections, wall creation and removal, independent verification, and physical scale calibration from a known wall length.
- Shared 2D and 3D geometry, selection and provenance. The 2D workspace supports pan, zoom, room focus, measurement and full screen. The 3D viewer provides perspective and top-down cameras, focus and wall-height controls.
- Existing campus mobility simulation, exit rerouting and heatmaps. The optimizer now highlights its proposed modifications and supports applying, discarding and restoring a layout.
- A default landing page with an interactive campus cutaway, a proposed extraction schema and integration notes, and a repeatable Chrome smoke runner.
- Light and dark workspace themes with a saved browser preference and a consistent drafting surface.

## Verified

- TypeScript and the Vite production build passed. The shared entry JavaScript is 89.53 kB gzip. The landing page graphic uses SVG. The Three.js viewer loads on demand and its bundle exceeds Vite’s 500 kB minified advisory threshold.
- Four extraction tests passed. They cover physical normalization, invalid door and image references, correction and verification state, and empty extraction.
- Chrome exercised the walking and wheelchair routes, 2D wheel and button zoom, drag pan, fit, reset, keyboard distance measurement, emergency rerouting and unavailable exits, and the optimizer’s compare, preview, apply, restore and discard flow.
- Headless Chrome rendered the 3D scene and exercised rotation, zoom, focus, perspective and top-down views, and selection across 2D and 3D.
- The browser run rejected an unsupported upload, processed a generated PNG, calibrated a known wall, corrected and verified a feature, and kept it selected between views.
- The test checked horizontal overflow at 1024, 768, 390 and 320 CSS pixels, reduced motion on an active route, and theme switching and persistence. The run recorded no uncaught page exceptions or browser console errors. Desktop and 390px screenshots were inspected.
- Chrome opened the default landing page, checked both mobility profiles in the live route preview and entered the workspace through the main button. The desktop and 390px landing screenshots were inspected.
- Impeccable emitted a grid-background advisory for the architectural map canvas, where the grid serves as a drawing reference.

## Integration and release status

Geometry extraction uses a fixture sized to the uploaded image. The OpenCV team’s transport, real geometry output and site topology are pending. The browser workspace holds import edits in memory, and the campus simulation remains a planning demo. This directory has no Git metadata, so the conditional `v1.0.0` checkpoint could not be created.

The browser checks used Chrome DevTools Protocol with headless Chrome and software WebGL. Playwright was unavailable in this workspace. Physical touch devices, screen readers and native GPU combinations remain untested.
