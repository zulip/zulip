// First, so that every bundle loads the shared colors in the same
// order relative to its other styles.
import "../../styles/uway_theme.css";
import "@fontsource/be-vietnam-pro/400.css";
import "@fontsource/be-vietnam-pro/500.css";
import "@fontsource/be-vietnam-pro/600.css";
import "@fontsource/be-vietnam-pro/700.css";
import "../../styles/moi.css";
import "../../styles/huong_dan.css";

import {createRoot} from "react-dom/client";

import {Guide} from "./Guide.tsx";
import {groups} from "./content.ts";

document.documentElement.lang = "vi";
createRoot(document.querySelector("#huong-dan-root")!).render(
    <Guide
        groups={groups}
        title="Hướng dẫn sử dụng"
        intro="Chọn một mục bên trái để xem cách dùng. Mỗi mục có các bước làm theo và ảnh minh họa."
    />,
);
