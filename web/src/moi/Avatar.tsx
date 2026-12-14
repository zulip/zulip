import type {PresenceStatus} from "./store.ts";

type AvatarSize = "xs" | "sm" | "md";

type AvatarProps = {
    user_id: number;
    name: string;
    url: string | null;
    size?: AvatarSize;
    // Shows a dot for active or idle users.
    presence?: PresenceStatus;
};

const COLOR_COUNT = 6;

export function initials(name: string): string {
    const words = name.trim().split(/\s+/);
    const first = words[0]?.charAt(0) ?? "";
    const last = words.length > 1 ? (words.at(-1)?.charAt(0) ?? "") : "";
    return (first + last).toUpperCase();
}

// Users who have not uploaded a photo get Gravatar's generated
// image; show their initials instead.
function is_uploaded_photo(url: string | null): url is string {
    return url !== null && !url.includes("gravatar.com");
}

export function Avatar({
    user_id,
    name,
    url,
    size = "sm",
    presence,
}: AvatarProps) {
    const avatar = is_uploaded_photo(url) ? (
        <img className={`moi-av ${size}`} src={url} alt="" />
    ) : (
        <span
            className={`moi-av ${size} moi-av-color-${user_id % COLOR_COUNT}`}
        >
            {initials(name)}
        </span>
    );
    if (presence === undefined || presence === "offline") {
        return avatar;
    }
    return (
        <span className="moi-av-wrap">
            {avatar}
            <span className={`moi-presence ${presence}`} />
        </span>
    );
}
