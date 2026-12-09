import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
try {
  const { mockExtraction, validateExtraction, toFloorPlan, updateFeature } =
    await server.ssrLoadModule("/src/spatial/extraction.ts");
  const source = mockExtraction(800, 400);
  const { getRoute, analyzePlan } = await server.ssrLoadModule("/src/spatial/planning.ts");
  test("routes around a notch in the traced floor and preserves the source image scale", async () => {
    const footprint = [[10, 10], [290, 10], [290, 290], [210, 290], [210, 100], [90, 100], [90, 290], [10, 290]];
    const room = (id, x) => ({ id, kind: "room", origin: "corrected", verified: true,
      points: [[x, 210], [x + 40, 210], [x + 40, 250], [x, 250]] });
    const geometry = toFloorPlan({ image: { width: 320, height: 300 }, metresPerPixel: 0.02,
      footprint, features: [room("west", 30), room("east", 230)] }, 1);
    assert.deepEqual(geometry.sourceImageSize, { width: 6.4, height: 6 });
    const route = await getRoute({ geometry, mobilityProfile: "walking", originId: "west", destinationId: "east" });
    assert.equal(route.status, "reachable");
    assert.ok(route.polyline.some(([, y]) => y < 2));
    assert.ok(route.distanceMetres > 8);
  });
  test("normalizes the same pixel geometry for both renderers", () => {
    const raw = validateExtraction(source, 800, 400);
    const unscaled = toFloorPlan(raw, 1);
    const calibrated = toFloorPlan({ ...raw, metresPerPixel: 0.02 }, 2);
    assert.equal(unscaled.scaleConfirmed, false);
    assert.equal(calibrated.scaleConfirmed, true);
    assert.equal(calibrated.boundary[1][0], 16);
    assert.equal(calibrated.boundary[2][1], 8);
    assert.equal(calibrated.geometryRevision, 2);
  });
  test("rejects detached doors and misregistered images", () => {
    assert.throws(() => validateExtraction(source, 400, 800), /image/i);
    assert.throws(() => validateExtraction({
      ...source, features: [...source.features, {
        id: "orphan", kind: "door", origin: "detected", verified: false,
        wallId: "missing", points: [[50, 30], [90, 30]],
      }],
    }, 800, 400), /wall/i);
  });
  test("correction clears verification and retains an explicit review history", () => {
    const feature = { ...source.features[0], verified: true };
    const edited = updateFeature(feature, feature.points);
    assert.equal(edited.origin, "corrected");
    assert.equal(edited.verified, false);
    assert.equal(feature.verified, true);
  });
  test("accepts an empty extraction for manual recovery", () => {
    const empty = validateExtraction({ ...source, features: [] }, 800, 400);
    assert.equal(toFloorPlan(empty, 1).walls.length, 0);
  });
  test("analyzes accessibility heatmaps and routes for large or previewed plans", async () => {
    const room = (id, x) => ({ id, kind: "room", origin: "inferred", verified: false,
      points: [[x, 100], [x + 120, 100], [x + 120, 220], [x, 220]] });
    const raw = toFloorPlan({
      schemaVersion: 1,
      image: { width: 800, height: 400 },
      metresPerPixel: 0.1,
      features: [room("lobby", 40), room("hall", 540)],
    }, 1);
    assert.equal(raw.geometryConfirmed, false);
    const preview = { ...raw, scaleConfirmed: true, geometryConfirmed: true };
    const analysis = await analyzePlan({ geometry: preview, mobilityProfile: "manual_wheelchair", originId: "lobby" });
    assert.equal(analysis.status, "reachable");
    assert.equal(analysis.metrics.reachableRoomCount, 2);
    assert.ok(analysis.heatmaps.accessibility.grid.length > 0);
  });
  test("infers doorway openings, entrance, and exits from collinear wall gaps", () => {
    const wall = (id, x1, y1, x2, y2) => ({ id, kind: "wall", origin: "detected", verified: false, points: [[x1, y1], [x2, y2]] });
    const room = { id: "room-1", name: "Studio", kind: "room", origin: "inferred", verified: false, points: [[50, 50], [350, 50], [350, 250], [50, 250]] };
    const geometry = toFloorPlan({
      schemaVersion: 1,
      image: { width: 400, height: 300 },
      metresPerPixel: 0.02,
      features: [
        wall("w1", 50, 50, 150, 50),
        wall("w2", 195, 50, 350, 50),
        room,
      ],
    }, 1);
    assert.equal(geometry.doors.length, 1);
    assert.equal(geometry.doors[0].widthMetres, 0.9);
    assert.equal(geometry.entrance.id, "ENTRANCE");
    assert.equal(geometry.exits.length, 1);
  });
} finally {
  await server.close();
}
