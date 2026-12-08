"use strict";

const assert = require("node:assert/strict");

const events = require("./lib/events.cjs");
const {zrequire} = require("./lib/namespace.cjs");
const {run_test} = require("./lib/test.cjs");

const event_fixtures = events.fixtures;

const {realm_export_schema} = zrequire("realm_export_types");

run_test("realm_export_schema", () => {
    const realm_export = event_fixtures.realm_export.exports[0];
    assert.deepEqual(realm_export_schema.parse(realm_export), realm_export);

    assert.ok(!realm_export_schema.safeParse({...realm_export, export_type: "full"}).success);
});
