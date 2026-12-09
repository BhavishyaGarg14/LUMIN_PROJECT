/// <reference types="vite/client" />

import { mockExtraction, validateExtraction } from "../spatial/extraction";
import { liveExtractor } from "./liveExtractor";

export const imageTypes = "image/png,image/jpeg,image/webp";
export const useMockExtraction = import.meta.env.VITE_LUMIN_MOCK_EXTRACTION === "1";
const maxBytes = 15 * 1024 * 1024;

type Extractor = (file: File, image: { width: number; height: number }, signal: AbortSignal) => Promise<unknown>;

const mockExtractor: Extractor = (_file, { width, height }, signal) => new Promise((resolve, reject) => {
  const onAbort = () => {
    clearTimeout(timer);
    reject(signal.reason);
  };
  const timer = setTimeout(() => {
    signal.removeEventListener("abort", onAbort);
    resolve(mockExtraction(width, height));
  }, 350);
  signal.addEventListener("abort", onAbort, { once: true });
});

export async function extractPlan(
  file: File, url: string, signal: AbortSignal,
  extractor: Extractor = useMockExtraction ? mockExtractor : liveExtractor,
) {
  if (!imageTypes.split(",").includes(file.type)) throw new Error("Choose a PNG, JPEG or WebP image.");
  if (file.size > maxBytes) throw new Error("Choose an image smaller than 15 MB.");
  const image = new Image();
  image.src = url;
  await image.decode().catch(() => { throw new Error("This image could not be read. Try another file."); });
  signal.throwIfAborted();
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height || width * height > 25_000_000) throw new Error("Choose an image up to 25 megapixels.");
  const result = await extractor(file, { width, height }, signal);
  signal.throwIfAborted();
  return validateExtraction(result, width, height);
}
