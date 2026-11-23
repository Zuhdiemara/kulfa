# Kulfa as a container (assessment INF-2): the same code as the Cloudflare Worker, served by Node with PostgreSQL.
# Build:  docker build -t kulfa .
# Run:    docker run -p 8080:8080 -e DATABASE_URL=postgres://… -e APP_ENV=production -e AUTH_MODE=oidc … kulfa
# Node 24 runs the TypeScript sources directly (type stripping); there is no build step and no bundler.
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:24-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY server ./server
COPY public ./public
COPY migrations ./migrations
# Run as the unprivileged node user; documents go to object storage (S3_*) or a mounted volume (DOCS_DIR).
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/node.ts"]
