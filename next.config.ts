import type { NextConfig } from "next";
const securityPolicy = "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";
const config: NextConfig = {
  // Pages this tab already loaded show again at once; the frame checks them quietly (app/app-frame.tsx).
  experimental: { staleTimes: { dynamic: 300, static: 300 } },
  output: "standalone", outputFileTracingRoot: process.cwd(),
  serverExternalPackages: ["@aws-sdk/client-scheduler"],
  // Worker imports run outside the Next bundle; include their parser assets.
  outputFileTracingIncludes: { '/api/files': ['./lib/file-validator.mjs', './node_modules/pdfjs-dist/**/*', './node_modules/sharp/**/*', './node_modules/@img/**/*', './node_modules/@napi-rs/**/*', './node_modules/.pnpm/@napi-rs+canvas*/node_modules/@napi-rs/**/*'], '/api/mail/resend': ['./lib/file-validator.mjs', './node_modules/pdfjs-dist/**/*', './node_modules/sharp/**/*', './node_modules/@img/**/*', './node_modules/@napi-rs/**/*', './node_modules/.pnpm/@napi-rs+canvas*/node_modules/@napi-rs/**/*'] },
  // Set-up pages live in Settings. Old links and bookmarks lead there.
  async redirects() {
    const moved = (source: string, destination: string, tab?: string) => ({ source, destination, permanent: false, ...(tab ? { has: [{ type: 'query' as const, key: 'tab', value: tab }] } : {}) });
    return [
      moved('/manage', '/settings/organizations', 'organizations'), moved('/manage', '/settings/groups', 'groups'), moved('/manage', '/settings/people'),
      moved('/manage/sla', '/settings/sla'), moved('/manage/service-check', '/settings/service-check'),
      moved('/manage/operations', '/settings/departing', 'staff'), moved('/manage/operations', '/settings/archive', '(?:tickets|files)'), moved('/manage/operations', '/settings/activity', 'audit'), moved('/manage/operations', '/settings/people'),
    ];
  },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      { key: 'Content-Security-Policy', value: securityPolicy },
    ] }, {
      // The last matching config header wins over the global and route policies.
      source: '/api/files/:id', headers: [
        { key: 'Content-Security-Policy', value: `${securityPolicy}; default-src 'none'; sandbox` },
      ],
    }];
  },
};
export default config;
