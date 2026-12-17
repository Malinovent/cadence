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
});
