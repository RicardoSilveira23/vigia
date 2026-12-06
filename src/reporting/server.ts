import { genericResponse, internalErrorLine } from "./handler";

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
  /** R219: gets the one coded line of a 500 the handler did not catch. */
  readonly log: (line: string) => void;
}): RunningServer {
  const server = Bun.serve({
    hostname: options.address,
    port: options.port,

    development: false,
    reusePort: false,
    maxRequestBodySize: MAX_REQUEST_BODY_BYTES,
    fetch: (request) => options.handler(request),
    error: () => {
      // A failing log must not replace the coded 500 with the runtime's own answer.
      try {
        options.log(internalErrorLine());
      } catch {}
      return genericResponse(500);
    },
  });
  return {
    hostname: server.hostname ?? options.address,
    port: server.port ?? options.port,
    stop: () => server.stop(true),
  };
}
