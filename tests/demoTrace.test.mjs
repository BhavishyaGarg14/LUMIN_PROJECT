import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true }, appType: "custom" });
try {
  const { createDemoTraceLoader } = await server.ssrLoadModule("/src/api/demoTrace.ts");
  const signal = new AbortController().signal;

  test("loads demo geometry from a base-relative JSON asset", async () => {
    const trace = { schemaVersion: 1, image: { width: 800, height: 400 }, features: [] };
    const loader = createDemoTraceLoader(async (url, options) => {
      assert.equal(url, "./demo-plans/06-iiitd-rd-b219.json");
      assert.equal(options.signal, signal);
      return Response.json(trace);
    }, "./");

    assert.deepEqual(await loader("06-iiitd-rd-b219.json", signal), trace);
  });

  test("reports an HTML fallback instead of leaking a JSON parse error", async () => {
    const loader = createDemoTraceLoader(async () =>
      new Response("<!doctype html>", { headers: { "content-type": "text/html" } }), "./");

    await assert.rejects(loader("missing.json", signal), /invalid response.*Expected JSON/i);
  });

  test("reports a missing trace with its HTTP status", async () => {
    const loader = createDemoTraceLoader(async () =>
      new Response("Not found", { status: 404, headers: { "content-type": "text/html" } }), "./");

    await assert.rejects(loader("missing.json", signal), /unavailable.*HTTP 404/i);
  });
} finally {
  await server.close();
}
