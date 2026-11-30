"use client";

import { useEffect } from "react";

export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

    const register = async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
        });

        // Proactively warm cache with currently loaded Next.js static bundles for Airplane Mode
        const collectAssets = () => {
          const urls = new Set<string>(["/"]);
          document
            .querySelectorAll<HTMLScriptElement>("script[src]")
            .forEach((el) => {
              if (el.src.startsWith(window.location.origin)) {
                urls.add(new URL(el.src).pathname);
              }
            });
          document
            .querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]')
            .forEach((el) => {
              if (el.href.startsWith(window.location.origin)) {
                urls.add(new URL(el.href).pathname);
              }
            });
          const target = reg.active || navigator.serviceWorker.controller;
          target?.postMessage({ type: "CACHE_URLS", urls: Array.from(urls) });
        };

        if (reg.active) {
          collectAssets();
        }
        navigator.serviceWorker.ready.then(() => collectAssets());
      } catch {
        // Service worker registration may fail on unsupported origins; app remains functional
      }
    };

    register();
  }, []);

  return null;
}
