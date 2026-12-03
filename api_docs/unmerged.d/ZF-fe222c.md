* [`GET /messages`](/api/get-messages), [`GET /messages/matches_narrow`](/api/check-messages-match-narrow),
  [`POST /messages/flags/narrow`](/api/update-message-flags-for-narrow),
  [`POST /register`](/api/register-queue): Added support for the `all`
  (with aliases `everyone` and `channel`) and `topic` operands to the
  `mentions` [search/narrow filter](/api/construct-narrow), for finding
  messages with channel and topic wildcard mentions that mentioned the
  current user.
