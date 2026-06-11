import { defineConfig } from "vite";

export default defineConfig({
  server: {
    proxy: {
      // During dev, forward /api requests to the Express server
      "/api": {
        target: "http://localhost:3001",
        changeOrigin: true,
      },
    },
  },
});
