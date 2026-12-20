import { describe, expect, test } from "bun:test";
import { DashboardSettingError, readDashboardSettings } from "./dashboard";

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
});
