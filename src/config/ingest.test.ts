import { describe, expect, test } from "bun:test";
import { DEFAULT_INGEST_PORT, INGEST_SETTINGS, readIngestSettings, SettingError } from "./ingest";

const BASE = { VIGIA_STORE: "/data/vigia.db" };

function failure(env: Record<string, string>): SettingError {
  try {
    readIngestSettings(env);
  } catch (error) {
    if (error instanceof SettingError) return error;
    throw error;
  }
  throw new Error("expected a SettingError");
}

describe("ingest settings", () => {
  test("R20, R24: defaults are port 8080 on all interfaces, socket address, Unknown country and UTC", () => {
    expect(readIngestSettings(BASE)).toEqual({
      storePath: "/data/vigia.db",
      ingestPort: DEFAULT_INGEST_PORT,
      ingestHost: null,
      addressHeader: null,
      countryHeader: null,
      timeZone: "UTC",
    });
  });

  test("R20: header names are read and lower-cased", () => {
    const settings = readIngestSettings({
      ...BASE,
      VIGIA_INGEST_PORT: "9000",
      VIGIA_INGEST_HOST: "127.0.0.1",
      VIGIA_ADDRESS_HEADER: "CF-Connecting-IP",
      VIGIA_COUNTRY_HEADER: "CF-IPCountry",
      VIGIA_TIME_ZONE: "Europe/Lisbon",
    });
    expect(settings.ingestPort).toBe(9000);
    expect(settings.ingestHost).toBe("127.0.0.1");
    expect(settings.addressHeader).toBe("cf-connecting-ip");
    expect(settings.countryHeader).toBe("cf-ipcountry");
    expect(settings.timeZone).toBe("Europe/Lisbon");
  });

  test("R60: a missing store path is V001 and names the setting", () => {
    const error = failure({});
    expect(error.code).toBe("V001");
    expect(error.message).toContain(INGEST_SETTINGS.store);
  });

  test("R60: bad values are V002 or V004 and never echo the value", () => {
    const cases: [Record<string, string>, string, string][] = [
      [{ VIGIA_INGEST_PORT: "70000" }, "V002", INGEST_SETTINGS.ingestPort],
      [{ VIGIA_INGEST_PORT: "8o80" }, "V002", INGEST_SETTINGS.ingestPort],
      [{ VIGIA_INGEST_PORT: "00000" }, "V002", INGEST_SETTINGS.ingestPort],
      [{ VIGIA_INGEST_HOST: "my-hidden-host" }, "V002", INGEST_SETTINGS.ingestHost],
      [{ VIGIA_ADDRESS_HEADER: "x secret header" }, "V002", INGEST_SETTINGS.addressHeader],
      [{ VIGIA_COUNTRY_HEADER: "  " }, "V002", INGEST_SETTINGS.countryHeader],
      [{ VIGIA_TIME_ZONE: "Mars/secret_zone" }, "V004", INGEST_SETTINGS.timeZone],
    ];
    for (const [env, code, setting] of cases) {
      const error = failure({ ...BASE, ...env });
      expect(error.code).toBe(code as SettingError["code"]);
      expect(error.setting).toBe(setting);
      expect(error.message).toContain(setting);
      for (const value of Object.values(env)) {
        if (value.trim() !== "") expect(error.message).not.toContain(value.trim());
      }
    }
  });
});
