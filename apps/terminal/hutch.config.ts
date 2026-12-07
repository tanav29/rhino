export default {
  packageManager: "bun",
  electrobun: {
    version: "2.0.1",
  },
  scripts: {
    install: ["bun", "install", "--frozen-lockfile"],
    start: "hutch electrobun prepare && bun run build:web && hutch electrobun dev",
    dev: "hutch electrobun prepare && bun run build:web && hutch electrobun dev --watch",
    "dev:hmr":
      'hutch electrobun prepare && bun run build:web && bun run --bun concurrently -k "bun run --bun vite" "hutch electrobun dev"',
    hmr: "bun run --bun vite",
    build:
      "hutch electrobun prepare && bun run type-check && bun run build:web && hutch electrobun build --env=stable",
    "build:canary":
      "hutch electrobun prepare && bun run type-check && bun run build:web && hutch electrobun build --env=canary",
  },
};
