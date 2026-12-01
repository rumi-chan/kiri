import { describe, expect, it } from "vitest";
import { createUnsentCaptureCoordinator } from "~/app/background/facebook-unsent-coordinator";
const deferred = () => {
  let resolve: (value: { ok: boolean }) => void = () => {};
  const promise = new Promise<{ ok: boolean }>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
describe("cross-tab capture ownership", () => {
  it("deduplicates a message before heavy work and runs only two jobs globally", async () => {
    const coordinator = createUnsentCaptureCoordinator();
    const first = deferred();
    const second = deferred();
    const third = deferred();
    let active = 0;
    let peak = 0;
    let reads = 0;
    const work = (job: ReturnType<typeof deferred>) => async () => {
      reads++;
      active++;
      peak = Math.max(peak, active);
      try {
        return await job.promise;
      } finally {
        active--;
      }
    };
    const a = coordinator.run("same-message", work(first));
    const duplicate = coordinator.run("same-message", async () => {
      throw new Error("duplicate read");
    });
    const b = coordinator.run("other-message", work(second));
    const c = coordinator.run("third-message", work(third));
    await Promise.resolve();
    expect(reads).toBe(2);
    first.resolve({ ok: true });
    await a;
    await duplicate;
    await Promise.resolve();
    expect(reads).toBe(3);
    expect(peak).toBe(2);
    second.resolve({ ok: true });
    third.resolve({ ok: true });
    await Promise.all([b, c]);
  });
  it("allows another tab to take over after the original owner closes or fails", async () => {
    const coordinator = createUnsentCaptureCoordinator();
    const owner = deferred();
    let fallbackReads = 0;
    const first = coordinator.run("message", () => owner.promise);
    const fallback = coordinator.run("message", async () => {
      fallbackReads++;
      return { ok: true };
    });
    owner.resolve({ ok: false });
    expect(await first).toEqual({ ok: false });
    expect(await fallback).toEqual({ ok: true });
    expect(fallbackReads).toBe(1);
  });
  it("lets the third tab claim ownership after two failed owners", async () => {
    const coordinator = createUnsentCaptureCoordinator();
    const a = deferred();
    const b = deferred();
    const first = coordinator.run("message", () => a.promise);
    const second = coordinator.run("message", () => b.promise);
    let thirdReads = 0;
    const third = coordinator.run("message", async () => {
      thirdReads++;
      return { ok: true };
    });
    a.resolve({ ok: false });
    await first;
    await Promise.resolve();
    b.resolve({ ok: false });
    expect(await second).toEqual({ ok: false });
    expect(await third).toEqual({ ok: true });
    expect(thirdReads).toBe(1);
  });
});
