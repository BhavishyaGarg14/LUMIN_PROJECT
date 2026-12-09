import {
  analyzePlan as localAnalyzePlan,
  getEvacuation as localGetEvacuation,
  getRoute as localGetRoute,
  optimizePlan as localOptimizePlan,
} from "../spatial/planning";
import type {
  AnalyzeRequest, AnalyzeResponse, EvacuateRequest, EvacuateResponse,
  OptimizeRequest, OptimizeResponse, RouteRequest, RouteResponse,
} from "../types/spatial";

async function post<T extends { geometryRevision: number }>(
  path: string,
  request: AnalyzeRequest,
  fallback: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  try {
    const response = await fetch(`/api${path}`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal,
    });
    if (!response.ok) return await fallback();
    const body = await response.json() as T;
    if (body?.geometryRevision !== request.geometry.geometryRevision) return await fallback();
    return body;
  } catch (error) {
    if (signal?.aborted) throw error;
    return await fallback();
  }
}

export const analyzePlan = (request: AnalyzeRequest, signal?: AbortSignal) =>
  post<AnalyzeResponse>("/analyze", request, () => localAnalyzePlan(request, signal), signal);

export const getRoute = (request: RouteRequest, signal?: AbortSignal) =>
  post<RouteResponse>("/route", request, () => localGetRoute(request, signal), signal);

export const getEvacuation = (request: EvacuateRequest, signal?: AbortSignal) =>
  post<EvacuateResponse>("/evacuate", request, () => localGetEvacuation(request, signal), signal);

export const optimizePlan = (request: OptimizeRequest, signal?: AbortSignal) =>
  post<OptimizeResponse>("/optimize", request, () => localOptimizePlan(request, signal), signal);
