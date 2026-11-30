const backendUrl = (process.env.BACKEND_URL || 'http://localhost:4000').replace(/\/+$/, '');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  poweredByHeader: false,
  // Rewrites are resolved at build time; Docker supplies http://backend:4000.
  // Keep browser API and upload requests on the frontend origin in Docker and local development.
  async rewrites() {
    return [
      { source: '/v1/:path*', destination: `${backendUrl}/v1/:path*` },
      { source: '/uploads/:path*', destination: `${backendUrl}/uploads/:path*` },
    ];
  },
};

export default nextConfig;
