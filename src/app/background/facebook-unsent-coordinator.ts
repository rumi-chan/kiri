import { UNSENT_MESSAGE_LIMIT } from "~/lib/facebook-unsent-messages";
type Result = { ok: boolean };
export const createUnsentCaptureCoordinator = () => {
  const owners = new Map<string, Promise<Result>>();
  const queue: Array<() => Promise<void>> = [];
  let active = 0;
  const pump = () => {
    while (active < 2 && queue.length) {
      const next = queue.shift();
      if (!next) break;
      active++;
      void next().finally(() => {
        active--;
        pump();
      });
    }
  };
  return {
    run: async (key: string, work: () => Promise<Result>): Promise<Result> => {
      while (true) {
        const owner = owners.get(key);
        if (owner) {
          const result = await owner;
          if (result.ok) return result;
          continue;
        }
        if (queue.length + active >= UNSENT_MESSAGE_LIMIT) return { ok: false };
        let finish: (result: Result) => void = () => {};
        const pending = new Promise<Result>((resolve) => {
          finish = resolve;
        }).finally(() => {
          if (owners.get(key) === pending) owners.delete(key);
        });
        owners.set(key, pending);
        queue.push(async () => {
          try {
            finish(await work());
          } catch {
            finish({ ok: false });
          }
        });
        pump();
        return pending;
      }
    },
  };
};
