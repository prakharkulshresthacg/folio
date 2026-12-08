import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/martian-mono/wdth.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/layout.css";
import "./styles/views.css";
import "./styles/screens.css";
import "./styles/pdf.css";
import "./styles/game.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ensureSample } from "./lib/ingest";
import { applyTheme } from "./lib/settings";

applyTheme();

// Ask the browser to keep this library even under storage pressure.
navigator.storage?.persist?.().catch(() => undefined);

ensureSample().catch(() => undefined);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
