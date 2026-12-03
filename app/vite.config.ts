import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// In the browser, /rpc goes to the engine's localhost bridge:
//   python -m unisched --web 127.0.0.1:8765
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/rpc": "http://127.0.0.1:8765" },
  },
  build: { target: "es2022", chunkSizeWarningLimit: 1200 },
});
