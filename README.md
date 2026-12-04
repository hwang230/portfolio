# Hugh Wang — Pixel-Art Interactive Portfolio

An interactive, PICO-8 pixel-art personal portfolio built with Vite, vanilla TypeScript, and HTML5 Canvas.

The start screen opens on a pixel room scene with Hugh in an oversized hoodie working at his desk beneath a glowing CRT monitor. Click the monitor to zoom into **HUGH-OS**, a retro pixel desktop containing interactive hardware/software simulations for each experience and project.

## Development

```bash
npm install
npm run dev
```

## Production Build & Preview

```bash
npm run build
npm run preview
```

The static bundle is generated in `dist/` using relative paths (`base: './'`) so it works from both root domains (`hwang230.github.io`) and project subpaths.

## Deploying to GitHub Pages

1. Push this repository to GitHub (default branch `main`).
2. In your repository settings, go to **Settings -> Pages** and set **Source** to **GitHub Actions**.
3. The included workflow at [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) runs `npm ci && npm run build` and publishes `dist/` automatically on every push to `main`.

## Customizing the Hoodie Color

To change the oversized hoodie color on the start screen, edit the two exported palette constants at the top of [`src/scene/character.ts`](src/scene/character.ts):

```ts
export const HOODIE_BASE = P.dgray;       // #5F574F
export const HOODIE_HIGHLIGHT = P.lavender; // #83769C
```

Pick any color from the PICO-8 palette in [`src/engine/palette.ts`](src/engine/palette.ts) (or any custom hex string).

## URL Shortcuts

- `#/` — Pixel room with a window that follows Montréal daylight. Click the window to preview each phase, or use `?time=dawn|day|dusk|night` to start in a specific phase.
- `#/desktop` — Jump directly to the HUGH-OS desktop
- `#/open/<id>` — Open a specific window directly (`qualcomm-noc`, `tsmc-fab`, `robot-hospital`, `riscv-cpu`, `chiplet-noc`, `hwsw-accel`, `systolic`, `os-sim`, `about`, `contact`, `terminal`)
