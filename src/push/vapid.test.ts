import { describe, expect, test } from "bun:test";
import { verify } from "node:crypto";
import { publicKeyOf, vapidClaims } from "./testing/stand-ins";
import { createSigner, createSigningKey, keyText, tokenInput } from "./vapid";

// RFC 8292, section 2.4.
const RFC_INPUT =
  "eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3" +
  "B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1ha" +
  "Wx0bzpwdXNoQGV4YW1wbGUuY29tIn0";
const RFC_SIGNATURE =
  "i3CYb7t4xfxCDquptFOepC9GAu_HLGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA";
const RFC_KEY =
  "BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs";
// Written apart, so that no sample reads as a person's address.
const AT = "@";
const CONTACT = `mailto:push${AT}example.com`;

describe("push signature", () => {
  test("R450: the token of RFC 8292's example is built byte for byte, and its signature holds", () => {
    const input = tokenInput("https://push.example.net", 1453523768, CONTACT);
    expect(input).toBe(RFC_INPUT);
    const key = publicKeyOf(Buffer.from(RFC_KEY, "base64url"));
    const signature = Buffer.from(RFC_SIGNATURE, "base64url");
    expect(
      verify("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" }, signature),
    ).toBe(true);
  });

  test("R450: the header reads as the example does and is signed with the instance's key", () => {
    const signer = createSigner(createSigningKey(), CONTACT);
    const now = Date.UTC(2026, 0, 1);
    const { claims, publicKey } = vapidClaims(
      signer.authorization("https://fcm.googleapis.com", now),
    );
    expect(publicKey).toBe(signer.publicKey);
    // Push services refuse a token that lives over 24 hours.
    expect(claims).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: now / 1000 + 12 * 60 * 60,
      sub: CONTACT,
    });
  });

  test("R450: a signing key is new each time and always gives the same public key", () => {
    const keys = Array.from({ length: 20 }, createSigningKey);
    expect(new Set(keys).size).toBe(20);
    for (const key of keys) {
      expect(key).toMatch(/^[\w-]{43}$/);
      const { publicKey } = createSigner(key, CONTACT);
      expect(publicKey).toMatch(/^B[\w-]{86}$/);
      expect(createSigner(key, "https://example.com").publicKey).toBe(publicKey);
    }
  });

  test("R450: a private key the runtime gave short is a signing key all the same", () => {
    const key = keyText(Buffer.alloc(31, 7));
    expect(Buffer.from(key, "base64url")).toEqual(
      Buffer.concat([Buffer.alloc(1), Buffer.alloc(31, 7)]),
    );
    expect(createSigner(key, CONTACT).publicKey).toMatch(/^B[\w-]{86}$/);
  });

  test("R459: a signing key that is not one is refused without being shown", () => {
    const zero = Buffer.alloc(32).toString("base64url");
    const tooHigh = Buffer.alloc(32, 255).toString("base64url");
    for (const bad of ["", "short-secret", zero, tooHigh, `${createSigningKey()}AA`]) {
      let text = "";
      try {
        createSigner(bad, CONTACT);
      } catch (error) {
        text = Bun.inspect(error);
        expect((error as Error).message).toBe("the push signing key is not valid");
      }
      expect(text).toContain("signing key");
      if (bad !== "") expect(text).not.toContain(bad);
    }
  });
});
