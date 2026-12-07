# Marketing site

This is a Vite app in the Rhino Bun workspace. Run these commands from the repository root.

```sh
bun install
bun run dev:marketing
```

## Deploy to Vercel

Set **Root Directory** to `apps/marketing` and select the **Vite** framework preset.
Enable **Include source files outside of the Root Directory in the Build Step** so the build can access the shared Bun lockfile at the repository root. The build command is `bun run build` and the output directory is `dist`.
