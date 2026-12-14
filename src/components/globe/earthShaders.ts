/**
 * Phase 08.2.1 Photorealistic Earth, Rayleigh Atmosphere & Layered Cloud GLSL Shaders.
 *
 * Original implementation calibrated for MOMENTS. Ambient Spatial Archive:
 * - Supports 8K/4K/2K global NASA Blue Marble + on-demand seamless 21K-equivalent East Asia HD patch.
 * - Physically calibrated daylight exposure, luminous sapphire oceans, and matte mountain relief.
 * - Projected cloud shadows onto surface + separate sunlit translucent cloud sphere.
 * - Multi-layer Rayleigh-inspired blue atmospheric limb scattering & warm twilight terminator.
 */

export const EARTH_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const EARTH_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uDayMap;
  uniform sampler2D uDayHdMap;
  uniform vec4 uDayTileMask0; // North row (v >= 0.5) cols 0..3 fade [0..1]
  uniform vec4 uDayTileMask1; // South row (v < 0.5) cols 0..3 fade [0..1]
  uniform float uDayHdReady;  // 1.0 when uDayHdMap has at least one uploaded 8K tile
  uniform sampler2D uNightMap;
  uniform sampler2D uSurfaceMap;
  uniform sampler2D uCloudMap;
  uniform sampler2D uRegionalMap;
  uniform vec4 uRegionalBounds; // (uMin, vMin, uMax, vMax) for East Asia 21K-native patch
  uniform vec4 uRegionalTileMask; // 2x2 tiles [r0c0, r0c1, r1c0, r1c1] fade [0..1]
  uniform float uRegionalReady;
  uniform float uCloudOpacity;
  uniform float uCloudOffsetU;
  uniform vec3 uSunDir;
  uniform vec3 uAmbientTint;
  uniform float uTexReady;
  uniform float uSurfaceReady;
  uniform float uNightBoost;
  uniform vec2 uSurfTexel;
  uniform float uDitherStrength;
  uniform float uOpticalRefinement;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  // Interleaved Gradient Noise (Jimenez 2014) for sub-LSB 8-bit de-banding
  float ignNoise(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  float readDayTileMask(int row, int col) {
    vec4 rowVec = (row == 0) ? uDayTileMask0 : uDayTileMask1;
    if (col == 0) return rowVec.x;
    if (col == 1) return rowVec.y;
    if (col == 2) return rowVec.z;
    return rowVec.w;
  }

  float readRegionalTileMask(int row, int col) {
    if (row == 0) return (col == 0) ? uRegionalTileMask.x : uRegionalTileMask.y;
    return (col == 0) ? uRegionalTileMask.z : uRegionalTileMask.w;
  }

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // Calm atmospheric dark-sapphire placeholder while textures stream in
    if (uTexReady < 0.01) {
      float ndl = max(dot(N, L), 0.0);
      float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
      vec3 baseCol = mix(vec3(0.03, 0.06, 0.12), vec3(0.09, 0.19, 0.34), ndl);
      baseCol += vec3(0.32, 0.62, 1.0) * fresnel * (0.35 + 0.55 * ndl);
      gl_FragColor = vec4(baseCol, 1.0);
      return;
    }

    vec3 dayTex = texture2D(uDayMap, vUv).rgb;

    // Cesium-inspired 4x2 spatial 8K tile overlay with zero-seam neighbor-aware edge blending:
    // Feathering applies ONLY against currently unloaded neighbor tiles (preventing black mipmap bleed);
    // once adjacent tiles land, blend weight reaches 1.0 seamlessly across tile boundaries.
    if (uDayHdReady > 0.01) {
      float uWrap = fract(vUv.x);
      float vClamped = clamp(vUv.y, 0.0, 0.99999);
      int col = int(clamp(floor(uWrap * 4.0), 0.0, 3.0));
      int row = (vClamped >= 0.5) ? 0 : 1;
      float curMask = readDayTileMask(row, col);
      if (curMask > 0.005) {
        vec2 lt = vec2(fract(uWrap * 4.0), fract(vClamped * 2.0));
        int leftCol = (col == 0) ? 3 : (col - 1);
        int rightCol = (col == 3) ? 0 : (col + 1);
        float leftMask = readDayTileMask(row, leftCol);
        float rightMask = readDayTileMask(row, rightCol);
        float otherRowMask = readDayTileMask(1 - row, col);

        float edgeL = mix(smoothstep(0.003, 0.022, lt.x), 1.0, leftMask);
        float edgeR = mix(smoothstep(0.003, 0.022, 1.0 - lt.x), 1.0, rightMask);
        // Only the equator seam (lt.y near 0 for north row, lt.y near 1 for south row) borders another tile
        float eqDist = (row == 0) ? lt.y : (1.0 - lt.y);
        float edgeEq = mix(smoothstep(0.003, 0.022, eqDist), 1.0, otherRowMask);

        float tileBlend = curMask * edgeL * edgeR * edgeEq;
        if (tileBlend > 0.005) {
          vec3 hdTex = texture2D(uDayHdMap, vUv).rgb;
          dayTex = mix(dayTex, hdTex, tileBlend);
        }
      }
    }

    // Seamless viewport-first 21K-equivalent East Asia 2x2 regional HD tile blend
    if (uRegionalReady > 0.01) {
      vec2 rUv = (vUv - uRegionalBounds.xy) / (uRegionalBounds.zw - uRegionalBounds.xy);
      if (rUv.x > 0.0 && rUv.x < 1.0 && rUv.y > 0.0 && rUv.y < 1.0) {
        int rCol = (rUv.x < 0.5) ? 0 : 1;
        int rRow = (rUv.y >= 0.5) ? 0 : 1;
        float rMask = readRegionalTileMask(rRow, rCol);
        if (rMask > 0.005) {
          vec2 rLt = vec2(fract(rUv.x * 2.0), fract(rUv.y * 2.0));
          float hNeighbor = readRegionalTileMask(rRow, 1 - rCol);
          float vNeighbor = readRegionalTileMask(1 - rRow, rCol);

          // Inner split borders feather ONLY until the sibling tile lands
          float hSplitDist = (rCol == 0) ? (1.0 - rLt.x) : rLt.x;
          float vSplitDist = (rRow == 0) ? rLt.y : (1.0 - rLt.y);
          float innerH = mix(smoothstep(0.004, 0.028, hSplitDist), 1.0, hNeighbor);
          float innerV = mix(smoothstep(0.004, 0.028, vSplitDist), 1.0, vNeighbor);

          // Outer regional boundary feather seamlessly blends into 8K/4K/2K global earth
          float fx = smoothstep(0.0, 0.045, rUv.x) * smoothstep(1.0, 0.955, rUv.x);
          float fy = smoothstep(0.0, 0.045, rUv.y) * smoothstep(1.0, 0.955, rUv.y);
          float patchMask = fx * fy * innerH * innerV * rMask * uRegionalReady;
          if (patchMask > 0.005) {
            vec3 regTex = texture2D(uRegionalMap, rUv).rgb;
            dayTex = mix(dayTex, regTex, patchMask);
          }
        }
      }
    }

    vec3 nightTex = texture2D(uNightMap, vUv).rgb;
    vec3 surf = texture2D(uSurfaceMap, vUv).rgb;

    float landElev = surf.r * uSurfaceReady;
    float oceanMask = smoothstep(0.35, 0.65, surf.g) * uSurfaceReady;
    float shelf = surf.b * uSurfaceReady;

    // Oblique micro-topographic relief shading on continents only
    float eR = texture2D(uSurfaceMap, vUv + vec2(uSurfTexel.x, 0.0)).r;
    float eL = texture2D(uSurfaceMap, vUv - vec2(uSurfTexel.x, 0.0)).r;
    float eU = texture2D(uSurfaceMap, vUv + vec2(0.0, uSurfTexel.y)).r;
    float eD = texture2D(uSurfaceMap, vUv - vec2(0.0, uSurfTexel.y)).r;

    vec3 upAxis = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 T = normalize(cross(upAxis, N));
    vec3 B = cross(N, T);
    float ndv = max(dot(N, V), 0.0);
    // In High/Ultra, softly attenuate relief at grazing limb angles to keep horizon silhouette razor-clean
    float limbReliefDamp = mix(1.0, smoothstep(0.06, 0.34, ndv), uOpticalRefinement);
    float reliefStrength = (1.0 - oceanMask) * mix(1.45, 1.62, uOpticalRefinement) * limbReliefDamp * uSurfaceReady;
    vec3 bumpedN = normalize(N + (T * (eL - eR) + B * (eD - eU)) * reliefStrength);

    float rawNdl = dot(N, L);
    float bumpedNdl = dot(bumpedN, L);

    // Subtle cloud shadow projected onto Earth's surface beneath independent cloud layer
    float cloudShadow = 0.0;
    if (uCloudOpacity > 0.01) {
      vec2 shadowUv = vec2(fract(vUv.x + uCloudOffsetU - 0.0022), clamp(vUv.y - 0.0014, 0.0, 1.0));
      cloudShadow = texture2D(uCloudMap, shadowUv).r * uCloudOpacity * smoothstep(-0.05, 0.35, rawNdl);
    }
    float shadowAtten = 1.0 - cloudShadow * 0.34;

    // Luminous natural day / twilight / night transition
    float dayFactor = smoothstep(-0.14, 0.22, rawNdl);
    float sunDiffuse = pow(clamp(bumpedNdl * 0.96 + 0.08, 0.0, 1.0), 0.80);
    vec3 sunTint = vec3(1.04, 1.01, 0.97);
    vec3 skyBounce = vec3(0.11, 0.17, 0.28) * (0.35 + 0.65 * dayFactor);

    // Land: crisp natural orbital exposure with subtle altitude ridge highlight
    vec3 landLit = dayTex * (sunTint * (0.20 + 0.98 * sunDiffuse) * shadowAtten + skyBounce * 0.45);
    landLit *= (1.0 + landElev * 0.09 * max(bumpedNdl, 0.0));

    // Ocean: luminous orbital sapphire with shallow continental shelf nuance + physical solar glint
    float oceanDiff = pow(clamp(rawNdl * 0.95 + 0.08, 0.0, 1.0), 0.85);
    vec3 oceanBase = dayTex * mix(0.95, 1.14, shelf) * (0.24 + 0.94 * oceanDiff) * shadowAtten;
    oceanBase += vec3(0.03, 0.09, 0.18) * dayFactor;

    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float sunGlint = pow(ndh, 52.0) * 0.40 * smoothstep(0.0, 0.32, rawNdl) * shadowAtten;
    float broadSheen = pow(ndh, 11.0) * 0.12 * smoothstep(-0.05, 0.40, rawNdl) * shadowAtten;
    float oceanFresnel = pow(1.0 - ndv, 3.2) * 0.28 * (0.30 + 0.70 * dayFactor);
    vec3 oceanLit = oceanBase
      + vec3(0.86, 0.92, 1.0) * sunGlint
      + vec3(0.28, 0.56, 0.92) * (broadSheen + oceanFresnel);

    vec3 litDay = mix(landLit, oceanLit, oceanMask);

    // Subtle atmospheric aerial perspective wash over the sunlit hemisphere
    float viewGrazing = 1.0 - ndv;
    vec3 skyHazeColor = mix(vec3(0.32, 0.62, 0.98), uAmbientTint, 0.12);
    litDay = mix(litDay, skyHazeColor, (0.045 + pow(viewGrazing, 2.8) * 0.30) * dayFactor);

    // Warm sunset / twilight scattering band across the solar terminator
    float twilight = exp(-pow((rawNdl - 0.005) / 0.105, 2.0));
    vec3 twilightGlow = vec3(0.96, 0.44, 0.19) * twilight * (0.24 + 0.18 * viewGrazing);

    // Night hemisphere: deep cobalt night earth + crisp golden NASA Black Marble city lights
    vec3 nightBase = dayTex * 0.065 + vec3(0.015, 0.025, 0.048);
    float cityLuma = max(nightTex.r, max(nightTex.g, nightTex.b));
    float cityStrength = smoothstep(0.05, 0.38, cityLuma);
    vec3 cityLights = nightTex * cityStrength * vec3(1.26, 1.00, 0.72) * uNightBoost;
    vec3 nightSide = nightBase + cityLights * (1.0 - oceanMask * 0.80);

    vec3 color = mix(nightSide, litDay, dayFactor) + twilightGlow;

    // On-surface Rayleigh atmospheric limb scattering (vivid sunlit azure, calm dusk indigo on night side)
    float sunAtmo = smoothstep(-0.28, 0.42, rawNdl);
    float limbPrimary = pow(viewGrazing, 3.0);
    float limbSharp = pow(viewGrazing, 6.2);
    vec3 dayAtmo = mix(vec3(0.30, 0.64, 1.0), uAmbientTint, 0.12);
    vec3 nightAtmo = vec3(0.09, 0.20, 0.42);
    vec3 atmoColor = mix(nightAtmo, dayAtmo, sunAtmo);
    color += atmoColor * (limbPrimary * mix(0.24, 0.62, sunAtmo) + limbSharp * mix(0.10, 0.34, sunAtmo));

    // Smooth fade-in once textures decode
    vec3 placeholderCol = vec3(0.05, 0.10, 0.18) + atmoColor * limbPrimary * 0.42;
    color = mix(placeholderCol, color, uTexReady);

    // Gentle photographic filmic curve preserving midtone vibrancy & bright highlights
    color = pow(max(color, vec3(0.0)), vec3(0.95));
    color = (color * 1.12) / (color * 0.68 + vec3(0.94));

    // Sub-LSB optical dithering in High/Ultra eliminates 8-bit dark-ocean & terminator banding
    if (uDitherStrength > 0.01) {
      float dither = (ignNoise(gl_FragCoord.xy) - 0.5) / 255.0;
      color = clamp(color + vec3(dither * uDitherStrength), vec3(0.0), vec3(1.0));
    }

    gl_FragColor = vec4(color, 1.0);
  }
