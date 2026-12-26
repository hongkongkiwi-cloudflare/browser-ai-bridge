FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium xvfb x11vnc novnc websockify procps psmisc lsof ca-certificates fonts-liberation fonts-noto-color-emoji && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && npm install --no-save --ignore-scripts --omit=dev patchright-core@1.66.1
COPY src ./src
COPY public ./public
RUN sed -i 's/from "playwright-core"/from "patchright-core"/' src/browser/connection.js && chown node:node /app
COPY cloudflare/boot.sh cloudflare/service.mjs ./
USER node
ENV DISPLAY=:99 BROWSER_AI_PROVIDERS=gemini,muse BROWSER_AI_ASSUME_LOGGED_IN=1 HEADLESS=false PORT=3333
EXPOSE 8080 6080
CMD ["bash", "boot.sh"]
