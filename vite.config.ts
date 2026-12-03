import { defineConfig } from "vite";
import { resolve } from "path";

export default defineConfig({
  build: {
    outDir: "dist",
    emptyOutDir: true,
    minify: false,
    lib: {
      entry: resolve(import.meta.dirname, "src/index.ts"),
      fileName: () => "index.js",
      cssFileName: "index",
      formats: ["cjs"],
    },
    rollupOptions: {
      external: ["siyuan", "process"],
      output: {
        entryFileNames: "index.js",
      },
    },
  },
});
