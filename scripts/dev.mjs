import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const backendDir = fileURLToPath(new URL("../backend/", import.meta.url));
const venvPython = join(backendDir, ...(process.platform === "win32" ? [".venv", "Scripts", "python.exe"] : [".venv", "bin", "python"]));
const python = process.env.LUMIN_PYTHON ?? (existsSync(venvPython) ? venvPython : process.platform === "win32" ? "python" : "python3");
process.env.VITE_LUMIN_MOCK_EXTRACTION = "0";
const backend = spawn(python, ["dev_server.py"], {
  cwd: backendDir, stdio: ["ignore", "pipe", "inherit"], windowsHide: true,
});
let origin;
const output = createInterface({ input: backend.stdout });
output.on("line", (line) => {
  if (!origin && /^\d+$/.test(line)) {
    origin = "http://127.0.0.1:" + line;
    process.env.LUMIN_EXTRACTION_URL = origin;
  } else {
    console.log(line);
  }
});
let backendError;
backend.once("error", (error) => { backendError = error; });
let frontend;
let closing = false;

async function close() {
  if (closing) return;
  closing = true;
  backend.kill();
  await frontend?.close();
}

process.once("SIGINT", close);
process.once("SIGTERM", close);
backend.once("exit", (code) => {
  if (closing || !frontend) return;
  console.error("The extraction backend stopped.");
  process.exitCode = code || 1;
  void close();
});

try {
  const deadline = Date.now() + 12_000;
  let version;
  while (!closing && Date.now() < deadline) {
    if (backendError || backend.exitCode !== null) throw backendError ?? new Error("Python server stopped before it was ready.");
    if (!origin) { await delay(100); continue; }
    const response = await fetch(origin + "/ready", { signal: AbortSignal.timeout(750) }).catch(() => null);
    if (response?.ok) {
      const result = await response.json();
      if (result.opencv) {
        version = result.opencv;
        break;
      }
    }
    if (response?.status === 503) throw new Error("OpenCV or multipart upload support is unavailable.");
    await delay(150);
  }
  if (!closing) {
    if (!version) throw new Error("OpenCV readiness check timed out.");
    console.log(`LUMIN extraction ready at ${origin} with OpenCV ${version}`);
    frontend = await createServer({ server: { host: "127.0.0.1", open: process.argv.includes("--open") ? "/#import" : false } });
    await frontend.listen();
    frontend.printUrls();
  }
} catch (error) {
  console.error(error.message);
  console.error("Check the backend startup messages above.");
  await close();
  process.exitCode = 1;
}
