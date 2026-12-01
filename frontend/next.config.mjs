/** @type {import('next').NextConfig} */
// The API is reached through the same origin (/api/*), so a phone on the LAN can use it over HTTPS
// without CORS. BARONOTE_API_URL points at the FastAPI server.
const API = process.env.BARONOTE_API_URL ?? "http://127.0.0.1:8000";

const nextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
  },
};

export default nextConfig;