`;

export const CLOUDS_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const CLOUDS_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uCloudMap;
  uniform vec3 uSunDir;
  uniform float uCloudOpacity;
  uniform float uCloudOffsetU;
  uniform float uOpticalRefinement;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    if (uCloudOpacity < 0.005) discard;

    vec2 uv = vec2(fract(vUv.x + uCloudOffsetU), vUv.y);
    float density = texture2D(uCloudMap, uv).r;
    // Soft cloud wisps threshold so clear skies stay crystal transparent
    float alpha = smoothstep(0.14, 0.78, density) * uCloudOpacity;
    if (alpha < 0.005) discard;

    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    float ndl = dot(N, L);
    float dayFactor = smoothstep(-0.16, 0.28, ndl);
    float twilight = exp(-pow((ndl - 0.01) / 0.11, 2.0));

    // Sunlit clouds are crisp warm white; twilight clouds catch soft peach-gold; night clouds stay subtle indigo
    vec3 dayCloud = vec3(0.97, 0.98, 1.0) * (0.42 + 0.62 * max(ndl, 0.0));
    // Subtle sunlit volumetric sheen along grazing cloud edges in High/Ultra
    float cloudSheen = pow(1.0 - max(dot(N, V), 0.0), 2.4) * smoothstep(0.0, 0.5, density) * max(ndl, 0.0);
    dayCloud += vec3(0.08, 0.09, 0.11) * cloudSheen * uOpticalRefinement;
    vec3 nightCloud = vec3(0.08, 0.12, 0.22);
    vec3 col = mix(nightCloud, dayCloud, dayFactor) + vec3(0.95, 0.56, 0.34) * twilight * 0.28;

    // Slight atmospheric tint near horizon limb
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    col = mix(col, vec3(0.46, 0.72, 1.0), rim * 0.34 * dayFactor);

    // Soften night-side cloud alpha so Black Marble city lights shine cleanly through
    float finalAlpha = alpha * mix(0.28, 1.0, dayFactor);
    gl_FragColor = vec4(col, finalAlpha);
  }
`;

