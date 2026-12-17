FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PLAYWRIGHT_HEADLESS=true \
    BROWSER_CHANNEL= \
    PORT=4000

WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json

RUN npm ci

RUN ./node_modules/.bin/playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/*

COPY apps apps

RUN npm run build \
    && npm prune --omit=dev \
    && npm cache clean --force

EXPOSE 4000

CMD ["node", "apps/api/dist/server.js"]
