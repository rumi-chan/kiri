/**
 * Shared module-hijacking utilities for Facebook and Instagram content scripts.
 *
 * Both platforms use Meta's `__d` module system. This module provides the
 * common types, guards, and patching primitives so each platform file only
 * contains its own config, feature wrappers, and UI patches.
 */

export type AnyFunction = (this: unknown, ...args: unknown[]) => unknown;
export type MetaDefineModule = (this: unknown, ...args: unknown[]) => unknown;
export type MetaRequire = (moduleName: string) => unknown;
export type FunctionFactoryWrapper = (
  originalFunction: AnyFunction,
) => AnyFunction;
export type ReactMethodPatch = (
  originalMethod: AnyFunction,
  methodContext: unknown,
  methodArgs: unknown[],
) => unknown;

export interface MetaReact {
  Fragment: unknown;
  createElement: (
    type: unknown,
    props?: Record<string, unknown> | null,
    ...children: unknown[]
  ) => unknown;
  useState: <T>(initialValue: T | (() => T)) => [T, (value: T) => void];
  useEffect: (
    effect: () => undefined | (() => void),
    dependencies: unknown[],
  ) => void;
}

export const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null;
};

export const isFunction = (value: unknown): value is AnyFunction => {
  return typeof value === "function";
};

export const stopEvent = (event: unknown) => {
  if (!isRecord(event)) return;

  if (typeof event.preventDefault === "function") {
    event.preventDefault.call(event);
  }

  if (typeof event.stopPropagation === "function") {
    event.stopPropagation.call(event);
  }
};

export const getStringOrNumberValue = (value: unknown) => {
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }

  return undefined;
};

export const getRequire = () => {
  return typeof window.require === "function" ? window.require : undefined;
};

export const getReactModule = () => {
  const react = getRequire()?.("react");

  if (
    isRecord(react) &&
    typeof react.createElement === "function" &&
    typeof react.useState === "function"
  ) {
    return react as unknown as MetaReact;
  }

  return undefined;
};

export const applyArgsWrapper = (
  originalFunction: AnyFunction,
  wrapperFunction: (
    this: unknown,
    originalFunction: AnyFunction,
    args: unknown[],
  ) => unknown,
) => {
  const wrapper = function wrappedMetaFunction(
    this: unknown,
    ...args: unknown[]
  ) {
    return wrapperFunction.call(this, originalFunction, args);
  };

  const originalRecord = originalFunction as unknown as Record<string, unknown>;

  for (const property of Object.getOwnPropertyNames(originalFunction)) {
    if (!property.startsWith("__")) continue;

    try {
      Object.defineProperty(wrapper, property, {
        value: originalRecord[property],
        writable: false,
        enumerable: false,
        configurable: true,
      });
    } catch {
      // Meta annotates some factory functions with private metadata.
      // Missing one annotation is safer than throwing into the module loader.
    }
  }

  return wrapper;
};

export const patchFactoryExports = (
  factoryArgs: unknown[],
  wrapFunction: FunctionFactoryWrapper,
) => {
  const moduleArgIndex = factoryArgs.length - 2;

  if (moduleArgIndex < 0) return;

  const moduleArg = factoryArgs[moduleArgIndex];
  if (!isRecord(moduleArg)) return;

  const exportsValue = moduleArg.exports;

  if (isRecord(exportsValue) && isFunction(exportsValue.default)) {
    exportsValue.default = wrapFunction(exportsValue.default);
    return;
  }

  if (isFunction(exportsValue)) {
    moduleArg.exports = wrapFunction(exportsValue);
  }
};

export const applyPrivacyHooks = (
  defineArgs: unknown[],
  functionOverrideWrappers: Record<string, FunctionFactoryWrapper>,
) => {
  const moduleName = defineArgs[0];
  const moduleFactory = defineArgs[2];

  if (typeof moduleName !== "string" || !isFunction(moduleFactory)) return;

  const functionWrapper = functionOverrideWrappers[moduleName];

  if (functionWrapper) {
    defineArgs[2] = new Proxy(moduleFactory, {
      apply(target, thisArg, factoryArgs) {
        const result = Reflect.apply(target, thisArg, factoryArgs);
        patchFactoryExports(factoryArgs, functionWrapper);
        return result;
      },
    });
  }
};

export const patchReactComponent = (
  targetModuleName: string,
  defineArgs: unknown[],
  patchCallback: ReactMethodPatch,
  methodName = "default",
) => {
  const moduleName = defineArgs[0];
  const originalFactory = defineArgs[2];

  if (moduleName !== targetModuleName || !isFunction(originalFactory)) return;

  defineArgs[2] = function patchedReactModuleFactory(
    this: unknown,
    ...factoryArgs: unknown[]
  ) {
    const moduleExport = originalFactory.apply(this, factoryArgs);

    for (let index = factoryArgs.length - 1; index >= 0; index -= 1) {
      const candidate = factoryArgs[index];

      if (!isRecord(candidate) || !isFunction(candidate[methodName])) continue;

      const originalMethod = candidate[methodName];
      candidate[methodName] = function patchedReactMethod(
        this: unknown,
        ...methodArgs: unknown[]
      ) {
        try {
          return patchCallback(originalMethod, this, methodArgs);
        } catch {
          return originalMethod.apply(this, methodArgs);
        }
      };

      break;
    }

    return moduleExport;
  };
};

export interface HijackCallbacks {
  applyPrivacyHooks: (defineArgs: unknown[]) => void;
  injectUiFeatures: (defineArgs: unknown[]) => void;
}

export const installDefineHijack = (callbacks: HijackCallbacks) => {
  const existingDefine = window.__d;
  let originalDefineModule = isFunction(existingDefine)
    ? existingDefine
    : undefined;

  const hijackedDefine = function kiriDefineModule(
    this: unknown,
    ...defineArgs: unknown[]
  ) {
    if (!originalDefineModule) return undefined;

    try {
      callbacks.applyPrivacyHooks(defineArgs);
      callbacks.injectUiFeatures(defineArgs);
    } catch {
      // The original module definition must always continue.
    }

    return originalDefineModule.apply(this, defineArgs);
  };

  try {
    Object.defineProperty(window, "__d", {
      configurable: true,
      get() {
        return originalDefineModule ? hijackedDefine : undefined;
      },
      set(value) {
        originalDefineModule = isFunction(value) ? value : undefined;
      },
    });
  } catch {
    if (originalDefineModule) {
      window.__d = hijackedDefine;
    }
  }
};

declare global {
  interface Window {
    __d?: MetaDefineModule;
    require?: MetaRequire;
  }
}
