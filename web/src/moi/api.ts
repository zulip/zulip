type ParamValue = string | number | boolean | object;

export function get_csrf_token(): string {
    const input = document.querySelector<HTMLInputElement>('input[name="csrfmiddlewaretoken"]');
    return input?.value ?? "";
}

function encode_params(params: Record<string, ParamValue>): URLSearchParams {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
        search.set(key, typeof value === "string" ? value : JSON.stringify(value));
    }
    return search;
}

export class ApiError extends Error {
    status: number;
    data: unknown;

    constructor(status: number, data: unknown) {
        super(`${status} ${JSON.stringify(data)}`);
        this.status = status;
        this.data = data;
    }
}

// The server's explanation of why a request failed.
export function api_error_message(error: unknown): string | undefined {
    if (
        error instanceof ApiError &&
        typeof error.data === "object" &&
        error.data !== null &&
        "msg" in error.data &&
        typeof error.data.msg === "string"
    ) {
        return error.data.msg;
    }
    return undefined;
}

async function parse_response(response: Response): Promise<unknown> {
    const data: unknown = await response.json();
    if (!response.ok) {
        throw new ApiError(response.status, data);
    }
    return data;
}

export async function api_get(
    path: string,
    params: Record<string, ParamValue> = {},
    signal?: AbortSignal,
): Promise<unknown> {
    const response = await fetch(
        `/json/${path}?${encode_params(params).toString()}`,
        signal && {signal},
    );
    return parse_response(response);
}

async function api_send(
    method: "POST" | "PATCH" | "DELETE",
    path: string,
    params: Record<string, ParamValue>,
): Promise<unknown> {
    const response = await fetch(`/json/${path}`, {
        method,
        headers: {"X-CSRFToken": get_csrf_token()},
        body: encode_params(params),
    });
    return parse_response(response);
}

export async function api_post(
    path: string,
    params: Record<string, ParamValue> = {},
): Promise<unknown> {
    return api_send("POST", path, params);
}

export async function api_patch(
    path: string,
    params: Record<string, ParamValue> = {},
): Promise<unknown> {
    return api_send("PATCH", path, params);
}

export async function api_delete(
    path: string,
    params: Record<string, ParamValue> = {},
): Promise<unknown> {
    return api_send("DELETE", path, params);
}
