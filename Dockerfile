# Exact Bun version from .bun-version. Pin the image digest too (oven/bun:1.4.5@sha256:<digest>)
# once it is known: the digest could not be read offline.
FROM oven/bun:1.4.5

WORKDIR /app

# No runtime dependencies: this is a no-op that fails if the lockfile is out of date.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# Tests are left out by .dockerignore.
COPY src ./src

# The only writable path. No setting value is baked in: VIGIA_CONFIG and the token come at run time.
ENV VIGIA_DATA=/data
# The root file system is read-only at run time: no transpiler cache on disk.
ENV BUN_RUNTIME_TRANSPILER_CACHE_PATH=0
RUN mkdir -p /data && chown 10001:10001 /data
VOLUME /data

USER 10001:10001

# The health route needs a Host listed in allowedHosts, so "localhost" must be in that list.
HEALTHCHECK --interval=60s --timeout=5s --start-period=30s --retries=3 \
  CMD ["bun", "-e", "const r = await fetch('http://127.0.0.1:8787/health', { headers: { Host: 'localhost' } }); process.exit(r.status === 200 ? 0 : 1)"]

CMD ["bun", "src/main.ts"]