export const ATMOSPHERE_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

export const ATMOSPHERE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform vec3 uSunDir;
  uniform vec3 uAmbientTint;
  uniform float uDitherStrength;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  float ignNoiseAtmo(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 L = normalize(uSunDir);

    // BackSide outer atmosphere shell (radius 1.072): smooth optical-depth exponential falloff
    // No thick solid outline: peaks softly right outside the horizon and fades smoothly into space
    float rimRaw = clamp(0.66 + dot(N, V), 0.0, 1.0);
    float innerHalo = pow(rimRaw, 4.2) * 0.82;
    float outerMist = pow(rimRaw, 8.0) * 0.42;

    float ndl = dot(N, L);
    float sunSide = smoothstep(-0.32, 0.48, ndl);
    float twilight = exp(-pow((ndl - 0.02) / 0.18, 2.0));

    vec3 dayAtmo = mix(vec3(0.28, 0.62, 1.0), uAmbientTint, 0.10);
    vec3 nightAtmo = vec3(0.10, 0.24, 0.52);
    vec3 twilightAtmo = vec3(0.88, 0.48, 0.26);

    vec3 col = mix(nightAtmo, dayAtmo, sunSide) + twilightAtmo * twilight * 0.16;
    float alpha = (innerHalo + outerMist) * mix(0.26, 0.92, sunSide);
    if (uDitherStrength > 0.01) {
      float d = (ignNoiseAtmo(gl_FragCoord.xy) - 0.5) / 255.0;
      alpha = clamp(alpha + d * uDitherStrength * 0.8, 0.0, 0.92);
    }

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
  }
`;
