// Encrypts a message for one device: RFC 8291, in one record of RFC 8188 (R450).
import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";

export const CURVE = "prime256v1";
const RECORD = 4096;
/** Salt, record size, key length and key, before the encrypted record. */
const HEADER = 16 + 4 + 1 + 65;
/** The delimiter after the text and the tag of AES-GCM. */
const OVERHEAD = 1 + 16;
/** The longest message in bytes: a push service need not take a body over 4,096. */
export const MAX_MESSAGE = RECORD - HEADER - OVERHEAD;

/** What a browser gives for a device: base64url without padding, as `PushSubscription.toJSON`. */
export interface DeviceKeys {
  readonly p256dh: string;
  readonly auth: string;
}

/** What is fresh for each message; given only by a test. */
export interface Fresh {
  readonly salt: Uint8Array;
  readonly privateKey: Uint8Array;
}

/** The bytes of a base64url text of exactly that many bytes, or null. */
export function decode(text: string, bytes: number): Buffer | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const decoded = Buffer.from(text, "base64url");
  return decoded.length === bytes ? decoded : null;
}

/** The device's two keys, or null for a wrong length. `computeSecret` checks the point itself. */
function keysOf(device: DeviceKeys): { point: Buffer; secret: Buffer } | null {
  const point = decode(device.p256dh, 65);
  const secret = decode(device.auth, 16);
  return point && secret && { point, secret };
}

const hkdf = (key: Uint8Array, salt: Uint8Array, info: Uint8Array | string, length: number) =>
  Buffer.from(hkdfSync("sha256", key, salt, info, length));

/** The body to send, or null when the device's keys are not valid or the text is too long. */
export function encrypt(text: string, device: DeviceKeys, fresh?: Fresh): Buffer | null {
  const plain = Buffer.from(text, "utf8");
  const keys = keysOf(device);
  if (keys === null || plain.length > MAX_MESSAGE) return null;

  const sender = createECDH(CURVE);
  if (fresh === undefined) sender.generateKeys();
  else sender.setPrivateKey(fresh.privateKey);
  let shared: Buffer;
  try {
    shared = sender.computeSecret(keys.point);
  } catch {
    // Not a point of the curve.
    return null;
  }
  const senderPoint = sender.getPublicKey();
  const salt = fresh?.salt ?? randomBytes(16);

  const info = Buffer.concat([Buffer.from("WebPush: info\0"), keys.point, senderPoint]);
  const input = hkdf(shared, keys.secret, info, 32);
  const contentKey = hkdf(input, salt, "Content-Encoding: aes128gcm\0", 16);
  const nonce = hkdf(input, salt, "Content-Encoding: nonce\0", 12);

  const cipher = createCipheriv("aes-128-gcm", contentKey, nonce);
  const size = Buffer.alloc(5);
  size.writeUInt32BE(RECORD, 0);
  size[4] = senderPoint.length;
  // 2 ends the last record.
  const record = [cipher.update(plain), cipher.update(Buffer.from([2])), cipher.final()];
  return Buffer.concat([salt, size, senderPoint, ...record, cipher.getAuthTag()]);
}

/** Whether a message can be encrypted for these keys; asked when a device is added. */
export function validKeys(device: DeviceKeys): boolean {
  return encrypt("", device) !== null;
}
