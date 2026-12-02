import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "path";

export default defineConfig({
  define: {
    __ZENI_NOTE_INBOX__: JSON.stringify(process.env.VITE_ZENI_NOTE_INBOX || ""),
    __ZENI_QOREX_REGISTRY_KEY__: JSON.stringify(process.env.QOREX_HANDLE_REGISTRY_PUBLIC_KEY || ""),
  },
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: resolve(__dirname, "index.html"),
        background: resolve(__dirname, "src/background/service-worker.ts"),
        content: resolve(__dirname, "src/content/content.ts"),
        inpage: resolve(__dirname, "src/inpage/inpage.ts"),
      },
      output: {
        entryFileNames: (chunkInfo) => {
          if (["background", "content", "inpage"].includes(chunkInfo.name)) {
            return "[name].js";
          }
          return "assets/[name]-[hash].js";
        },
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash].[ext]",
      },
    },
  },
});
