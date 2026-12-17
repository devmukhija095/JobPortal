FROM node:22-bookworm-slim

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json

# Resolve Linux x64 optional native binaries (esbuild, lightningcss, tailwind oxide, napi-rs canvas) cleanly
RUN rm -f package-lock.json \
    && npm install --include=dev --no-audit --no-fund

RUN ./node_modules/.bin/playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/*

COPY apps apps

RUN npm run build \
    && npm prune --omit=dev \
    && npm cache clean --force

ENV NODE_ENV=production \
    PLAYWRIGHT_HEADLESS=true \
    BROWSER_CHANNEL= \
    PORT=4000

EXPOSE 4000

CMD ["node", "apps/api/dist/server.js"]
