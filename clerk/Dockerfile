# The clerk image for people who build with Docker (context = the repo root: `docker build -f clerk/Dockerfile -t finding-clerk .`).
# The published image is built without Docker by clerk/image/build.mjs (byte-reproducible, same base by digest, same files); this file
# gives the same filesystem. Run:
#   docker run -d --name clerk -v $HOME/.config/finding/clerk.json:/keys/clerk.json:ro -v clerk-data:/data \
#     -e FOF_RPC=<rpc> -e FOF_NOTARY_URL=<notary> -e ANTHROPIC_API_KEY finding-clerk
FROM docker.io/library/node:20.20.2-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0
WORKDIR /app/clerk
COPY clerk/package.json clerk/package-lock.json ./
RUN npm ci --omit=dev --omit=peer --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY clerk/bin ./bin
COPY clerk/lib ./lib
COPY templates/*-*.json ./templates/
COPY program/idl/finding.json ./vendor/finding.json
COPY vendor/apostille/apostille.json ./vendor/apostille.json
ENV NODE_ENV=production FOF_DATA=/data FOF_HEALTH_PORT=5952 FOF_HEALTH_HOST=0.0.0.0 FOF_KEYPAIR=/keys/clerk.json
VOLUME /data
EXPOSE 5952
USER node
ENTRYPOINT ["node", "--disallow-code-generation-from-strings", "/app/clerk/bin/clerk.mjs"]
CMD ["run"]
