# User Guide — MOMENTS. 此刻

**MOMENTS. 此刻** is organized around six connected spaces designed for savoring photographs as lived memories rather than scrolling an endless file grid.

---

## 1. Home (`/` · Aperture Odyssey)

- Opens with an atmospheric prologue and scroll-driven narrative scenes featuring your curated memories.
- Supports dynamic ambient color extraction sampled from the currently visible photograph.
- Automatically suspends off-screen animation loops (`0 rAF`) to keep CPU/GPU usage low when idle.

## 2. Explore (`/explore` · Curated Gallery)

- Switch between **Curated Collections / Spatial Deck** and **All Photographs** views with smooth View Morph transitions.
- Filter and sort by event category, tags, location, or time.
- Click any photograph to open the **PhotoSwipe 5** high-resolution lightbox with pinch/scroll zoom, keyboard navigation (`←` / `→` / `Esc`), EXIF details, and seamless return transitions.

## 3. Timeline (`/timeline` · Temporal Zoom)

- Navigate your archive across four nested temporal scales: **Life Horizon → Year → Event → Photograph**.
- Honestly preserves uncertainty: photographs with unknown or partial dates (year-only or month-only) are clearly labeled rather than fabricated as January 1st.

## 4. Places (`/places` · 3D Spatial Earth Discovery)

- Interactive Three.js 3D Earth running **100% offline** (zero external tile servers, zero tracking):
  - Progressive 2K initial display → 8K global tiled LOD → 21K-equivalent East Asia regional HD patch.
  - Independent 4K cloud layer, day/night city lights, and custom GLSL atmospheric scattering.
- Click any marker on the globe to inspect the **Spatial Memory Popover** and jump straight into memories from that location.
- Clearly distinguishes coordinate provenance: **EXIF GPS**, **Owner-Confirmed Coordinates**, **Offline City Reference Centroid**, and **Unlocated**.

## 5. Memories & Memory Cinema (`/memories` & `/memories/play/:id`)

- Browse themed memory stories and launch **Memory Cinema**, a four-act private screening room.
- Synchronized to a hardware audio clock with six camera movements (subtle drift, Ken Burns zoom, horizon pan, etc.).
- Includes three built-in **CC0 1.0** original ambient soundtracks (`Urban Light`, `Into Nature`, `Everyday Moments`).
- In Private Archive mode, you can upload your own local MP3/WAV tracks in **Studio → Audio**; MOMENTS runs local offline DSP beat/energy analysis to align cuts with your music.

## 6. Global Controls (Top Navigation)

- **Ambient Light Engine**: Choose among three presets or fine-tune five sliders (intensity, warmth, diffusion, etc.) to match your viewing environment.
- **Render Quality (`Auto` / `Eco` / `Balanced` / `High` / `Ultra`)**: Independently control 3D Earth texture resolution and image tiering for battery life on laptops/tablets or maximum 8K crispness on desktop GPUs.
- **Global Search (`/` or Search button)**: Instant offline SQLite FTS5 full-text search across titles, captions, locations, and tags.

## 7. MOMENTS Studio (`/studio` · Private Archive Management)

Available when running in **Private Archive (API) Mode** after authenticating as owner:

- **Import Photos**: Drag-and-drop JPEG, PNG, WebP, or HEIC/HEIF files. Original files are stored **losslessly** in `vault/originals/` (never overwritten or recompressed); responsive WebP display tiers (`480`, `960`, `1600`, `2560`, `ambient`) and EXIF/GPS metadata are generated automatically.
- **Memories & Home Curation**: Create memories, assign cover photos, customize responsive focal points with the visual **Focal Point Picker**, reorder photos, and curate Home scenes.
- **Locations & Life Archive**: Assign or confirm GPS coordinates (offline gazetteer lookup included) and define personal life stages.
- **Cinema & Audio**: Customize Memory Cinema presets per memory and upload private audio soundtracks.
- **Safe Trash**: Soft-deletions preserve files in Trash with impact previews and one-click recovery.
- **Backups & Health**: Run read-only SQLite/vault integrity checks, rebuild missing WebP derivatives, create Manifest v2 consistent backups, verify backup checksums, and test isolated restores.
