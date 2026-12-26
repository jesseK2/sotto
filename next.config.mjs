/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["mammoth"],
  webpack(config) {
    // Opt-in: skip the webpack disk cache when free disk space is low.
    if (process.env.NO_WEBPACK_CACHE) config.cache = false;
    return config;
  },
};

export default nextConfig;
