import { afterEach, describe, expect, it, vi } from "vitest";

import { startFacebookMainWorld } from "~/app/content/fb-main";

const BLOCK_SEEN_MODULES = [
  "LSMarkBumpedThreadsSeen",
  "LSMarkFolderSeen",
] as const;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each(BLOCK_SEEN_MODULES)("%s", (moduleName) => {
  it("blocks the stored procedure only while Block Seen is enabled", async () => {
    const originalProcedure = vi.fn(() => "original result");
    const fakeDefine = vi.fn(
      (_moduleName: unknown, _dependencies: unknown, factory: unknown) => {
        if (typeof factory !== "function") return undefined;

        const module = { exports: undefined as unknown };
        factory(undefined, undefined, undefined, undefined, module, undefined);
        return module.exports;
      },
    );
    const fakeWindow = {
      __d: fakeDefine,
      __kiriConfig: {
        reactions: ["😀"],
        blockSeen: true,
        blockTyping: true,
        blockSeenStory: true,
        downloadVideos: true,
        showStoryReactions: true,
        uid: "1",
      },
      addEventListener: vi.fn(),
    };

    vi.stubGlobal("window", fakeWindow);
    vi.stubGlobal("document", { cookie: "c_user=1" });
    startFacebookMainWorld();

    const installedProcedure = window.__d?.(
      moduleName,
      [],
      (
        _t: unknown,
        _n: unknown,
        _r: unknown,
        _o: unknown,
        module: { exports?: unknown },
      ) => {
        module.exports = originalProcedure;
      },
      null,
    );
    const runtime = {
      resolve: vi.fn((value: unknown) => Promise.resolve(value)),
    };

    expect(typeof installedProcedure).toBe("function");
    if (typeof installedProcedure !== "function") return;

    await expect(installedProcedure("thread-key", runtime)).resolves.toEqual(
      [],
    );
    expect(runtime.resolve).toHaveBeenCalledWith([]);
    expect(originalProcedure).not.toHaveBeenCalled();

    fakeWindow.__kiriConfig.blockSeen = false;
    const procedureContext = {};

    expect(
      installedProcedure.call(procedureContext, "thread-key", runtime),
    ).toBe("original result");
    expect(originalProcedure).toHaveBeenCalledWith("thread-key", runtime);
    expect(originalProcedure.mock.contexts[0]).toBe(procedureContext);
  });
});
