import type { NextConfig } from 'next';

// The browser talks to a single origin; the API stays behind these rewrites.
const apiUrl = process.env.API_URL || 'http://127.0.0.1:4000';

const config: NextConfig = {
  transpilePackages: ['@flowforge/engine'],
  poweredByHeader: false,
  devIndicators: false,
  // Keep the dev server from writing assistant instruction files into the project.
  agentRules: false,
  experimental: { agentUpgrade: false },
  async rewrites() {
    return [
      { source: '/api/auth/:path*', destination: `${apiUrl}/api/auth/:path*` },
      { source: '/v1/:path*', destination: `${apiUrl}/v1/:path*` },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'x-content-type-options', value: 'nosniff' },
          { key: 'referrer-policy', value: 'same-origin' },
          { key: 'x-frame-options', value: 'DENY' },
        ],
      },
    ];
  },
};

export default config;
