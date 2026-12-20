# Intent watcher image (C2).
#
# NOT BUILT YET. Docker is not installed where this file was written, so it was
# checked by reading the repository, never by building. Build it once and read
# the first start's log before relying on it: README.md, same folder.
#
# Build from the repository ROOT, so the context holds package.json, prisma/,
# src/ and scripts/:
#   docker build -f deploy/intent-watcher/Dockerfile -t sigma-intent-watcher .
# BuildKit picks up Dockerfile.dockerignore (next to this file) for that
# command. It keeps env files, key files and build output out of the context.
FROM node:22-bookworm-slim
WORKDIR /app
# openssl: the Prisma query engine links against it. ca-certificates: TLS to the
# database, the RPC endpoints and the bridge APIs.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY prisma ./prisma
# --include=dev ON PURPOSE. The watcher runs through tsx, and tsx is a
# devDependency. An install that leaves dev dependencies out (npm's default as
# soon as NODE_ENV=production is in the environment) has no local tsx, and
# `npx tsx` would then fetch an unpinned tsx from the registry at run time.
# Both binaries are called by path for the same reason: a missing one fails the
# build or the start instead of being fetched.
# --ignore-scripts skips every package's install script, this repo's own
# postinstall included, so the Prisma client is generated explicitly here: by
# the lockfile's Prisma CLI, for this image's platform.
RUN npm ci --include=dev --ignore-scripts \
 && ./node_modules/.bin/prisma generate
# tsconfig.json carries the "@/..." path alias the watcher's imports use; tsx
# reads it at run time. Everything the watcher imports lives under src/ and
# scripts/.
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
ENV NODE_ENV=production
# One process, no port. Run exactly ONE instance: the watcher takes a database
# lease (acquireLock in scripts/intent-watcher.ts) and a second copy exits 0
# when it loses the election, so the restart policy has to be "always".
# No HEALTHCHECK on purpose: the watcher is the container's main process, so the
# restart policy already answers "is it running". Whether it is WORKING is the
# lease line in its log (README.md).
CMD ["/app/node_modules/.bin/tsx", "scripts/intent-watcher.ts"]
