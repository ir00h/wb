import "katex/dist/katex.min.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./ui/App";
import "./ui/styles/tokens.css";
import "./ui/styles/base.css";
import "./ui/styles/menus.css";
import "./ui/styles/chrome.css";
import "./ui/styles/canvas.css";
import "./ui/styles/panel.css";
import "./ui/styles/dragout.css";
import "./ui/styles/palette.css";
import "./ui/styles/markdown.css";

const container = document.getElementById("root");
if (container === null) {
  throw new Error("index.html has no #root element");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
