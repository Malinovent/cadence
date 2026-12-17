import { describe, expect, it } from "vitest";
import sw from "./sw.ts?raw";
import { workboxOptions } from "../vite.config";

describe("the service worker's precache", () => {
  it("precaches the same files as before the custom worker", () => {
    expect(workboxOptions.globPatterns).toEqual(["**/*.{js,css,html,woff2,png,svg,ico}"]);
    expect(workboxOptions.globIgnores).toEqual([
      "**/node_modules/**/*",
      "**/*-latin-ext-*.woff2",
      "**/*-vietnamese-*.woff2",
    ]);
  });

  it("still clears out old caches and falls back to index.html for navigations", () => {
    // injectManifest takes no cleanupOutdatedCaches / navigateFallback option: the worker does both itself.
    expect(sw).toMatch(/^cleanupOutdatedCaches\(\);/m);
    expect(sw).toContain('createHandlerBoundToURL("index.html")');
  });

  it("takes over from the old worker at once, as autoUpdate did", () => {
    expect(sw).toMatch(/^self\.skipWaiting\(\);/m);
    expect(sw).toContain("self.clients.claim()");
  });

  it("hands an arriving push, and a tap on it, to the handlers sw.push.test.ts covers", () => {
    // sw.push.test.ts calls onPush and onNotificationClick directly; only this sees whether the
    // worker ever registers them, which is the one line that makes the whole feature arrive.
    expect(sw).toMatch(/^self\.addEventListener\("push", onPush\);/m);
    expect(sw).toMatch(/^self\.addEventListener\("notificationclick", onNotificationClick\);/m);
  });
});
