import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { spatialApi } from "./backend/spatial/api";

export default defineConfig(({ mode }) => {
  const { LUMIN_EXTRACTION_URL } = loadEnv(mode, ".", "LUMIN_");
  return {
    base: "./",
    plugins: [spatialApi(), react(), tailwindcss()],
    server: { proxy: { "/extract": LUMIN_EXTRACTION_URL ?? "http://127.0.0.1:8000" } },
  };
});
