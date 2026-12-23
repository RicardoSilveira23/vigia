// Sends one message to one device and says what became of it (R450, R457, R458).
import type { ErrorCode } from "../errors/catalogue";
import type { Logger } from "../errors/logger";
import { type Answer, post, type Wire } from "./connection";
import { type DeviceKeys, encrypt } from "./encrypt";
import { endpointOf } from "./endpoint";
import { createSigner } from "./vapid";

/** What a browser gives when it subscribes. All of it is secret (R459). */
export interface Device extends DeviceKeys {
  readonly endpoint: string;
}

export interface Message {
  /** The text the device decrypts, at most `MAX_MESSAGE` bytes. */
  readonly text: string;
  /**
   * Sent in the clear, so it is random: 1 to 32 characters of base64url. A message still waiting
   * at the push service is replaced by a later one with the same tag.
   */
  readonly tag: string;
  /** How long the push service keeps the message for a device it cannot reach, in seconds. */
  readonly ttlSeconds: number;
}

/**
 * - `taken`: the push service has the message.
 * - `gone`: the device's subscription ended; remove the device.
 * - `later`: try again at the next pass. `status` is the push service's, null when it gave none.
 * - `refused`: done, not to be tried again. `status` is null when nothing was sent.
 */
export type Outcome =
  | { readonly result: "taken" | "gone"; readonly status: number }
  | {
      readonly result: "later" | "refused";
      readonly code: ErrorCode;
      readonly status: number | null;
    };

export interface PushSender {
  /** The key a browser subscribes with. */
  readonly publicKey: string;
  /** Rejects only for a tag or a time to live the caller got wrong. */
  send(device: Device, message: Message): Promise<Outcome>;
}

export interface SenderDeps extends Partial<Omit<Wire, "proxy">> {
  readonly signingKey: string;
  /** `mailto:` or `https:` address the push service can reach the owner at. */
  readonly contact: string;
  /** Every send goes through it when it is set. */
  readonly proxy: Wire["proxy"];
  readonly now: () => number;
  readonly log: Logger;
}

export const TIMEOUT_MS = 30_000;
const MAX_TTL = 24 * 60 * 60;

export function createSender(deps: SenderDeps): PushSender {
  const { log, now, contact, signingKey, timeoutMs = TIMEOUT_MS, ...wire } = deps;
  const signer = createSigner(signingKey, contact);

  /** Logs the code with fixed words and a status at most: nothing of the device or the text. */
  const unsent = (
    result: "later" | "refused",
    code: ErrorCode,
    what: string,
    status: number | null = null,
  ): Outcome => {
    log.fail(code, what);
    return { result, code, status };
  };

  const judge = (answer: Answer): Outcome => {
    if ("status" in answer) {
      const { status } = answer;
      if (status >= 200 && status <= 299) return { result: "taken", status };
      if (status === 404 || status === 410) return { result: "gone", status };
      const what = `a push service answered ${status}`;
      return status === 429 || status >= 500
        ? unsent("later", "V501", what, status)
        : unsent("refused", "V500", what, status);
    }
    if (wire.proxy === null) return unsent("later", "V502", "a push service gave no answer");
    switch (answer.missing) {
      case "proxy":
        return answer.proxyStatus >= 500
          ? unsent("later", "V504", `the push proxy answered ${answer.proxyStatus}`)
          : unsent("later", "V503", `the push proxy answered ${answer.proxyStatus}`);
      case "timeout":
        return unsent("later", "V505", "no answer in time through the push proxy");
      case "closed":
        return unsent("later", "V506", "the connection through the push proxy ended early");
      case "unreachable":
        return unsent("later", "V507", "no connection to the push proxy");
    }
  };

  return {
    publicKey: signer.publicKey,
    async send(device, { text, tag, ttlSeconds }) {
      if (!/^[A-Za-z0-9_-]{1,32}$/.test(tag)) throw new RangeError("the push tag is not valid");
      if (!Number.isInteger(ttlSeconds) || ttlSeconds < 0 || ttlSeconds > MAX_TTL) {
        throw new RangeError("the push time to live is not from 0 to 24 hours");
      }
      const endpoint = endpointOf(device.endpoint);
      if (endpoint === null) return unsent("refused", "V508", "a push message was not sent");
      const body = encrypt(text, device);
      if (body === null) return unsent("refused", "V509", "a push message was not sent");
      const { host, path } = endpoint;
      const headers = {
        Authorization: signer.authorization(`https://${host}`, now()),
        "Content-Type": "application/octet-stream",
        "Content-Encoding": "aes128gcm",
        TTL: ttlSeconds,
        Topic: tag,
      };
      return judge(await post({ host, path, headers, body }, { ...wire, timeoutMs }));
    },
  };
}
