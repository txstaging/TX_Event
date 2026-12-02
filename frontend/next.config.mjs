const backendUrl = (process.env.BACKEND_URL || 'http://localhost:4000').replace(/\/+$/, '');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Small self-contained server for the Docker image (see Dockerfile).
  output: 'standalone',
  poweredByHeader: false,
  // The browser calls /v1/* on this origin; Next forwards it to the TX EVENTS backend (no CORS setup needed).
  // Rewrites are resolved at build time; Docker supplies http://api:4000.
  async rewrites() {
    return [
      { source: '/v1/:path*', destination: `${backendUrl}/v1/:path*` },
      { source: '/uploads/:path*', destination: `${backendUrl}/uploads/:path*` },
    ];
  },
};

export default nextConfig;
