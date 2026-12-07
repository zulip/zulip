* [`PATCH /messages/{message_id}`](/api/update-message): Content edits
  now fail with the `EDIT_HISTORY_LIMIT_EXCEEDED` error code once a
  message's content has been edited too many times, or its edit history
  is too large. Added `disable_edit_history` parameter, which the bot
  that sent a message can use to permanently stop recording content
  edits to it, so that these limits don't apply.
* [`POST /messages`](/api/send-message): Added `disable_edit_history`
  parameter, which bots can use to send a message whose content edits
  aren't recorded in its edit history.
* [`GET /events`](/api/get-events), [`GET /messages`](/api/get-messages),
  [`GET /messages/{message_id}`](/api/get-message),
  [outgoing webhook payloads](/api/outgoing-webhook-payload#zulip-format):
  Added `edit_history_disabled` field to message objects, present and
  `true` if a bot disabled edit history for the message. For these
  messages, `edit_history` only includes moves, and clients shouldn't
  add content edits from `update_message` events to it.
* [`GET /messages/{message_id}/history`](/api/get-message-history):
  For messages whose `edit_history_disabled` field is `true`, only the
  original message and its moves are returned, without content.
* [`GET /events`](/api/get-events): Added `edit_history_disabled` field
  to `update_message` events, for edits that disable edit history for
  the message. Clients should then update their copy of its
  `edit_history` to include only moves.
