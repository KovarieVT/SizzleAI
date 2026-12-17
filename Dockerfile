# Sizzle AI in one small image. Nothing to install: the server uses only what comes with Node.js.
FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY client ./client
# Accounts, chats, settings and uploaded pictures live in /data. Keep it on a volume.
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production HOST=0.0.0.0 PORT=7878 SIZZLE_DATA=/data
VOLUME /data
EXPOSE 7878
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:7878/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server/index.js"]
