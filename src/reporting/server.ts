import { genericResponse } from "./handler";

export interface RunningServer {
  readonly hostname: string;
  readonly port: number;
  stop(): Promise<void>;
}

/** Requests carry no body here; a small limit keeps a large one out. */
export const MAX_REQUEST_BODY_BYTES = 16 * 1024;

/** Throws when the address cannot be bound. */
export function startServer(options: {
  readonly address: string;
  readonly port: number;
  readonly handler: (request: Request) => Response;
}): RunningServer {
  const server = Bun.serve({
    hostname: options.address,
    port: options.port,

    development: false,
    reusePort: false,
    maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
    fetch: (request) => options.handler(request),
    error: () => genericResponse(500),
  });
  return {
    hostname: server.hostname ?? options.address,
    port: server.port ?? options.port,
    stop: () => server.stop(true),
  };
}
