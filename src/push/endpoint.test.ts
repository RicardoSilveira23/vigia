import { describe, expect, test } from "bun:test";
import { endpointOf } from "./endpoint";

// Written apart, so that no sample reads as a person's address.
const AT = "@";
const FCM = "fcm.googleapis.com";

describe("push endpoints", () => {
  test("R458: the four push services pass, with their path and query as given", () => {
    const allowed: [string, string][] = [
      [FCM, "/fcm/send/abc123:APA91b-_x"],
      ["updates.push.services.mozilla.com", "/wpush/v2/gAAAAA-_x"],
      ["web.push.apple.com", "/QABC-_x"],
      ["a.b.push.apple.com", "/"],
      ["wns2-by3p.notify.windows.com", "/w/?token=BQYAA%2f%2bx%3d"],
    ];
    for (const [host, path] of allowed) {
      expect(endpointOf(`https://${host}${path}`)).toEqual({ host, path });
    }
  });

  test("R458: any other endpoint is refused, whatever its spelling", () => {
    const refused = [
      "",
      "not an address",
      // Another machine, or a name that only looks like one of the four.
      "https://example.com/x",
      "https://googleapis.com/x",
      `https://a.${FCM}/x`,
      `https://${FCM}.example.com/x`,
      `https://x${FCM}/x`,
      `https://example.com/${FCM}`,
      `https://example.com/?${FCM}`,
      "https://push.apple.com/x",
      "https://notify.windows.com/x",
      "https://evilpush.apple.com/x",
      "https://evil-notify.windows.com/x",
      "https://web.push.apple.com.example.com/x",
      "https://.push.apple.com/x",
      "https://a..push.apple.com/x",
      "https://-.push.apple.com/x",
      "https://a_b.push.apple.com/x",
      `https://${"a".repeat(64)}.push.apple.com/x`,
      "https://updates.push.services.mozilla.com.example.com/x",
      // Not https on port 443.
      `http://${FCM}/x`,
      `ftp://${FCM}/x`,
      `//${FCM}/x`,
      `https:/${FCM}/x`,
      `https:${FCM}/x`,
      `https://${FCM}:8443/x`,
      `https://${FCM}:80/x`,
      `https://${FCM}:443/x`,
      `https://${FCM}:/x`,
      // Credentials and fragments.
      `https://user@${FCM}/x`,
      `https://user:pass@${FCM}/x`,
      `https://@${FCM}/x`,
      `https://${FCM}@example.com/x`,
      `https://${FCM}:x${AT}example.com/x`,
      `https://example.com#@${FCM}/x`,
      `https://${FCM}/x#y`,
      `https://${FCM}/x#`,
      `https://${FCM}#/x`,
      `https://${FCM}?x`,
      // Other spellings of an allowed name.
      `https://FCM.googleapis.com/x`,
      `HTTPS://${FCM}/x`,
      `https://${FCM}./x`,
      "https://web.push.apple.com./x",
      "https://fcm%2egoogleapis.com/x",
      "https://fcm。googleapis.com/x",
      "https://ｆcm.googleapis.com/x",
      `https://example.com%2f.push.apple.com/x`,
      `https://example.com%00.push.apple.com/x`,
      // Addresses.
      "https://127.0.0.1/x",
      "https://2130706433/x",
      "https://0x7f.1/x",
      "https://[::1]/x",
      "https://[::ffff:127.0.0.1]/x",
      "https://localhost/x",
      // Characters a parser drops, or turns into others.
      ` https://${FCM}/x`,
      `https://${FCM}/x `,
      `https://${FCM}/x\n`,
      `https://${FCM}/x\r\nX-Header: y`,
      `https://${FCM}/a b`,
      `https://${FCM}/\tx`,
      `https://${FCM}/é`,
      `https://${FCM}\\x`,
      `https://example.com\\.push.apple.com/x`,
      `https://${FCM}/a\\b`,
      `https://${FCM}/a/../b`,
      `https://${FCM}/%2e%2e/b`,
      `https://${FCM}`,
    ];
    for (const text of refused) expect([text, endpointOf(text)]).toEqual([text, null]);
  });

  test("R458: an endpoint has at most 2,048 characters", () => {
    const start = `https://${FCM}/`;
    expect(endpointOf(start + "a".repeat(2048 - start.length))).not.toBeNull();
    expect(endpointOf(start + "a".repeat(2049 - start.length))).toBeNull();
  });
});
