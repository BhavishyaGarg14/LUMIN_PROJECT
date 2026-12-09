import type {
  AnalyzeRequest, AnalyzeResponse, EvacuateRequest, EvacuateResponse,
  OptimizeRequest, OptimizeResponse, RouteRequest, RouteResponse,
} from "../types/spatial";

async function post<T extends { geometryRevision: number }>(path: string, request: AnalyzeRequest, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}.`);
  const body = await response.json() as T;
  if (body?.geometryRevision !== request.geometry.geometryRevision) throw new Error(`${path} returned a different geometry revision.`);
  return body;
}

export const analyzePlan = (request: AnalyzeRequest, signal?: AbortSignal) =>
  post<AnalyzeResponse>("/analyze", request, signal);

export const getRoute = (request: RouteRequest, signal?: AbortSignal) =>
  post<RouteResponse>("/route", request, signal);

export const getEvacuation = (request: EvacuateRequest, signal?: AbortSignal) =>
  post<EvacuateResponse>("/evacuate", request, signal);

export const optimizePlan = (request: OptimizeRequest, signal?: AbortSignal) =>
  post<OptimizeResponse>("/optimize", request, signal);
