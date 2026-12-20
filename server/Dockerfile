FROM node:22.14-alpine

WORKDIR /app

COPY server/package*.json ./server/
RUN cd server && npm ci --omit=dev && npm cache clean --force

COPY database/migrations ./database/migrations
COPY server/src ./server/src

WORKDIR /app/server
ENV NODE_ENV=production
USER node
EXPOSE 3000

CMD ["sh", "-c", "node src/scripts/migrate.js && exec node src/index.js"]
