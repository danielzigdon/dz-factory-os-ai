import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const config: NextConfig = {
  transpilePackages: ["@yc/domain", "@yc/db", "@yc/integration"],
  serverExternalPackages: ["@prisma/client", "pg"],
  // LOCAL-18: lead files up to 2MB (attachments.MAX_FILE_BYTES) plus form overhead.
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};
export default config;
