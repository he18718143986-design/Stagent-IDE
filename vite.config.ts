import type { ConfigEnv } from "vite";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const baseConfig = defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (SSR error wrapper).
    server: { entry: "server" },
    spa: {
      enabled: true,
    },
  },
  vite: {
    server: {
      host: "0.0.0.0",
      port: 3000,
      allowedHosts: true,
    },
    preview: {
      host: "0.0.0.0",
      port: 3000,
      allowedHosts: true,
    },
  },
});

export default async (env: ConfigEnv) => {
  // Some container runtimes export NODE_ENV=development globally; normalize it for
  // production builds so React JSX transform and bundled runtime match during prerender.
  if (env.command === "build" && env.mode === "production") {
    process.env.NODE_ENV = "production";
  }
  return baseConfig(env);
};
