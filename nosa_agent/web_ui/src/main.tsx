import "@fontsource/be-vietnam-pro/400.css";
import "@fontsource/be-vietnam-pro/500.css";
import "@fontsource/be-vietnam-pro/600.css";
import "./styles.css";

import {StrictMode} from "react";
import {createRoot} from "react-dom/client";

import {App} from "./App";
import {moved_settings_url} from "./route";

const moved = moved_settings_url(window.location.hash);
if (moved === undefined) {
    createRoot(document.getElementById("root")!).render(
        <StrictMode>
            <App />
        </StrictMode>,
    );
} else {
    window.location.replace(moved);
}
