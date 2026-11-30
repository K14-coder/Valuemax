import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pages that were folded into others; old links and bookmarks keep working
  async redirects() {
    return [
      { source: "/inbox", destination: "/runs", permanent: false },
      { source: "/outbox", destination: "/recommendations", permanent: false },
      { source: "/products/:path*", destination: "/", permanent: false },
      { source: "/costs", destination: "/", permanent: false },
      { source: "/mcp", destination: "/", permanent: false },
    ];
  },
  turbopack: {
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
