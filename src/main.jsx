import React from "react";
import { createRoot } from "react-dom/client";
import Portal from "./Portal";
import "./style.css";
import "./entry-modes.css";
createRoot(document.getElementById("root")).render(<Portal />);
if (import.meta.env.PROD && "serviceWorker" in navigator)
  window.addEventListener("load", () =>
    navigator.serviceWorker.register("/sw.js").catch(() => {}),
  );
