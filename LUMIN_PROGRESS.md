# LUMIN 3D and accessibility progress

## Checkpoint

This snapshot is the current project before the next 3D and path-accessibility improvements.

The project already includes a Three.js cutaway viewer, selectable and named room labels, camera controls, wall-height adjustment, a 2D fallback, mobility profiles for walking and two wheelchair sizes, route drawing, reachability results, and accessibility heatmap data. The campus demo uses these accessibility features. Imported floor plans can be reviewed and shown in 3D, but their accessibility analysis still needs to be connected to the same workflow.

## Next work

1. Improve the imported-plan 3D base so the floor reads clearly from a stable, well-framed camera view.
2. Give rooms distinct, readable colors and persistent labels with good contrast. Show doorways and wall openings clearly.
3. Make route lines, start and destination markers, reachable areas, blocked areas, and narrow doors visually easy to distinguish in both 2D and 3D.
4. Add accessible path controls to imported plans. Let people choose a mobility profile, select start and destination, request an accessible route, and see clear reachability and doorway-width feedback.
5. Verify the flow with the included demo plans, especially the IIIT Delhi cutaway and wheelchair profile. Record cases where the source plan lacks a calibrated scale or usable door and room data.

## Limits to address

The extractor infers room boundaries from raster drawings, so some uploaded plans will need manual review. Accessibility conclusions depend on calibrated dimensions and confirmed doors, obstacles, entrances, and exits. Keep inferred results visibly marked for review and do not present them as certified building-safety guidance.

## How to run

From the LUMIN_PROJECT folder, run npm.cmd run dev. The launcher starts the frontend and local Python extraction service. Open the URL it prints.
