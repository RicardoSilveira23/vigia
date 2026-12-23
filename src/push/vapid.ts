// Says who sends a message: a token signed with the instance's own key, RFC 8292 (R450).
import { createECDH, createPrivateKey, type KeyObject, sign } from "node:crypto";
import { CURVE, decode } from "./encrypt";

/** A token may live 24 hours at most; half of that leaves room for a clock that is off. */
const TOKEN_SECONDS = 12 * 60 * 60;

export interface Signer {
  /** The public key in base64url, which a browser asks for when it subscribes. */
  readonly publicKey: string;
  /** The Authorization header for a push service, by its origin. */
  authorization(origin: string, nowMs: number): string;
}

/** A new private signing key, 32 bytes in base64url. It is a secret: it never leaves the store. */
export function createSigningKey(): string {
  const pair = createECDH(CURVE);
  pair.generateKeys();
  return keyText(pair.getPrivateKey());
}

/** 32 bytes in base64url. The runtime gives a key that begins with zeros without them. */
export function keyText(key: Uint8Array): string {
  return Buffer.concat([Buffer.alloc(32 - key.length), key]).toString("base64url");
}

const segment = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** What the signature covers: the header and the claims. */
export function tokenInput(origin: string, expires: number, contact: string): string {
  const claims = { aud: origin, exp: expires, sub: contact };
  return `${segment({ typ: "JWT", alg: "ES256" })}.${segment(claims)}`;
}

/** Throws when the key is not one `createSigningKey` made; the message holds no part of it. */
export function createSigner(signingKey: string, contact: string): Signer {
  const { key, point } = pairOf(signingKey);
  const publicKey = point.toString("base64url");
  return {
    publicKey,
    authorization(origin, nowMs) {
      const input = tokenInput(origin, Math.floor(nowMs / 1000) + TOKEN_SECONDS, contact);
      const signature = sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" });
      return `vapid t=${input}.${signature.toString("base64url")}, k=${publicKey}`;
    },
  };
}

/** The public key of a signing key, as `createSigner` gives it; throws as it does. */
export function publicKeyFor(signingKey: string): string {
  return pairOf(signingKey).point.toString("base64url");
}

function pairOf(signingKey: string): { key: KeyObject; point: Buffer } {
  const bytes = decode(signingKey, 32);
  try {
    if (bytes === null) throw new Error();
    const pair = createECDH(CURVE);
    pair.setPrivateKey(bytes);
    const point = pair.getPublicKey();
    const x = point.subarray(1, 33).toString("base64url");
    const y = point.subarray(33).toString("base64url");
    const jwk = { kty: "EC", crv: "P-256", d: signingKey, x, y };
    return { key: createPrivateKey({ key: jwk, format: "jwk" }), point };
  } catch {
    throw new Error("the push signing key is not valid");
  }
}
