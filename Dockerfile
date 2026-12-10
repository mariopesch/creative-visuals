# syntax=docker/dockerfile:1
# Lichtwerk as a small Node server: the web app plus the game relay for the phone controllers.
#
#   docker build -t lichtwerk .
#   docker run -p 3000:3000 lichtwerk
#   docker run -p 3000:3000 -e LICHTWERK_PUBLIC_URL=http://192.168.1.20:3000 lichtwerk   # address for the QR code
#
# The app is plain JavaScript (no native modules), so it is built once on the build machine's own
# platform and only the small runtime stage is made per target platform (amd64, arm64).

FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN LICHTWERK_STANDALONE=1 npm run build

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO /dev/null http://127.0.0.1:3000/api/game/info || exit 1
CMD ["node", "server.js"]
