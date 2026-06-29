// Reads runtime config (Docker) with fallback to build-time (Vercel)
export const SERVER_URL: string =
  (window as any).__MolecularVR?.SERVER_URL ??
  import.meta.env.VITE_SERVER_URL ??
  'http://localhost:3001';