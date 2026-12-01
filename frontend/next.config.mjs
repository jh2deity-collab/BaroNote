/** @type {import('next').NextConfig} */
// One codebase, three builds (APP_TARGET):
//  - local (default): the desktop app. /api/* is proxied to the FastAPI server on the same origin.
//  - pages: static export for GitHub Pages (served from /BaroNote/). The phone app connects to the user's server.
//  - apk:   static export wrapped by Capacitor into the Android app. Same phone behaviour, no base path.
const API = process.env.BARONOTE_API_URL ?? "http://127.0.0.1:8000";
const TARGET = process.env.APP_TARGET ?? (process.env.PAGES_BUILD === "1" ? "pages" : "local");
const STATIC = TARGET === "pages" || TARGET === "apk";
const BASE_PATH = TARGET === "pages" ? "/BaroNote" : "";

const nextConfig = {
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_PAGES: STATIC ? "1" : "0",
    NEXT_PUBLIC_APP_TARGET: TARGET,
    NEXT_PUBLIC_BASE_PATH: BASE_PATH,
  },
  ...(STATIC
    ? { output: "export", basePath: BASE_PATH, trailingSlash: true, images: { unoptimized: true } }
    : {
        async rewrites() {
          return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
        },
      }),
};

export default nextConfig;
