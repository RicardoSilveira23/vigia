import { describe, expect, test } from "bun:test";
import { createECDH, type webcrypto } from "node:crypto";
import { encrypt, MAX_MESSAGE, validKeys } from "./encrypt";
import { receiver } from "./testing/stand-ins";

// RFC 8291, section 5 and appendix A. Published test keys, used nowhere.
const RFC = {
  text: "When I grow up, I want to be a watermelon",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  receiverPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  receiverPublic:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  senderPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
    "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
    "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};
const bytes = (text: string) => Buffer.from(text, "base64url");
const point = bytes(RFC.receiverPublic);
const RFC_KEY: webcrypto.JsonWebKey = {
  kty: "EC",
  crv: "P-256",
  d: RFC.receiverPrivate,
  x: point.subarray(1, 33).toString("base64url"),
  y: point.subarray(33).toString("base64url"),
};

describe("push encryption", () => {
  test("R450: the example of RFC 8291 comes out byte for byte", () => {
    const device = { p256dh: RFC.receiverPublic, auth: RFC.auth };
    const fresh = { salt: bytes(RFC.salt), privateKey: bytes(RFC.senderPrivate) };
    expect(encrypt(RFC.text, device, fresh)?.toString("base64url")).toBe(RFC.body);
  });

  test("R450: the test's own reader reads the example of RFC 8291", () => {
    expect(receiver("", RFC_KEY, RFC.auth).read(bytes(RFC.body))).toBe(RFC.text);
  });

  test("R450: only the device reads a message, whatever its characters", () => {
    const device = receiver("");
    for (const text of ["", "a", "Visitas: +12 % ↑ 日本 🎉", "x".repeat(MAX_MESSAGE)]) {
      const body = encrypt(text, device);
      if (body === null) throw new Error("not encrypted");
      expect(body.length).toBeLessThanOrEqual(4096);
      expect(device.read(body)).toBe(text);
      expect(() => receiver("").read(body)).toThrow();
    }
  });

  test("R450: each message has its own salt and its own key", () => {
    const device = receiver("");
    const [a, b] = [encrypt("same", device), encrypt("same", device)];
    expect(a?.subarray(0, 16)).not.toEqual(b?.subarray(0, 16) as Buffer);
    expect(a?.subarray(21, 86)).not.toEqual(b?.subarray(21, 86) as Buffer);
  });

  test("R450: a shared secret that begins with a zero is read all the same", () => {
    const device = receiver("", RFC_KEY, RFC.auth);
    const other = createECDH("prime256v1");
    other.setPrivateKey(bytes(RFC.receiverPrivate));
    let found = false;
    for (let n = 1; n < 5000 && !found; n++) {
      const privateKey = Buffer.alloc(32);
      privateKey.writeUInt32BE(n, 28);
      const pair = createECDH("prime256v1");
      pair.setPrivateKey(privateKey);
      if (other.computeSecret(pair.getPublicKey())[0] !== 0) continue;
      found = true;
      const body = encrypt("zero", device, { salt: bytes(RFC.salt), privateKey });
      expect(device.read(body as Buffer)).toBe("zero");
    }
    expect(found).toBe(true);
  });

  test("R450: a text over the limit is not encrypted, counted in bytes", () => {
    const device = receiver("");
    expect(encrypt("x".repeat(MAX_MESSAGE + 1), device)).toBeNull();
    expect(encrypt("é".repeat(MAX_MESSAGE / 2 + 1), device)).toBeNull();
  });

  test("R450: keys that are not a point of the curve and a 16-byte secret are refused", () => {
    const { p256dh, auth } = receiver("");
    const good = bytes(p256dh);
    const pair = createECDH("prime256v1");
    pair.setPrivateKey(bytes(RFC.senderPrivate));
    const offCurve = Buffer.from(good);
    offCurve[64] = (offCurve[64] ?? 0) ^ 1;
    const hybrid = Buffer.from(good);
    hybrid[0] = 6 + ((good[64] ?? 0) & 1);
    expect(validKeys({ p256dh, auth })).toBe(true);
    for (const [name, bad] of Object.entries({
      empty: "",
      offCurve: offCurve.toString("base64url"),
      hybrid: hybrid.toString("base64url"),
      compressed: (pair.getPublicKey(undefined, "compressed") as Buffer).toString("base64url"),
      zeros: Buffer.alloc(65).toString("base64url"),
      zeroPoint: Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url"),
      padded: `${p256dh}=`,
      long: `${p256dh}AAAA`,
      stray: `${p256dh.slice(0, 40)}!${p256dh.slice(40)}`,
    })) {
      expect([name, validKeys({ p256dh: bad, auth })]).toEqual([name, false]);
    }
    for (const bad of ["", auth.slice(0, 20), `${auth}AA`, `${auth}==`, `${auth} `]) {
      expect(validKeys({ p256dh, auth: bad })).toBe(false);
    }
  });
});
