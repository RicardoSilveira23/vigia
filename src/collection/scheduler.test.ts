import { describe, expect, test } from "bun:test";
import { FakeClock } from "./fakes";
import { RUN_INTERVAL_MS, startScheduler } from "./scheduler";

describe("scheduler", () => {
  test("R11: runs at start, then again when the 60 minute timer fires", async () => {
    const clock = new FakeClock();
    let runs = 0;
    const scheduler = startScheduler({
      clock,
      run: async () => {
        runs++;
      },
    });
    await scheduler.whenIdle();
    expect(runs).toBe(1);
    expect(clock.delays).toEqual([60 * 60 * 1000]);
    expect(RUN_INTERVAL_MS).toBe(60 * 60 * 1000);

    clock.fireTimers();
    await scheduler.whenIdle();
    expect(runs).toBe(2);
    await scheduler.stop();
  });

  test("R11: a run still going when the timer fires makes that tick skip", async () => {
    const clock = new FakeClock();
    let runs = 0;
    let release: () => void = () => {};
    const scheduler = startScheduler({
      clock,
      run: () => {
        runs++;
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    });
    clock.fireTimers();
    expect(runs).toBe(1);
    release();
    await scheduler.stop();
  });

  test("R11: a failing run is reported and does not end the schedule", async () => {
    const clock = new FakeClock();
    const errors: unknown[] = [];
    let runs = 0;
    const scheduler = startScheduler({
      clock,
      run: async () => {
        runs++;
        throw new Error("boom");
      },
      onError: (e) => errors.push(e),
    });
    await scheduler.whenIdle();
    clock.fireTimers();
    await scheduler.whenIdle();
    expect(runs).toBe(2);
    expect(errors).toHaveLength(2);
    await scheduler.stop();
  });

  test("R11: a run that throws before returning a promise does not stop later runs", async () => {
    const clock = new FakeClock();
    let runs = 0;
    const errors: unknown[] = [];
    const scheduler = startScheduler({
      clock,
      run: () => {
        runs++;
        throw new Error("sync");
      },
      onError: (e) => errors.push(e),
    });
    await scheduler.whenIdle();
    clock.fireTimers();
    await scheduler.whenIdle();
    expect(runs).toBe(2);
    expect(errors).toHaveLength(2);
    await scheduler.stop();
  });
});
