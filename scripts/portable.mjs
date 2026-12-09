import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "vite";

const python = resolve("backend", ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const extract = `from pathlib import Path
from app.extraction import extract_plan
import json
print(json.dumps({p.name:extract_plan(p.read_bytes()) for p in Path('../public/demo-plans').glob('*.png')}))`;
const results = JSON.parse(execFileSync(process.env.LUMIN_PYTHON || (existsSync(python) ? python : "python"),
  ["-c", extract], { cwd: "backend", encoding: "utf8" }));
const pack = {};
for (const [file, result] of Object.entries(results)) {
  const png = await readFile(join("public/demo-plans", file));
  pack[file] = { result, url: "data:image/png;base64," + png.toString("base64") };
}
const entry = "virtual:lumin-portable";
const output = await build({
  plugins: [{ name: "portable-entry", resolveId(id) { if (id === entry) return "\0" + entry; },
    load(id) {
      if (id === "\0" + entry) return `import React from "react";
        import { createRoot } from "react-dom/client";
        import ImportWorkspace from "/src/components/ImportWorkspace";
        import "/src/index.css";
        createRoot(document.getElementById("root")).render(React.createElement(ImportWorkspace, {pack: ${JSON.stringify(pack)}}));`;
    } }],
  build: { write: false, modulePreload: false, rollupOptions: {
    input: entry, output: { inlineDynamicImports: true, format: "iife", name: "Lumin" }
  } }
});
const assets = output.output;
const js = assets.find(item => item.type === "chunk").code.replace(/<\/script/gi, "<\\/script");
const css = assets.filter(item => item.fileName.endsWith(".css")).map(item => item.source).join("\n");
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>LUMIN floor plan explorer</title><style>${css}</style><body><div id="root"></div><script>${js}</script></body></html>`;
await writeFile(process.argv[2] ?? "LUMIN-explorer.html", html);
