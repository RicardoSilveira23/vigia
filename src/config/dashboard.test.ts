import { describe, expect, test } from "bun:test";
import { DashboardSettingError, readDashboardSettings } from "./dashboard";

// Written apart, so that no sample reads as a person's address.
const AT = "@";
const BASE = { VIGIA_STORE: "/data/vigia.db", VIGIA_INGEST_ORIGIN: "https://count.example.com" };

function fails(env: Record<string, string>): DashboardSettingError {
  try {
    readDashboardSettings(env);
  } catch (error) {
    if (error instanceof DashboardSettingError) return error;
    throw error;
  }
  throw new Error("expected a setting error");
}

describe("dashboard settings", () => {
  test("R48: the dashboard binds to loopback unless a setting says otherwise", () => {
    expect(readDashboardSettings(BASE)).toEqual({
      storePath: "/data/vigia.db",
      address: "127.0.0.1",
      port: 8081,
      hosts: [],
      timeZone: "UTC",
      ingestOrigin: "https://count.example.com",
      pushContact: null,
      pushProxy: null,
    });
    expect(
      readDashboardSettings({
        ...BASE,
        VIGIA_DASHBOARD_ADDRESS: "0.0.0.0",
        VIGIA_DASHBOARD_PORT: "9000",
        VIGIA_TIME_ZONE: "Europe/Lisbon",
      }),
    ).toMatchObject({ address: "0.0.0.0", port: 9000, timeZone: "Europe/Lisbon" });
    expect(readDashboardSettings({ ...BASE, VIGIA_DASHBOARD_ADDRESS: "::1" }).address).toBe("::1");
    expect(
      readDashboardSettings({
        ...BASE,
        VIGIA_DASHBOARD_HOSTS: "Vigia.Example.com, stats.example.com",
      }).hosts,
    ).toEqual(["vigia.example.com", "stats.example.com"]);
  });

  test("R60: a wrong setting is named with its code, never its value", () => {
    expect(fails({}).code).toBe("V001");
    const port = fails({ ...BASE, VIGIA_DASHBOARD_PORT: "70000" });
    expect(port.code).toBe("V002");
    expect(port.setting).toBe("VIGIA_DASHBOARD_PORT");
    expect(port.message).not.toContain("70000");
    const address = fails({ ...BASE, VIGIA_DASHBOARD_ADDRESS: "secret-host.internal" });
    expect(address.code).toBe("V002");
    expect(address.message).not.toContain("secret-host");
    expect(fails({ ...BASE, VIGIA_DASHBOARD_PORT: " " }).code).toBe("V002");
    expect(fails({ ...BASE, VIGIA_TIME_ZONE: "Mars/Base" }).code).toBe("V004");
    const hosts = fails({
      ...BASE,
      VIGIA_DASHBOARD_HOSTS: "ok.example.com,https://bad.example.com",
    });
    expect(hosts.code).toBe("V002");
    expect(hosts.message).not.toContain("bad.example.com");
  });

  test("R49: the snippet origin is a required https origin (http on loopback), named and never echoed", () => {
    const origin = (value: string) =>
      readDashboardSettings({ ...BASE, VIGIA_INGEST_ORIGIN: value }).ingestOrigin;
    expect(origin("https://Count.Example.com/")).toBe("https://count.example.com");
    expect(origin("http://localhost:8080")).toBe("http://localhost:8080");
    expect(origin("http://127.0.0.1:8080/")).toBe("http://127.0.0.1:8080");
    expect(origin("http://[::1]:8080")).toBe("http://[::1]:8080");
    expect(origin("https://192.0.2.7:8443")).toBe("https://192.0.2.7:8443");
    const missing = fails({ VIGIA_STORE: "/data/vigia.db" });
    expect(missing.code).toBe("V001");
    expect(missing.setting).toBe("VIGIA_INGEST_ORIGIN");
    for (const bad of [
      "count.example.com",
      "https://count.example.com/stats",
      "https://count.example.com/?a=1",
      "https://user:@count.example.com",
      "http://count.example.com",
      "https://count.example.com:0",
      "https://count.example.com:70000",
      'https://count.example.com"',
      "https://count.example.com`",
      "https://count.example.com/{x}",
      "https://count.example.com$",
      "https://count..example.com",
      "ftp://count.example.com",
      "javascript:alert(1)",
    ]) {
      const error = fails({ ...BASE, VIGIA_INGEST_ORIGIN: bad });
      expect(error.code).toBe("V002");
      expect(error.setting).toBe("VIGIA_INGEST_ORIGIN");
      expect(error.message).not.toContain("count.example");
    }
  });

  test("R459i: the push proxy is an http or https origin, with or without credentials", () => {
    const proxy = (value: string) =>
      readDashboardSettings({ ...BASE, VIGIA_PUSH_PROXY: value }).pushProxy;
    const plain = { secure: false, host: "proxy.example.com", port: 80, authorization: null };
    expect(proxy("http://proxy.example.com")).toEqual(plain);
    expect(proxy("HTTP://Proxy.Example.com:3128/")).toEqual({ ...plain, port: 3128 });
    expect(proxy("https://proxy.example.com")).toEqual({ ...plain, secure: true, port: 443 });
    expect(proxy("http://egress:8888")).toEqual({ ...plain, host: "egress", port: 8888 });
    expect(proxy("http://192.0.2.7:3128")).toEqual({ ...plain, host: "192.0.2.7", port: 3128 });
    expect(proxy("http://[2001:DB8::1]:3128")).toEqual({
      ...plain,
      host: "2001:db8::1",
      port: 3128,
    });
    const basic = (pair: string) => `Basic ${Buffer.from(pair).toString("base64")}`;
    const credentials = (text: string) => proxy(`http://${text}@proxy.example.com`)?.authorization;
    expect(credentials("user:pass")).toBe(basic("user:pass"));
    expect(credentials("user")).toBe(basic("user:"));
    expect(credentials("us%40er:p%3Aa%2Fs:s")).toBe(basic("us@er:p:a/s:s"));
  });

  test("R459i: a malformed push proxy stops the start with V002, named and never shown", () => {
    for (const bad of [
      " ",
      "proxy.secret.example",
      "proxy.secret.example:3128",
      "//proxy.secret.example",
      "socks5://proxy.secret.example:1080",
      "http:proxy.secret.example",
      "http:/proxy.secret.example",
      "http:\\\\proxy.secret.example",
      "http://",
      "http://user:secret@",
      `http://${AT}proxy.secret.example`,
      `http://:secret${AT}proxy.secret.example`,
      `http://a%3Ab:secret${AT}proxy.secret.example`,
      `http://user:%zz-secret${AT}proxy.secret.example`,
      `http://user:se@cret${AT}proxy.secret.example`,
      "http://proxy.secret.example:0",
      "http://proxy.secret.example:70000",
      "http://proxy.secret.example:",
      "http://proxy..secret.example",
      "http://999.1.1.1",
      "http://[::secret]",
      "http://[:::1]",
      "http://proxy.secret.example/path",
      "http://proxy.secret.example?secret",
      "http://proxy.secret.example#secret",
      "http://proxy.secret.example, http://b.secret.example",
      "http://proxy.secret.example\nhttp://b.secret.example",
    ]) {
      const error = fails({ ...BASE, VIGIA_PUSH_PROXY: bad });
      expect([bad, error.code, error.setting]).toEqual([bad, "V002", "VIGIA_PUSH_PROXY"]);
      expect(error.message).not.toMatch(/secret|999|:::1/);
    }
  });

  test("R452: the push contact is a mailto: or https: address, kept as given", () => {
    const contact = (value: string) =>
      readDashboardSettings({ ...BASE, VIGIA_PUSH_CONTACT: value }).pushContact;
    expect(contact(`mailto:push${AT}example.com`)).toBe(`mailto:push${AT}example.com`);
    expect(contact(`MAILTO:Push+vigia${AT}Example.com`)).toBe(`mailto:Push+vigia${AT}Example.com`);
    expect(contact("https://example.com")).toBe("https://example.com");
    expect(contact("HTTPS://example.com:8443/About?a=1")).toBe(
      "https://example.com:8443/About?a=1",
    );
    for (const bad of [
      "",
      `secret${AT}example.com`,
      "mailto:",
      "mailto:secret",
      "mailto:secret@",
      `mailto:${AT}secret.example`,
      `mailto: secret${AT}example.com`,
      `mailto:<secret${AT}example.com>`,
      `mailto:secret${AT}example.com,b${AT}example.com`,
      `mailto:secret${AT}example.com?subject=x`,
      `mailto:secret${AT}example..com`,
      `mailto:secret${AT}example.com\nx`,
      "http://secret.example",
      `https://user:secret${AT}example.com`,
      "https://secret.example:99999",
      "https://secret_name/",
      "https://secret.example/a b",
      "secret.example",
      `https://example.com/secret${"x".repeat(240)}`,
    ]) {
      const error = fails({ ...BASE, VIGIA_PUSH_CONTACT: bad });
      expect([bad, error.code, error.setting]).toEqual([bad, "V002", "VIGIA_PUSH_CONTACT"]);
      expect(error.message).not.toContain("secret");
    }
  });
});
