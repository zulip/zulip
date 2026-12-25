from django.http import HttpRequest, HttpResponse

from zerver.decorator import webhook_view
from zerver.lib.exceptions import UnsupportedWebhookEventTypeError
from zerver.lib.response import json_success
from zerver.lib.typed_endpoint import JsonBodyPayload, typed_endpoint
from zerver.lib.validator import (
    WildValue,
    check_float,
    check_int,
    check_none_or,
    check_string,
    check_union,
)
from zerver.lib.webhooks.common import OptionalUserSpecifiedTopicStr, check_send_webhook_message
from zerver.models import UserProfile

# Azure Monitor sends alerts using the common alert schema; see:
# https://learn.microsoft.com/en-us/azure/azure-monitor/alerts/alerts-common-schema
#
# Event types are "<signalType>:<monitorCondition>", so that users can
# filter out resolved alerts.
#
# TODO: Add support for the "Log" and "Activity Log" signal types.
ALL_EVENT_TYPES = ["Metric:Fired", "Metric:Resolved"]

ALERT_HEADER = {
    "Fired": ":alert: **FIRING** (severity {severity}) for {resources}",
    "Resolved": ":squared_ok: **RESOLVED** (severity {severity}) for {resources}",
}

# Static thresholds use Operator, and dynamic thresholds use
# DynamicThresholdOperator; see:
# https://learn.microsoft.com/en-us/rest/api/monitor/metric-alerts/create-or-update#operator
# https://learn.microsoft.com/en-us/rest/api/monitor/metric-alerts/create-or-update#dynamicthresholdoperator
THRESHOLD_CONDITION = {
    "Equals": "equal to {threshold}",
    "GreaterThan": "above {threshold}",
    "GreaterThanOrEqual": "{threshold} or above",
    "LessThan": "below {threshold}",
    "LessThanOrEqual": "{threshold} or below",
    "GreaterOrLessThan": "above or below {threshold}",
}

# For a rule with several conditions, a resolved alert only means that
# one of them stopped holding, so we state each condition's threshold
# rather than claim how each value compares to it.
METRIC_CRITERION = (
    "**{metric_name}** ({aggregation}) is **{metric_value}** (threshold: {threshold_condition})."
)
# Azure calculates dynamic thresholds, so we also show the settings
# that control them.
DYNAMIC_METRIC_CRITERION = (
    "**{metric_name}** ({aggregation}) is **{metric_value}** "
    "(dynamic threshold: {threshold_condition}, {sensitivity} sensitivity, "
    "{min_failing_periods} of the last {evaluation_periods} periods failing)."
)
AVAILABILITY_CRITERION = (
    "Availability test **{web_test_name}** failed in **{failed_locations}** "
    "{location_noun} (threshold: {threshold_condition})."
)


def format_number(value: float) -> str:
    # Azure sends counts like the number of failed locations as 5.0.
    if float(value).is_integer():
        return str(int(value))
    return str(value)


def get_threshold_condition(criterion: WildValue) -> str:
    operator = criterion["operator"].tame(check_string)
    return THRESHOLD_CONDITION[operator].format(threshold=criterion["threshold"].tame(check_string))


def format_criterion(criterion: WildValue, condition_type: str) -> str:
    metric_value = format_number(
        criterion["metricValue"].tame(check_union([check_int, check_float]))
    )
    threshold_condition = get_threshold_condition(criterion)

    # Condition types are listed at:
    # https://learn.microsoft.com/en-us/azure/azure-monitor/alerts/alerts-payload-samples
    if condition_type == "WebtestLocationAvailabilityCriteria":
        return AVAILABILITY_CRITERION.format(
            web_test_name=criterion["webTestName"].tame(check_string),
            failed_locations=metric_value,
            location_noun="location" if metric_value == "1" else "locations",
            threshold_condition=threshold_condition,
        )

    metric_name = criterion["metricName"].tame(check_string)
    aggregation = criterion["timeAggregation"].tame(check_string)
    if condition_type != "DynamicThresholdCriteria":
        return METRIC_CRITERION.format(
            metric_name=metric_name,
            aggregation=aggregation,
            metric_value=metric_value,
            threshold_condition=threshold_condition,
        )

    failing_periods = criterion["failingPeriods"]
    return DYNAMIC_METRIC_CRITERION.format(
        metric_name=metric_name,
        aggregation=aggregation,
        metric_value=metric_value,
        threshold_condition=threshold_condition,
        sensitivity=criterion["alertSensitivity"].tame(check_string).lower(),
        min_failing_periods=format_number(
            failing_periods["minFailingPeriodsToAlert"].tame(check_union([check_int, check_float]))
        ),
        evaluation_periods=format_number(
            failing_periods["numberOfEvaluationPeriods"].tame(check_union([check_int, check_float]))
        ),
    )


def get_metric_alert_body(
    essentials: WildValue, alert_context: WildValue, include_alert_rule: bool
) -> str:
    # A rule monitoring several resources fires a separate alert for
    # each of them, so naming the resource tells those alerts apart; see:
    # https://learn.microsoft.com/en-us/azure/azure-monitor/alerts/alerts-overview
    resources = ", ".join(
        f"**{item.tame(check_string)}**" for item in essentials["configurationItems"]
    )
    header = ALERT_HEADER[essentials["monitorCondition"].tame(check_string)].format(
        severity=essentials["severity"].tame(check_string),
        resources=resources,
    )

    condition_type = alert_context["conditionType"].tame(check_string)
    criteria = [
        format_criterion(criterion, condition_type)
        for criterion in alert_context["condition"]["allOf"]
    ]

    # The alert rule's name is the topic, unless the user chose a topic.
    details = []
    if include_alert_rule:
        details.append(f"- **Alert rule**: {essentials['alertRule'].tame(check_string)}")
    # The description is whatever the user entered for the alert rule.
    description = essentials.get("description").tame(check_none_or(check_string))
    if description:
        details.append(f"- **Description**: {description}")

    return "\n\n".join([header, *criteria, *(["\n".join(details)] if details else [])])


@webhook_view("AzureMonitor", all_event_types=ALL_EVENT_TYPES)
@typed_endpoint
def api_azuremonitor_webhook(
    request: HttpRequest,
    user_profile: UserProfile,
    *,
    payload: JsonBodyPayload[WildValue],
    user_specified_topic: OptionalUserSpecifiedTopicStr = None,
) -> HttpResponse:
    essentials = payload["data"]["essentials"]
    # Budget alerts from Cost Management have a null signalType; see:
    # https://learn.microsoft.com/en-us/azure/azure-monitor/alerts/alerts-payload-samples
    signal_type = essentials["signalType"].tame(check_none_or(check_string))
    if signal_type != "Metric":
        raise UnsupportedWebhookEventTypeError(
            signal_type or essentials["monitoringService"].tame(check_string)
        )

    monitor_condition = essentials["monitorCondition"].tame(check_string)
    body = get_metric_alert_body(
        essentials,
        payload["data"]["alertContext"],
        include_alert_rule=user_specified_topic is not None,
    )
    check_send_webhook_message(
        request,
        user_profile,
        essentials["alertRule"].tame(check_string),
        body,
        f"{signal_type}:{monitor_condition}",
    )
    return json_success(request)
