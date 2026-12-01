/** @type {import('next').NextConfig} */
// Two builds from one codebase:
//  - default: the local app. /api/* is proxied to the FastAPI server (same origin, works on the LAN).
//  - PAGES_BUILD=1: a static export for GitHub Pages (served from /BaroNote/). The phone app then talks to
//    the user's own backend over HTTPS; the address is entered on the phone.
const API = process.env.BARONOTE_API_URL ?? "http://127.0.0.1:8000";
const PAGES = process.env.PAGES_BUILD === "1";
const BASE_PATH = PAGES ? "/BaroNote" : "";

const nextConfig = {
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_PAGES: PAGES ? "1" : "0",
    NEXT_PUBLIC_BASE_PATH: BASE_PATH,
  },
  ...(PAGES
    ? { output: "export", basePath: BASE_PATH, trailingSlash: true, images: { unoptimized: true } }
    : {
        async rewrites() {
          return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
        },
      }),
};

export default nextConfig;
