// First, so that every bundle loads the shared colors in the same
// order relative to its other styles.
import "../../styles/uway_theme.css";
import "katex/dist/katex.css";
import "@fontsource/be-vietnam-pro/400.css";
import "@fontsource/be-vietnam-pro/500.css";
import "@fontsource/be-vietnam-pro/600.css";
import "@fontsource/be-vietnam-pro/700.css";
import "../../styles/app_variables.css";
import "../../styles/rendered_markdown.css";
import "../../styles/pygments.css";
import "../../styles/moi.css";

import {createRoot} from "react-dom/client";

import {App} from "./App.tsx";

// Stops the browser from opening files dropped outside the compose
// box, which handles drops while it is shown.
for (const type of ["dragover", "drop"]) {
    window.addEventListener(type, (event) => {
        if (
            event instanceof DragEvent &&
            event.dataTransfer?.types.includes("Files")
        ) {
            event.preventDefault();
        }
    });
}

createRoot(document.querySelector("#moi-root")!).render(<App />);
