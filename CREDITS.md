# Asset Credits & Licenses — MOMENTS. 此刻

This document lists the third-party software libraries, fonts, public sample photographs, offline 3D Earth satellite textures, and built-in Memory Cinema soundtracks used in **MOMENTS. 此刻**.

> **Scope Separation:** Third-party photography, satellite textures, fonts, and software dependencies remain governed by their own respective licenses listed below and in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md). Sample photographs and Earth textures have been locally resized, tiled, and WebP-encoded for responsive web delivery; all modified derivatives of CC BY / CC BY-SA works remain under their respective Creative Commons licenses with original attribution preserved.

---

## 1. Runtime Software & Fonts

| Package | Purpose | License |
| --- | --- | --- |
| React / React DOM (`react`, `react-dom`) | UI rendering and component architecture | MIT |
| React Router (`react-router`) | Client-side routing | MIT |
| TanStack Query (`@tanstack/react-query`) | Asynchronous data caching and mutations | MIT |
| Three.js (`three`) | 3D Earth globe rendering, custom GLSL shaders, spherical camera | MIT |
| PhotoSwipe 5 (`photoswipe`) | High-resolution zoomable photo lightbox | MIT |
| GSAP (`gsap`, incl. ScrollTrigger) | Scroll choreography, spatial inertia, View Morph transitions | Webflow / GreenSock Standard "No Charge" License (non-OSI; free for commercial & non-commercial web apps, restricts competing no-code visual animation builders — see [gsap.com/standard-license](https://gsap.com/standard-license)) |
| Lucide React (`lucide-react`) | Line icon system | ISC |
| Hono & `@hono/node-server` | Backend HTTP API framework | MIT |
| Drizzle ORM (`drizzle-orm`) | Type-safe SQLite ORM | Apache-2.0 |
| `better-sqlite3` | Embedded SQLite (WAL + FTS5) engine | MIT |
| Sharp (`sharp`) | Image pipeline & WebP derivative generation (runtime `libvips`: LGPL-3.0-or-later) | Apache-2.0 (libvips: LGPL-3.0-or-later) |
| ExifTool Vendored (`exiftool-vendored`) | EXIF / capture date / GPS metadata extraction | MIT (Perl ExifTool: Artistic / GPL-1.0-or-later) |
| `heic-convert` | Built-in HEIC/HEIF WASM fallback decoder (runtime `libheif-js`: LGPL-3.0) | ISC (libheif-js: LGPL-3.0) |
| Zod (`zod`), `file-type`, `ulid`, `tsx` | Runtime schema validation, MIME sniffing, IDs, TypeScript runtime | MIT |
| `@fontsource-variable/inter` | Latin sans-serif typography (The Inter Project Authors) | SIL OFL 1.1 |
| `@fontsource-variable/noto-sans-sc` | Simplified Chinese sans-serif typography (Google Inc.) | SIL OFL 1.1 |
| `@fontsource/noto-serif-sc` (incl. WOFF2 subsets in `src/styles/fonts/`) | Simplified Chinese serif display typography (Google Inc.) | SIL OFL 1.1 |

---

## 2. Sample Photography (Wikimedia Commons & NASA)

All sample photographs in `public/media/` are used strictly for Demo Mode and isolated testing. None of these images represent private user archives. Each image was resized and WebP-encoded (with EXIF stripped) for responsive browser display.

- **Earth night overview (`public/media/globe/`)**: NASA Goddard Space Flight Center · Public domain (`PD-USGov-NASA`) · [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Black_Marble_-_Asia_and_Australia_(8246893143).jpg)

| Asset ID | Original File | Author | License | Source |
| --- | --- | --- | --- | --- |
| `daily-01` | Cup of coffee with latte art 2016.jpg | Abdulrohmatt | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Cup_of_coffee_with_latte_art_2016.jpg) |
| `daily-02` | Moni Preveli Cat 01.JPG | Uoaei1 | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Moni_Preveli_Cat_01.JPG) |
| `daily-03` | Black-White-Cat-Sitia-Crete-2.jpg | Petro Stelte | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Black-White-Cat-Sitia-Crete-2.jpg) |
| `daily-04` | Kali July 2026-5 filtered.jpg | Alvesgaspar | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Kali_July_2026-5_filtered.jpg) |
| `daily-05` | Interior of New Edition Bookshop September 2025.jpg | Nick-D | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Interior_of_New_Edition_Bookshop_September_2025.jpg) |
| `daily-06` | Thirsk MMB 01 A170 Sutton Road.jpg | mattbuck (category) | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Thirsk_MMB_01_A170_Sutton_Road.jpg) |
| `daily-07` | Bacon butty and mug of tea at Copsale Hall, Nuthurst, West Sussex, England.jpg | Acabashi | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Bacon_butty_and_mug_of_tea_at_Copsale_Hall,_Nuthurst,_West_Sussex,_England.jpg) |
| `daily-08` | Münster, Aasee, Restaurants -- 2019 -- 3464-8.jpg | Dietmar Rabich | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:M%C3%BCnster,_Aasee,_Restaurants_--_2019_--_3464-8.jpg) |
| `flight-01` | Sunset on plane (Unsplash).jpg | Jacky Lo hclojacky | CC0 | [Commons](https://commons.wikimedia.org/wiki/File:Sunset_on_plane_(Unsplash).jpg) |
| `flight-02` | Sunset from a plane (Unsplash).jpg | Paul-Vincent Roll paviro | CC0 | [Commons](https://commons.wikimedia.org/wiki/File:Sunset_from_a_plane_(Unsplash).jpg) |
| `flight-03` | View from the airplane window.jpg | Արման Բարսեղյան | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:View_from_the_airplane_window.jpg) |
| `flight-04` | Embraer 190 - Wing and winglet at sunset.jpg | PierreSelim | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Embraer_190_-_Wing_and_winglet_at_sunset.jpg) |
| `flight-05` | Clouds from Airplane window.jpg | JaneDubrov | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Clouds_from_Airplane_window.jpg) |
| `flight-06` | Washington Dulles International Airport at Dusk.jpg | Joe Ravi (Shutterstock iStock Dreamstime) | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Washington_Dulles_International_Airport_at_Dusk.jpg) |
| `flight-07` | Suvarnabhumi Airport Terminal E interior at dusk.jpg | Grendelkhan | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Suvarnabhumi_Airport_Terminal_E_interior_at_dusk.jpg) |
| `flight-08` | Sunrise above Chiang Mai.jpg | Tomas Forgac | Public domain | [Commons](https://commons.wikimedia.org/wiki/File:Sunrise_above_Chiang_Mai.jpg) |
| `guangzhou-01` | Guangzhou at night - 2017.jpg | Dairui Chen tallnut | CC0 | [Commons](https://commons.wikimedia.org/wiki/File:Guangzhou_at_night_-_2017.jpg) |
| `guangzhou-02` | Canton Tower at night Guangzhou 2024 dllu.jpg | Daniel Lu (User:dllu) | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Canton_Tower_at_night_Guangzhou_2024_dllu.jpg) |
| `guangzhou-03` | Guangzhou-Huadu Plain and Mount Baiyun Aerial View from Tianhe.jpg | User:Pulsarwind | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Guangzhou-Huadu_Plain_and_Mount_Baiyun_Aerial_View_from_Tianhe.jpg) |
| `guangzhou-04` | Jinshazhou Pearl River Bridge, Guangzhou 20220710-B.jpg | Tim Wu | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Jinshazhou_Pearl_River_Bridge,_Guangzhou_20220710-B.jpg) |
| `guangzhou-05` | Sun Yat-sen Memorial Hall view.JPG | Fredlyfish4 | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Sun_Yat-sen_Memorial_Hall_view.JPG) |
| `guangzhou-06` | An Office Building (239626041).jpeg | Kehan Chen | CC BY 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:An_Office_Building_(239626041).jpeg) |
| `hangzhou-01` | 20090524 Hangzhou West Lake 7531.jpg | Jakub Hałun | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:20090524_Hangzhou_West_Lake_7531.jpg) |
| `hangzhou-02` | West Lake Pavilion and Water Lilies, Hangzhou 120529 1.jpg | DXR | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:West_Lake_Pavilion_and_Water_Lilies,_Hangzhou_120529_1.jpg) |
| `hangzhou-03` | Leifeng Pagoda 雷峰塔 - panoramio.jpg | lienyuan lee | CC BY 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Leifeng_Pagoda_%E9%9B%B7%E5%B3%B0%E5%A1%94_-_panoramio.jpg) |
| `hangzhou-04` | Leifeng Pagoda DJI 0593 (2).jpg | David290 | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Leifeng_Pagoda_DJI_0593_(2).jpg) |
| `hangzhou-05` | Lotus flower at West Lake, Hangzhou (2790886703).jpg | Peter Dowley from Dubai, United Arab Emirates | CC BY 2.0 | [Commons](https://commons.wikimedia.org/wiki/File:Lotus_flower_at_West_Lake,_Hangzhou_(2790886703).jpg) |
| `hangzhou-06` | Hangzhou-Westsee-04-Lotus-2012-gje.jpg | Gerd Eichmann | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Hangzhou-Westsee-04-Lotus-2012-gje.jpg) |
| `hangzhou-07` | 202308 West Lake Lotus Root Starch with Osmanthus Topping.jpg | MNXANL | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:202308_West_Lake_Lotus_Root_Starch_with_Osmanthus_Topping.jpg) |
| `hk-01` | Hong Kong, Part 3 - HongKong8643.jpg | lumoplank | CC0 | [Commons](https://commons.wikimedia.org/wiki/File:Hong_Kong,_Part_3_-_HongKong8643.jpg) |
| `hk-02` | HK Harbour at Dusk 20110805.jpg | momo from Hong Kong | CC BY 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:HK_Harbour_at_Dusk_20110805.jpg) |
| `hk-03` | Hong Kong Skyscrapers.jpg | Estial | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Hong_Kong_Skyscrapers.jpg) |
| `hk-04` | 13-08-09-hongkong-by-RalfR-026.jpg | Ralf Roletschek | CC BY 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:13-08-09-hongkong-by-RalfR-026.jpg) |
| `hk-05` | Hong Kong night street 2.jpg | Wilfredor | CC0 | [Commons](https://commons.wikimedia.org/wiki/File:Hong_Kong_night_street_2.jpg) |
| `hk-06` | Neon Nights in Kowloon, Hong Kong (April 2012) - 7547589944.png | Mark Pegrum | CC BY 2.0 | [Commons](https://commons.wikimedia.org/wiki/File:Neon_Nights_in_Kowloon,_Hong_Kong_(April_2012)_-_7547589944.png) |
| `hk-07` | Cars crossing intersection on Nathan Road during heavy rain.jpg | Benlisquare | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Cars_crossing_intersection_on_Nathan_Road_during_heavy_rain.jpg) |
| `hk-08` | HongKong market amk.jpg | AngMoKio | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:HongKong_market_amk.jpg) |
| `hk-09` | 13-08-09-peak-by-RalfR-04.jpg | Ralf Roletschek | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:13-08-09-peak-by-RalfR-04.jpg) |
| `macau-01` | Restos de la Catedral de San Pablo, Macao, 2013-08-08, DD 41.jpg | Diego Delso | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Restos_de_la_Catedral_de_San_Pablo,_Macao,_2013-08-08,_DD_41.jpg) |
| `macau-02` | Restos de la Catedral de San Pablo, Macao, 2013-08-08, DD 30.jpg | Diego Delso | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Restos_de_la_Catedral_de_San_Pablo,_Macao,_2013-08-08,_DD_30.jpg) |
| `macau-03` | Santa Casa de Misericordia, Macao, 2013-08-08, DD 01.jpg | Diego Delso | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Santa_Casa_de_Misericordia,_Macao,_2013-08-08,_DD_01.jpg) |
| `macau-04` | Senado Square, Macau (5235016236).jpg | Rob Young from United Kingdom | CC BY 2.0 | [Commons](https://commons.wikimedia.org/wiki/File:Senado_Square,_Macau_(5235016236).jpg) |
| `macau-05` | Templo de A-Má, Macao, 2013-08-08, DD 05.jpg | Diego Delso | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Templo_de_A-M%C3%A1,_Macao,_2013-08-08,_DD_05.jpg) |
| `macau-06` | Templo de A-Má, Macao, 2013-08-08, DD 02.jpg | Diego Delso | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Templo_de_A-M%C3%A1,_Macao,_2013-08-08,_DD_02.jpg) |
| `macau-07` | Lago Nam Van, Macao, 2013-08-08, DD 03.jpg | Diego Delso | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Lago_Nam_Van,_Macao,_2013-08-08,_DD_03.jpg) |
| `macau-08` | Macau Tower and Sai Van Bridge during Blue Hour.jpg | Jayden Chao | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Macau_Tower_and_Sai_Van_Bridge_during_Blue_Hour.jpg) |
| `macau-09` | Senado Square, Macau - 20101117.jpg | Jacklee. | CC BY-SA 3.0 | [Commons](https://commons.wikimedia.org/wiki/File:Senado_Square,_Macau_-_20101117.jpg) |
| `songshan-01` | Song Shan 16.jpg | Gary Todd | CC0 | [Commons](https://commons.wikimedia.org/wiki/File:Song_Shan_16.jpg) |
| `songshan-02` | Song Shan 01 (Song Mountain).jpg | Gary Todd | CC0 | [Commons](https://commons.wikimedia.org/wiki/File:Song_Shan_01_(Song_Mountain).jpg) |
| `songshan-03` | Hikers in Taishi Shan Jingqu on Song Shan.jpg | Woudloper | CC BY-SA 4.0 | [Commons](https://commons.wikimedia.org/wiki/File:Hikers_in_Taishi_Shan_Jingqu_on_Song_Shan.jpg) |
| `songshan-04` | Song Shan 09.jpg | Gary Todd | CC0 | [Commons](https://commons.wikimedia.org/wiki/File:Song_Shan_09.jpg) |
| `songshan-05` | Song Shan 03.jpg | Gary Todd | CC0 | [Commons](https://commons.wikimedia.org/wiki/File:Song_Shan_03.jpg) |
| `songshan-06` | Song Shan 04.jpg | Gary Todd | CC0 | [Commons](https://commons.wikimedia.org/wiki/File:Song_Shan_04.jpg) |

---

## 3. 3D Earth Offline Satellite Textures

All satellite textures in `public/textures/earth/` were locally downsampled, spatially tiled, and WebP-compressed for offline WebGL rendering with zero runtime map-server dependencies.

| Local Files | Resolution | Source & Author | License | Original Link |
| --- | :---: | --- | --- | --- |
| `public/textures/earth/earth-day-8k.webp` / `earth-day-4k.webp` / `earth-day-2k.webp` / `earth-day-1k.webp` / `tiles/day-8k-r{0..1}-c{0..3}.webp` | `8192×4096` (8K + 4×2 tiles) / `4K` / `2K` / `1K` | NASA Visible Earth · Blue Marble (Reto Stöckli / NASA GSFC; Robert Simmon) — downsampled & tiled from `21600×10800` source | Public domain (`PD-USGov-NASA`) | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Land_shallow_topo_2048.jpg) |
| `public/textures/earth/earth-east-asia-hd.webp` / `tiles/east-asia-r{0..1}-c{0..1}.webp` | `3000×2400` (East Asia `95°E–145°E, 10°N–50°N` 1:1 crop + 2×2 tiles) | NASA Visible Earth · Blue Marble (Reto Stöckli / NASA GSFC; Robert Simmon) — cropped 1:1 from `21600×10800` source | Public domain (`PD-USGov-NASA`) | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Land_shallow_topo_2048.jpg) |
| `public/textures/earth/earth-night-8k.webp` / `earth-night-4k.webp` / `earth-night-2k.webp` | `8192×4096` (8K) / `4K` / `2K` | Solar System Scope (based on NASA Black Marble / VIIRS data; resized & WebP-encoded) | CC BY 4.0 | [Solar System Scope](https://www.solarsystemscope.com/textures) |
| `public/textures/earth/earth-clouds-4k.webp` / `earth-clouds-2k.webp` | `4096×2048` (4K) / `2K` | Solar System Scope (based on NASA MODIS cloud data; resized & WebP-encoded) | CC BY 4.0 | [Solar System Scope](https://www.solarsystemscope.com/textures) |
| `public/textures/earth/earth-surface-4k.webp` / `earth-surface-2k.webp` | `4096×2048` (4K) / `2K` (packed land elevation / ocean / shelf channels) | NASA Visible Earth & cmglee (`Earth_dry_elevation.png`, derived from NASA Visible Earth topography & bathymetry) | Public domain (`PD-USGov-NASA`) | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Earth_dry_elevation.png) |

---

## 4. Built-in Memory Cinema Soundtracks (CC0 1.0 Universal)

The three built-in ambient soundtracks in `public/audio/cinema/` are 100% original programmatic compositions synthesized by [`scripts/build_cinema_audio.py`](./scripts/build_cinema_audio.py) and dedicated to the public domain under **CC0 1.0 Universal**.

| Local File | Theme Preset | Track Title | Duration / Tempo | Beat Markers | License |
| --- | --- | --- | :---: | :---: | --- |
| `public/audio/cinema/urban-light.wav` | Urban Light | City Lights | `40.00s · 108 BPM` | 19 bar markers | CC0 1.0 Universal |
| `public/audio/cinema/into-nature.wav` | Into Nature | Beyond the Mountains | `46.45s · 62 BPM` | 13 bar markers | CC0 1.0 Universal |
| `public/audio/cinema/everyday-moments.wav` | Everyday Moments | The Days We Keep | `46.83s · 82 BPM` | 17 bar markers | CC0 1.0 Universal |

---

## 5. Offline Gazetteer Reference Coordinates

`shared/gazetteer.ts` embeds public WGS-84 city/region reference centroids for offline location lookup without calling external geocoding APIs. The application explicitly distinguishes photo EXIF GPS, owner-confirmed coordinates, and city-level reference centroids.

---

## 6. Promotional Hero Visual (`docs/assets/00-launch-cover.webp`)

The repository hero cover (`docs/assets/00-launch-cover.webp`, downsampled & WebP-encoded from the original 4K Astra V2 cover) is an independent visual artwork excluded from Apache-2.0 source relicensing. Every third-party source asset appearing inside this cover is strictly **CC0 / Public Domain / CC BY** (zero CC BY-SA imagery):

- **Earth Night & Day Textures:**
  - NASA Earth Observatory / Joshua Stevens, Miguel Román, NASA GSFC, Suomi NPP VIIRS — [Black Marble 2016 D1 Grayscale](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/) (`PD-USGov-NASA`, East Asia night radiance crop; no NASA endorsement implied).
  - NASA Visible Earth — Blue Marble topography & surface mask (`PD-USGov-NASA`; no NASA endorsement implied).
  - [Solar System Scope](https://www.solarsystemscope.com/textures/) — cloud & night textures, recolored, mapped, and relit under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Filmstrip Ring Photographs (16 images, cropped, color-graded & 3D-projected):**
  - `hk-01`, `hk-05`, `flight-01`, `flight-02`, `songshan-01`, `songshan-02`, `songshan-05`, `guangzhou-01` (CC0 1.0)
  - `flight-08` (Public Domain)
  - `macau-04` (Rob Young, CC BY 2.0), `hangzhou-05` (Peter Dowley, CC BY 2.0), `hk-06` (Mark Pegrum, CC BY 2.0)
  - `hk-04` (Ralf Roletschek, CC BY 3.0), `guangzhou-06` (Kehan Chen, CC BY 3.0), `hk-02` (momo from Hong Kong, CC BY 3.0), `hangzhou-03` (lienyuan lee, CC BY 3.0)
  - Full Wikimedia Commons source links for all 16 photographs are listed in Section 2 above.
- **Typography:** Programmatic Latin wordmark plus rasterized local SIL OFL 1.1 fonts (Noto Serif SC, Noto Sans SC, Source Code Pro); no font files are redistributed inside the image.

---

## 7. Official Launch Film (*One Orbit* · 《留住那天的光》, 36s)

The 36-second official MOMENTS. 此刻 launch film (and its lightweight web-encoded GitHub presentation copy derived verbatim from `MOMENTS_Launch_Film_Final_1080p60.mp4` without altering shots, duration, or audio content) is an **independent promotional media work strictly excluded from the repository's Apache-2.0 software license**.

- **Launch Film License:** Licensed as a complete audiovisual adaptation under **[Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)](https://creativecommons.org/licenses/by-sa/4.0/)** (`Copyright 2026 daiz95526-lang`), satisfying the ShareAlike obligations of the CC BY-SA 3.0 / 4.0 sample photographs appearing inside the Public Edition UI screen captures (CC BY-SA 3.0 works are adapted compatibly under CC BY-SA 4.0). This license does not affect MOMENTS' original software source code (Apache-2.0) and does not grant rights to third-party trademarks or likenesses.
- **Included Photography (cropped, color-graded, 3D-projected, or captured inside the Public Edition UI):**
  - **Filmstrip & Full-Frame / Split-Screen (16 photographs — CC0 / Public Domain / CC BY 2.0 / CC BY 3.0):** `hk-01`, `hk-05`, `flight-01`, `flight-02`, `songshan-01`, `songshan-02`, `songshan-05`, `guangzhou-01` (CC0 1.0); `flight-08` (Public Domain); `macau-04` (Rob Young, CC BY 2.0), `hangzhou-05` (Peter Dowley, CC BY 2.0), `hk-06` (Mark Pegrum, CC BY 2.0); `hk-04` (Ralf Roletschek, CC BY 3.0), `guangzhou-06` (Kehan Chen, CC BY 3.0), `hk-02` (momo from Hong Kong, CC BY 3.0), `hangzhou-03` (lienyuan lee, CC BY 3.0).
  - **Public Edition UI Screen Captures (including CC BY-SA 3.0 / 4.0 photographs):** `macau-01` (Diego Delso, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)), `hangzhou-01` (Jakub Hałun, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)), `daily-01` (Abdulrohmatt, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), `hk-03` (Estial, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), plus gallery thumbnails from the audited Public Demo set listed in Section 2 above and on [`https://moments-public.pages.dev/credits.html`](https://moments-public.pages.dev/credits.html).
- **Earth Satellite Imagery:**
  - NASA Earth Observatory / Joshua Stevens, Miguel Román, NASA GSFC, Suomi NPP VIIRS — [Black Marble 2016 D1 Grayscale](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/) (500 m grid, East Asia crop for night radiance & bloom; Public Domain, no NASA endorsement implied).
  - NASA Visible Earth — Blue Marble topography, East Asia HD detail & land/sea surface mask (Public Domain, no NASA endorsement implied).
  - [Solar System Scope](https://www.solarsystemscope.com/textures/) — cloud & night textures, transcoded, recolored, mapped, and relit under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Original Soundtrack (*One Orbit*):** 100% programmatically synthesized original score and foley (no commercial music, third-party samples, or external audio libraries); included in the released film under CC BY-SA 4.0.
- **Typography:** Programmatic Latin wordmark plus rasterized local SIL OFL 1.1 fonts (Noto Serif SC, Noto Sans SC, Source Code Pro); no font software files are bundled or redistributed.
