type ImageDimensions = Readonly<{ width: number; height: number }>;

const requestFailedMessage = "Could not reach the floor plan extraction service.";
const invalidResponseMessage = "The floor plan extraction service returned an invalid response.";

function isJson(contentType: string | null): boolean {
  const mediaType = contentType?.split(";", 1)[0].trim().toLowerCase();
  return mediaType === "application/json" || Boolean(mediaType?.endsWith("+json"));
}

function errorMessage(payload: unknown, status: number, contentType: string | null): string {
  if (typeof payload === "object" && payload !== null && "message" in payload) {
    const message = payload.message;
    if (typeof message === "string" && message.trim() && message.length <= 240) {
      return message;
    }
  }
  const received = contentType?.split(";", 1)[0].trim().toLowerCase() || "no content type";
  return `The floor plan extraction service returned an error (HTTP ${status}, received ${received}).`;
}

/** Returns untrusted JSON for the existing extraction validator. */
export function createLiveExtractor(
  endpoint = "/extract",
  request = globalThis.fetch.bind(globalThis),
) {
  return async (
    file: File,
    _dimensions: ImageDimensions,
    signal?: AbortSignal,
  ): Promise<unknown> => {
    const form = new FormData();
    form.append("image", file);

    let response: Response;
    try {
      response = await request(endpoint, { method: "POST", body: form, signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error(requestFailedMessage, { cause: error });
    }

    const contentType = response.headers.get("content-type");
    if (!isJson(contentType)) {
      if (!response.ok) throw new Error(errorMessage(undefined, response.status, contentType));
      const received = contentType?.split(";", 1)[0].trim().toLowerCase() || "no content type";
      throw new Error(`${invalidResponseMessage} Expected JSON, received ${received}. Check that /extract is routed to the extraction backend; static hosting alone does not provide this endpoint.`);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      if (signal?.aborted) throw error;
      if (response.ok) throw new Error(invalidResponseMessage, { cause: error });
    }
    if (!response.ok) throw new Error(errorMessage(payload, response.status, contentType));
    return payload;
  };
}

export const liveExtractor = createLiveExtractor();
