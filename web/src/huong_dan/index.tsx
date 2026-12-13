import "@fontsource/be-vietnam-pro/400.css";
import "@fontsource/be-vietnam-pro/500.css";
import "@fontsource/be-vietnam-pro/600.css";
import "@fontsource/be-vietnam-pro/700.css";
import "../../styles/uway_theme.css";
import "../../styles/moi.css";
import "../../styles/huong_dan.css";

import {createRoot} from "react-dom/client";

import {Guide} from "./Guide.tsx";

document.documentElement.lang = "vi";
createRoot(document.querySelector("#huong-dan-root")!).render(<Guide />);
