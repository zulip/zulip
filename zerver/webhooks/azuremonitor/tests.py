from typing import Any

import orjson

from zerver.lib.test_classes import WebhookTestCase


class AzureMonitorHookTests(WebhookTestCase):
    def get_fixture_dict(self, fixture_name: str) -> dict[str, Any]:
        return orjson.loads(self.get_body(fixture_name))

    def test_metric_fired_static(self) -> None:
        expected_topic_name = "test-metricAlertRule"
        expected_message = (
            ":alert: **FIRING** (severity Sev4) for **test-storageAccount**\n\n"
            "**Transactions** (Total) is **100** (threshold: above 0).\n\n"
            "- **Description**: Alertruledescription"
        )
        self.check_webhook("metric_fired_static", expected_topic_name, expected_message)

    def test_metric_resolved_static(self) -> None:
        expected_topic_name = "WCUS-R2-Gen2"
        expected_message = (
            ":squared_ok: **RESOLVED** (severity Sev3) for **wcus-r2-gen2**\n\n"
            "**Percentage CPU** (Average) is **7.727** (threshold: above 25)."
        )
        self.check_webhook("metric_resolved_static", expected_topic_name, expected_message)

    def test_metric_fired_dynamic(self) -> None:
        expected_topic_name = "test-dynamicMetricAlertRule"
        expected_message = (
            ":alert: **FIRING** (severity Sev4) for **test-storageAccount**\n\n"
            "**Transactions** (Average) is **78.09** (dynamic threshold: above 0.3, "
            "low sensitivity, 3 of the last 3 periods failing).\n\n"
            "- **Description**: Alertruledescription"
        )
        self.check_webhook("metric_fired_dynamic", expected_topic_name, expected_message)

    def test_metric_fired_availability(self) -> None:
        expected_topic_name = "test-availabilityTest-test-applicationInsights"
        expected_message = (
            ":alert: **FIRING** (severity Sev4) for **test-applicationInsights**\n\n"
            "Availability test **test-availabilityTest-test-applicationInsights** "
            "failed in **5** locations (threshold: above 2).\n\n"
            "- **Description**: Alertruledescription"
        )
        self.check_webhook("metric_fired_availability", expected_topic_name, expected_message)

    def test_metric_fired_availability_single_location(self) -> None:
        payload = self.get_fixture_dict("metric_fired_availability")
        payload["data"]["alertContext"]["condition"]["allOf"][0]["metricValue"] = 1.0
        payload["data"]["alertContext"]["condition"]["allOf"][0]["threshold"] = "0"
        expected_message = (
            ":alert: **FIRING** (severity Sev4) for **test-applicationInsights**\n\n"
            "Availability test **test-availabilityTest-test-applicationInsights** "
            "failed in **1** location (threshold: above 0).\n\n"
            "- **Description**: Alertruledescription"
        )
        self.check_webhook(
            "metric_fired_availability",
            "test-availabilityTest-test-applicationInsights",
            expected_message,
            custom_payload=orjson.dumps(payload).decode(),
        )

    def test_metric_resolved_with_multiple_criteria(self) -> None:
        # A rule with several conditions lists each of them, with each
        # condition's own operator, and a rule monitoring a resource
        # with several configuration items lists all of them.
        payload = self.get_fixture_dict("metric_resolved_static")
        payload["data"]["essentials"]["configurationItems"].append("wcus-r2-gen2-disk")
        payload["data"]["alertContext"]["condition"]["allOf"].append(
            {
                "metricName": "Available Memory Bytes",
                "metricNamespace": "Microsoft.Compute/virtualMachines",
                "operator": "LessThanOrEqual",
                "threshold": "1000000000",
                "timeAggregation": "Minimum",
                "dimensions": [],
                "metricValue": 2147483648.0,
            }
        )
        expected_message = (
            ":squared_ok: **RESOLVED** (severity Sev3) for "
            "**wcus-r2-gen2**, **wcus-r2-gen2-disk**\n\n"
            "**Percentage CPU** (Average) is **7.727** (threshold: above 25).\n\n"
            "**Available Memory Bytes** (Minimum) is **2147483648** "
            "(threshold: 1000000000 or below)."
        )
        self.check_webhook(
            "metric_resolved_static",
            "WCUS-R2-Gen2",
            expected_message,
            custom_payload=orjson.dumps(payload).decode(),
        )

    def test_metric_fired_dynamic_both_directions(self) -> None:
        payload = self.get_fixture_dict("metric_fired_dynamic")
        criterion = payload["data"]["alertContext"]["condition"]["allOf"][0]
        criterion["operator"] = "GreaterOrLessThan"
        criterion["alertSensitivity"] = "High"
        criterion["failingPeriods"] = {
            "numberOfEvaluationPeriods": 4,
            "minFailingPeriodsToAlert": 2,
        }
        expected_message = (
            ":alert: **FIRING** (severity Sev4) for **test-storageAccount**\n\n"
            "**Transactions** (Average) is **78.09** "
            "(dynamic threshold: above or below 0.3, high sensitivity, "
            "2 of the last 4 periods failing).\n\n"
            "- **Description**: Alertruledescription"
        )
        self.check_webhook(
            "metric_fired_dynamic",
            "test-dynamicMetricAlertRule",
            expected_message,
            custom_payload=orjson.dumps(payload).decode(),
        )

    def test_metric_fired_static_with_custom_topic(self) -> None:
        # With a custom topic, the alert rule's name would otherwise be lost.
        self.url = self.build_webhook_url(topic="Azure alerts")
        expected_message = (
            ":alert: **FIRING** (severity Sev4) for **test-storageAccount**\n\n"
            "**Transactions** (Total) is **100** (threshold: above 0).\n\n"
            "- **Alert rule**: test-metricAlertRule\n"
            "- **Description**: Alertruledescription"
        )
        self.check_webhook("metric_fired_static", "Azure alerts", expected_message)

    def test_metric_resolved_excluded_by_event_filter(self) -> None:
        self.url = f'{self.build_webhook_url()}&exclude_events=["Metric:Resolved"]'
        self.check_webhook("metric_resolved_static", expect_noop=True)

    def test_metric_fired_not_excluded_by_resolved_filter(self) -> None:
        self.url = f'{self.build_webhook_url()}&exclude_events=["Metric:Resolved"]'
        self.check_webhook(
            "metric_fired_static",
            "test-metricAlertRule",
            ":alert: **FIRING** (severity Sev4) for **test-storageAccount**\n\n"
            "**Transactions** (Total) is **100** (threshold: above 0).\n\n"
            "- **Description**: Alertruledescription",
        )

    def test_budget_alert_is_unsupported(self) -> None:
        # Budget alerts have a null signalType.
        result = self.client_post(
            self.url, self.get_body("cost_budget_fired"), content_type="application/json"
        )
        self.assert_json_success(result)
        self.assert_in_response(
            "The 'CostAlerts' event isn't currently supported by the AzureMonitor webhook; ignoring",
            result,
        )

    def test_log_alert_is_unsupported(self) -> None:
        payload = self.get_fixture_dict("metric_fired_static")
        payload["data"]["essentials"]["signalType"] = "Log"
        result = self.client_post(
            self.url, orjson.dumps(payload).decode(), content_type="application/json"
        )
        self.assert_json_success(result)
        self.assert_in_response(
            "The 'Log' event isn't currently supported by the AzureMonitor webhook; ignoring",
            result,
        )
