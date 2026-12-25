FROM node:22-alpine
WORKDIR /game
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server/index.js ./server/
COPY src/roomEngine.js src/config.js src/maps.js src/surfaces.js src/stations.js ./src/
USER node
EXPOSE 2567
CMD ["node", "server/index.js"]
