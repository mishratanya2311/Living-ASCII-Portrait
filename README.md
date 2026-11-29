# Living ASCII Studio

Turn **any image** into a living, interactive ASCII artwork right in your browser. This project combines the universal client-side upload & control studio workflow with the typed-array rendering, drop-in materialization, spring-damper cursor ripples, ambient wave motion, and highlight bloom engine from **Living ASCII Portrait**.

## Quick start

1. Open the repository folder in VS Code (or serve it with any static HTTP server).
2. Open `index.html` with **Live Server** (or run `python -m http.server`).
3. Click **Upload an image**, drag an image onto the upload zone, or click **Load Sample Artwork**.
4. Adjust character density, character set, color palette, highlight bloom, drop-in reveal, ambient wave, and cursor ripples.
5. Click **Export PNG ↗** to download the current artwork as `ascii-artwork.png`.

## Supported formats

JPG, JPEG, PNG, WEBP, and GIF (first frame). Large images are automatically aspect-fitted to the preview character grid.

## Features

- **Universal Image Upload**: Drag-and-drop or file picker support, plus a built-in procedural sample artwork for instant previewing
- **Drop-in Materialization**: Top-to-bottom cubic deceleration reveal with falling ambient digital dust, hover holds, cycling glyphs, and arrival gleam
- **Zero-GC Bucketed Renderer**: Flat `Float32Array`/`Uint8Array` cell storage with 16-level monochrome palette batching and smart idle loop pausing
- **Spring-Damper Cursor Physics & Ripples**: Velocity-aware wake, smooth radial parting with tangential swirl, and click/glide expanding concentric ripples
- **Ambient Wave & Shimmer**: Organic harmonic drift and highlight character shimmer decoupled from cursor interaction
- **Offscreen Highlight Bloom**: Two-pass `0.28×` offscreen glow composite tinted to match the active palette
- **Controls & Export**: Low/Medium/High density, 6 character sets (`Classic`, `Living Rich`, `Detailed`, `Blocks`, `Binary`, `Soft dots`), 4 color palettes (`Silver`, `Original`, `Warm gold`, `Matrix green`), Replay, Reset, and PNG export
- **Local Processing**: Images stay on your device; nothing is uploaded to a server

## Project files

- `index.html`: Page structure and controls
- `styles.css`: Dark editorial theme, accessible focus states, and responsive layout
- `app.js`: Image sampling, typed-array simulation, spring-damper physics, bloom pass, and PNG export
- `assets/`: Optional directory for keeping your own source images
