import { statfsSync } from "node:fs";

/** True when the disk holding the project has less than 1.5 GB free. */
function lowDiskSpace() {
  try {
    const fs = statfsSync(process.cwd());
    return Number(fs.bavail) * Number(fs.bsize) < 1.5 * 1024 ** 3;
  } catch {
    return false;
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["mammoth"],
  webpack(config) {
    // Skip the webpack disk cache when free disk space is low (or on request).
    if (process.env.NO_WEBPACK_CACHE || lowDiskSpace()) config.cache = false;
    return config;
  },
};

export default nextConfig;
