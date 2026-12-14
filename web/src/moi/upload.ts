import Uppy from "@uppy/core";
import type {Meta} from "@uppy/core";
import Tus from "@uppy/tus";
import type {TusBody} from "@uppy/tus";
import * as z from "zod/mini";

import {t} from "./i18n.ts";

const upload_response_schema = z.object({url: z.string(), filename: z.string()});
const error_response_schema = z.object({msg: z.string()});

export type UploadCallbacks = {
    on_progress: (file_id: string, percent: number) => void;
    on_success: (
        file_id: string,
        name: string,
        type: string,
        filename: string,
        url: string,
    ) => void;
    // `file_id` is undefined when the file was never added, as when
    // it is too large.
    on_error: (file_id: string | undefined, name: string, message: string) => void;
};

// tus-js-client keeps uploads it can resume in this storage, and a
// file it finds there is not uploaded again, so there is no response
// with the file's URL. Keeping nothing means every file is uploaded,
// and nothing about uploads is left in the browser's local storage.
/* eslint-disable @typescript-eslint/require-await */
const no_url_storage = {
    findAllUploads: async () => [],
    findUploadsByFingerprint: async () => [],
    removeUpload: async () => undefined,
    addUpload: async () => "",
};
/* eslint-enable @typescript-eslint/require-await */

function parse_upload_response(text: string): {url: string; filename: string} | undefined {
    try {
        const parsed = z.safeParse(upload_response_schema, JSON.parse(text));
        return parsed.success ? parsed.data : undefined;
    } catch {
        return undefined;
    }
}

// Uploads files through the server's tus endpoint, as the old web app
// does, so that large files can be uploaded.
export function create_uploader(
    max_file_upload_size_mib: number,
    callbacks: UploadCallbacks,
): Uppy<Meta, TusBody> {
    const uppy = new Uppy<Meta, TusBody>({
        autoProceed: true,
        restrictions: {maxFileSize: max_file_upload_size_mib * 1024 * 1024},
        locale: {
            strings: {
                exceedsSize: t("file_too_large", {
                    file: "%{file}",
                    size: max_file_upload_size_mib,
                }),
                failedToUpload: t("upload_failed", {file: "%{file}"}),
            },
            pluralize: () => 0,
        },
        // Allow uploading the same file twice.
        onBeforeFileAdded: () => true,
    });
    uppy.use(Tus, {
        endpoint: "/api/v1/tus/",
        urlStorage: no_url_storage,
        storeFingerprintForResuming: false,
        limit: 5,
    });

    uppy.on("upload-progress", (file, progress) => {
        if (file !== undefined && progress.bytesTotal) {
            callbacks.on_progress(file.id, (100 * progress.bytesUploaded) / progress.bytesTotal);
        }
    });
    uppy.on("upload-success", (file, response) => {
        if (file === undefined) {
            return;
        }
        const result = parse_upload_response(response.body?.xhr.responseText ?? "");
        if (result === undefined) {
            callbacks.on_error(file.id, file.meta.name, t("upload_failed", {file: file.meta.name}));
            return;
        }
        callbacks.on_success(file.id, file.meta.name, file.type, result.filename, result.url);
    });
    uppy.on("upload-error", (file, _error, response) => {
        if (file === undefined) {
            return;
        }
        // Uppy does not let a failed file be uploaded again.
        uppy.removeFile(file.id);
        const parsed = z.safeParse(error_response_schema, response?.body);
        callbacks.on_error(
            file.id,
            file.meta.name,
            parsed.success ? parsed.data.msg : t("upload_failed", {file: file.meta.name}),
        );
    });
    uppy.on("restriction-failed", (file, error) => {
        if (file !== undefined) {
            callbacks.on_error(undefined, file.name ?? "", error.message);
        }
    });
    return uppy;
}

// Whether a drop holds a folder, which cannot be uploaded.
export function contains_folder(data_transfer: DataTransfer): boolean {
    for (const item of data_transfer.items) {
        if (item.kind === "file" && item.webkitGetAsEntry()?.isDirectory) {
            return true;
        }
    }
    return false;
}
