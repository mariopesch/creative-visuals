import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

// Set by the GitHub Pages workflow (e.g. "/creative-visuals"); empty everywhere else.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // phones open the game controller (/pad) via this machine's LAN address, so allow it in dev
  allowedDevOrigins: [...new Set(["192.168.0.186", "192.168.2.173", ...lanAddresses()])],
  experimental: {
    agentUpgrade: "security",
  },
  // `npm run build:ios` and the GitHub Pages workflow export static files into out/.
  // The normal build stays a server build so `npm run start` keeps working for workshops.
  // The Docker image (Dockerfile) builds a standalone server: only the files it needs, started with `node server.js`.
  ...(process.env.LICHTWERK_EXPORT === "1" ? { output: "export" as const } : process.env.LICHTWERK_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  // Route handlers that need a running server (the game relay in src/app/api/game) are named
  // `route.server.ts`. Only the server build knows that extension, so the static export skips them.
  pageExtensions: process.env.LICHTWERK_EXPORT === "1" ? ["tsx", "ts"] : ["tsx", "ts", "server.ts"],
  ...(basePath ? { basePath } : {}),
  // GitHub Pages: export output/index.html instead of output.html, because the export also has an
  // output/ folder (RSC payload) and Pages would serve that folder for /output. Not for the iOS app,
  // which loads output.html.
  ...(process.env.LICHTWERK_PAGES === "1" ? { trailingSlash: true } : {}),
};

function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((a) => a.family === "IPv4" && !a.internal)
    .map((a) => a.address);
}

export default nextConfig;
