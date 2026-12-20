import { describe, expect, test } from "bun:test";
import { DashboardSettingError, readDashboardSettings } from "./dashboard";

const BASE = { VIGIA_STORE: "/data/vigia.db" };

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
});
