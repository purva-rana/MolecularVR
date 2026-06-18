import express from "express";
import cors from "cors";
import { apiRouter } from "./routes/api.js";

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3001;

const CORS_ORIGIN = process.env.CORS_ORIGIN ?? "http://localhost:5173";
app.use(cors({ origin: CORS_ORIGIN }));
// app.use(cors({ origin: "http://localhost:5173" })); // Vite dev server
app.use(express.json());

app.use("/api", apiRouter);

// Health check
app.get("/health", (_req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`[Server] Running on http://localhost:${PORT}`);
});
