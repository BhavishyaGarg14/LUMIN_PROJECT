import assert from "node:assert/strict";
import test from "node:test";

import { createLiveExtractor } from "../src/api/liveExtractor.ts";

const file = new File(["original image bytes"], "plan.png", { type: "image/png" });
const dimensions = { width: 320, height: 180 };

test("sends original bytes as one multipart image and passes JSON to the validator", async () => {
  const signal = new AbortController().signal;
  const data = { schemaVersion: 1, features: [] };
  const extract = createLiveExtractor("/extract", async (url, options) => {
    assert.equal(url, "/extract");
    assert.equal(options.method, "POST");
    assert.equal(options.signal, signal);
    assert.equal(options.headers, undefined);
    assert.deepEqual([...options.body.keys()], ["image"]);
    const image = options.body.get("image");
    assert.equal(image.name, file.name);
    assert.equal(await image.text(), await file.text());
    return Response.json(data);
  });
  assert.deepEqual(await extract(file, dimensions, signal), data);
});

test("surfaces structured API errors and handles non-JSON proxy errors", async () => {
  const backendError = createLiveExtractor("/extract", async () =>
    Response.json({ message: "Choose a readable floor plan image." }, { status: 422 }));
  await assert.rejects(backendError(file, dimensions), /Choose a readable floor plan image/);
  const proxyError = createLiveExtractor("/extract", async () =>
    new Response("<html>proxy error</html>", { status: 502, headers: { "content-type": "text/html" } }));
  await assert.rejects(proxyError(file, dimensions), /HTTP 502.*text\/html/);
});

test("reports a successful HTML fallback as a misrouted extraction endpoint", async () => {
  const htmlFallback = createLiveExtractor("/extract", async () =>
    new Response("<!doctype html>", { headers: { "content-type": "text/html" } }));
  await assert.rejects(htmlFallback(file, dimensions),
    /invalid response.*Expected JSON, received text\/html.*\/extract is routed to the extraction backend/i);
});

test("rejects invalid JSON and reports transport failures", async () => {
  const invalidJson = createLiveExtractor("/extract", async () =>
    new Response("invalid", { headers: { "content-type": "application/json" } }));
  await assert.rejects(invalidJson(file, dimensions), /invalid response/);
  const offline = createLiveExtractor("/extract", async () => { throw new TypeError("offline"); });
  await assert.rejects(offline(file, dimensions), /Could not reach/);
});

test("preserves cancellation during the request or response read", async () => {
  for (const duringResponse of [false, true]) {
    const controller = new AbortController();
    const abort = () => {
      controller.abort();
      throw controller.signal.reason;
    };
    const extract = createLiveExtractor("/extract", async () => {
      if (duringResponse) return {
        headers: new Headers({ "content-type": "application/json" }),
        json: abort,
      };
      abort();
    });
    await assert.rejects(extract(file, dimensions, controller.signal), { name: "AbortError" });
  }
});
