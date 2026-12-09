const unavailableMessage = "The traced geometry for this demo plan is unavailable.";
const invalidResponseMessage = "The demo geometry endpoint returned an invalid response.";

export function createDemoTraceLoader(
  request: typeof fetch = globalThis.fetch.bind(globalThis),
  baseUrl = import.meta.env.BASE_URL,
) {
  return async (file: string, signal: AbortSignal): Promise<unknown> => {
    const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
    let response: Response;
    try {
      response = await request(`${base}demo-plans/${encodeURIComponent(file)}`, { signal });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Error(unavailableMessage, { cause: error });
    }

    if (!response.ok) throw new Error(`${unavailableMessage} (HTTP ${response.status}).`);
    const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
    if (contentType !== "application/json" && !contentType?.endsWith("+json")) {
      throw new Error(`${invalidResponseMessage} Expected JSON, received ${contentType || "no content type"}.`);
    }

    try {
      return await response.json();
    } catch (error) {
      if (signal.aborted) throw error;
      throw new Error(invalidResponseMessage, { cause: error });
    }
  };
}

export const loadDemoTrace = createDemoTraceLoader();
