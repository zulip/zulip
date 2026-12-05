# Construct a narrow

A **narrow** is a set of filters for Zulip messages, that can be based
on many different factors (like sender, channel, topic, search
keywords, etc.). Narrows are used in various places in the Zulip
API (most importantly, in the API for fetching messages).

It is simplest to explain the algorithm for encoding a search as a
narrow using a single example. Consider the following search query
(written as it would be entered in the Zulip web app's search box).
It filters for messages sent to channel `announce`, not sent by
`iago@zulip.com`, and containing the words `cool` and `sunglasses`:

```
channel:announce -sender:iago@zulip.com cool sunglasses
```

This query would be JSON-encoded for use in the Zulip API using JSON
as a list of simple objects, as follows:

```json
[
    {
        "operator": "channel",
        "operand": "announce"
    },
    {
        "operator": "sender",
        "operand": "iago@zulip.com",
        "negated": true
    },
    {
        "operator": "search",
        "operand": "cool sunglasses"
    }
]
```

The Zulip help center article on [searching for messages](/help/search-for-messages)
documents the majority of the search/narrow options supported by the
Zulip API.

Note that many narrows, including all that lack a `channel` or `channels`
operator, search the current user's personal message history. See
[searching shared history](/help/search-for-messages#search-shared-history)
for details.

Clients should note that the `is:unread` filter takes advantage of the
fact that there is a database index for unread messages, which can be an
important optimization when fetching messages in certain cases (e.g.,
when [adding the `read` flag to a user's personal
messages](/api/update-message-flags-for-narrow)).

Note: When the value of `realm_empty_topic_display_name` found in
the [POST /register](/api/register-queue) response is used as an operand
for the `"topic"` operator in the narrow, it is interpreted
as an empty string.

## Changes

* In Zulip 14.0 (feature level ZF-fe222c), support was added for the
  `all` (with aliases `everyone` and `channel`) and `topic` operands
  to the `mentions` filter operator, matching messages with a channel
  or topic [wildcard mention](/help/mention-a-user-or-group#mention-everyone-on-a-channel)
  that mentioned the current user.

* In Zulip 12.0 (feature level 489), support was added for a new
  filter, `channels:archived`, which returns messages the current user
  received in channels that have been [archived](/help/archive-a-channel).

* In Zulip 12.0 (feature level 446), support was added for a new filter
  operator, `mentions`, matching messages that contain a direct personal
  [mention](/help/mention-a-user-or-group) of the user specified by the
  operand.

* In Zulip 10.0 (feature level 366), support was added for a new
  `is:muted` operator combination, matching messages in topics and
  channels that the user has [muted](/help/mute-a-topic).

* Before Zulip 10.0 (feature level 334), empty string was not a valid
  topic name for channel messages.

* In Zulip 9.0 (feature level 271), support was added for a new filter
  operator, `with`, which uses a [message ID](#the-with-operator) for
  its operand, and is designed for creating permanent links to topics.

* In Zulip 9.0 (feature level 265), support was added for a new
  `is:followed` filter, matching messages in topics that the current
  user is [following](/help/follow-a-topic).

* In Zulip 9.0 (feature level 250), support was added for two filters
  related to stream messages: `channel` and `channels`. The `channel`
  operator is an alias for the `stream` operator. The `channels`
  operator is an alias for the `streams` operator. Both `channel` and
  `channels` return the same exact results as `stream` and `streams`
  respectively.

* In Zulip 9.0 (feature level 249), support was added for a new filter,
  `has:reaction`, which returns messages that have at least one [emoji
  reaction](/help/emoji-reactions).

* In Zulip 7.0 (feature level 177), support was added for three filters
  related to direct messages: `is:dm`, `dm` and `dm-including`. The
  `dm` operator replaced and deprecated the `pm-with` operator. The
  `is:dm` filter replaced and deprecated the `is:private` filter. The
  `dm-including` operator replaced and deprecated the `group-pm-with`
  operator.

    * The `dm-including` and `group-pm-with` operators return slightly
      different results. For example, `dm-including:1234` returns all
      direct messages (1-on-1 and group) that include the current user
      and the user with the unique user ID of `1234`. On the other hand,
      `group-pm-with:1234` returned only group direct messages that
      included the current user and the user with the unique user ID of
      `1234`.

    * Both `dm` and `is:dm` are aliases of `pm-with` and `is:private`
      respectively, and return the same exact results that the
      deprecated filters did.

## Narrows that use message IDs

The `id` and `with` operators use message IDs for their operands. The
message ID operand for these two operators may be encoded as either a
number or a string.

* `id:12345`: Search for only the message with ID `12345`.
* `with:12345`: Search for the conversation that contains the message
  with ID `12345`.

### The `id` operator

The `id` operator returns the message with the specified ID if it exists,
and if it can be accessed by the user.

**Changes**: Prior to Zulip 8.0 (feature level 194), the message ID
operand for the `id` operator needed to be encoded as a string.

### The `with` operator

The `with` operator is designed to be used for permanent links to
topics, which means they should continue to work when the topic is
[moved](/help/move-content-to-another-topic) or
[resolved](/help/resolve-a-topic). If the message with the specified
ID exists, and can be accessed by the user, then it will return
messages with the `channel`/`topic`/`dm` operators corresponding to
the current conversation containing that message, replacing any such
operators included in the original narrow query.

If no such message exists, or the message ID represents a message that
is inaccessible to the user, this operator will be ignored (rather
than throwing an error) if the remaining operators uniquely identify a
conversation (i.e., they contain `channel` and `topic` terms or `dm`
term). This behavior is intended to provide the best possible
experience for links to private channels with protected history.

## Narrows that use channel and user IDs

There are a few additional narrow/search options (new in Zulip 2.1,
unless otherwise noted) that use either channel IDs or user IDs that are
not documented in the help center because they are primarily useful to
API clients.

!!! tip ""

    A user ID can be found by [viewing a user's profile][view-profile]
    in the web or desktop apps. A channel ID can be found when [browsing
    channels][browse-channels] in the web or desktop apps.

* `channel:1234`: Search messages sent to the channel with ID `1234`.
* `sender:1234`: Search messages sent by user ID `1234`.
* `mentions:1234`: Search messages where user ID `1234` is
  [mentioned](/help/mention-a-user-or-group).
* `dm:1234`: Search the direct message conversation between
  the current user and user ID `1234`.
* `dm:1234,5678`: Search the direct message conversation between
  the current user, user ID `1234`, and user ID `5678`.
* `dm-including:1234`: Search all direct messages (1-on-1 and group)
  that include the current user and user ID `1234`.

### The `channel` operator

When using a channel ID, the operand for the `channel` operator must
be encoded as an integer ID.

### The `sender` operator

When using a user ID, the operand for the `sender` operator must be
encoded as an integer ID.

### The `mentions` operator

When using a user ID, the operand for the `mentions` operator must be
encoded as an integer ID.

**Changes**: New in Zulip 12.0 (feature level 446).

### The `dm` operator

When using user IDs, the operand for the `dm` operator must be encoded
as a list of integer IDs.

The current user's ID can be omitted from the list of user IDs, except
in the special case of the 1-on-1 direct message conversation of
the current user with themself. In that case, the current user's ID
should be the only user ID in the list.

For example, let's say the current user's ID is 9876.

To query messages sent by user 1234 to a direct message conversation
with the current user, user 1234, and user 5678, the correct
JSON-encoded query is:

```json
[
    {
        "operator": "dm",
        "operand": [1234, 5678]
    },
    {
        "operator": "sender",
        "operand": 1234
    }
]
```

To query the direct message conversation where the current user is the
only recipient (i.e., the 1-on-1 direct message conversation with
themself), the correct JSON-encoded query is:

```json
[
    {
        "operator": "dm",
        "operand": [9876]
    }
]
```

### The `dm-including` operator

When using a user ID, the operand for the `dm-including` operator must be encoded
as an integer ID.

If a [URL used or generated by the Zulip web app](/api/zulip-urls) has multiple
user IDs listed for a `dm-including` operator, then the narrow constructed for
that URL should have a separate `dm-including`/user ID pair for each user ID in
the URL.

For example, if the URL contains `/dm-including/1234,5678-group`, the narrow
should have a separate operator/operand pair for each user ID. The correct
JSON-encoded query for the URL fragment above is:

```json
[
    {
        "operator": "dm-including",
        "operand": 1234
    },
    {
        "operator": "dm-including",
        "operand": 5678
    }
]
```

## Narrow terms that don't filter messages

The help center documents the
[`near` operator](/help/search-for-messages#search-by-message-id)
for searching for messages by ID and the
[`date` operator](/help/search-for-messages#search-by-date)
for searching for messages by date. But neither operator has an effect
on filtering messages when sent to the server, and should be omitted
when constructing the set of filters for a narrow. These terms may
appear in a [URL used or generated by the Zulip web app](/api/zulip-urls).

### The `near` operator

The `near` operator is designed to be used for [permanent links to
messages](/help/link-to-a-message-or-conversation#get-a-link-to-a-specific-message),
which means they should continue to work when the message is moved (to
another [channel](/help/move-content-to-another-channel) and/or
[topic](/help/move-content-to-another-topic)), or when a topic is
[resolved](/help/resolve-a-topic). The value of its operand is a message
ID.

A permanent link to a message will have a URL with only three narrow terms:
a `channel` term, a `topic` term and a `near` term. When this is the
case, clients should use the `near` term's message ID to find where the
message is now, and check if the current user has access to that message.
The message may either be in the client's current locally fetched message
data, or can be fetched by passing the message ID in the `message_ids`
parameter to [GET /messages](/api/get-messages#parameter-message_ids).

Otherwise, when the `near` operator is used to search for messages, clients
should instead use the message ID for value of the `anchor` parameter in
endpoints that also accept a `narrow` parameter; see
[GET /messages][anchor-get-messages] and
[POST /messages/flags/narrow][anchor-post-flags].

### The `date` operator

When the `date` operator is used to search for messages, or is part of a
URL fragment, clients should instead use the special `date` value for the
[`anchor` parameter][anchor-get-messages], and use the value of the
operand to set the [`anchor_date` parameter][anchor-date-param] when
fetching messages. Unlike the `near` operator, the `date` operator is only
supported by the [`GET /messages`](/api/get-messages) endpoint.

The value of the `date` operator's operand should be an ISO 8601 date-only
string (e.g., `"2025-12-01"`), which is a valid value for the [`anchor_date`
parameter][anchor-date-param]. But, when possible, clients should convert
that calendar date to the current user's local timezone's midnight, and set
the value of the `anchor_date` parameter as a full datetime string (e.g.,
`"2025-12-01T00:00:00+01:00"`).

[view-profile]: /help/view-someones-profile
[browse-channels]: /help/introduction-to-channels#browse-and-subscribe-to-channels
[anchor-get-messages]: /api/get-messages#parameter-anchor
[anchor-post-flags]: /api/update-message-flags-for-narrow#parameter-anchor
[anchor-date-param]: /api/get-messages#parameter-anchor_date
