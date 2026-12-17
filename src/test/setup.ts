import { vi } from 'vitest';
import "@testing-library/jest-dom";

// Node 25+ defines globalThis.localStorage/sessionStorage (returning undefined
// without --localstorage-file), which causes Vitest's jsdom environment to skip
// copying jsdom's own Storage instances onto globalThis. Bind them directly so
// tests work consistently across Node 22, 24, and 26+.
const jsdomWindow = (globalThis as unknown as { jsdom?: { window?: Window } }).jsdom?.window;
for (const key of ['localStorage', 'sessionStorage'] as const) {
  if (jsdomWindow?.[key]) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: jsdomWindow[key],
    });
  }
}

class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

window.ResizeObserver = ResizeObserver;

window.HTMLElement.prototype.scrollIntoView = function() {};

// @ts-ignore
window.__TAURI_INTERNALS__ = {};

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation(query => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(), // deprecated
    removeListener: vi.fn(), // deprecated
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});
