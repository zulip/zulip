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
import {narrow_link_route} from "./rendered_markdown.ts";
import {route_hash} from "./route.ts";
import {SETTINGS_URL} from "./settings_link.ts";

// Links to the old web app, which was at "/", in emails, push
// notifications and bookmarks: its conversations open here, and its
// settings in the old web app's settings page.
const old_route = narrow_link_route(window.location.href);
if (old_route !== undefined) {
    window.history.replaceState(null, "", route_hash(old_route));
} else if (/^#(settings|organization)\//.test(window.location.hash)) {
    window.location.replace(`${SETTINGS_URL}${window.location.hash}`);
}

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
