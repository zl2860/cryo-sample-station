import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import Portal from "./Portal";
import "./style.css";
import "./entry-modes.css";
const Platform = lazy(() => import("./Platform"));

const isPlatformConsole =
  /(^|\/)platform(\/|$)/.test(window.location.pathname) ||
  window.location.hash === "#platform";

createRoot(document.getElementById("root")).render(
  isPlatformConsole ? (
    <Suspense fallback={<div className="platform-loading">正在加载…</div>}>
      <Platform />
    </Suspense>
  ) : (
    <Portal />
  ),
);
if (import.meta.env.PROD && "serviceWorker" in navigator)
  window.addEventListener("load", () =>
    navigator.serviceWorker.register("/sw.js").catch(() => {}),
  );
