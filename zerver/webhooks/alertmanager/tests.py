from unittest.mock import MagicMock, call, patch

import orjson

from zerver.lib.test_classes import WebhookTestCase

ALERTMANAGER_GRAPH_URL = "http://cobalt:9090/graph?g0.expr=avg+by%28host%29+%28sensors_temp_input%7Bfeature%3D~%22core_%5B0-9%5D%2B%22%7D%29+%3E+15&g0.tab=0"
SOURCE_LINK = f" ([source]({ALERTMANAGER_GRAPH_URL}))"
ALERT_MESSAGE_TEMPLATE = """:{icon}: **{title}: {summary}{source}**
{details}"""
ALERT_DETAILS_TEMPLATE = """```spoiler Details
**Description:**
{description}{labels}{annotations}
```"""

CPU_LABELS = """

**Labels:**
- alertname: High CPU Temperature
- host: andromeda"""
HOST_LABEL = """

**Labels:**
- host: andromeda"""
TOPIC_ANNOTATION = """

**Annotations:**
- topic: andromeda"""
DESCRIPTION_AND_TOPIC_ANNOTATIONS = """

**Annotations:**
- description: CPU core temperature is 34.75C
- topic: andromeda"""

CPU_ALERT_DETAILS = ALERT_DETAILS_TEMPLATE.format(
    description="CPU core temperature is 34.75C",
    labels=CPU_LABELS,
    annotations=TOPIC_ANNOTATION,
)
CPU_ALERT_WITHOUT_GENERATOR_URL = ALERT_MESSAGE_TEMPLATE.format(
    icon="alert",
    title="CRITICAL",
    summary="High CPU core temperature",
    source="",
    details=CPU_ALERT_DETAILS,
)
RESOLVED_CPU_ALERT = ALERT_MESSAGE_TEMPLATE.format(
    icon="squared_ok",
    title="RESOLVED",
    summary="High CPU core temperature",
    source=SOURCE_LINK,
    details=CPU_ALERT_DETAILS,
)
MISSING_ALERTNAME_MESSAGE = ALERT_MESSAGE_TEMPLATE.format(
    icon="alert",
    title="CRITICAL",
    summary="High CPU core temperature",
    source="",
    details=ALERT_DETAILS_TEMPLATE.format(
        description="<missing field: alertname>",
        labels=HOST_LABEL,
        annotations=DESCRIPTION_AND_TOPIC_ANNOTATIONS,
    ),
)
MISSING_SUMMARY_MESSAGE = ALERT_MESSAGE_TEMPLATE.format(
    icon="alert",
    title="CRITICAL",
    summary="High CPU Temperature",
    source="",
    details=ALERT_DETAILS_TEMPLATE.format(
        description="High CPU Temperature",
        labels=HOST_LABEL,
        annotations=DESCRIPTION_AND_TOPIC_ANNOTATIONS,
    ),
)
MISSING_SEVERITY_MESSAGE = ALERT_MESSAGE_TEMPLATE.format(
    icon="alert",
    title="FIRING",
    summary="High CPU core temperature",
    source="",
    details=CPU_ALERT_DETAILS,
)
CUSTOM_ANNOTATIONS_MESSAGE = ALERT_MESSAGE_TEMPLATE.format(
    icon="alert",
    title="CRITICAL",
    summary="Disk space running low",
    source="",
    details=ALERT_DETAILS_TEMPLATE.format(
        description="Storage is nearly full",
        labels=CPU_LABELS,
        annotations="",
    ),
)


class AlertmanagerHookTests(WebhookTestCase):
    URL_TEMPLATE = "/api/v1/external/alertmanager?&api_key={api_key}&stream={stream}"

    @patch("zerver.webhooks.alertmanager.view.check_send_webhook_message")
    def test_multiple_alerts_send_all_messages(
        self, check_send_webhook_message_mock: MagicMock
    ) -> None:
        self.url = self.build_webhook_url(name="topic", desc="description")
        payload = self.get_body("alert")
        self.client_post(self.url, payload, content_type="application/json")

        expected_messages = [
            ALERT_MESSAGE_TEMPLATE.format(
                icon="alert",
                title="CRITICAL",
                summary="High CPU core temperature",
                source=SOURCE_LINK,
                details=ALERT_DETAILS_TEMPLATE.format(
                    description=description,
                    labels=CPU_LABELS,
                    annotations=TOPIC_ANNOTATION,
                ),
            )
            for description in ("CPU core temperature is 34.75C", "CPU core temperature is 17.625C")
        ]
        request, user_profile = (
            check_send_webhook_message_mock.call_args_list[0][0][0],
            check_send_webhook_message_mock.call_args_list[0][0][1],
        )
        expected_calls = [
            call(request, user_profile, "andromeda", message) for message in expected_messages
        ]
        self.assertEqual(check_send_webhook_message_mock.call_count, len(expected_messages))
        self.assertEqual(check_send_webhook_message_mock.call_args_list, expected_calls)

    def test_single_alert_resolved(self) -> None:
        self.url = self.build_webhook_url(name="topic", desc="description")
        self.check_webhook("single_alert_resolved", "andromeda", RESOLVED_CPU_ALERT)

    def test_single_alert_no_generator_url(self) -> None:
        self.url = self.build_webhook_url(name="topic", desc="description")
        self.check_webhook("single_alert_no_url", "andromeda", CPU_ALERT_WITHOUT_GENERATOR_URL)

    def test_missing_fields(self) -> None:
        test_cases = [
            ("instance", CPU_ALERT_WITHOUT_GENERATOR_URL),
            ("alertname", MISSING_ALERTNAME_MESSAGE),
            ("summary", MISSING_SUMMARY_MESSAGE),
            ("severity", MISSING_SEVERITY_MESSAGE),
        ]

        fields_to_remove = {
            "alertname": ("labels", "alertname"),
            "summary": ("annotations", "summary"),
            "severity": ("labels", "severity"),
        }
        for missing_field, expected_message in test_cases:
            with self.subTest(missing_field=missing_field):
                payload = orjson.loads(self.get_body("single_alert_no_url"))
                if missing_field in fields_to_remove:
                    section, key = fields_to_remove[missing_field]
                    del payload["alerts"][0][section][key]

                name_field = "instance" if missing_field == "instance" else "topic"
                desc_field = (
                    "alertname" if missing_field in {"alertname", "summary"} else "description"
                )
                self.url = self.build_webhook_url(name=name_field, desc=desc_field)
                self.check_webhook(
                    "single_alert_no_url",
                    "(unknown)" if missing_field == "instance" else "andromeda",
                    expected_message,
                    custom_payload=payload,
                )

    def test_no_annotations_section_when_all_annotations_are_shown(self) -> None:
        self.url = self.build_webhook_url(name="host", desc="description")

        payload = orjson.loads(self.get_body("single_alert_no_url"))
        payload["alerts"][0]["annotations"] = {
            "summary": "Disk space running low",
            "description": "Storage is nearly full",
        }

        self.check_webhook(
            "single_alert_no_url",
            "andromeda",
            CUSTOM_ANNOTATIONS_MESSAGE,
            custom_payload=payload,
        )
