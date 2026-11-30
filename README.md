# KerfCraft — Woodworking Cutlist & Optimizer PWA

Offline-first woodworking cutlist builder and cut optimizer that works on **macOS (laptop)** and **Android** with zero SDK or build setup.

## Features
- **2D Sheet Goods Optimizer**: Guillotine bin-packing for plywood, MDF, melamine, and Baltic birch with configurable saw blade kerf, perimeter trim, grain direction locking, and reusable offcut tracking.
- **1D Dimensional Lumber Optimizer**: Linear board cut optimizer for 2×4s, 1×6s, face frames, and hardwoods with saw kerf and end-trim square-up allowance.
- **Imperial & Metric Units**: Instant toggle between fractional inches (`12 3/8"` at 1/8", 1/16", or 1/32" precision), decimal inches, millimeters (`mm`), and centimeters (`cm`). Type `24 3/8`, `2' 6"`, or `610mm` into any dimension field.
- **Edge Banding & BOM**: Visual 4-edge banding picker (`T/B/L/R`) rendered right on the 2D cut diagrams, automatic total edge banding calculation with overage, board-foot summary, cost estimator, CSV export, and printable shop cut sheets.
- **Shop Mode**: Workbench-ready checklist with large touch targets, interactive diagram tap-to-check-off, progress tracking, and Screen Wake Lock (`Keep Screen Awake`) for Android phones & tablets.
- **Offline-First & Cross-Device Transfer**: Saves automatically to local storage, caches all assets via Service Worker, and exports/imports `.kerfcraft.json` files (plus native Android Share Sheet support).

## Running on Your Laptop & Android

1. Start the built-in zero-dependency server:
   ```bash
   python3 /Users/juswang/src/kerfcraft/serve.py
   ```
2. **On this Mac**: Open `http://localhost:8080` in Chrome, Edge, or Safari.
   - In Chrome/Edge, click the **Install** icon in the address bar (or the **Install** button in the sidebar) to run KerfCraft as a standalone desktop app.
3. **On Android (same Wi-Fi)**: Open the `http://<your-mac-ip>:8080` URL printed by `serve.py` in Chrome on Android, then tap **⋮ → Add to Home screen**.
   - *Tip for full offline PWA install on Android anywhere*: Host the `kerfcraft/` folder for free over HTTPS (for example via GitHub Pages or Netlify Drop). Once opened once over HTTPS in Chrome on Android, Android installs it as a true standalone offline app with its own home-screen icon.

## Running Automated Tests
With `serve.py` running, open `http://localhost:8080/test.html`.
