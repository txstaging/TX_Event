/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The browser calls /v1/* on this origin; Next forwards it to the TX EVENTS backend (no CORS setup needed in dev).
  async rewrites() {
    return [{ source: '/v1/:path*', destination: `${process.env.BACKEND_URL || 'http://localhost:4000'}/v1/:path*` }];
  },
};

export default nextConfig;
