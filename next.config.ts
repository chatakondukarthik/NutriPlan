import type { NextConfig } from "next";

/**
 * The deployment is a folder of static files.
 *
 * There is no Node process at runtime and no server-side user data. Next
 * emits `out/`; Cloudflare Pages serves it. Anything that needs a request
 * (cookies, headers, redirects, server actions, image optimisation) is
 * either handled in the browser or written into `public/_headers`.
 */
const nextConfig: NextConfig = {
  output: "export",
  // Directory-style URLs make `/foods/view?id=…` a plain static file on every
  // host, including ones that do not guess `.html` extensions.
  trailingSlash: true,
  // No Node image optimiser exists at runtime.
  images: { unoptimized: true },
  poweredByHeader: false,
};

export default nextConfig;
