import { afterEach, beforeEach, vi } from 'vitest';

let listeners = [];
let properties = [];

function setupDomTest() {
  vi.useFakeTimers();
  for (const target of [document, window]) {
    const addListener = target.addEventListener;
    vi.spyOn(target, 'addEventListener').mockImplementation((type, callback, options) => {
      listeners.push({ target, type, callback, options });
      addListener.call(target, type, callback, options);
    });
  }
}

function cleanupDomTest() {
  for (const { target, type, callback, options } of listeners) {
    target.removeEventListener(type, callback, options);
  }
  listeners = [];
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const { target, key, descriptor } of properties.reverse()) {
    if (descriptor) Object.defineProperty(target, key, descriptor);
    else delete target[key];
  }
  properties = [];
  document.documentElement.innerHTML = '<head></head><body></body>';
}

export function useDomTestLifecycle() {
  beforeEach(setupDomTest);
  afterEach(cleanupDomTest);
}

export function resetDomTest() {
  cleanupDomTest();
  setupDomTest();
}

export function stubProperty(target, key, value) {
  properties.push({ target, key, descriptor: Object.getOwnPropertyDescriptor(target, key) });
  Object.defineProperty(target, key, { configurable: true, writable: true, value });
}

export async function initializePage(loadModule) {
  const start = document.addEventListener.mock.calls.length;
  vi.resetModules();
  await loadModule();
  const initializers = document.addEventListener.mock.calls
    .slice(start)
    .filter(([type]) => type === 'DOMContentLoaded');
  if (initializers.length !== 1) throw new Error('Expected exactly one page initializer');
  const [type, initialize, options] = initializers[0];
  // Await the real initializer, and prevent later mounts from initializing it again.
  document.removeEventListener(type, initialize, options);
  await initialize.call(document, new Event(type));
}

// Drain promise continuations and currently due timers without advancing future delays.
export function settleUi() {
  return vi.advanceTimersByTimeAsync(0);
}
