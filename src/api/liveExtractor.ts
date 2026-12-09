type ImageDimensions = Readonly<{ width: number; height: number }>;

const requestFailedMessage = "Could not reach the floor plan extraction service.";
const invalidResponseMessage = "The floor plan extraction service returned an invalid response.";

function errorMessage(payload: unknown, status: number): string {
  if (typeof payload === "object" && payload !== null && "message" in payload) {
    const message = payload.message;
    if (typeof message === "string" && message.trim() && message.length <= 240) {
      return message;
    }
  }
  return `The floor plan extraction service returned an error (HTTP ${status}).`;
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

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      if (signal?.aborted) throw error;
      if (response.ok) throw new Error(invalidResponseMessage, { cause: error });
    }
    if (!response.ok) throw new Error(errorMessage(payload, response.status));
    return payload;
  };
}

export const liveExtractor = createLiveExtractor();
