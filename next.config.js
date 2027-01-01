const { PHASE_PRODUCTION_BUILD } = require('next/constants');
const { checkSettingsOnTheHost } = require('./scripts/check-settings.js');

// The schedule's preview takes its font from this address (src/lib/projects/trainerScheduleHtml.js). The app also runs
// at other addresses, and a frame without an origin may not count as 'self' in every browser: so it is named
// Of the value only the scheme, the host and the port. A host may hold ";", "," or "*" for URL, and those would change the
// policy: then nothing is named
const ownAddress = (value) => {
  const origin = URL.canParse(value) ? new URL(value).origin : '';
  return /^https?:\/\/[a-z0-9.-]+(:\d+)?$/.test(origin) ? ` ${origin}` : '';
};
const OWN_ADDRESS = ownAddress(process.env.NEXT_PUBLIC_APP_URL);

/**
 * @type {import('next').NextConfig}
 */

const nextConfig = {
  reactStrictMode: true,
  // The version the menu shows, from package.json, as a value in the code (not the whole package.json)
  compiler: {
    // Next writes each value as text itself (JSON.stringify): the value here is the version, not code
    define: { __APP_VERSION__: require('./package.json').version }
  },
  // No AGENTS.md from "next dev" (Next.js 16 writes one by default)
  agentRules: false,
  // Suppress HMR invalid message warnings for ISR manifests in development
  experimental: {
    agentUpgrade: false,
    isrFlushToDisk: false,
    // Disable ISR manifest during development to avoid HMR warnings
    isrMemoryCacheSize: 0,
  },
  // Keep Prisma external to prevent HMR connection issues
  serverExternalPackages: ['@prisma/client', 'prisma'],
  // The trainer schedule's PDF reads its font from disk: ship the files with that route
  outputFileTracingIncludes: {
    '/api/projects/trainer-schedule': ['./src/lib/projects/fonts/**', './.next/server/chunks/schedule-pdf-worker.js']
  },
  // sharp (the schedule's WebP logo) brings its image library for every Linux; the host runs glibc,
  // so the musl one is left out of that route
  outputFileTracingExcludes: {
    '/api/projects/trainer-schedule': ['**/node_modules/@img/sharp-linuxmusl-*/**', '**/node_modules/@img/sharp-libvips-linuxmusl-*/**'],
    // Prisma's client runs runtime/library.js (and the query engine in .prisma/client). Turbopack would otherwise
    // ship the whole runtime folder with every function: engines for other databases and other platforms, ~24 MB
    '*': [
      '**/node_modules/@prisma/client/runtime/*.wasm',
      '**/node_modules/@prisma/client/runtime/{binary,client,edge,edge-esm,react-native,wasm-compiler-edge,wasm-engine-edge}.*',
      '**/node_modules/@prisma/client/runtime/*.d.{ts,mts}',
      '**/node_modules/@prisma/client/runtime/library.mjs'
    ]
  },
  async headers() {
    return [
      {
        // The schedule's font, for a mail and for the preview's frame: neither is a page of this site
        source: '/fonts/(.*)',
        headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }],
      },
      {
        source: '/(.*)',
        headers: [
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'X-XSS-Protection',
            value: '0',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://maps.googleapis.com",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com" + OWN_ADDRESS,
              "font-src 'self' https://fonts.gstatic.com" + OWN_ADDRESS,
              "img-src 'self' data: blob: https://flagcdn.com https://images.unsplash.com https://i.ibb.co https://maps.googleapis.com https://lh3.googleusercontent.com https://places.googleapis.com https://pub-34f9e757e51b451ea7060249e757957c.r2.dev https://i.pravatar.cc https://d1oco4z2z1fhwp.cloudfront.net https://d15k2d11r6t6rl.cloudfront.net",
              "connect-src 'self'",
              "frame-src 'self' https://www.youtube.com",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join('; '),
          },
        ],
      },
    ];
  },
  images: {
    // Hosts whose pictures /_next/image may fetch and decode. Hosts where anyone can put a file stay
    // off this list; tests/unit/constants.test.mjs keeps them off
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'flagcdn.com',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
      {
        protocol: 'https',
        hostname: 'maps.googleapis.com',
      },
      {
        protocol: 'https',
        hostname: 'places.googleapis.com',
      },
    ],
  },
  env: {
    REACT_APP_VERSION: process.env.REACT_APP_VERSION,
    GOOGLE_MAPS_API_KEY: process.env.GOOGLE_MAPS_API_KEY,
  },
  webpack: (config, { isServer, webpack, dev, nextRuntime }) => {
    // Called for each part of a build; the server's part is there once
    // Exclude WorkOS node package from client bundle
    if (!isServer) {
      config.externals = config.externals || [];
      config.externals.push({
        '@workos-inc/node': 'commonjs @workos-inc/node'
      });
      
      // Remove any preact aliases that might interfere with FullCalendar
      if (config.resolve.alias) {
        delete config.resolve.alias['preact'];
        delete config.resolve.alias['preact/compat'];
      }
      
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
        crypto: false,
        stream: false,
        url: false,
        zlib: false,
        http: false,
        https: false,
        assert: false,
        os: false,
        path: false,
        "node:crypto": false,
        "node:fs": false,
        "node:http": false,
        "node:https": false,
        "node:net": false,
        "node:path": false,
        "node:stream": false,
        "node:url": false,
        "node:util": false,
        "node:zlib": false,
      };

      // Ignore node: protocol imports in client bundle
      config.plugins.push(
        new webpack.IgnorePlugin({
          resourceRegExp: /^node:/
        })
      );
    }
    return config;
  },
  async redirects() {
    return [];
  }
};

// The settings are checked when a production build starts on the host, before anything is bundled, whichever
// bundler builds (Turbopack, or webpack with --webpack)
module.exports = (phase) => {
  if (phase === PHASE_PRODUCTION_BUILD) checkSettingsOnTheHost();
  // With Turbopack, the pages' and routes' packages are bundled, as webpack does here by itself: otherwise each
  // function ships them as whole package folders (a page's function 3.5 → 24 MB). A webpack build stays as it was
  return { ...nextConfig, bundlePagesRouterDependencies: Boolean(process.env.TURBOPACK) };
};
