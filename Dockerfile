# Vigia 2: one process, two listeners on one store. The Bun version is the one in .bun-version.
FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8

WORKDIR /app

# The favicon as an icon label, for container dashboards that read one. A test keeps it equal to
# src/reporting/assets/icons/favicon.svg.
LABEL dev.dozzle.icon="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI+PHRpdGxlPlZpZ2lhPC90aXRsZT48c3R5bGU+Lmx7c3Ryb2tlOiMxNzE3MUF9QG1lZGlhIChwcmVmZXJzLWNvbG9yLXNjaGVtZTpkYXJrKXsubHtzdHJva2U6I0VDRUNFRX19PC9zdHlsZT48Y2lyY2xlIGN4PSIxMiIgY3k9IjEyIiByPSI5LjIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI0Q0OUE0QSIgc3Ryb2tlLXdpZHRoPSIzLjIiLz48cGF0aCBjbGFzcz0ibCIgZD0iTTYuNiAxNS42bDMtMi45IDIuNSAxLjUgNS01LjQiIGZpbGw9Im5vbmUiIHN0cm9rZS13aWR0aD0iMi44IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48L3N2Zz4K"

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
