/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

declare const self: ServiceWorkerGlobalScope;

// registerType "autoUpdate" under generateSW meant skipWaiting + clientsClaim: a new worker takes over at once.
self.skipWaiting();
self.addEventListener("activate", () => self.clients.claim());

// The precache list is injected at build time (vite.config.ts → workboxOptions).
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// Relative to the service worker, i.e. <base>index.html.
registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html")));
