import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

const BUNDLE_REFRESH_KEY = "miniapp:bundle-refresh-marker";

async function ensureLatestBundleLoaded() {
  if (import.meta.env.DEV) {
    return;
  }

  try {
    const response = await fetch("/index.html", { cache: "no-store" });
    if (!response.ok) {
      return;
    }

    const html = await response.text();
    const match = html.match(/<script\s+type="module"[^>]*src="([^"]+)"/i);
    if (!match?.[1]) {
      return;
    }

    const latestBundlePath = new URL(match[1], window.location.origin).pathname;
    const currentBundlePath = new URL(import.meta.url, window.location.origin).pathname;
    if (latestBundlePath === currentBundlePath) {
      sessionStorage.removeItem(BUNDLE_REFRESH_KEY);
      return;
    }

    const marker = `${currentBundlePath}->${latestBundlePath}`;
    if (sessionStorage.getItem(BUNDLE_REFRESH_KEY) === marker) {
      return;
    }

    sessionStorage.setItem(BUNDLE_REFRESH_KEY, marker);
    const url = new URL(window.location.href);
    url.searchParams.set("_v", Date.now().toString());
    window.location.replace(url.toString());
  } catch (error) {
    console.warn("[MiniApp] bundle freshness check failed", error);
  }
}

void ensureLatestBundleLoaded();
console.log("APP VERSION:", import.meta.env.VITE_APP_VERSION);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);






