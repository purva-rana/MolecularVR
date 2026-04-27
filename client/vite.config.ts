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
  define: {
    // Fallback so SessionManager works without a .env file in dev
    "import.meta.env.VITE_SERVER_URL": JSON.stringify(""),
  },
});
