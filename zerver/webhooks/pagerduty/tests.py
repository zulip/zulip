import orjson

from zerver.lib.test_classes import WebhookTestCase


class PagerDutyHookTests(WebhookTestCase):
    V2_TOPIC = "Incident My new incident (#33)"

    def test_trigger_v2(self) -> None:
        expected_message = "Incident [My new incident (#33)](https://webdemo.pagerduty.com/incidents/PRORDTY) triggered by [Production XDB Cluster](https://webdemo.pagerduty.com/services/PN49J75) (assigned to [Laura Haley](https://webdemo.pagerduty.com/users/P553OPV))."
        self.check_webhook("trigger_v2", self.V2_TOPIC, expected_message)

    def test_triggerer_v3(self) -> None:
        expected_message = "Incident [Test Incident 3 (#9)](https://pig208.pagerduty.com/incidents/PFQZPSY) triggered by [pig208](https://pig208.pagerduty.com/services/PA2P440) (assigned to [PIG 208](https://pig208.pagerduty.com/users/PJ0LVEB))."
        self.check_webhook("triggered_v3", "Incident Test Incident 3 (#9)", expected_message)

    def test_trigger_without_assignee_v2(self) -> None:
        expected_message = "Incident [My new incident (#33)](https://webdemo.pagerduty.com/incidents/PRORDTY) triggered by [Production XDB Cluster](https://webdemo.pagerduty.com/services/PN49J75) (assigned to nobody)."
        self.check_webhook("trigger_without_assignee_v2", self.V2_TOPIC, expected_message)

    def test_unacknowledged_v3(self) -> None:
        expected_message = "Incident [Test Incident (#10)](https://pig208.pagerduty.com/incidents/PQ1K5C8) unacknowledged by [pig208](https://pig208.pagerduty.com/services/PA2P440) (assigned to [PIG 208](https://pig208.pagerduty.com/users/PJ0LVEB))."
        self.check_webhook("unacknowledged_v3", "Incident Test Incident (#10)", expected_message)

    def test_resolved_v2(self) -> None:
        expected_message = "Incident [My new incident (#33)](https://webdemo.pagerduty.com/incidents/PRORDTY) resolved by [Laura Haley](https://webdemo.pagerduty.com/users/P553OPV)."
        self.check_webhook("resolve_v2", self.V2_TOPIC, expected_message)

    def test_resolved_v3(self) -> None:
        expected_message = "Incident [Test Incident (#6)](https://pig208.pagerduty.com/incidents/PCPZE64) resolved by [PIG 208](https://pig208.pagerduty.com/users/PJ0LVEB)."
        self.check_webhook("resolved_v3", "Incident Test Incident (#6)", expected_message)

    def test_acknowledged_v3(self) -> None:
        expected_message = "Incident [Test Incident (#10)](https://pig208.pagerduty.com/incidents/PQ1K5C8) acknowledged by [PIG 208](https://pig208.pagerduty.com/users/PJ0LVEB)."
        self.check_webhook("acknowledged_v3", "Incident Test Incident (#10)", expected_message)

    def test_acknowledge_v2(self) -> None:
        expected_message = "Incident [My new incident (#33)](https://webdemo.pagerduty.com/incidents/PRORDTY) acknowledged by [Laura Haley](https://webdemo.pagerduty.com/users/P553OPV)."
        self.check_webhook("acknowledge_v2", self.V2_TOPIC, expected_message)

    def test_acknowledged_by_different_user_v3(self) -> None:
        payload = orjson.loads(self.get_body("acknowledged_v3"))
        payload["event"]["data"]["assignees"].insert(
            0,
            {
                "summary": "Alice",
                "html_url": "https://pig208.pagerduty.com/users/PALICE",
                "id": "PALICE",
                "self": "https://api.pagerduty.com/users/PALICE",
                "type": "user_reference",
            },
        )
        expected_message = "Incident [Test Incident (#10)](https://pig208.pagerduty.com/incidents/PQ1K5C8) acknowledged by [PIG 208](https://pig208.pagerduty.com/users/PJ0LVEB)."
        self.check_webhook(
            "acknowledged_v3",
            "Incident Test Incident (#10)",
            expected_message,
            custom_payload=payload,
        )

    def test_acknowledged_without_agent_v3(self) -> None:
        payload = orjson.loads(self.get_body("acknowledged_v3"))
        payload["event"]["agent"] = None
        expected_message = "Incident [Test Incident (#10)](https://pig208.pagerduty.com/incidents/PQ1K5C8) acknowledged."
        self.check_webhook(
            "acknowledged_v3",
            "Incident Test Incident (#10)",
            expected_message,
            custom_payload=payload,
        )

    def test_acknowledge_by_different_user_v2(self) -> None:
        payload = orjson.loads(self.get_body("acknowledge_v2"))
        assignee = payload["messages"][0]["incident"]["assignments"][0]["assignee"]
        assignee.update(
            summary="Alice",
            html_url="https://webdemo.pagerduty.com/users/PALICE",
            id="PALICE",
            self="https://api.pagerduty.com/users/PALICE",
        )
        expected_message = "Incident [My new incident (#33)](https://webdemo.pagerduty.com/incidents/PRORDTY) acknowledged by [Laura Haley](https://webdemo.pagerduty.com/users/P553OPV)."
        self.check_webhook(
            "acknowledge_v2",
            self.V2_TOPIC,
            expected_message,
            custom_payload=payload,
        )

    def test_resolved_without_agent_v3(self) -> None:
        payload = orjson.loads(self.get_body("resolved_v3"))
        payload["event"]["agent"] = None
        expected_message = "Incident [Test Incident (#6)](https://pig208.pagerduty.com/incidents/PCPZE64) resolved."
        self.check_webhook(
            "resolved_v3",
            "Incident Test Incident (#6)",
            expected_message,
            custom_payload=payload,
        )

    def test_incident_assigned_v2(self) -> None:
        expected_message = "Incident [My new incident (#33)](https://webdemo.pagerduty.com/incidents/PRORDTY) assigned to [Wiley Jacobson](https://webdemo.pagerduty.com/users/PFBSJ2Z)."
        self.check_webhook("assign_v2", self.V2_TOPIC, expected_message)

    def test_reassigned_v3(self) -> None:
        expected_message = "Incident [Test Incident (#3)](https://pig208.pagerduty.com/incidents/PIQUG8X) reassigned to [Test User](https://pig208.pagerduty.com/users/PI9DT01)."
        self.check_webhook("reassigned_v3", "Incident Test Incident (#3)", expected_message)

    def test_unsupported_webhook_event(self) -> None:
        for version in range(2, 4):
            payload = self.get_body(f"unsupported_v{version}")
            result = self.client_post(self.url, payload, content_type="application/json")
            self.assert_json_success(result)
            self.assert_in_response(
                "The 'incident.unsupported' event isn't currently supported by the PagerDuty webhook; ignoring",
                result,
            )
