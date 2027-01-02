# Documented in https://zulip.readthedocs.io/en/latest/subsystems/queuing.html
import logging
from typing import Any

from typing_extensions import override

from zerver.lib.bot_lib import (
    do_flag_message_triggered_bots_messages_as_processed,
    get_bot_trigger_event,
    get_received_trigger_events,
)
from zerver.lib.outgoing_webhook import do_rest_call, get_outgoing_webhook_service_handler
from zerver.models.bots import get_bot_services
from zerver.models.users import get_user_profile_by_id
from zerver.worker.base import QueueProcessingWorker, assign_queue

logger = logging.getLogger(__name__)


@assign_queue("outgoing_webhooks")
class OutgoingWebhookWorker(QueueProcessingWorker):
    @override
    def consume(self, event: dict[str, Any]) -> None:
        message = event["message"]
        event["command"] = message["content"]
        bot_profile = get_user_profile_by_id(event["user_profile_id"])
        is_processed = False
        services = get_bot_services(event["user_profile_id"])
        received_trigger_events = get_received_trigger_events(event)

        for service in services:
            trigger = get_bot_trigger_event(received_trigger_events, service.triggers)
            if trigger is None:
                continue
            event["trigger"] = trigger
            event["service_name"] = str(service.name)
            service_handler = get_outgoing_webhook_service_handler(service)
            do_rest_call(service.base_url, event, service_handler)
            is_processed = True

        # This bot currently only has message-related trigger events, so we
        # only have to check whether is_processed is True. If we later add a
        # bot trigger that isn't message-related, this should be updated
        # appropriately.
        if is_processed:
            do_flag_message_triggered_bots_messages_as_processed(bot_profile, [message["id"]])
