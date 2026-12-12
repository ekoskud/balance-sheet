FROM node:22-slim

WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=5000 HOST=0.0.0.0

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

# The SQLite database lives in /data. Mount a volume there to keep it.
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME ["/data"]
EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
