import * as z from "zod/mini";

export const realm_export_type_schema = z.enum([
    "public",
    "full_with_consent",
    "full_without_consent",
]);
export type ExportTypeSlug = z.output<typeof realm_export_type_schema>;

export const realm_export_schema = z.object({
    id: z.number(),
    export_time: z.number(),
    acting_user_id: z.number(),
    export_url: z.nullable(z.string()),
    deleted_timestamp: z.nullable(z.number()),
    failed_timestamp: z.nullable(z.number()),
    pending: z.boolean(),
    export_from_prior_server: z.boolean(),
    export_type: realm_export_type_schema,
});
export type RealmExport = z.output<typeof realm_export_schema>;
