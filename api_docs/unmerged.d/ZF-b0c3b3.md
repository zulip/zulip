* [`POST /users/me/subscriptions`](/api/subscribe),
  [`DELETE /users/me/subscriptions`](/api/unsubscribe): Added support for
  specifying existing channels by integer channel ID (`stream_id` in
  `POST /users/me/subscriptions`, or integer elements in the `subscriptions`
  array in `DELETE /users/me/subscriptions`).
