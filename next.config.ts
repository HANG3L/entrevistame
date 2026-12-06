import type { NextConfig } from "next";

// El navegador solo puede conectarse a nuestra app y a Supabase. Además de ser más seguro,
// bloquea las métricas de uso que MediaPipe (análisis de la cámara) envía a Google.
const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const connectSrc = [
  "'self'",
  "blob:",
  "data:",
  supabase,
  supabase.replace(/^http/, "ws"),
  process.env.NODE_ENV === "development" ? "ws:" : "", // recarga automática de next dev
]
  .filter(Boolean)
  .join(" ");

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: [{ key: "Content-Security-Policy", value: `connect-src ${connectSrc}` }] }];
  },
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // El CV en PDF se sube con una Server Action (máx. 5 MB + margen del formulario).
    serverActions: { bodySizeLimit: "6mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
