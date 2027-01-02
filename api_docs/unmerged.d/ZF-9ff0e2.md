* `PATCH /bots/{bot_user_id}`, `POST /bots`:
  Added `triggers` parameter for specifying and
  changing a message-triggered bot's [triggers](/help/bots-overview#outgoing-webhook-bot-triggers).
  When creating a bot, it defaults to `["channel_direct_mentions", "direct_messages"]`,
  matching how message-triggered bots were triggered before this feature level.

* [`GET /events`](/api/get-events): Added a `triggers` array
  field to the `service` object for message-triggered bots. It specifies
  a bot's [triggers](/help/bots-overview#outgoing-webhook-bot-triggers).
