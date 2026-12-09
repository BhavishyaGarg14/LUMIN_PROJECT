import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
try {
  const { mockExtraction, validateExtraction, toFloorPlan, updateFeature } =
    await server.ssrLoadModule("/src/spatial/extraction.ts");
  const source = mockExtraction(800, 400);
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
} finally {
  await server.close();
}
