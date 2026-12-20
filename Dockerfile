# Vigia 2: one process, two listeners on one store. The Bun version is the one in .bun-version.
FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8

WORKDIR /app

# The app icon as an icon label, for container dashboards that read one. A test keeps it equal
# to src/reporting/assets/icons/icon.svg.
LABEL dev.dozzle.icon="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA0OCA0OCI+PHRpdGxlPlZpZ2lhPC90aXRsZT48cmVjdCB3aWR0aD0iNDgiIGhlaWdodD0iNDgiIGZpbGw9IiMxQjFDMUYiLz48ZyB0cmFuc2Zvcm09InRyYW5zbGF0ZSg0Ljc0IDQuNzQpIHNjYWxlKDEuNjA1KSI+PGNpcmNsZSBjeD0iMTIiIGN5PSIxMiIgcj0iOS4yIiBmaWxsPSJub25lIiBzdHJva2U9IiNENDlBNEEiIHN0cm9rZS13aWR0aD0iMi42Ii8+PGNpcmNsZSBjeD0iMTIiIGN5PSIzLjkiIHI9Ii44IiBmaWxsPSIjRDQ5QTRBIi8+PGNpcmNsZSBjeD0iMTIiIGN5PSIyMC4xIiByPSIuOCIgZmlsbD0iI0Q0OUE0QSIvPjxjaXJjbGUgY3g9IjMuOSIgY3k9IjEyIiByPSIuOCIgZmlsbD0iI0Q0OUE0QSIvPjxjaXJjbGUgY3g9IjIwLjEiIGN5PSIxMiIgcj0iLjgiIGZpbGw9IiNENDlBNEEiLz48cGF0aCBkPSJNNi42IDE1LjZsMy0yLjkgMi41IDEuNSA1LTUuNCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjRjRFRkU2IiBzdHJva2Utd2lkdGg9IjIuMSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PC9nPjwvc3ZnPgo="

# No runtime dependencies: this is a no-op that fails if the lockfile is out of date.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# Tests are left out by .dockerignore.
COPY src ./src

# The store lives in the only writable path. Inside the container the dashboard listens on all
# interfaces so a port can be published; publish it on the host's loopback only (see
# docs/running.md). No other setting is baked in.
ENV VIGIA_STORE=/data/vigia.db \
    VIGIA_INGEST_PORT=8080 \
    VIGIA_DASHBOARD_PORT=8081 \
    VIGIA_DASHBOARD_ADDRESS=0.0.0.0 \
    BUN_RUNTIME_TRANSPILER_CACHE_PATH=0
RUN mkdir -p /data && chown 10001:10001 /data
VOLUME /data

USER 10001:10001
EXPOSE 8080 8081

# Follows VIGIA_DASHBOARD_PORT when it is changed at run time.
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bun", "-e", "const port = process.env.VIGIA_DASHBOARD_PORT || '8081'; const r = await fetch(`http://127.0.0.1:${port}/health`); process.exit(r.status === 200 ? 0 : 1)"]

CMD ["bun", "src/main.ts"]
