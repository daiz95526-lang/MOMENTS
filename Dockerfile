# syntax=docker/dockerfile:1
FROM node:24.16-bookworm-slim AS node-base
WORKDIR /app

FROM node-base AS build
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3-venv make g++ \
    && rm -rf /var/lib/apt/lists/*
ENV npm_config_jobs=1 SHARP_IGNORE_GLOBAL_LIBVIPS=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig*.json vite.config.ts ./
COPY src ./src
COPY shared ./shared
COPY public/favicon.svg ./public/favicon.svg
COPY public/textures ./public/textures
COPY public/audio ./public/audio
ENV NODE_OPTIONS=--max-old-space-size=1536
# Private Edition (API mode): never contains Sample media.
RUN VITE_DATA_MODE=api npm run build \
    && test -f dist/index.html \
    && test ! -e dist/media \
    && test ! -e public/media
# Public Edition (Sample mode): fully static, built after the private bundle so
# the two Vite builds never run concurrently on small build hosts.
COPY public/media ./public/media
RUN VITE_DATA_MODE=sample npx vite build --outDir dist-public \
    && test -f dist-public/index.html \
    && test -d dist-public/media \
    && test ! -e dist/media \
    && rm -rf public/media
COPY deploy/requirements-heic.txt /tmp/requirements-heic.txt
# Install optional fast Python pillow-heif decoder on x86_64 (hash-verified wheels);
# on other architectures (e.g. arm64), MOMENTS automatically uses built-in heic-convert WASM.
RUN mkdir -p /opt/moments-heic/bin \
    && if [ "$(uname -m)" = "x86_64" ]; then \
         python3 -m venv /opt/moments-heic \
         && /opt/moments-heic/bin/pip install --disable-pip-version-check --no-cache-dir \
            --only-binary=:all: --require-hashes -r /tmp/requirements-heic.txt; \
       fi \
    && npm prune --omit=dev --no-audit --no-fund

FROM node-base AS api
RUN apt-get update \
    && apt-get install -y --no-install-recommends perl python3 \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /state/archive \
    && chown -R 1000:1000 /state \
    && chmod 0700 /state /state/archive
ENV NODE_ENV=production LANG=C.UTF-8 PATH=/opt/moments-heic/bin:$PATH \
    TSX_DISABLE_CACHE=1 PYTHONDONTWRITEBYTECODE=1
COPY --from=build /opt/moments-heic /opt/moments-heic
COPY --from=build /app/node_modules ./node_modules
COPY package.json tsconfig.server.json ./
COPY server ./server
COPY shared ./shared
COPY scripts/backup_local.ts ./scripts/backup_local.ts
COPY scripts/restore_local.ts ./scripts/restore_local.ts
COPY scripts/set_password.ts ./scripts/set_password.ts
USER 1000:1000
ENTRYPOINT ["/bin/sh", "-c", "umask 077; exec \"$@\"", "moments"]
CMD ["node", "--import", "tsx", "server/index.ts"]

FROM caddy:2.11.2-alpine AS caddy-base
# Strip file capabilities (cap_net_bind_service) from /usr/bin/caddy so it runs
# cleanly under cap_drop=ALL + no-new-privileges as non-root UID 1000 on ports >1024.
RUN cp /usr/bin/caddy /usr/bin/caddy.nocap \
    && mv /usr/bin/caddy.nocap /usr/bin/caddy \
    && chmod 0755 /usr/bin/caddy \
    && touch /data/.moments-caddy \
    && chown -R 1000:1000 /data \
    && chmod 0700 /data

FROM caddy-base AS proxy
COPY --from=build /app/dist /srv/web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
USER 1000:1000
ENTRYPOINT ["/bin/sh", "-c", "umask 077; exec \"$@\"", "moments"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]

# Public Edition: static Sample build only, no backend upstream, no archive mount.
FROM caddy-base AS public
COPY --from=build /app/dist-public /srv/public
COPY deploy/Caddyfile.public /etc/caddy/Caddyfile
USER 1000:1000
ENTRYPOINT ["/bin/sh", "-c", "umask 077; exec \"$@\"", "moments"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]

# Export the Public Edition for static hosting: docker build --target public-dist -o out .
FROM scratch AS public-dist
COPY --from=build /app/dist-public /
