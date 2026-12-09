import type { Connect, Plugin } from "vite";
import { analyzePlan, getEvacuation, getRoute, optimizePlan } from "../../src/spatial/planning.ts";

const routes = {
  "/api/analyze": analyzePlan,
  "/api/route": getRoute,
  "/api/evacuate": getEvacuation,
  "/api/optimize": optimizePlan,
} as const;

const maxRequestBytes = 4 * 1024 * 1024;

type Request = AsyncIterable<Uint8Array> & { url?: string; method?: string };

const handleRequest: Connect.NextHandleFunction = async (incoming, response, next) => {
  const request = incoming as typeof incoming & Request;
  const path = request.url?.split("?", 1)[0] ?? "";
  if (!Object.hasOwn(routes, path)) {
    next();
    return;
  }

  function send(status: number, payload: unknown) {
    response.statusCode = status;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify(payload));
  }

  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    send(405, { message: "Use POST for campus analysis." });
    return;
  }

  try {
    const chunks: Uint8Array[] = [];
    let length = 0;
    for await (const chunk of request) {
      length += chunk.length;
      if (length > maxRequestBytes) {
        send(413, { message: "The campus geometry is too large." });
        return;
      }
      chunks.push(chunk);
    }

    const decoder = new TextDecoder();
    const text = chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join("") + decoder.decode();
    const payload = JSON.parse(text);
    if (!payload?.geometry || typeof payload.originId !== "string" || typeof payload.mobilityProfile !== "string") {
      send(400, { message: "Supply campus geometry, a mobility profile and an origin." });
      return;
    }
    const run = routes[path as keyof typeof routes];
    send(200, await run(payload));
  } catch {
    send(400, { message: "The campus analysis request could not be processed." });
  }
};

export function spatialApi(): Plugin {
  return {
    name: "lumin-spatial-api",
    configureServer(server) {
      server.middlewares.use(handleRequest);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handleRequest);
    },
  };
}
