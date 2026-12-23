// A self-signed certificate made at run time, so that no private key sits in the repository.

import { createPublicKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { isIP } from "node:net";

function der(tag: number, ...parts: readonly Uint8Array[]): Buffer {
  const body = Buffer.concat(parts);
  const length =
    body.length < 128
      ? [body.length]
      : body.length < 256
        ? [0x81, body.length]
        : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}

const sequence = (...parts: readonly Uint8Array[]) => der(0x30, ...parts);
const oid = (hex: string) => der(0x06, Buffer.from(hex, "hex"));
const utcTime = (at: Date) =>
  der(0x17, Buffer.from(`${at.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`));

const ECDSA_SHA256 = sequence(oid("2a8648ce3d040302"));

export interface Certificate {
  readonly cert: string;
  readonly key: string;
}

/** A certificate valid today for the names and IPv4 addresses given, its own authority. */
export function certificateFor(...names: readonly string[]): Certificate {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const day = 86_400_000;
  // The common name differs between certificates, so one is not taken for the issuer of another.
  const name = sequence(
    der(
      0x31,
      sequence(oid("550403"), der(0x0c, Buffer.from(`test ${randomBytes(4).toString("hex")}`))),
    ),
  );
  const altNames = sequence(
    ...names.map((n) =>
      isIP(n) === 4 ? der(0x87, Buffer.from(n.split(".").map(Number))) : der(0x82, Buffer.from(n)),
    ),
  );
  const body = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.concat([Buffer.from([1]), randomBytes(8)])),
    ECDSA_SHA256,
    name,
    sequence(utcTime(new Date(Date.now() - day)), utcTime(new Date(Date.now() + day))),
    name,
    createPublicKey(privateKey).export({ type: "spki", format: "der" }),
    der(
      0xa3,
      sequence(
        sequence(
          oid("551d13"),
          der(0x01, Buffer.from([255])),
          der(0x04, sequence(der(0x01, Buffer.from([255])))),
        ),
        sequence(oid("551d11"), der(0x04, altNames)),
      ),
    ),
  );
  const signature = sign("sha256", body, privateKey);
  const certificate = sequence(
    body,
    ECDSA_SHA256,
    der(0x03, Buffer.concat([Buffer.from([0]), signature])),
  );
  const lines = certificate.toString("base64").replace(/.{64}/g, "$&\n").trimEnd();
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
  };
}
