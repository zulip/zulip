# Version history

This page contains the release history for the Zulip server. See also
the [Zulip release lifecycle](../overview/release-lifecycle.md).

## Zulip Server 14.x series (development)

### Zulip Server 14.0-dev

_Unreleased_

### Upgrade notes for 14.0

- A message's content can now be edited at most 300 times (50 times
  for messages sent by bots), and only while its edit history is
  smaller than 10 MiB. Messages already past these limits can no
  longer have their content edited. Bots that keep a message up to
  date by editing it should disable edit history for that message with
  the new `disable_edit_history` API parameter, so that these limits
  don't apply to it. You can change these limits with the
  `MAX_CONTENT_EDITS_PER_MESSAGE`, `MAX_CONTENT_EDITS_PER_MESSAGE_BY_BOTS`,
  and `MAX_EDIT_HISTORY_BYTES` settings in `/etc/zulip/settings.py`.
  Very large edit histories make editing slow, so we don't recommend
  raising these limits significantly.

## Zulip Server 13.x series

### Zulip Server 13.5

_Released 2026-12-11_

- CVE-2026-111182, CVE-2026-111186, CVE-2026-111189, CVE-2026-120505,
  CVE-2026-120506: The `orjson` JSON library used by the Zulip server
  has several security vulnerabilities, including heap buffer
  overflows, and no fixed `orjson` release is available. Replaced
  `orjson` with `meteorjson`, a fork of `orjson` by Trail of Bits that
  includes fixes for them.

### Zulip Server 13.4

_Released 2026-12-08_

- GHSA-m6r3-3498-4vwm: Anyone who knew the link to a file uploaded
  from the web or desktop app could permanently delete the file,
  without logging in. Such links are visible to anyone who can see a
  message containing the file, which for files posted in web-public
  channels includes anyone on the Internet. This vulnerability was
  discovered in an internal audit, and independently reported by
  Anton Klingspor.
- GHSA-rx59-fqm2-mv9x: A user could send a crafted link to an image,
  video, or audio file that viewers' browsers loaded directly from a
  server the user chose, bypassing the Camo proxy. That server could
  learn the IP address and browser of everyone who viewed the message.
  This vulnerability was discovered in an internal audit, and
  independently reported by Aditya Sunny (aditay kumar).
- GHSA-63wh-292r-p77f: Opening a linked external image in the image
  viewer loaded it directly from the external server, bypassing the
  Camo proxy. This revealed the viewer's IP address and browser to
  that server.
- GHSA-fm99-v63h-q6wv: Files could stay downloadable by users who
  can't access any message linking to them, if they knew the file's
  URL. This happened when a message linking a file was edited to
  remove the link, or deleted while the file was still linked from
  other messages. If that message was in a public channel, members who
  aren't guests could still download the file; if it was in a
  web-public channel, anyone could. In organizations imported from
  Slack, Mattermost, Rocket.Chat, or Microsoft Teams, members who
  aren't guests could download any imported file. This vulnerability
  was reported by Mitchell Benjamin of Revamp Studio, @JebeenLee,
  @R3tro16, and @varnit7002-tech.
- GHSA-gfjf-c5f3-846x: OpenID Connect logins accepted email addresses
  that the identity provider reported as unverified, if the provider
  sent the `email_verified` claim as a string rather than the boolean
  required by the OpenID Connect specification, as non-compliant
  providers such as Amazon Cognito do. With such a provider, a user
  who could set their email address at the provider to one they don't
  control could log in to the Zulip account with that address. This
  vulnerability was reported by smily (@Ra-inskyy).

### Zulip Server 13.3

_Released 2026-11-19_

- GHSA-f7qf-999g-f6h9: On servers that store uploaded files on local
  disk (the default), any user, including guests, could make the server
  read, append data to, or delete arbitrary files accessible to the
  `zulip` user. This could be used to obtain the server's secrets and
  to run arbitrary code on the server. Servers that store uploaded files
  in S3 were not affected. This vulnerability was reported by Thibault
  Herard (@ThibHrrd) of OWN.
- GHSA-6c7c-7xjc-qm48: Any user, including guests, could obtain a copy
  of a file uploaded by another user, including one in another
  organization on the same server, if they knew the file's URL. They
  did not need access to the message the file was shared in. This
  affected files uploaded through the resumable upload API, which the
  web and desktop apps use for all uploads.
- GHSA-2fx7-3vcm-hg62: On servers that allow importing from Slack while
  creating an organization, anyone could obtain the confirmation link of
  a person creating an organization that way, and take over that
  organization, including its imported data. Users with an account on
  the server could also delete another person's uploaded Slack export,
  or obtain a copy of it (on local disk, even while it was still
  uploading). Importing from Slack while creating an organization is
  disabled by default on self-hosted servers.
- OpenID Connect logins now always use PKCE. If your identity provider
  rejects PKCE for Zulip's client, enable PKCE for that client, or set
  `SOCIAL_AUTH_OIDC_USE_PKCE = False` in `/etc/zulip/settings.py` to
  turn it off for all OpenID Connect providers. Turning it off is not
  recommended, because PKCE protects against an authorization code
  injection attack caused by a `python-social-auth` bug
  ([GHSA-h2r5-x5m7-3935](https://github.com/advisories/GHSA-h2r5-x5m7-3935)).
- Updated translations. New Croatian (hr) translation.

### Zulip Server 13.2

_Released 2026-11-13_

- Fixed new installs failing because PostgreSQL could not start. This was caused
  by a [bug in postgresql-common 294](https://bugs.debian.org/1153884), which
  leaves `/var/log/postgresql` owned by root. Upgrades were not affected.

### Zulip Server 13.1

_Released 2026-11-12_

- Fixed an error that stopped Zulip update announcements from being
  sent after upgrading to 13.0.

### Zulip Server 13.0

_Released 2026-11-12_

#### Highlights

- You can now see how a topic is connected to other conversations. The new View
  links option in the topic actions menu lists the topics it links to, and the
  topics that link to it.
- You can now hide link previews one message at a time. Use Hide link previews in
  the message actions menu, or press Shift+L.
- After reaching the end of a conversation, you can now click a button to go to
  the next unread topic or direct message conversation, without returning to the
  left sidebar or Inbox.
- Added a `date:` search operator for viewing messages around a given date.
- It's now easier to search a channel's topics, using a new Search topics button
  next to the channel you're viewing. You can also now search recent topics across
  all your channels from the left sidebar filter, by starting your search with
  `topic:` or choosing **Search all topics for '…'** just below the filter.
- Organization administrators can now configure a channel so that mobile
  notifications are enabled by default for new subscribers.
- Visual improvements across the app, including redesigned buttons in modals,
  underlined links in messages, updated icons, and a slimmer loading indicator at
  the top of the message feed.

#### Full feature changelog

- The compose box now saves drafts automatically while you type.
- The `<time:…>` global time syntax now only accepts ISO 8601
  timestamps; UNIX timestamps and human-readable dates (e.g.,
  `<time:August 06 2024, 5:00 PM BST>`) are no longer converted.
- Added `Ctrl+]` and `Ctrl+[` (`Cmd` on Mac) keyboard shortcuts for
  indenting and unindenting list items when composing or editing a
  message. Continuing a list now preserves its indentation.
- The keyboard shortcuts, message formatting, and search filters help
  overlays can now be printed using `Ctrl+P` (`Cmd+P` on Mac).
- Empty search results now offer a **Search all public channels**
  button when message history may be incomplete.
- The Combined feed now offers to view all messages in public channels
  once you reach its oldest messages.
- Reporting a message now sends the reporter a confirmation message.
- Notification Bot now sends a direct message to users who are
  unsubscribed from a channel by someone else. The
  `MAX_BULK_NEW_SUBSCRIPTION_MESSAGES` setting has been renamed to
  `MAX_BULK_SUBSCRIPTION_MESSAGES`, and now also limits these
  messages.
- The OpenID Connect integration can now synchronize users' names,
  roles, custom profile fields, and group memberships when they log in.
  It can also optionally update users' email addresses when they change
  at the identity provider.
- Redesigned the buttons in modals across the app, and the compose
  box's **Send** button to match. Irreversible deletions (e.g., deleting
  a topic) now use a red button labeled with the action.
- Redesigned the loading indicator at the top of the message feed. The
  Zulip logo that used to sit above the first message took up space
  when nothing was loading. It has been replaced by a thin loading line.
- Text links in messages are now underlined, and their colors have
  been updated.
- Replaced many remaining FontAwesome icons with Zulip's own icons,
  including in settings, poll and todo widgets, and message controls.
- Renamed the "Subscription permissions" section of channel settings
  and the channel creation form to "Subscription management".
- Message previews in the compose box and message edit box now include
  link previews, which appear as they load.
- The **Quote message** and **Forward message** options in the message
  actions menu now act on the selected text or messages, when that
  message is part of the selection.
- Copying a selection spanning several messages now copies only what
  you selected, and formats it more clearly.
- Copied global times now paste into the compose box as global times.
- Hovering over an emoji in a message or a user's status now shows an
  enlarged preview of the emoji, with its name.
- Improved search suggestions for multi-word channel and topic names.
- Improved how users and channels are ranked in typeahead suggestions,
  including sorting users by the recency of your direct messages with
  them.
- The web app now renders linkifiers using RE2JS, a JavaScript port of
  the RE2 engine that the server uses, so linkifiers in newly sent
  messages match the server's rendering more closely.
- Fixed organization logos wider than 10:1 being distorted, and the
  logo upload crop box now opens in the shape in which the logo is
  displayed.
- Marking messages as read or unread, and adding or removing emoji
  reactions, now retry automatically after temporary server or network
  failures.
- Further improved the reliability of loading the web app on poor
  network connections.
- Improved accessibility and keyboard navigation, including labels for
  icon-only buttons, keeping keyboard focus inside overlays, focus
  styling in Inbox and Recent conversations, and arrow-key navigation
  in the **Set status** dialog.
- Alert words are now highlighted in topic links. Search highlights
  and alert words also have better contrast in the dark theme.
- Added Google Meet as a video call provider option; see the
  [setup instructions](../production/video-calls.md#google-meet).
- Added a new webhook integration for Gong.
- The Heroku integration now uses Heroku's app webhooks, with support
  for build and release events; Heroku's legacy deploy hooks are no
  longer supported.
- Improved several webhook integrations, including GitHub (clearer
  review request removal messages), Linear (ignoring comments on
  documents), Jira (simpler issue creation messages), and Redmine
  (crediting the editor of an issue). Fixed
  Buildbot and TeamCity integrations failing on unrecognized events or
  build results.
- Fixed the Azure DevOps, Linear, OpenProject, Redmine, and RhodeCode
  integrations ignoring the `only_events` and `exclude_events` event
  filters.
- Improved the Slack data import tool: each thread's first message now
  stays in the channel's main topic, with a link to the thread's own
  topic, and thread topic names are cleaner.
- Fixed several bugs in the beta Microsoft Teams data import tool,
  including mangled bulleted lists, broken image syntax, and
  attachments being lost when importing with multiple processes.
- Fixed several data import bugs, including Slack and Microsoft Teams
  imports failing when the channel they would use for announcements
  was archived, Rocket.Chat archived channels being imported as active
  channels, and messages being marked as having attachments that were
  not imported.
- Importing an organization is now faster on servers that store
  uploaded files in S3, since files are uploaded in parallel.
- Data export file names now include the organization's subdomain and
  the export time. Exporting large organizations is faster, and the new
  `--remove-files-while-archiving` option for `manage.py export`
  reduces the disk space it needs.
- Fixed **Mark as read** at the top of a view leaving some older unread
  messages in that view unread.
- Fixed searches with the `sender:`, `mentions:`, `dm:`, and
  `dm-including:` operators being rejected when given a single-word or
  quoted user name.
- Fixed topic follow and mute settings being reset when a topic is
  renamed with only a change in capitalization.
- When some of a topic's messages are moved to a new topic, follow and
  mute settings now carry over for users who took part in those
  messages.
- Fixed digest emails featuring topics that the recipient had muted.
- Fixed images embedded with `![alt](url)` syntax appearing broken in
  message notification emails; they are now shown as links.
- Fixed channel email addresses continuing to post messages after the
  user or bot set as their sender was deactivated.
- Improved how HTML emails sent to a channel's email address are
  converted into messages. Paragraphs are no longer broken into short
  lines, and images become links labeled with their alt text.
- Fixed email replies to group direct message notifications being lost
  if a participant had been deactivated.
- Fixed a scheduled message that was edited while being sent possibly
  being sent twice.
- Fixed the web app getting stuck on its loading screen for guests who
  can't see most of a large organization's users.
- Fixed several live-update issues, including renamed users in direct
  message recipient bars, the navbar, and Recent conversations, unread
  counts in Recent conversations, collapsing or expanding a message in
  another tab or device, deactivated users staying in the user list,
  and direct message conversations staying in the left sidebar after
  their last message was deleted.
- Fixed incorrect "You subscribed" and "You unsubscribed" dividers in
  channels containing messages moved from another channel.
- Fixed several bugs with loading channel subscriber data in large
  organizations, including new channels and groups missing some
  members if the form was submitted while subscribers were still
  loading, and loading indicators that never went away.
- Fixed links with parentheses or spaces in their URLs briefly
  rendering incorrectly in message previews and newly sent messages.
- Fixed several bugs with links to direct message conversations and to
  `sender:`, `mentions:`, and `dm-including:` views, and a malformed
  `#topics` link that could leave the web app stuck on its loading
  screen.
- Fixed explicit Markdown links with the `file://` scheme being
  rendered even when `ENABLE_FILE_LINKS` is disabled.
- Added an `nginx_server_name` option to the `[application_server]`
  section of `/etc/zulip/zulip.conf`, for setting the hostnames that
  Zulip's nginx configuration matches.
- The incoming email gateway's local delivery mode now accepts mail
  over IPv6 as well as IPv4 by default, and its listen address is now
  configurable.
- Added a `dedicated_soft_reactivation_queue` option to the
  `[application_server]` section of `/etc/zulip/zulip.conf`, for large
  servers to process soft reactivations of returning inactive users in
  their own queue.
- Added a `dedicated_deferred_work_high_latency_queue` option to the
  `[application_server]` section of `/etc/zulip/zulip.conf`, for large
  servers to process slow background jobs, such as data exports and
  Slack imports, in their own queue.
- API requests now get a JSON error response, rather than an HTML error
  page, when the Zulip server is temporarily unavailable.
- The installer now rejects a non-ASCII hostname before installing
  anything.
- Fixed background jobs that take longer than 30 minutes (e.g., large
  Slack imports) being run a second time.
- Improved the reliability of connections to memcached, RabbitMQ, and
  Apple's push notification service.
- Reduced the memory usage of the thumbnailing worker on larger
  servers, especially those with many CPU cores.
- Implemented several performance optimizations, including for
  fetching recent messages in large topics, fetching messages for
  users with many muted topics, and muting users.
- Updated all dependencies.

### Upgrade notes for 13.0

- Migrations that add or remove database indexes no longer use
  PostgreSQL's `CONCURRENTLY` option by default, so they lock the
  table while they run. This does not affect the standard upgrade
  process, which stops the server before running migrations. If you
  run migrations while your server is running, set
  `MIGRATIONS_ADD_REMOVE_INDEXES_CONCURRENTLY = True` in
  `/etc/zulip/settings.py` before upgrading.
- This release rebuilds four indexes on the zerver_message table (migrations
  `0808_message_topic_indexes_nulls_first` and
  `0809_remove_message_nulls_last_topic_indexes`). On installations with many
  messages, expect these migrations to take a while, and make sure the database
  server has enough free disk space for a second copy of these indexes, since the
  old ones are only dropped after the new ones are built.
- The Heroku integration now only accepts Heroku app webhooks. If you had
  configured a Heroku deploy hook for Zulip, you will need to set up the
  integration again following the updated instructions.

## Zulip Server 12.x series

### Zulip Server 12.7

_Released 2026-12-11_

- CVE-2026-111182, CVE-2026-111186, CVE-2026-111189, CVE-2026-120505,
  CVE-2026-120506: The `orjson` JSON library used by the Zulip server
  has several security vulnerabilities, including heap buffer
  overflows, and no fixed `orjson` release is available. Replaced
  `orjson` with `meteorjson`, a fork of `orjson` by Trail of Bits that
  includes fixes for them.

### Zulip Server 12.6

_Released 2026-12-08_

- GHSA-m6r3-3498-4vwm: Anyone who knew the link to a file uploaded
  from the web or desktop app could permanently delete the file,
  without logging in. Such links are visible to anyone who can see a
  message containing the file, which for files posted in web-public
  channels includes anyone on the Internet. This vulnerability was
  discovered in an internal audit, and independently reported by
  Anton Klingspor.
- GHSA-rx59-fqm2-mv9x: A user could send a crafted link to an image,
  video, or audio file that viewers' browsers loaded directly from a
  server the user chose, bypassing the Camo proxy. That server could
  learn the IP address and browser of everyone who viewed the message.
  This vulnerability was discovered in an internal audit, and
  independently reported by Aditya Sunny (aditay kumar).
- GHSA-63wh-292r-p77f: Opening a linked external image in the image
  viewer loaded it directly from the external server, bypassing the
  Camo proxy. This revealed the viewer's IP address and browser to
  that server.
- GHSA-fm99-v63h-q6wv: Files could stay downloadable by users who
  can't access any message linking to them, if they knew the file's
  URL. This happened when a message linking a file was edited to
  remove the link, or deleted while the file was still linked from
  other messages. If that message was in a public channel, members who
  aren't guests could still download the file; if it was in a
  web-public channel, anyone could. In organizations imported from
  Slack, Mattermost, Rocket.Chat, or Microsoft Teams, members who
  aren't guests could download any imported file. This vulnerability
  was reported by Mitchell Benjamin of Revamp Studio, @JebeenLee,
  @R3tro16, and @varnit7002-tech.
- GHSA-gfjf-c5f3-846x: OpenID Connect logins accepted email addresses
  that the identity provider reported as unverified, if the provider
  sent the `email_verified` claim as a string rather than the boolean
  required by the OpenID Connect specification, as non-compliant
  providers such as Amazon Cognito do. With such a provider, a user
  who could set their email address at the provider to one they don't
  control could log in to the Zulip account with that address. This
  vulnerability was reported by smily (@Ra-inskyy).

### Zulip Server 12.5

_Released 2026-11-19_

- GHSA-f7qf-999g-f6h9: On servers that store uploaded files on local
  disk (the default), any user, including guests, could make the server
  read, append data to, or delete arbitrary files accessible to the
  `zulip` user. This could be used to obtain the server's secrets and
  to run arbitrary code on the server. Servers that store uploaded files
  in S3 were not affected. This vulnerability was reported by Thibault
  Herard (@ThibHrrd) of OWN.
- GHSA-6c7c-7xjc-qm48: Any user, including guests, could obtain a copy
  of a file uploaded by another user, including one in another
  organization on the same server, if they knew the file's URL. They
  did not need access to the message the file was shared in. This
  affected files uploaded through the resumable upload API, which the
  web and desktop apps use for all uploads.
- GHSA-2fx7-3vcm-hg62: On servers that allow importing from Slack while
  creating an organization, anyone could obtain the confirmation link of
  a person creating an organization that way, and take over that
  organization, including its imported data. Users with an account on
  the server could also delete another person's uploaded Slack export,
  or obtain a copy of it (on local disk, even while it was still
  uploading). Importing from Slack while creating an organization is
  disabled by default on self-hosted servers.
- OpenID Connect logins now always use PKCE. If your identity provider
  rejects PKCE for Zulip's client, enable PKCE for that client, or set
  `SOCIAL_AUTH_OIDC_USE_PKCE = False` in `/etc/zulip/settings.py` to
  turn it off for all OpenID Connect providers. Turning it off is not
  recommended, because PKCE protects against an authorization code
  injection attack caused by a `python-social-auth` bug
  ([GHSA-h2r5-x5m7-3935](https://github.com/advisories/GHSA-h2r5-x5m7-3935)).

### Zulip Server 12.4

_Released 2026-11-06_

- GHSA-c9j8-628c-f7rm: A crafted link could pass Zulip's check that it
  pointed to Dropbox, while making the server fetch a page from another
  host to generate the link's preview. A page served from that host
  could then trigger memory corruption in the server process rendering
  the message, crashing it. It may be possible to exploit this memory
  corruption to run arbitrary code on the server. Any user who could
  send messages could exploit this in organizations with previews of
  linked images and videos enabled, which is the default. This
  vulnerability was reported by Alex Bouffard (mixbo@pebwalker.com).
- GHSA-fphq-r53h-f8qj: A bot's owner could make another user the bot's
  owner while keeping a working copy of its API key, and then use the
  bot to post in any channel the new owner can post in, and to list the
  new owner's private channels. The original owner was not able to read
  messages in the new owner's private channels. A deactivated user could
  gain similar access if an administrator reactivated one of their bots,
  since reactivation makes the administrator the bot's owner. Only
  organization administrators can now change a bot's owner, and
  reactivating such a bot generates a new API key, and removes the old
  API key. This vulnerability was discovered by Ada Logics using
  Google's security automation tooling, and later also independently
  reported by Yves Soete of Blacksight LLC (@yssoe).
- GHSA-xgvh-hg6v-gwjm: In organizations with only external
  authentication methods (e.g., SAML) enabled, anyone with a reusable
  invitation link could create an account without using any of those
  methods, as long as they controlled an email address the organization
  allows. By default, only administrators can create reusable
  invitation links.
- GHSA-v36w-q3m9-2xm2: A guest included in a channel's **Who can
  subscribe to this channel** or **Who can subscribe anyone to this
  channel** permission could download files uploaded to that channel
  without being subscribed to it, if they knew the file's URL. The guest
  could not read the channel's messages, and both permissions are set
  to nobody by default. This vulnerability was reported by Varnit Yadav
  (@varnit7002-tech).
- GHSA-m2g9-5v7r-xqcg: Organization exports with member consent treated
  deleted users as having consented, so they included every direct
  message conversation a deleted user had been part of, even messages
  from participants who had not consented. Creating such an export
  requires administrator permissions, and deleting a user (as opposed
  to deactivating them) requires the `manage.py delete_user` management
  command. This vulnerability was reported by Thai Son Dinh (@sondt99)
  of VinSOC Labs (R&D).
- GHSA-m9rx-7c4r-chrc: Organization exports with member consent
  included private channels that a consenting user had left or been
  removed from. In channels with shared history, this included messages
  and files that members who had not consented sent after the
  consenting user stopped being a member of the channel. Creating such
  an export requires administrator permissions. This vulnerability was
  reported by Md Ohidul Islam (@mdohidulserniabat).
- Updated Python dependencies, including `certifi`, which removes the
  affected eMudhra root certificate from its CA bundle following the
  eMudhra CA key compromise.
- Fixed a bug where messages with several Dropbox folder or file links
  would fail to send; previews for those links are now fetched after
  the message is sent.
- Fixed a bug where re-attaching a file after closing the compose box
  would get stuck at "Uploading…" until the page was reloaded.
- Fixed a bug where importing an organization would regenerate the
  Jdenticon default profile pictures of users in every other
  organization on the server, changing those pictures and slowing down
  the import.

### Zulip Server 12.3

_Released 2026-09-21_

- GHSA-42mq-rxcr-wj72: An organization member could send a group
  direct message that appeared to come from another user, with no
  indication to recipients that it was forged; this also allowed
  bypassing restrictions on who may send or initiate direct messages.
  Exploiting this required using the API with a forged client
  identifier, and was not possible through the Zulip apps. It was also
  limited to organizations that restrict sign-ups to a list of email
  domains, and, unless the organization's hostname is one of those
  domains, only users whose email address is visible to everyone could
  be forged as the sender. The forged message could only be placed in
  a conversation that already included the attacker, and gave no
  access to data they could not already see. This vulnerability was
  discovered by Ada Logics using Google's security automation tooling.
- GHSA-7w3h-65w5-m522: When messages were moved from a public
  channel to a private channel, users who had received those messages
  in the public channel, but were not subscribed to the private
  channel, continued to receive the content of later edits to them.
  Any topic such a user had muted or followed was also carried into
  the private channel, exposing its ID and the new topic name. The
  practical impact of this bug was limited by the fact that only a
  message's sender can edit its content, and only within the
  organization's time limit for doing so (10 minutes by default), so
  the content leak generally required the move and the edit to happen
  soon after the message was sent. This vulnerability was discovered
  in an internal audit and independently reported by @bruhdev1290.
- GHSA-wj5v-8mqg-gvqw: The typing notifications endpoint did not
  check whether the sender is allowed to access the recipients,
  allowing a guest to gain access to the user ID and Zulip API email
  address of every user in the organization. This issue only
  impacted organizations that limit user visibility for guests, as
  otherwise that information is normally accessible. This
  vulnerability was reported by @JebeenLee.
- GHSA-3x2r-gh27-7h4f: The CSP violation reporting endpoint logged
  several attacker-controlled fields verbatim. Since the endpoint is
  unauthenticated, anyone could forge log entries, inject terminal
  escape sequences into the server logs, or grow them without bound.
  This vulnerability was reported by bugwizard12 via our HackerOne
  program.
- Added a startup check that the `JITSI_SERVER_URL` setting is a
  valid URL; previously, an invalid value caused the web app to fail
  to load, with no indication of the cause.
- Fixed incorrect UTC offsets in the time zone picker in personal
  settings: the offsets did not account for daylight saving time,
  and were also wrong for time zones with negative fractional-hour
  offsets (e.g., `America/St_Johns`).
- Restored the integration for self-hosted Bitbucket, removed in
  Zulip 12.0 when Bitbucket Server was discontinued; its successor,
  Bitbucket Data Center, sends identical webhook payloads, and thus
  the original integration works with it unchanged.
- Fixed viewing a message's edit history in organizations
  configured to show move history only.
- Fixed the Mattermost import tool crashing when the export contains
  channels whose names differ only in capitalization.
- Updated Python dependencies.

### Zulip Server 12.2

_Released 2026-08-10_

- GHSA-5r8f-gq2h-fcgp: Guest users could receive new messages sent to
  public channels they were not subscribed to, by registering an
  event queue with appropriate parameters. Existing event queues also
  continued to deliver such messages after a guest lost access to the
  channel. This vulnerability was discovered in an internal audit,
  and independently reported by Anthony Green of GreenHat Security.
- GHSA-vwqp-7j32-xfg5: Insufficient access checks in message
  draft creation allowed a guest to gain access to the profile
  information of any other user in the organization. This issue only
  impacted organizations that limit which users guests can see. This
  vulnerability was reported by @JebeenLee.
- GHSA-3m37-hwq6-jrj8: In organizations with web-public channels
  enabled, logged-out visitors could read the custom profile field
  values of every user in the organization. This vulnerability was
  reported by Jaeyoon Kim (@jaeyoon-kim-dev) of System Security Lab,
  SKKU.
- GHSA-xw9h-9rcm-hx4m: The OpenID Connect authentication backend did
  not consult the `email_verified` claim, so a misconfigured identity
  provider sending an untrusted `email` claim with
  `email_verified=false` could log a user into an account belonging
  to someone else. This vulnerability was reported by @JebeenLee.
- GHSA-m257-w4r5-5rmf: The message rendering endpoint
  (`POST /json/messages/render`) did not enforce the message content
  length limit, allowing an authenticated user to consume excessive
  server resources. This vulnerability was reported by @Team-Atlanta.
- Fixed the Mattermost import tool silently discarding text that
  resembles an HTML tag (e.g., `</rant>` or `<username>`) from
  imported messages. Mattermost imports are also considerably faster
  as a result of this change.
- Fixed crashes in some database migrations that run when upgrading
  from Zulip 11.x.

### Zulip Server 12.1

_Released 2026-06-26_

- When the `require_e2ee_push_notifications` setting is enabled, legacy
  push notifications are now skipped entirely, rather than sent with
  redacted content.
- Fixed signing up via an external authentication method (e.g., SAML)
  in organizations that require an invitation to join: pending email
  invitations are now honored, not just multiuse invite links.
- Fixed a long-standing bug where new users present in the LDAP
  directory could not sign up via an external authentication method
  (e.g., SAML); registration silently redirected back to the login
  page.
- Fixed an error preventing the data exports panel in organization
  settings from loading, for organizations that had been imported
  from another Zulip server. This release includes a migration to fix
  problematic export records created by earlier versions.
- Fixed quoting or viewing the source of messages in public channels
  the user is not subscribed to.
- Fixed user typeaheads displaying “null” in place of a hidden email
  address.
- Fixed the member list in group settings being cut off, with no way
  to scroll through the full list of members.
- Fixed a server error when saving channel descriptions containing
  Dropbox links.
- Fixed GIF search returning an error for users with certain language
  settings.
- Improved email gateway handling of long subjects: the full subject
  is now included in the message body when it is truncated to fit in
  a topic.
- Improved Mattermost import tooling to handle attachment files
  missing from the export.
- The topic summarization feature now uses the OpenAI Python SDK,
  rather than litellm. Installations using `TOPIC_SUMMARIZATION_MODEL`
  must update their configuration: the setting now takes a plain model
  name, with OpenAI-compatible providers configured via the new
  `TOPIC_SUMMARIZATION_API_BASE` setting.
- Added an `OIDC_REQUIRE_LIMIT_TO_SUBDOMAINS` setting, like the
  existing `SAML_REQUIRE_LIMIT_TO_SUBDOMAINS` setting. If enabled,
  each configured OIDC identity provider is required to declare which
  subdomains it can be used for.
- Added checks that the file upload storage backend is correctly
  configured.
- Improved configuration checks and error messages for Helm and
  Docker deployments.
- Fixed `restore-backup` to preserve symlinked uploads and
  configuration directories.
- Fixed `restore-backup` failing on some systems, where the PostgreSQL
  user did not have permission to read the restore scripts.
- Raised the locked-memory limit for PostgreSQL, fixing PostgreSQL 18
  startup failures with io_uring on Linux kernels >= 6.14 (e.g.,
  Ubuntu 26.04).
- Fixed RabbitMQ setup in various scripts failing when a non-default
  `RABBITMQ_VHOST` was set.
- Added a timeout and debug logging for downloads of Puppet
  dependencies during installation and upgrade.
- Improved documentation for Docker-based deployments.
- Updated Python dependencies.

### Zulip Server 12.0

_Released 2026-04-27_

#### Highlights

- End-to-end encrypted mobile push notifications are now generally
  available and enabled if both server and client are modern.
- Uploaded images and audio files now use the `![alt text](url)` markdown
  syntax, which does not require a separate link element.
- Added a new organization setting for media preview size,
  controlling image and video thumbnail sizes in message content.
- Added support for using Jdenticons for default profile pictures.
  Jdenticons render better in both Zulip themes and have less
  privacy risk than Gravatar, and are the default for new
  organizations.
- Redesigned the Recent Conversations view with a new table layout,
  one-line conversation display, folder filter dropdown, improved
  column sizing and alignment, and better touchscreen support.
- Redesigned channel-specific settings, with a much cleaner view and a
  dedicated "Permissions" tab. The channel settings panel now supports
  filtering by folder.
- Emoji-only messages now render the emoji extra large.
- Linkifiers now support reverse linkification: pasting a URL
  matching a linkifier pattern auto-converts to its short text
  form.
- Added a jump-to-date picker in the message feed, accessible by
  clicking a date separator or the date in the conversation header bar.
- Added support for administrators to bulk-edit most settings for
  existing users via the "Default user settings" panel. Administrators
  can choose to only edit settings for users who haven't already
  changed that setting. (Security and privacy settings cannot be
  edited by administrators).
- Added Nextcloud Talk, Constructor Groups, and Webex as video call
  provider options.
- Added a "Report message" feature, with a configurable private channel
  for moderators to handle reports.
- Added demo organizations, which allow testing Zulip without
  sharing an email address.
- Improved search typeahead with topic suggestions from all subscribed
  channels and nicer styling for channel/topic pair suggestions.
- Added many new default external account types for custom profile
  fields, made the URL pattern optional, and made external accounts
  available for matching users in typeahead.
- Added a beta data import tool for Microsoft Teams.
- Migrated the help center to Starlight, the Astro-based static site
  generator, adding full-text search and a modernized design.
- The Zulip Docker container has been reworked, and the new version
  published as https://ghcr.io/zulip/zulip-server. This resolves nearly
  all outstanding issues in the issue tracker, and adds tests and
  substantially more documentation, for both Docker Compose and Helm
  deployments. See the [upgrade notes](#upgrade-notes-for-120) for details.

#### Full feature changelog

- Added a "frequently used" section to the web app emoji picker.
- Added a channel-specific setting for who can create topics.
- Added an organization setting to disable automated messages about
  channel events (e.g., channel description changes).
- Added a Roles tab in group settings, detailing the permissions
  assigned to users with specific roles.
- Added a `mentions:` search operator for finding messages that
  mention a specific user, distinct from `has:mention` which
  filters to messages mentioning yourself.
- Added an icon button in recipient headers to copy the topic link.
- Added an "unsupported browser" warning for ancient browser versions.
- Added an `is:followed` filter for topics in the left sidebar.
- Added image cropping support for realm logo, realm icon, and user
  avatar uploads.
- When deactivating a user, administrators now have convenient options
  to delete their messages or scrub their profile information.
- Added distinct "Deleted user" display for accounts that have been
  permanently deleted (unlike deactivated users, which preserves
  metadata and is reversible).
- Added Discord as an authentication option.
- Added SCIM support for syncing custom profile fields.
- The SAML integration now supports automatically handling changes
  in user email addresses, when provided with a unique ID for each
  user, matching the equivalent LDAP capability added in Zulip 11.0.
  SAML can now also sync the `full_name` user attribute on login.
- The LDAP integration's automatic handling of email-address changes,
  added in Zulip 11.0, now also applies during periodic
  `sync_ldap_user_data` runs, in addition to login.
- Added a `channels:archived` search filter.
- Added support for quoting or forwarding multiple selected messages
  at once, with the compose box pre-configured based on the selected
  messages' recipients.
- Message permalink views now mark messages as read as you scroll,
  once you have scrolled up past any older unread messages in the
  conversation (matching other conversation views).
- Added arrow-key navigation in the zoomed-in topic list and direct
  messages list.
- Added a "Channel display options" submenu to the left sidebar
  three-dot menu.
- Added typeahead matching for user groups when the query begins
  with `@`.
- Poll and todo widgets now show an edited marker when modified.
- Channel privacy icons now appear in channel mentions rendered in
  message content and quoted replies.
- Added an `/llms.txt` discovery endpoint, so that LLM-driven agents
  can find web-public channels on a Zulip server.
- Redesigned modals across the app.
- Redesigned the left sidebar's "all topics" view.
- Redesigned the GIF picker with nice keyboard UI, a resizable
  popover, and support for multiple GIF search backends, including
  Giphy, Tenor, and KLIPY.
- Redesigned how messages by muted users are displayed.
- Redesigned the bot management settings panel to match the rest of
  settings, with consolidated "All bots" / "Your bots" tabbed views.
- Redesigned the data export UI to better explain the consent model.
- Redesigned user pills to show "deactivated" status with real-time
  updates, and present purple group pills across the UI with proper
  bot and deactivated user icons.
- Redesigned the API documentation, legal policy, integrations
  catalog, integration documentation, and login/signup pages to
  match Zulip's modern visual style.
- Improved the left sidebar to visually separate the DM section from
  channels and keep the DM header pinned.
- Improved the left sidebar `n` key to better handle channels in
  collapsed or muted folder sections.
- Added an expand/collapse-all-sections toggle in the left sidebar
  filter menu.
- Left sidebar folder headers now have UI for editing the folder.
- Messages with pending reminders now indicate that state.
- Improved the scroll-to-bottom button with a blur-on-hover effect.
- Improved threading of message notification emails with
  `In-Reply-To` and `References` headers.
- Improved channel and topic filtering with smarter matching.
- The message edit box is now resizable with a drag handle.
- Improved Markdown table rendering with cell vertical alignment and
  better white-space wrapping.
- Improved settings responsiveness for narrow screens.
- Improved keyboard navigation in settings UI, the left and right
  sidebars, and the compose box.
- DM compose typeahead now omits deactivated users and users you
  do not have permission to direct message; the compose box is
  also disabled for invalid DM recipients.
- Improved typeahead diacritic matching for multi-word queries.
- Improved reliability of web app reloads on marginal networks by
  deferring state-data fetching with retry on failure.
- Improved the language settings picker to sort languages by display
  name and show each language name in its own script.
- Improved IPv6 support and error pages for the rate limiting system.
- Improved notification emails for admin-initiated profile changes
  (name changes, role changes, custom profile field updates).
- Improved handling of revoked invitations to preserve objects and
  record audit log entries.
- Improved how drafts with an incomplete recipient are displayed.
- Improved emoji picker load time by ~15x in organizations with a
  large number of custom emoji.
- Improved the compose preview to live-update as uploaded image
  thumbnails become available.
- Improved the subscribers list loading experience, with clearer
  spinners and better empty-list handling.
- Renamed "Joined" to "Created" in bot profiles.
- The Markdown process now linkifies RFC 2392 `mid:` URLs, as well
  as Asana Desktop, Obsidian, Zotero, and Hansoft deep-link URLs.
- Added a keyboard shortcut (`Shift+Y`) to open the set-status modal.
- Added a keyboard shortcut (`L`) to copy a link to the currently
  selected message.
- Added a compose box keyboard shortcut (`Ctrl+Shift+C`) for formatting
  text as code.
- Added a `+` button for adding DM recipients in the compose box.
- Added a "new topic" button in the left sidebar all topics view.
- Added support for opening media in the lightbox from scheduled
  messages and message edit history.
- YouTube video links with a timestamp now correctly open to that
  point in the video in the lightbox.
- Added inline preview support for `.mov` video files in message
  content.
- Emoji settings UI now warns when overriding a unicode emoji with a
  custom emoji.
- Added new webhook integrations for Redmine, dbt Cloud, and n8n.
  Rewrote the Intercom webhook integration with full support for
  ticket, conversation, contact, and company events. Documented
  Zulip's Atolio connector.
- Added GitLab webhook support for emoji reaction events, design
  comments, and an option to ignore events from private projects.
- Added GitHub webhook support for `repository_advisory` events and
  silent mentions for linked GitHub profiles.
- Added emoji indicators for many event types in the GitHub
  webhook integration, configurable via an `include_emoji` URL
  parameter.
- Added an "Atlassian account ID" custom profile field type, used
  by the Jira and Bitbucket Cloud webhooks (along with email
  matching for Jira) to render referenced users as silent mentions.
- Improved many webhook integrations, including Travis CI (expanded
  event coverage, cleaner topics and templates), PagerDuty (better
  v2 topics and content, removed unsupported v1 events), Jira
  (removed deprecated payloads, better markup in comment events),
  GitLab (silent mention support for GitLab usernames), and Harbor
  (cleaner push event templates).
- Removed several integrations where the service had shut down
  (Pivotal, Insping, Bitbucket Server, Jira plugin, Hubot, Dark Sky)
  or no longer supported the original API (Twitter). Marked Codeship
  integration as legacy.
- Updated documentation for dozens of integrations, including fixing
  names for products that had been renamed.
- Fixed several issues with pasting logic.
- Fixed several live-update issues with the Recent Conversations view
  as well as the left sidebar.
- Fixed topic suggestion display name for _general chat_.
- Fixed the user's cursor in the combined feed being lost on reload.
- Fixed messages deleted via a message retention policy being
  incorrectly not removed until the web app reloaded.
- Fixed several issues with the poll and todo widgets.
- Fixed the emoji name mapping for the `:smile:` emoji.
- Fixed various scroll-to-bottom button hiding issues in topic views
  and non-message views.
- Fixed several compose box UI bugs for the web and mobile web experience.
- Fixed the left sidebar not highlighting the DM header when viewing
  all DMs.
- Fixed various settings overlay issues on narrow screens.
- Fixed user profile modal closing when showing channel/group cards.
- Fixed several bugs involving the back button after moving messages.
- Fixed several minor issues in digest email rendering.
- Fixed several minor bugs with keyboard shortcuts, typeahead, and
  focus management.
- Fixed several minor issues with text selection in the main views.
- Fixed name validation to permit 1-character user names (e.g., a
  single Chinese character).
- Fixed how the incoming email integration handles general chat.
- Fixed `email_mirror` support for bracketed `Envelope-To` header
  values and `iso-8859-8-i` Hebrew encoded messages.
- Fixed exception emails containing excessive settings data.
- Fixed mark-as-unread failing when the narrow includes a `with`
  operator, and reminders to generate accurate `with` topic links.
- Fixed Markdown autolinking for URLs preceded by multibyte
  characters, and Markdown to not double-process mentions written
  inside a link.
- Fixed the lightbox's missing download button for inline videos.
- Fixed Jitsi video call URL generation to include the pathname.
- Fixed a crash in the GitLab webhook on group-level events with
  custom topics.
- Fixed animated custom emoji to have accurate still-frame
  thumbnails.
- Fixed the compose box to clear stale "recipient not subscribed"
  banners.
- Fixed read access for users viewing archived channels they had
  permission to access.
- Fixed the "list of topics" channel view to display topics even
  when the user is not subscribed to the channel.
- Fixed several subtle bugs in the drafts overlay, including focus
  handling, Enter-key behavior, and invalid DM recipients.
- Fixed several visual polish issues across modals, popovers, the
  saved-snippets dropdown, stream-privacy decoration, recent-view
  headers, and subscriber-list scrolling.
- CVE-2026-40300: The "Move history only" setting for message edit
  history visibility was incorrectly exposing the original message
  content in the API alongside the move metadata.
- Enabled several modern HTTP headers for security hardening.
- Restricted the `/bot_storage` API endpoints to bot accounts.
- Permitted bot users to call user-group management API endpoints.
- Hardened XML parsing against external-entity attacks via an
  `lxml` upgrade.
- Improved SMTP email delivery to retry on `OSError` from firewalls
  and to correctly manage persistent-connection lifetime.
- Improved the event queue subsystem to support long-lived client
  queues: after an idle period, such queues are marked offline and
  missed-message notifications fire, while the queue itself is
  retained so that a mobile client can resume without a full
  re-fetch.
- Migrated Tornado rate-limiting to the shared Redis GCRA backend,
  eliminating a case where rate limits could be exceeded by
  spreading requests across processes and correcting a
  partial-update bug.
- Improved correctness and performance of data import tools for Slack,
  Mattermost, and Rocket.Chat. The Mattermost importer now supports
  combining multiple teams into one Zulip organization, imports bot
  users and their messages, imports self-DMs, and supports newer
  `mmctl` export formats.
- Improved performance of data import/export with parallel file
  downloading, streaming iterators, etc.
- The web app now loads about 2x faster in organizations with more
  than 10,000 users, thanks to a new protocol for syncing peer
  subscriber data.
- Implemented dozens of significant performance optimizations across
  the system.
- Added support for PostgreSQL 18, including defaulting to
  `io_method=io_uring` on PostgreSQL 18 for better performance.
- Added support for Ubuntu 26.04.
- Removed legacy Zephyr mirroring support.
- Updated all dependencies. Emoji 16 is now supported.
- Updated translations. New Estonian (et) locale.

### Upgrade notes for 12.0

- The Zulip Docker container has been reworked, with greatly improved
  documentation and fixes for essentially all issues with the previous
  container. Upgrading a Docker installation to 12.0+ requires several
  manual adjustments to your Docker setup that are detailed in a special
  [upgrade guide][docker-upgrade-to-12].
- The `LDAP_SYNCHRONIZED_GROUPS_BY_REALM` setting for LDAP group
  synchronization no longer ignores groups that are configured to be
  synced but don't exist in the Zulip organization. Starting in 12.0,
  such groups will be created automatically when syncing the groups
  for a user who should be a member of that group.
- The `AUTH_LDAP_USERNAME_ATTR` setting is now required for all LDAP
  configurations. It was previously optional when using `LDAP_APPEND_DOMAIN`
  (configuration (B) in our LDAP setup documentation). It should be set to the
  name of the LDAP attribute that holds the username in `AUTH_LDAP_USER_SEARCH`
  results (for example, `uid` or `sAMAccountName`). Configurations which
  already had this set correctly don't need to take any action on this item.
- The [`GET /api/v1/users/{user_id_or_email}/presence`](https://zulip.com/api/get-user-presence)
  API endpoint now returns presence data in the modern format, in
  addition to the legacy format that it has always returned. Custom
  API integrations that fetch presence data for a user using this
  endpoint are encouraged to migrate to the modern `active_timestamp`
  and `idle_timestamp` fields, but the legacy `website` and
  `aggregated` dictionaries remain supported.

[api-changelog]: https://zulip.com/api/changelog
[docker-upgrade-to-12]: https://zulip.readthedocs.io/projects/docker/en/latest/how-to/compose-upgrading.html#upgrading-from-zulip-docker-zulip-11-x-and-earlier

## Zulip Server 11.x series

### Zulip Server 11.6

_Released 2026-03-31_

- CVE-2026-26058: A carefully crafted export tarball could cause the
  importing server to copy any file the `zulip` user could read into
  the uploads directory during import. This vulnerability was
  reported by Garett Kopcha (@0x5t).
- CVE-2026-25742: Even after web-public access was disabled,
  attachments originating from web-public channels would still be
  available without logging in. A similar vulnerability existed for
  the topic list API. This vulnerability was reported by Sho Odagiri
  of GMO Cybersecurity by Ierae, Inc.
- Added imports for all LDAP object types to the new server `settings.py`
  template.
- Ensured that logrotate is installed, which it was not previously in Docker.
- Improved error messages when required settings were missing.
- Fixed `upgrade-postgresql` when extensions needed extra steps.
- Fixed configuration section names on error pages when proxies were
  misconfigured.
- Fixed “generate incoming email address” to respect the user’s choice of
  sender.
- Added documentation for `INSTALLATION_NAME` setting when configuring outgoing
  email.
- Fixed a potential race condition when adding emoji.
- Fixed an error when the client attempted to upload a file with a NULL byte in
  its filename.
- Fixed restore-backup when restoring with a remote PostgreSQL instance with an
  explicit port.
- Fixed the Zulip version in Camo’s user-agent lagging to the previous deploy’s.
- Adjusted the default `PASSWORD_MIN_LENGTH` setting to 8, up from 6.
- Updated Python dependencies.
- Updated puppet dependencies.
- Updated translations from Weblate.

### Zulip Server 11.5

_Released 2026-02-05_

- CVE-2026-24050: Some administrative actions on the user profile were
  susceptible to stored XSS in group names or channel names. Exploiting
  these vulnerabilities required the user explicitly interacting with the
  problematic object.
- Start offering a button, when pasting, to upload large pastes as a text file
  attachment.
- Changed the camo `User-Agent` to report itself as Zulip Server, along with its
  version.
- Fixed channel links for reminders in private channels.
- Worked around a bug in Safari 17 with certain Unicode characters in user
  names.
- Improved the “jump to first unread?” banner logic.
- Fixed the behavior of the down arrow keyboard shortcut when the last message
  was long.
- Fixed topic typeahead to never open downwards.
- Removed some unnecessary permissions previously requested by the Slack
  integration.
- Improved RocketChat import tooling.
- Improved Mattermost import tooling.
- Updated Slack export instructions.
- Fixed broken emoji in channel descriptions of imported organizations.
- Fixed imports from Zulip exports, which lacked some avatar thumbnails.
- Improved the initial installation experience when configuring proxies.
- Added a `postfix.uninstall` setting in `zulip.conf` to leave `postfix`
  installed, for sites which use Postfix as an outgoing mailserver.
- Added a `application_server.custom_ca_path` setting in `zulip.conf` to
  specifying a custom CA to trust (e.g., for OIDC servers with custom
  certificates).
- Replaced `./manage.py checkconfig` with `./manage.py check`, and added more
  config validations to the checks.
- Added additional validation of hostnames.
- Started respecting memory limits set from cgroups, for Docker usage.
- Adjusted `setup-certbot` to run all hooks upon first install, both for Docker,
  and for sites moving from self-signed certs to Certbot.
- Degrade gracefully when `hunspell` stemming dictionaries are not installed
  (i.e. with a remote stock PostgreSQL) rather than requiring an install or
  configuration option.
- Allowed files in `/etc/zulip` to be symlinks to other locations.
- Start auto-generating Sphinx labels for documentation, not just header
  anchors.
- Simplified how `CREATE SCHEMA` and `search_path` is configured in PostgreSQL.
- Fixed a long-standing bug where metadata in S3 for attachments from the email
  gateway was incorrect.
- Move character-set detection for text content to before S3 upload, so it is
  stored there.
- Fixed a bug which mistakenly downloaded whole text file contents when
  attempting to guess their content-type.
- Added per-message incoming email server logging, and adjusted log levels of
  other email server processes.
- Added an `application_server.nginx_worker_processes` setting in `zulip.conf`
  to adjust the number of nginx `worker_processes`.
- Improved Tornado resharding tooling.
- Renamed GIF picker integrations to be generic.
- Updated translations from Weblate.

### Zulip Server 11.4

_Released 2025-10-23_

- Fixed a bug that could cause the incoming email server to crash on
  startup.

### Zulip Server 11.3

_Released 2025-10-22_

- Removed the Google blobs emoji set (deprecated since 2017); any
  users who had this preference will have it updated to the standard
  Google emoji set.
- Updated incoming email server to automatically drop auto-replies,
  including out-of-office messages, if they are marked as such in
  their headers.
- Fixed a permissions issue with logfiles of the incoming email
  server.
- Fixed an unread count bug involving unreads in muted topics.
- Fixed some compose box transitions.
- Fixed several minor bugs in the inbox view.
- Fixed Gitea integration displaying the wrong actor for pull request
  events.
- Fixed a minor data corruption bug involving group-based permissions.
- Removed a misleading emoji alias from CLDR for 🔯.
- Clarified validation of email addresses when registering for push
  notifications service.
- Improved handling of imported Slack threads and bot email addresses.
- Improved documentation for reverse proxies.
- Improved documentation about recovering from database-only backups.
- Improved API documentation for deleting messages.
- Improved documentation for GitLab integration.
- Added `rel="canonical"` links in headers of documentation pages,
  pointing to zulip.com documentation, to help search engines not
  index potentially stale self-hosted duplicates of pages.
- Updated and reorganized security documentation.
- Updated Python dependencies.

### Zulip Server 11.2

_Released 2025-09-16_

- Fixed a crash with the nightly cron job added in 11.1 to catch race
  conditions in subscriber counts.
- Updated dependency for the new help center, to prevent potential
  crashes when building.

### Zulip Server 11.1

_Released 2025-09-11_

- Added upgrade instructions for Debian 12 → 13.
- Fixed subscriber counts after data import being incorrect in the
  database, which could cause removing channel subscribers to crash
  after a data import. Also added a daily refresh to cached
  subscriber counts, in case of race conditions.
- Improved the label for channels not in a folder when channel folders
  are in use.
- Improved visual spacing and alignment in the web app left and right
  sidebars.
- Improved keyboard navigation in web app left and right sidebars.
- Improved error handling for a SAML configuration error.
- Improved dark theme colors for search suggestion pills.
- Fixed a bug that could hide the left sidebar top search widget until
  browser reload.
- Fixed the compose box incorrectly closing when clicking links in the
  message feed.
- Fixed multiple annoying bugs where clicking/selecting didn’t work
  properly.
- Fixed a performance regression when loading the web app.
- Fixed internals of message reminder body construction.
- Fixed multiple minor issues generating Zulip internal links.
- Fixed a buggy interaction with Smokescreen preventing client reload
  requests from being sent.
- Fixed broken deep links when serving redirects for a moved realm.
- Fixed a broken lightbox keyboard shortcut.
- Fixed hooks failing when upgrading the OS without having previously
  upgraded Zulip.
- Fixed the copy keyboard shortcut not working for logged-out access.
- Fixed a bug introduced in 11.0 that could cause Notification Bot to
  fail to notify about newly created channels (in the announcement
  channel, as well as the new channel) when subscribing more than 100
  users at once.
- Fixed a bug resulting in useless extra suggestions in the search
  typeahead.
- Optimized performance for processing deleted messages slightly.
- Backported several improvements to help center and API
  documentation.
- Added configuration options to allow webhooks to access to specific
  local-network IP addresses.
- Updated translations.

### Zulip Server 11.0

_Released 2025-08-13_

#### Highlights

- Added server support for end-to-end encryption (E2EE) of mobile push
  notifications. Note that as of this release, the mobile apps do not
  yet support this protocol. Added a new organization setting to
  prevent sending message content in push notifications to mobile app
  versions not using the E2EE protocol.
- Added channel folders, which organize the channels within an
  organization in the left sidebar and inbox views. Added a new
  organization settings panel to manage channel folders. A setting
  allows users who prefer channels be alphabetized by name to not
  organize channels by folder in the left sidebar. Permission settings
  for channel folders will be introduced in a future release.
- Added support for scheduling message reminders, with a custom
  Markdown note field.
- Added support for per-channel configuration of whether _general
  chat_ is available. In particular, channels without topics are now
  supported.
- Redesigned the left sidebar filtering experience with a new
  top-of-view filter widget. Improved keyboard navigation and its
  interaction with filtering in both the left and right sidebars.
- Redesigned the compose recipient area with modernized icons, to be
  more compact and not draw as much attention when not being actively
  edited.
- Added a new "list of topics" view, which is an option for the
  default behavior when clicking a channel in the left sidebar.
- Added new "top unread conversation" variant of the "top
  conversation" policy for the default channel click action.
- The left sidebar topics filtering widget now supports filtering
  resolved/unresolved topics. Type `is:` and the typeahead will
  appear.
- Redesigned main search UI suggestions to use pills.
- Added new personal setting for when resolved-topic notifications are
  automatically marked as read. This replaces previous logic that
  marked them unread exactly for users who had participated in the
  topic via sending a message or reacting.
- Added several new channel-level permissions settings, controlling
  moving messages, resolving topics, and deleting messages.
- Improved display of images and videos in the web application. Images
  both use space better, and are bigger, while still not dominating
  text in a message feed.
- Redesigned most action buttons across the settings UI.
- Reworked Keyboard shortcuts to better support non-Latin keyboard
  locales. Now, keyboard shortcuts are entirely based on the key
  pressed, not what character it is mapped to.
- Added SCIM support for syncing group membership.
- The LDAP integration now supports automatically handling changes in
  user email addresses, when provided with a unique ID for each user.
- Added support for Debian 13 "trixie".
- Migrated translation platform from Transifex to Weblate.

#### Full feature changelog

- The compose box now offers to convert large amounts of pasted text
  into an uploaded file. Fixed several minor copy/paste bugs.
- Policies for automatically following topics they initiate are now
  applied when someone moves a message they sent to be the first
  message of a new topic.
- Notices generated by moving messages are now always marked as read
  for the acting user.
- Email notifications and Notification Bot now use topic permalinks.
  Topic permalinks now consistently prefer the latest message in a
  topic for anchoring; previously, the oldest message was sometimes
  used.
- Added new organization setting for customizing Welcome Bot.
- Added new options for bulk-marking all muted messages as read.
- Added new web app setting for controlling whether grand total unread
  counts are displayed in the left sidebar.
- Added support for unarchiving previously archived channels.
- Added support for reactivating previously deactivated groups, and
  editing most settings on deactivated groups.
- Added "New" hint to compose topic typeahead when creating a new topic.
- Added live update of the compose preview area when the compose
  textarea is updated in the background, such as by file upload
  completing.
- Added button to alphabetize options for a custom profile field.
- Added UTC offsets in setting UI for selecting your time zone.
- Added a new compose banner notifying the user when the compose box
  recipient is changed as a result of a topic moving.
- Added a new warning banner when moving a topic to a channel where
  some participants are not subscribers.
- Added a warning banner to desktop notification settings when the
  user has not granted Zulip permission to send them.
- Added support for moving messages to a channel the acting user is
  not currently subscribed to, but has access to post in.
- Added new webhook integration for OpenProject and
  OpenSearch. Improved the GitHub, GitLab, and Jotform integrations.
- Added an administrator API endpoint for updating user status.
- Added a simplified API endpoint for creating a new channel.
- Added Markdown syntax for audio player previews.
- Slack import now gives imported Slack threads better names.
- Users imported from third-party chat tools now receive Welcome Bot
  messages.
- Redesigned most filter/search inputs across the UI.
- Redesigned dozens of buttons with legacy styling to consistently use
  Zulip's current generation button designs.
- Redesigned most settings banners with a more modern visual design.
- Redesigned how unreads are displayed with collapsed VIEWS.
- Redesigned animation for new unread mentions.
- Redesigned slightly the user status picker modal.
- Reworked channel settings UI for adding groups. It's now convenient
  to copy membership of a group (previously, it was only easy to add
  subgroups). Direct message notices about new channel subscriptions
  are now optional, and only when at most 100 users are being
  subscribed at once.
- Improved how the web app displays bulleted and numbered lists.
- Improved how direct messages with yourself are described.
- Improved code block language typeahead.
- Improved "notification triggers" settings table with new icons, a
  reset-to-default button, and support for configuring channels that
  previously had default settings.
- Improved settings table sorting UI design.
- Improved organization of settings Preferences panel, extracting a
  "left sidebar" section.
- Improved drafts and scheduled messages overlays, including a new
  undo banner in case of accidental draft deletion.
- Improved UI for scheduling messages to require less mouse travel.
- Improved web application initial loading performance for
  organizations with several thousand users. Bigger improvements in
  this area are expected in the next release.
- Improved performance of user mention typeahead in huge organizations.
- Improved performance of listing all conversations in the left
  sidebar in channels with thousands of topics.
- Improved performance tuning of default Postgres configuration, and
  added support for overriding those defaults. Improved postgres
  upgrade tool.
- Improved performance of the job that maintains full-text search indexes.
- Improved keyboard/mouse focus interactions in filterable dropdown
  widgets like the channel picker.
- Improved selecting and copying text from the left sidebar.
- Improved empty feed banner for channels with all topics muted.
- Improved error banners for very old browser and desktop versions.
- Improved error pages for deactivated users and realms.
- Improved feedback when editing group members or channel subscribers.
- Improved confirmation banner when unsubscribing from a channel the
  user has permission to rejoin later.
- Improved message feed UI to only use a pointer cursor for UI
  elements.
- Improved handling of various message/topic link corner cases.
- Improved handling of a slow-to-load avatar in the navbar.
- Improved borders for avatars in user pills.
- Improved keyboard navigation in the left sidebar.
- Improved help center documentation considerably. Added mobile tabs
  with mobile web workarounds for some features that are not yet
  available in the mobile apps.
- Rewrote documentation for many non-webhook integrations.
- Fixed live update of channel views when losing access to a private
  channel.
- Fixed the `:smile:` emoji name mapping to an emoji more typically
  labeled `:slight_smile:`.
- Fixed several issues with markup translation in both Slack import
  and handling Slack-compatible webhook events.
- Fixed several subtle issues with compose box tooltips.
- Fixed drafts to automatically save when defocusing the Zulip window.
- Fixed several issues with URL previews with variant font sizes.
- Fixed several bugs in handling of Dropbox links.
- Fixed several subtle bugs in the core message feed experience.
- Fixed EDITED notices for messages sent by muted users.
- Fixed editing messages to remove wildcard mentions incorrectly
  appearing in the "Mentions" view.
- Fixed several bugs with topic following state not being updated
  properly when merging topics.
- Fixed the main search area converting queries to lower-case.
- Fixed recipient bars not decorating bot names with the bot icon.
- Fixed the user card popover click area being slightly too small.
- Fixed a rare race that could cause the web app to be missing
  metadata for a recently created user.
- Fixed how `text/plain` uploaded files are served to include a
  `charset` header, detected using `chardet` if a character set was
  not specified by the uploading client.
- Fixed slow loading performance for the starred messages view.
- Fixed slow performance for _general chat_ topics in servers
  containing large numbers of direct messages.
- Fixed some performance bugs with fetching direct messages.
- Fixed subtle performance issues involving prefetching permissions.
- Fixed the local-to-S3 transfer tool not properly handling thumbnails.
- Fixed a subtle bug where "show all topics" would incorrectly not be
  offered.
- Fixed problems with 0-byte files with the S3 file upload backend.
- Fixed buggy highlighting when searching for a keyword including `'`.
- Fixed RealmAuditLog not storing email addresses properly.
- Fixed message content visibility not applying to digest emails.
- Fixed buggy new-channel notification internationalization.
- Fixed several minor bugs with keyboard shortcuts.
- Fixed some message feed bugs affecting right-to-left languages.
- Fixed display of imported messages in analytics.
- Fixed several issues with 500 error pages.
- Updated dependencies, including Django 5.2.
- Migrated translation platform from Transifex to Weblate.
- Updated translations.

#### Upgrade notes for 11.0

- PostgreSQL 13 is no longer supported; if you are currently using it, you will
  need to [upgrade PostgreSQL](../production/upgrade.md#upgrading-postgresql)
  before upgrading Zulip.
- Installations using LDAP authentication will want to consider
  enabling the new `unique_account_id` setting for automatically
  handling [email address
  changes](../production/authentication-methods.md#synchronizing-email-addresses).
- The `PUSH_NOTIFICATION_REDACT_CONTENT` server setting has been
  replaced by an organization-level setting in the "Notifications
  security" subsection of "organization settings". The new
  organization-level setting's initial value is copied from
  `PUSH_NOTIFICATION_REDACT_CONTENT`, so you should delete the setting
  from `/etc/zulip/settings.py` **after** completing the upgrade.

  The replacement setting is designed and labeled with future mobile
  client support for end-to-end encrypted (E2EE) mobile notifications
  in mind: it will only redact message content for mobile clients
  using the legacy non-E2EE protocol.

- Zulip's incoming email integration was simplified to no longer use
  `postfix`. Installations using the integration will automatically
  uninstall `postfix` when upgraded. If your Zulip server was using
  `postfix` for another purpose as well, you'll need to manually
  preserve and update your `postfix` configuration.
- The `SOCIAL_AUTH_SYNC_CUSTOM_ATTRS_DICT` setting has been removed.
  It was deprecated in favor of `SOCIAL_AUTH_SYNC_ATTRS_DICT` in 10.0.
- The obscure `REALM_CREATION_LINK_VALIDITY_DAYS` setting was renamed to
  `CAN_CREATE_REALM_LINK_VALIDITY_DAYS`.
- Installations that previously upgraded to `11.0-beta2` can run
  ```console
  ./manage.py send_zulip_update_announcements --reset-level 19
  ```
  to get the latest version of a [Zulip
  updates notice](https://zulip.com/help/configure-automated-notices#zulip-update-announcements)
  that was [expanded][edited-zulip-update-notice-20] after 11.0-beta2.

[edited-zulip-update-notice-20]: https://chat.zulip.org/#narrow/channel/1-announce/topic/Zulip.20updates/near/2242634

## Zulip Server 10.x series

### Zulip Server 10.4

_Released 2025-07-02_

- CVE-2025-52559: Cross-site scripting vulnerability in digest email
  preview page. This vulnerability can be mitigated without risk by
  blocking access to the `/digest` URL, since the vulnerable page is a
  developer tool for a rarely-used beta feature.
- Added backported `libheif` packages, required to thumbnail images
  taken on iOS 18.
- Added an OpenSearch integration.
- Improved email mirror filtering of prefixes in email subject lines.
- Improved html2text exception handling in the Mattermost data import
  tool.
- Fixed a bug preventing uploading the same file twice within a
  browser session.
- Fixed several minor issues with the PostgreSQL upgrade tool.
- Fixed documentation referring to the previous name for
  `reset_authentication_attempt_count` management command.
- Fixed lag in the mention typeahead in organizations with several
  thousand users.
- Fixed an exception in the password reset flow for systems hosted in
  AWS that do not have AWS credentials configured.
- Updated dependencies.

### Zulip Server 10.3

_Released 2025-05-15_

- CVE-2025-47930: Restrictions on creating public or private channels
  were incorrectly not applied when editing the channel type for an
  existing channel. This issue only impacted configurations where
  users could create private channels but not public channels, or vice
  versa.
- Fixed an important bug where the LDAP integration could corrupt
  system groups when changing a user’s role, resulting in permissions
  not being applied correctly. This release also contains a migration
  that corrects the corrupted state for affected systems.
- Fixed a bug where uploaded files were incorrectly inaccessible to
  users previewing a private channel that they had permission to join.
- Fixed multiple live update bugs related to archiving/unarchiving
  channels or losing access to a channel.
- Fixed sorting of message IDs in the `unread_msgs` API.
- Fixed appearance of the top-of-message-feed loading spinner with
  non-default font sizes.
- Fixed several glitches with save/discard buttons in organization
  settings, and updated visual design.
- Added the `manage.py thumbnail` management command. This management
  command supports generating thumbnails for legacy images that were
  uploaded prior to the introduction of thumbnailing in Zulip
  9.0. This tools shares its queue with thumbnailing of newly sent
  images, so be careful when enqueuing large numbers of images at
  once.
- Updated translations.

### Zulip Server 10.2

_Released 2025-04-15_

- CVE-2025-31478: Authentication backend configuration bypass in Zulip Server.
- Fixed several compatibility issues between the new `tusd`-based file upload
  support and some S3-compatible storage services. In particular:
  - The new `S3_SKIP_CHECKSUM`
    [setting](../production/upload-backends.md#s3-backend-configuration)
    is required to prevent AWS’s S3 client libraries from refusing to make
    requests to some third-party S3 implementations — specifically, those that
    don’t yet support AWS’s new checksum algorithm. (Zulip 9.x used older
    versions of these libraries that did not attempt to enforce AWS's new
    checksum algorithm).
  - Google Cloud Storage requires some additional configuration; see the
    [documentation](../production/upload-backends.md#google-cloud-platform).
  - Fixed support for automatically accessing S3 secrets from EC2 instance
    profiles.
- Fixed compatibility issues between the new `tusd` -based file upload backend
  and using a non-default port for the Zulip server.
- Added support for PostgreSQL 17. See the [PostgreSQL upgrade
  documentation](../production/upgrade.md#upgrading-postgresql) if
  you’re interested in upgrading an existing server to newer
  PostgreSQL.
- Direct message conversations are now allowed to wrap to two lines in the left
  sidebar using a 2-line format, just like topics.
- Fixed an important server availability bug involving thumbnails for large
  video files.
- Fixed several web application bugs involving displaying group-based
  permissions.
- Fixed several visual glitches.
- Fixed a few bugs in the move conversation modal.
- Fixed a bug that prevented new hardening of content access from being
  enforced.
- Fixed a bug preventing showing archived channels that remain marked as
  web-public channels in the public access option. (Prior to Zulip 10.0,
  archiving a channel irreversibly made it private, so this bug only impacted
  channels archived after the upgrade to Zulip 10.0).
- Fixed a subtle issue involving file upload error handling with `tusd`.
- Moved the Prometheus metrics port for Smokescreen to 4760, to not conflict
  with the ports Zulip uses with more than 10 Tornado processes.
- Improved scroll position when selecting a very tall message using the `Up`
  keyboard shortcut.
- Improved integration URL construction interface for Git integrations.
- Improved behavior when viewing a channel feed in channels containing very old
  unread messages.
- Documented the new LaTeX copy/paste functionality.
- Upgraded Python dependencies.
- Updated translations.

### Zulip Server 10.1

_Released 2025-03-28_

- CVE-2025-27149: "Public data" administrative data exports can leak
  metadata for non-exported messages and client user agent strings.
- CVE-2025-30368: Organization exports can be deleted by
  administrators of a different organization.
- CVE-2025-30369: Custom profile fields can be deleted by
  administrators of a different organization.
- Fixed typing notifications not being displayed in topic permalink views.
- Fixed a bug that could cause the compose box send button to be
  improperly disabled.
- Fixed multiple display bugs involving the general chat topic.
- Fixed multiple UI live-update issues with new groups-based permissions.
- Fixed exceptions using `tusd` with optional `AWS_*` settings not set.
- Fixed Python virtual environments being incorrectly created
  referencing `/root/`, which could cause the upgrade tool or
  installer to fail.
- Fixed instructions for upgrading to Ubuntu 24.04 on Zulip 10.x.
- Fixed an exception upgrading to 10.x on servers that had previously
  hand-deleted users or realms from the database (not using the
  official management commands) in a way that leaked
  `DirectMessageGroup` objects associated with them.
- Fixed the setting to never de-emphasize inactive channels, which
  broke in 10.0.
- Fixed several visual glitches with non-default font sizes.
- Fixed minor inbox and recent conversations glitches.
- Fixed a dark theme visual glitch with the to-do widget.
- Fixed an exception when setting a password longer than 72 characters.
- Fixed the “find organization” emails not being properly translated.
- Fixed left sidebar unread counts being misaligned on Safari.
- Fixed reply button text in inbox and recent conversations views.
- Optimized the main database query to fetch unread message counts.
- Tweaked notification banner for older unreads to be shown only in
  conversation views.
- Tweaked warning banner for mentioning a group none of whose
  recipients are subscribed to avoid generating duplicate banners.
- Extended `nginx` configuration override support.
- Updated translations.

### Zulip Server 10.0

_Released 2025-03-20_

#### Highlights

- Replaced the compact mode setting with flexible options for font
  size and line spacing in the Zulip web app.
- Redesigned how channel messages without a topic work to be much
  nicer, displayed as a special _general chat_ topic.
- Redesigned the left sidebar visually, adding convenient "New topic"
  and "New direct message" buttons, and allowing topics to line-wrap
  to 2 lines. The collapsed state of the direct messages section now
  persists across reloads.
- Redesigned the right sidebar buddy list visually, adding a new "THIS
  CONVERSATION" section showing just the users who've participated
  recently in the currently viewed conversation, and improving its
  filtering component.
- User groups are now much more powerful, supporting subgroups and
  with new permissions settings for who can administer the group, join
  it, or edit its membership. Permission for creating new groups is
  now separate from permission to administer all groups.
- Invitation links and emails can now encode initial groups for a user.
- Most permissions settings in Zulip have been reimplemented with a
  new flexible system based on groups, and can have a value of any
  combination of roles, groups, and individual users. Groups can be
  nested as subgroups of other groups. Groups are now deactivated,
  rather than being fully deleted, so Zulip's audit logs still
  maintain a complete history of permissions changes.
- Group settings were redesigned, with many new administration
  permissions, support for viewing deactivated groups, and a new
  Permissions panel showing all the permissions that membership in the
  group grants.
- Channel administration permissions have been restructured to be
  based on groups, with new settings for administering channels,
  adding subscribers, removing them, and being able to join channels.
- The access control model for message content in channels has been
  generalized to allow users to be able to join a private channel at
  their convenience, without needing to be subscribed. Users who have
  permission to subscribe themselves to a channel are able to preview
  and search channel content, just like how non-guest users can access
  public channels without first subscribing.
- Added a right sidebar buddy list style option showing user
  avatars. You can now change the buddy list style directly from a
  menu in the sidebar.
- Changes the semantics for when messages are marked as read when
  scrolling the blue selection box past them and the bottom of the
  feed is not visible to avoid shifting one's place when briefly
  visiting a conversation.
- Reworked the "archive channel" functionality to preserve channel
  names and content access, with a view towards supporting unarchiving
  channels. Most settings for archived channels can be edited, to
  allow adjusting access to archived channels.
- Significantly improved the performance of rendering message feeds in
  the web application, and improved client-side caching to allow
  instantly rendering most recently visited views.
- When you link to a topic in Zulip, that link will now continue to
  work even when the topic is renamed, move to another channel, or
  resolved. The URL format references a specific message ID, allowing
  it to usually point to the correct location when a topic is split
  via moving some of the messages to another topic.
- Reworked compose typeahead to make linking both channels and topics
  in channels easier. Linking to topic within the current channel can
  now be initiated conveniently by typing `#>`.
- Added a new syntax for entering a direct link to a message in the
  compose box; message links pasted in the compose box are
  automatically converted into this syntax. (The original URL is
  accessible via browser undo or plain-text paste).
- You can now save snippets of message content, and quickly insert
  them into the message you're composing.
- You can now see a channel's full description by hovering the inline
  description in the top-navbar area.
- Added support for uploading arbitrarily large files using the TUS
  chunked-upload protocol. The existing `MAX_FILE_UPLOAD_SIZE` setting
  will need to updated for most self-hosted installations; see the
  upgrade notes below.
- Added a new server-to-server Zoom integration, which is much more
  convenient to set up with current Zoom marketplace policies. The
  BigBlueButton call provider integration now supports voice-only
  calls.
- Added an automated flow for transferring the Mobile Push
  Notification Service registration for a given domain to a new
  server, even if the secrets have been lost.
- Added new typing indicators for when someone is editing a message
  that you're viewing in the message feed.
- Added a new 2-minute onboarding video focused on the basics of
  navigating the Zulip interface. The feature comes with a setting
  allowing installations to self-host the video (or extend or replace
  it with their own site-specific content).

#### Full feature changelog

- Added installer options for automatically registering for the mobile
  push notifications service.
- Added support for syncing user roles with the SCIM integration.
- Added support for configuring certain custom profile fields to not
  be editable by the user, for fields that are maintained by
  administrators or synced from a third-party service.
- Added support for personal Microsoft accounts in the Microsoft Entra
  ID (formerly AzureAD) authentication backend. Updated documentation
  to consistently refer to this authentication method as Entra ID.
- Added a new "Forward message" option in the message actions menu,
  similar to "Quote message", but with an intent to send the message
  elsewhere.
- Added support for copy/pasting and quoting selections containing
  LaTeX.
- Added `*` keyboard shortcut for navigating to starred messages view.
- Added new personal and organization-level settings controlling
  access to and display of any future AI features.
- Added a new organization setting for who can manage billing,
  replacing a single-user field with a normal permissions setting.
- Added UI support for data exports with member consent, including a
  privacy setting for users to specify whether their private data can
  be included in data exports.
- Added new settings option to allow viewing message moves but not
  message edits in message edit history. Improved how message moves
  are presented in the message edit history UI.
- Added new prompt when editing a message to remove the last reference
  to a previously uploaded file.
- Added new prompt when your timezone doesn't match your profile
  timezone. The prompt can be disabled via a setting.
- Added a new configurable warning when composing a direct message
  including a guest as a recipient.
- Added the "Enter sends" setting to the Preferences settings
  panel. Previously, it was only accessible in the compose area.
- Added a wizard for creating collaborative to-do widgets.
- Added a new channel details menu when clicking channel pills.
- Added a new permission setting for resolving topics, separate from
  the permission for moving messages.
- Added new `is:muted` search operator, replacing the older `-in:home`.
- Added live-update support to several message views: Reactions,
  Starred messages, `is:followed`, and other views that previously did
  not support it. Improved the labels for the resolved and unresolved
  topics search filters.
- Added support for incoming email integration addresses that use a
  bot user or yourself as the sender, rather than the Email Gateway
  system bot.
- Added support for editing group membership on user profiles.
- Added a clarifying modal the first time a user tries to resolve a
  topic, confirming that they understand it's resolved for everyone.
- Added a confirmation modal when trying to bulk mark as unread in an
  interleaved view like the combined feed.
- Added a new warning banner when mentioning a group, none of whose
  members will see the message being drafted.
- Added a new warning banner for situations where a user has 50K+
  unread messages and that caused Zulip to take them to the oldest
  recent unread, not the very oldest unread message, after someone
  replied to a months-old conversation.
- Added informative new error output when attempting to load a data
  export into a Zulip server running a different server version.
- Added support for scheduling deletion of all data when deactivating
  an organization.
- Added support for generating high resolution thumbnails of HEIC and
  TIFF images so that they can be displayed even on devices that don't
  support those image formats. Animated images with very high total
  pixel counts now preview the first few frames, rather than not
  offering a preview at all.
- Increased the size of image and video previews, and improved the
  play button experience for video previews.
- Added a new API endpoint for bulk-fetching messages by ID. Improved
  API support for fetching users by email address.
- Added API support for changing another user's email address, with a
  `can_change_user_emails` administrative permission issued via
  management shell.
- Hiding the right and left sidebars now allows the message feed to
  use more space, and works better in the mobile web view.
- Unread mentions in direct messages are now visually decorated with
  an `@` in lists of conversations, just like unread mentions in
  channels.
- The organization settings Users panel now shows how many users have
  each role.
- Clicking on the channel name while viewing a topic in a channel is
  now another way to reach the Channel Feed for that channel.
- Channel popovers now offer marking all messages as unread if there
  are no unread messages.
- New Airbyte and Onyx integrations. Updated GitHub, GitLab, GoCD,
  Linear, and NewRelic integrations. Removed the OpsBeat and Desk.com
  integrations, as the products are defunct. Refreshed the
  documentation for dozens of integrations.
- All Git integrations support configuring branches to filter in the
  integration setup interface.
- The GitHub webhook now has a flag to filter activity from private
  repositories. Fixed several bugs as well.
- The `ignore_pull_requests` flag for the Travis CI integration was
  removed in favor of Zulip's generic event-filtering support.
- System bot avatars are now shipped with the server, instead of
  relying on Gravatar, and have been redesigned.
- Removing the last subscriber from a channel no longer automatically
  archives it.
- Changing a bot's owner no longer removes the bot from channels that
  the new bot owner is not subscribed to.
- Deactivated users and bot users are now displayed more consistently
  across the UI.
- Search results now show the full date on every result.
- Drafts are no longer removed after 30 days.
- Unicode emoji now render properly in desktop notifications.
- The year is now always displayed on the first recipient/date bar
  entering the current year (Previously, one might see "June 12, 2022"
  followed by "July 15" and incorrectly think the latter was July 15, 2022).
- Recipient divider rows in interleaved views now only show UI options
  when hovered, for a cleaner look.
- Redesigned the inline topic edit UI in message recipient headers.
- Redesigned the idle presence indicators.
- Redesigned how the compose and message-edit UIs present formatting
  options in narrow windows and handle too-long messages.
- Redesigned icons for bots, deactivated users, copying, and many
  other actions.
- Redesigned connection error and reloading banners.
- Redesigned the UI for changing your name or email address.
- Redesigned the top-of-screen banners.
- Redesigned the modal for moving topics, including a new warning
  banner when moving messages will combine two topics.
- Redesigned the channel color picker experience.
- Redesigned many buttons in settings.
- Redesigned how users are displayed across the app to be consistent
  in how deactivated status, status emoji, guest markers, and other
  decorations appear.
- Improved most left sidebar tooltips to be more useful, such as
  showing unread counts when hovering over icons in a collapsed VIEWS
  section.
- Improved how the left sidebar displays the state where one is
  viewing a non-existent topic (E.g., when starting a topic).
- Improved keyboard focus outlines in the left and right sidebars.
- Improved how very tall messages are collapsed and navigated over
  with the arrow keys.
- Improved hotkey documentation for macOS users with non-Mac keyboards.
- Improved search keyboard UI in several subtle ways.
- Improved how invitations for guest users work in the invitation UI.
- Improved how the compose box explains states that prevent sending a
  message via a disabled send button with a tooltip.
- Improved bottom-of-feed bookends for unsubscribed channels.
- Improved top-right navbar area keyboard navigation.
- Improved Slack data import of integration messages.
- Improved the Slack incoming webhook integration.
- Improved the read receipts modal to refresh its data every minute.
- Improved handling of scheduled messages to be sent very soon.
- Improved move-topic modal to better guess the initial value for
  which collection of messages to move.
- Improved compose user mention typeahead to de-prioritize bots.
- Improved internationalization (emoji picker categories, joining
  lists of names without hardcoding `,` as the separator, etc.)
- Fixed a bug where new user accounts joining an organization that had
  been idle in recent months would be created with very few messages
  in their combined feed.
- Fixed a nasty bug where messages could be marked as read when they
  arrived onscreen at an unattended computer with Zulip focused.
- Fixed several bugs involving clicking on message feed elements like
  mentions in drafts, scheduled messages, and preview send components.
- Fixed a line-wrapping bug where punctuation could weirdly wrap to
  the next line after mentions or global times.
- Fixed error handling of 502s caused by timeouts.
- Fixed password UI handling of attempts to set a password longer than
  100 characters.
- Fixed dozens of minor UX issues in the settings UI.
- Fixed avatars being blurry in the copy settings flow when creating a
  new account.
- Fixed several live-update bugs involving moving topics.
- Fixed several bugs involving deactivated users' group membership.
- Fixed several bugs in the logical data import/export system.
- Fixed issues with outgoing webhook bots using the API to interact
  with messages in private channels.
- Reimplemented the setting to demote inactive channels in the left
  sidebar, fixing an issue that could cause the sidebar to constantly
  rerender while message history was loaded.
- Fixed the left sidebar sometimes not scrolling properly when
  navigating to a topic.
- Fixed several subtle race bugs involving local echo of sent messages.
- Fixed several subtle bugs involving the compose preview area's
  height and handling of races.
- Fixed languages with custom playgrounds not being offered in the
  default code block languages UI.
- Fixed an issue that could cause browser/desktop app windows to
  reload before a previously suspended laptop had gained reliable
  access to the network.
- Fixed buggy URL-escaping of filenames in tooltips.
- Fixed a buggy outgoing email error-handling code path that would
  retry failing SMTP requests indefinitely.
- Fixed bugs preventing reliably rolling restart of server processes.
- Fixed several issues with the "load more" button in the recent view.
- Fixed handling of several rare race conditions.
- Fixed animated images incorrectly autoplaying on Firefox, even when
  the user has configured them to only play on hover.
- Fixed a bug that allowed the creation of invalid linkifiers.
- Fixed several bugs with typeahead and copy/paste of links to
  channels and topics with names containing special characters.
- Fixed multiple bugs involving caching of user objects.
- Fixed inconsistencies in display order of group direct message recipients.
- Renamed `stream` to `channel` in generated URLs, now that enough
  time has passed since `channel` support was added to mobile clients.
- Hardened the message-fetching code path against access control bugs.
- Optimized the presence synchronization protocol to use dramatically
  less network and CPU resources in large organizations.
- Optimized new database creation runtime by squashing almost 700
  database migrations.
- Optimized the performance of creating channels with thousands of
  initial subscribers.
- Optimized the scalability of the presence and events API endpoints.
- Reduced the size of static assets for an initial page load of the web
  app by 22% using `zopfli` compression. Emoji spritesheets are also
  now 30% smaller thanks to using the modern `webp` format.
- Migrated the remainder of the server's API parsing code to the
  `typed_endpoint` abstraction backed by Pydantic v2, improving
  performance and readability of the server project.
- Migrated almost all remaining JavaScript to TypeScript, fixing many
  minor bugs and latent issues.
- Migrated Python dependency management from `pip` to `uv`.
- Upgraded dependencies, including Django 5.1.

#### Upgrade notes for 10.0

- This release contains many new features and usability improvements
  that you'll want to highlight for your users, especially if you've
  disabled [Zulip
  updates](https://zulip.com/help/configure-automated-notices#zulip-update-announcements)
  or pointed it at a private channel.
- This release adds support for uploading arbitrarily large
  files. Because prior releases wrote the old default value of 25 (MB)
  for the `MAX_FILE_UPLOAD_SIZE` setting into `/etc/zulip/settings.py`
  during installation, you'll want to consider increasing that. The
  default value for new installations is 100. Since there is no
  technical limit, we recommend considering how much storage you
  allocated to your Zulip instance and the policy question of how you
  want to encourage your users to share videos or other very large
  files.
- Installations using S3-compatible block storage services to store
  Zulip's file uploads may require the new `S3_SKIP_CHECKSUM` setting,
  added in Zulip Server 10.2. See [the
  documentation](../production/upload-backends.md) for details.
- The `SOCIAL_AUTH_SYNC_CUSTOM_ATTRS_DICT` setting is deprecated in favor of the
  more general `SOCIAL_AUTH_SYNC_ATTRS_DICT` setting structure, but still works in
  this release for a smooth upgrade experience. The new setting supports
  synchronizing role, and otherwise functions like the old one, except Zulip
  custom profile fields are referred to with the prefix `custom__`. See the updated
  comment documentation in `/etc/zulip/settings.py` for details.
- PostgreSQL 12 is no longer supported; if you are currently using it,
  you will need to [upgrade
  PostgreSQL](../production/upgrade.md#upgrading-postgresql) before
  upgrading Zulip.
- This release contains about 120 database migrations, largely related
  to the transition of all of Zulip's permissions to the new
  groups-based system. We expect all of them to go smoothly, but
  expect a relatively long upgrade.

## Zulip Server 9.x series

### Zulip Server 9.4

_Released 2025-01-16_

- CVE-2024-56136: Fixed a bug where servers hosting multiple organizations could
  leak information to an unauthenticated attacker about which email addresses
  were in use. Servers hosting only a single organization are unaffected by
  this vulnerability.
- Upgraded the Slack integration to support Slack’s Events API (while still
  supporting their legacy outgoing webhook API). Installations using the Slack
  integration should consider recreating their integration with the more modern
  API, as Slack will eventually remove the legacy API and some planned
  improvements to the integration are only possible with Slack’s modern API.
- Merged two Traditional Chinese localizations into each other.
- Improved support for bot avatars in Slack imports.
- Fixed localization of the integrations page for some languages.
- Fixed a bug where users would be shown the UI for changing another user’s
  avatar, even if they did not have that permission.
- Updated the requirements documentation to suggest allocating swap space for
  hosts with less than 5GB of RAM.
- Updated python dependencies.
- Updated translations.

### Zulip Server 9.3

_Released 2024-11-22_

- The documentation for the Docker image no longer inaccurately
  describes it as alpha/experimental software.
- Fixed the database migration in 9.2,
  `0576_backfill_imageattachment.py`, to correctly find the files to
  process for installations using the S3 backend. Also added a
  progress indicator and a duplicate migration `0622` to rerun the
  migration code on files that were not processed due to the bug in 0576.
- Fixed a regression in 9.2 where `libldap-common` was missing on
  Docker systems, breaking LDAP authentication for some systems.
- Fixed the backup tool's handling of configuration file symlinks in
  Docker systems.
- Fixed emoji appearing huge when viewing email notifications in
  Microsoft Outlook.
- Fixed the [slack-compatible incoming
  webhook](https://zulip.com/integrations/slack_incoming) to
  return success/failure HTTP responses in the correct format.
- Fixed several bugs with the data import tools, primarily around
  thumbnailing of images and input validation.
- Fixed a bug that could cause the recent view to show incomplete data.
- Fixed a rare bug where sending a message to a different conversation
  could result in navigating to that view with the newly sent message
  missing until the user reloaded that view.
- Fixed minor bugs with the lightbox's image carousel.
- Fixed some rare deadlocks in the thumbnailing system.
- Fixed exceptions involving topics containing Unicode whitespace
  variables.
- Fixed certain Unicode characters being improperly escaped in email
  notifications.
- Fixed performance when deleting thousands of messages at once.
- Fixed previously-imported users who are invited to join Zulip using
  the imported role rather than invitation's role.
- Improved hardening of desktop app against hypothetical DOM
  clobbering attacks.
- Added support for release events to the GitLab integration.
- Updated Python dependencies.
- Updated translations.

### Zulip Server 9.2

_Released 2024-09-12_

- Fixed a bug where images uploaded before the upgrade to Zulip 9.x
  would not be previewed properly if linked in a new message. This
  change involves a database migration,
  `0576_backfill_imageattachment.py`, that may take a long time to run
  on systems with many uploaded files. The Zulip server can be safely
  started using `scripts/restart-server` while this migration is
  running.
- Fixed size of EDITED/MOVED indicators when not using compact mode.
- Fixed Firefox being installed via an indirect `apt` recommendation.
- Fixed calculation of PostgreSQL client dependency.
- Fixed PGroonga installation on Ubuntu 24.04.
- Fixed incorrect HTML-encoding of unicode in email notifications.
- Fixed some bugs and documentation for the Rocket.Chat, Slack and
  Mattermost data import tools.
- Fixed several rare web app exceptions.
- Fixed an exception when deleting hundreds of uploaded files at once
  with the S3 file upload backend.
- Fixed data export tool to preserve original custom emoji files,
  rather than exporting a thumbnail.
- Fixed nonstandard specification of Sunday in cron configuration.
- Added new `change_auth_backends` management command to recover after
  locking oneself out by disabling authentication methods.
- Removed the `presence` queue worker, reducing memory requirements.
- Improved rendering performance for the main Zulip message feed.
- Improved formatting for Jira integration comment notifications.
- Improved layout for image loading indicators.
- Updated AzureAD authentication backend to use the v2.0 API, which
  supports personal accounts as well.
- Updated documentation for several webhook integrations.
- Updated translations.

### Zulip Server 9.1

_Released 2024-08-02_

- Clarified upgrade notes and installer error messages. Improved
  documentation to smooth the process of upgrading Ubuntu 20.04 to
  22.04 before upgrading to Zulip 9.x. Installations currently running
  Ubuntu 20.04 should first upgrade to the latest Zulip 8.x release,
  and then follow the [Zulip host OS upgrade
  instructions](../production/upgrade.md#upgrading-the-operating-system)
  in preparation for upgrading to Zulip 9.x.
- Improved web and mobile app loading times and bandwidth usage by
  tuning API response compression and removing some unnecessary
  entropy in user object payloads.
- Fixed how Zulip handles a GitHub quirk, to avoid duplicate
  notifications when pull request reviews are submitted.
- Fixed a rare race condition that could cause uploaded images to be
  displayed as a perpetual loading spinner.
- Fixed video player controls appearing in the lightbox bottom
  carousel.
- Fix several minor visual bugs, most notably with composebox
  typeahead overflowing incorrectly.
- Fixed a subtle live-update bug rerendering the inbox view.
- Fixed a couple of subtle performance issues involving the analytics
  cron job and listing invitations in organization settings.
- Updated documentation for a couple of integrations.
- Updated translations.

### Zulip Server 9.0

_Released 2024-07-25_

#### Highlights

- Added support for Ubuntu 24.04, and dropped support for Ubuntu 20.04.
- To make it easier to discover what’s new in Zulip, important product changes
  are now announced via automated messages, which are shipped with the Zulip
  server version that includes the new feature. See the upgrade notes for
  details.
- To better match terminology familiar from other apps, “streams” have been
  renamed to “channels” across the app in this release. The functionality
  remains exactly the same, and integrations do not need to be updated for this
  transition.
- For clarity and consistency, three key message views that show multiple
  conversations at once are now labeled “Combined feed” (previously “All
  messages”), “Channel feed”, and “Direct message feed”.
- To make reading more comfortable, Zulip has been redesigned with a larger font
  size and line spacing. Because personal preferences vary, the previous design
  remains available via the compact mode setting.
- Redesigned the main search with pills for search filters, making it easier to
  use.
- When you paste content into the compose box, Zulip will now do its best to
  preserve the formatting, including links, bulleted lists, bold, italics, and
  more. If you don’t need the formatting, you can undo it with `Ctrl+Z`, or
  paste as plain text.
- To make it easier to read your messages topic-by-topic, channel links in the
  left sidebar now take you directly to the top topic in the channel. You can
  configure them to go to the channel feed instead (previously the only option).
- To quote and reply to part of a message, you can now select the part
  that you want to quote.
- The right sidebar has been redesigned to highlight users in the
  current channel or direct message conversation. You can also now
  hide the channel/user lists in the sidebars to reduce distraction.
- When you start composing, the most recently edited draft for the conversation
  you are composing to now automatically appears in the compose box. You can
  always save a draft for later and start a new message.
- Added a Reactions view to show how others have responded to your messages with
  emoji reactions. You can also search all messages with reactions.
- If you'd prefer not to see notifications when others type, you can
  now disable them.
- Topics and messages now load much faster when you open the web or
  desktop app.
- Uploaded images are now thumbnailed, making images load much faster
  in all clients. Newly uploaded animated images shown in the message
  feed now only animate on hover by default rather than continuously,
  with a user setting to control the animation. (Previously uploaded
  images, and image previews of third-party links, continue to
  directly use the original image).
- The onboarding experience has been redesigned to introduce core Zulip concepts
  when they first become relevant.
- Redesigned all popovers with a cleaner look, better icons, and improved screen
  reader accessibility.
- Added a new `with` narrow parameter for implementing permanent links
  to topics designed to handle topics being renamed or marked as
  resolved. This operator is not used in 9.0, but likely will be used
  by the topic-link Markdown feature starting with a 9.x maintenance
  release.

#### Full feature changelog

- The back button now preserves scroll position in previous views,
  as well as whether a channel's full topic list is expanded.
- Sending a message to a different conversation now, by default,
  navigates to that conversation; a new setting controls this behavior.
- Added new `Alt+P` keyboard shortcut to toggle the Markdown preview
  in the compose box and message edit UI.
- Added new `Shift+V` keyboard shortcut to view read receipts.
- The `Shift+M` keyboard shortcut for muting now works in the recent
  conversations and inbox views.
- Redesigned the users panel in organization settings, subsuming the
  invitation and deactivated user panels and adding a new role filter.
- Redesigned the invite users modal to be much easier to use. Users
  can now decide whether to receive a DM when an invited user joins
  the organization.
- Redesigned the message edit history view as a modal.
- Redesigned the TODO list widget.
- Redesigned the Account Settings and Preferences sections of personal
  settings.
- All typeahead menus are now scrollable with up to 50 matches, making
  it easier to browse options.
- Improved compose typeahead sorting algorithms significantly. Compose
  typeaheads now appear next to the cursor, not above the compose box.
- Improved compose box design, including how overly long messages are
  indicated, how drafts are displayed, a cleaner way to expand the
  compose area, etc.
- Links to topics pasted into the compose box outside a code fence are
  now automatically converted into the typeahead syntax for topic
  links for a cleaner compose experience. The original pasted URL is
  available in the browser undo history if desired.
- Added mark-as-unread option to topic popover menus.
- Added warnings for several dangerous actions, like merging topics.
- Added a filter widget to the left sidebar direct messages section,
  similar to the more conversations filtering widget for topics.
- Added support for directly linking to a user's profile.
- Added descriptions in message view header area for global views, and
  channel views now prompt administrators to add a description.
- Added a tooltip to let you see the name of a status emoji.
- Added new option to disable seeing typing notifications, distinct
  from the existing options to disable sending typing notifications.
- Added flexible permissions settings for limiting access to direct
  messages without disabling them entirely.
- Added support for requiring unique names in an organization.
- Added support for marking a custom profile field as required.
- Added setting to disable adding new guest users to any initial streams
  when their accounts are provisioned via SCIM.
- Fixed user creation to add the user to the streams that are default
  at the time of user creation, rather than at the time of invitation.
- Added a confirmation notice when moving a single message, linking to
  its new location.
- Redesigned the channel creation interface to be more intuitive.
  Creating a channel to which you've subscribed yourself now
  immediately navigates you to the new channel.
- Toggling whether a topic is resolved twice in quick succession now
  deletes the automated notice, rather than sending a second one.
- Renamed "Full name" input fields to "Name".
- Renamed the "more topics" widget to "show all topics" to better hint
  what it does.
- Clicking on quote-and-reply links within the current conversation no
  longer causes a visible rerender of the view.
- Improved channel settings overlay to show additional metadata, like
  the channel creator and creation date.
- Improved how followed/muted topics are managed in several views.
- Improved navigation in the channel and group settings overlays.
- Improved how desktop and mobile push notifications display quoted
  content to focus on the reply over the quoted content.
- Improved filtering options for the GitHub integration.
- Improved dozens of help center articles.
- Improved wording in various automated notices.
- Improved new-organization defaults for various permissions settings.
- Improved how users are displayed in settings to use clickable user
  pills.
- Improved the efficiency of Zulip's internal statistics system, both
  in terms of CPU and storage usage.
- Improved topics used by the incoming email system for emails with an
  empty subject line.
- Improved tooltips to better clarify how drafts work.
- Improved the mobile web compose area experience.
- Improved left sidebar channel menu to be divided between personal
  and administrator actions, like the topic menu, and to link directly
  to the personal tab if one doesn't have channel admin permissions.
- The left sidebar now displays the current conversation even when it
  contains no messages.
- Improved performance/scalability of the Zulip server, including more
  efficient algorithms for fetching message history and presence.
- New incoming webhook integrations for Patreon and GitHub Sponsors,
  and reimplemented the Grafana integration. Removed integrations for
  some defunct products, like Solano CI.
- Simplified the process for configuring integrations with custom
  filtering of events, and rewrote the documentation for most
  integrations for readability and simplicity.
- Added a great deal of API documentation, covering more common
  concepts as well as several previously undocumented API endpoints,
  such as setting a user's status. New navigation makes browsing the
  real-time events documentation much more convenient.
- Added new API endpoint to fetch an individual user's status.
- Added support for showing the beta Flutter app in statistics.
- Greatly improved the experience restarting a Zulip server under heavy load.
- Fixed timeout/slowness issues rendering messages with dozens of
  LaTeX blocks.
- Fixed several subtle bugs involving message feed scroll position.
- Fixed the Home/End keyboard shortcuts not behaving correctly in very
  long views.
- Reworked the internals of the combined feed view, fixing many subtle bugs.
- Fixed several subtle scrolling, flickering, and live-update bugs in
  the recent conversations view.
- Fixed several bugs involving uploading files while editing messages.
- Fixed dozens of subtle layout bugs in the web app.
- Fixed several live-update bugs when moving or deleting messages.
- Fixed several bugs impacting the public access experience.
- Fixed several bugs involving the compose box, its banners, and tooltips.
- Fixed several race condition bugs affecting the server and web app.
- Fixed local echo of message editing.
- Fixed missing internationalization of some desktop notification text.
- Removed the Gitter data import tool, since Gitter removed the data
  export API that enabled it.
- Removed multiple queue workers, reducing memory usage.
- Reimplemented image processing (avatars, logos, custom emoji, etc.)
  using libvips as part of the transition to the new image thumbnailing system.
- Major API/internals changes towards supporting granting permissions
  to custom groups, not just the built-in roles. User-facing
  functionality is coming soon in a future release.
- ID fields on most database tables were converted from 32-bit to
  64-bit integers to future-proof the project.
- Upgraded dependencies, including Django 5.0.
- The great majority of the Zulip web application has been converted
  to TypeScript, fixing many subtle bugs.

#### Upgrade notes for 9.0

- Servers running Ubuntu 20.04 must [upgrade their operating system to Ubuntu
  22.04](../production/upgrade.md#upgrading-the-operating-system)
  before upgrading to Zulip 9.0.
- This release introduces a new [Zulip updates](https://zulip.com/help/configure-automated-notices#zulip-update-announcements) feature, which
  announces significant product changes and new features via automated
  messages to a configurable channel. Generally, these announcements will
  be sent automatically when upgrading to the new release. However, when
  you first upgrade to the 9.x series, they will be sent with a delay
  (explained in an automated direct message to organization administrators)
  to give time to potentially reconfigure which channel to use. You can
  override the delay by running `./manage.py send_zulip_update_announcements --skip-delay`
  once you've done any necessary configuration updates.
- We've reworked how Zulip's mobile push notifications service is
  configured to be easier to understand, more extensible, and avoid
  hardcoding URLs unnecessarily. The old settings names are fully
  supported with identical behavior, so no action is required before
  upgrading.

  Once you've upgraded, while you're [updating your settings.py
  documentation][update-settings-docs], we recommend updating
  `/etc/zulip/settings.py` to use the modern settings names: Replacing
  `PUSH_NOTIFICATIONS_BOUNCER_URL = "https://push.zulipchat.com"` with
  `ZULIP_SERVICE_PUSH_NOTIFICATIONS = True` and renaming
  `SUBMIT_USAGE_STATISTICS` to
  `ZULIP_SERVICE_SUBMIT_USAGE_STATISTICS`, if you have either of those
  settings enabled. It's important not to set both the old and new
  settings: The legacy settings will be ignored if the modern ones are
  present.

  The one minor functional change in this restructuring is that it is
  now possible to configure sharing usage statistics with the Zulip
  developers without attempting to send mobile push notifications via
  the service, by setting `ZULIP_SERVICE_PUSH_NOTIFICATIONS = False`
  and `ZULIP_SERVICE_SUBMIT_USAGE_STATISTICS=True`.

- The Zulip server now thumbnails uploaded images for faster loading
  and reduced bandwidth usage; note that only images uploaded after
  upgrading to 9.0 benefit from this feature at present. Previews of
  linked images/websites continue to use the original third-party
  images, and thus have not yet been optimized in this way.
- Installations that any point in the past enabled the
  `THUMBNAIL_IMAGES` setting may have broken image previews on
  messages containing previews of third-party image links while that
  setting was enabled, due to incompatibilities between its approach
  and the new thumbnailing system. The `THUMBNAIL_IMAGES` setting was
  part of the experimental Thumbor-based thumbnailing system, which
  was offered as an option starting with Zulip 1.9.0 but removed 3
  years ago in Zulip 4.0. We recommend using [this chat.zulip.org
  thread][thumbor-remediation-topic] to discuss remediation options
  for this issue before upgrading to 9.0 if you believe your
  installation may have used this setting.
- We're aware of a slow memory leak in the new image thumbnailing
  queue worker. The leak is slow enough that for most installations,
  this is managed fully by the weekly server restart that Zulip does
  to manage memory leak risk. Installations with very little free
  memory that use a lot of images should consider adding a couple
  gigabytes of swap before upgrading to avoid memory pressure.
- The Zulip server now contains a KaTeX server worker, designed to
  make bulk-rendering LaTeX efficient. It has minimal memory
  footprint, but can be disabled using the `katex_server` [deployment
  option](../production/system-configuration.md) on very low memory
  systems that don't use math extensively.
- This release contains some potentially slow database migrations for
  installations with thousands of users, especially
  `0544_copy_avatar_images`, which re-thumbnails every uploaded avatar
  using Zulip's new image-processing pipeline.

[thumbor-remediation-topic]: https://chat.zulip.org/#narrow/channel/31-production-help/topic/THUMBNAIL_IMAGES.20remediation

## Zulip Server 8.x series

### Zulip Server 8.5

_Released 2024-07-31_

- Fixed failures installing/upgrading Debian systems by removing the
  Apache Arrow apt repository as a dependency, which suffers from an
  annual problem with expired GPG signatures.
- Improved documentation for upgrading the Ubuntu version.
- Fixed `manage.py register_server --rotate-key` crashing without
  having written its secrets if the `zulip` user had permission to write
  to `/etc/zulip/zulip-secrets.conf`, but not its parent directory.
- Fixed client-provided HTTP authentication headers being incorrectly
  forwarded in S3 requests, causing authentication errors.
- Removed the Gitter data import tool (Gitter no longer exports data
  in the format it supported).
- Upgraded Python dependencies.
- Updated translations.

### Zulip Server 8.4

_Released 2024-05-09_

- Notably improved the performance of several common API endpoints.
- Fixed a regression in 8.3 which caused server errors when trying to view
  message edit history, for messages that had been moved after having previously
  edited or moved.
- Fixed a memory leak in the missed-message email worker.
- Improved documentation and support for [running the PostgreSQL service on a
  separate server](../production/postgresql.md#separate-postgresql-database).
- Added support for PostgreSQL streaming replication without wal-g or S3
  backups.
- Added support for including [warm-standby remote PostgreSQL
  servers](../production/postgresql.md#postgresql-warm-standby) in the
  PostgreSQL server list.
- Started always installing the version of `postgresql-client` which matches the
  PostgreSQL server’s version.
- Increased the visual prominence of reactions you have added/upvoted.
- The ‘default' topic visibility icon is no longer displayed in the inbox view,
  for a cleaner look.
- Fixed confusing wording in the [Alertmanager
  integration](https://zulip.com/integrations/alertmanager).
- Started allowing DMs to bots and to oneself, regardless if [DMs are in general
  restricted](https://zulip.com/help/restrict-direct-messages).
- Notices indicating that “push notifications are not working” are now
  considerably more robust to temporary networking failures reaching the mobile
  push notifications service.
- Improved startup time of Zulip services by only performing configuration
  checks once, rather than in every service at startup.
- Improved how timeouts function in potentially long-running requests.
- Added checks that `./manage.py register_server --rotate-key` can edit the
  secrets file before rotating the secret.
- Fixed sorting of “invited by” column in the invitations settings panel.
- Fixed several non-exploitable HTML injection bugs.
- Fixed a bug when “Direct messages” are collapsed in the left sidebar, which
  could cause a DM conversation to be incorrectly highlighted after navigating
  to a different conversation.
- Upgraded Python dependencies.
- Updated translations.

### Zulip Server 8.3

_Released 2024-03-19_

- **CVE-2024-27286:** Incorrectly preserved access when moving messages between
  streams.
- Added beta support for the upcoming Ubuntu 24.04 release.
- Added new DM search options to the compliant export tool.
- Added a helpful error page for installations trying to access “plan
  management” when they had not configured the mobile push notifications service
  yet.
- Added a
  [local-disk database backup](../production/export-and-import.md#streaming-backups-to-local-disk)
  option.
- Added the ability to store
  [incremental database backups](../production/system-configuration.md#backups_incremental).
- Improved performance of bulk-moving messages between streams by ~2x.
- Streamlined documentation for the Zulip server installer.
- Fixed the “Topics are required for this organization” pop-up incorrectly
  closing on some keypresses.
- Fixed the analytics cron job leaking its lock if unexpectedly interrupted
  (e.g., by a reboot).
- Fixed sorting by expiration date in the “Invites” settings panel.
- Fixed the gear menu staying open after clicking on “plan management”.
- Fixed a small visual issue with bot icons in the left sidebar DM section.
- Fixed installation with an existent but empty `zulip` database.
- Backported various developer tooling improvements.
- Upgraded dependencies.
- Updated translations, including new translations for Gujarati and Greek.

### Zulip Server 8.2

_Released 2024-02-16_

- Fixed an error reporting bug that caused an email to be sent to the
  server administrator each time that the server had a failed attempt
  to send a mobile push notification. This bug could cause a lot of
  error emails on servers that are registered with the [Mobile Push
  Notification Service][mobile-push], but are not signed up for a plan
  that includes access to this service, or not [uploading basic
  metadata][mobile-push-metadata] required to verify eligibility for
  free access to the service.
- Fixed several scroll position bugs encountered when entering a
  conversation view, most importantly when opening a direct message
  conversation.
- Fixed a minor bug in the organization settings UI.
- Improved rate-limiting logic to avoid errors when loading the app for some users.
- Adjusted memory usage configuration to reduce memory usage to avoid
  OOM kills on systems with close to 4GiB of RAM, and require less
  tuning for larger systems.
- Upgraded dependencies.
- Updated translations.

### Zulip Server 8.1

_Released 2024-01-24_

- CVE-2024-21630: Zulip version 8.0 and its betas had a bug affecting
  an unlikely permissions configuration where some user roles had
  permission to create reusable invitation links to join the
  organization, but lacked the permission to subscribe other users to
  streams. A user with such a role could incorrectly create an
  invitation link that subscribes new users to streams. This
  vulnerability is similar to CVE-2023-32677, but applies to multi-use
  invitations, not single-user invites.
- Fixed a fault-tolerance bug, where failing outgoing email
  authentication could cause other queue workers to not progress
  properly on low-memory Zulip servers.
- Added support for using PostgreSQL 16 as the database. See the
  [PostgreSQL upgrade
  documentation](../production/upgrade.md#upgrading-postgresql) if
  you’re interested in upgrading an existing server to newer
  PostgreSQL.
- Added support for explicitly deactivating a mobile push
  notifications registration.
- Added support for a new class of custom authentication hook.
- Improved the workflow for sending password reset emails to users
  imported from another chat app.
- Improved the file uploads integration to be compatible with S3
  alternatives that use a different URL addressing style.
- Improved the Terms of Service/Privacy Policy settings if no policies
  sidebar is configured.
- Fixed a bug preventing the incoming email integration from
  mentioning groups that everyone is allowed to mention.
- Fixed the data import tool crashing when processing delivered
  scheduled messages.
- Fixed buggy tooltips in the push notifications column of
  notification settings.
- Fixed minor UI bugs with the user group settings panel.
- Fixed minor UI bugs with the new compose box buttons.
- Fixed minor UI bugs with limiting guest user access to other users.
- Fixed incorrect alert words color in the dark theme.
- Fixed a few subtle bugs with the Zulip plan management login flow.
- Fixed a live-update bug involving user statuses enabled via the API.
- Fixed a configuration problem preventing the logrotate service from
  starting.
- Fixed a layout bug for the mobile help center navbar area affecting
  some servers.
- Fixed Slack data import tool corner cases involving shared users.
- Fixed mentions being incorrectly converted to silent mentions in DMs
  with bot users.
- Fixed an unexploitable HTML injection bug in the typeahead for
  configuring custom code playgrounds.
- Improved in-app documentation for following topics.
- Backported several documentation improvements.

### Zulip Server 8.0

_Released 2023-12-15_

#### Highlights

- New Inbox view shows all unread messages in a conveniently
  browsable experience, similar to the mobile home screen. It is an
  option for the user's home view.
- Added support for following a topic, with configurable notification
  settings for followed topics and flexible configuration options to
  automatically follow topics when sending a message or otherwise
  interacting with it, or when mentioned. New `Shift + N` keyboard
  shortcut navigates to the next unread followed topic.
- Added support for limiting user list access for guests.
- New @topic mentions support mentioning only users who have
  participated in a topic by sending a message or emoji reaction.
- Typing notifications now support streams with 100 or fewer
  subscribers.
- Clicking on a message in search views now directly takes the user to
  the target message, instead of starting a reply, since it's rare one
  wants to reply without full context.
- The left sidebar now allows collapsing the global views for users
  who want more space for streams and conversations.
- Added new unread count display style setting, controlling in which
  streams to display a numeric unread count or a simple dot unread
  indicator. Defaults to numeric counts in normal streams, but a dot
  indicator in muted streams.
- Added support for creating voice calls.
- Major visual design improvements in the message feed, search
  area/navbar, and left sidebar. The gear menu was replaced with three
  new redesigned menus: A help menu, a personal/avatar menu, and a
  more focused gear menu.
- Added thumbnails and lightbox player support for video links and
  video files uploaded directly in Zulip. Previously, Zulip only
  supported this for videos hosted by third-party platforms that
  provide an embedded player, like YouTube and Vimeo.
- The compose area was redesigned, with new formatting buttons for
  most message formatting features, including polls. Improved pasting
  URLs with text selected. Topic typeahead now indicates whether one
  would be creating a new topic, and user typeahead now shows pronouns
  if a pronoun custom profile field is configured.

#### Full feature changelog

- Redesigned the "invite users" modal to be more user-friendly.
- Redesigned file upload, including a cancel button, better
  drag-and-drop support, better message-edit handling, and many bug
  fixes.
- Redesigned managing groups to use a side-by-side panel UI similar to
  stream settings. This is an important step towards our upcoming
  support for groups-based permissions.
- Redesigned how very tall messages are condensed.
- Redesigned email confirmation page.
- Redesigned various settings panels to remove clutter and simplify
  the user experience.
- The LDAP integration now supports syncing user groups.
- The SCIM integration now supports syncing user roles.
- The recent view now indicates the date range it is displaying, and
  supports fetching more conversations and sorting by unread count.
- Added support for printing a message feed as a lightweight
  conversation export experience.
- Added support for muting bot users.
- Added support for multi-character emoji sequences and other modern
  emoji; Twitter emojiset now backfills missing emoji from the Google
  emojiset just like the Google blobs emojiset does.
- Added user profile tab for administrators to edit the profile.
- Added support for subscribing users in user profile streams tab.
- Added new permissions setting for who can create reusable invitation
  links.
- Added new setting for whether guest users should be displayed with
  "(guest)" appended to their name to highlight their status.
- Added new setting to configure the Jitsi server URL to use.
- Added new settings warnings for making a stream private that one is
  not subscribed to, and for archiving a stream used for automated
  notifications.
- Added new wizard for creating incoming webhook integration URLs.
- Added bulk-delete UI for drafts.
- Added new API endpoint for sending a test push notification, to
  support an upcoming mobile feature. Realms now have a UUID sent to
  the push notifications service to simplify migrating via
  export/import into a different server.
- Display settings was renamed to Preferences.
- "Default view" was renamed to "home view".
- The manage streams UI has a cleaner design for changing
  subscriptions, can now directly manage default streams, and has
  a cleaner UI for managing notification settings.
- Linkifiers and code playgrounds now use RFC 6570 compliant URL
  templates to specify the target URL.
- Linkifiers are now processed in a defined, editable order.
- Scheduled messages are now displayed when viewing the conversation
  where they will be sent.
- Message edit history has a Shift+H keyboard shortcut and is now
  accessed via the mouse exclusively by clicking on EDITED/MOVED
  notices, simplifying the main message actions popover.
- Users can now delete messages sent by bots that they control as
  though they had sent the message themselves.
- Simplified and clarified recipient bar inline topic editing.
- The compose/edit interfaces now disable formatting buttons in
  preview mode.
- The organization creation form now explicitly asks the user to
  choose a default language for the organization.
- Improved design for /todo widgets.
- Improved defaults for which portion of a topic to move when moving
  messages.
- Improved semantics and explanations of reactivating previously
  deactivated bot users.
- Improved over 100 help center articles, adding mobile documentation
  for many common workflows and a new indexing system for message
  formatting documentation.
- Improved onboarding hints for steps one might want to take before
  inviting users.
- Improved display for uploaded images that had been deleted.
- Improved content and styling for many tooltips across the web
  application, including several new "Copied!" tooltips.
- Improved configurability of outgoing email sender names.
- Improved the ability of a self-hosted server to tell the mobile apps
  whether mobile push notifications are working.
- Improved integrations: CircleCI, Gitea, GitHub, GitLab,
  Sentry. Regenerated integration screenshots to show the current
  visual design.
- Webhook integrations now return a 200 success status code when
  processing requests that match the format for an integration but
  where the specific event type is not implemented.
- New /health health check endpoint designed for reverse proxies in
  front of the Zulip server.
- Rewrote all popovers, fixing many bugs involving positioning, mobile
  web UI, and keyboard navigation.
- Rewrote message feed layout using CSS grid, fixing many subtle
  layout bugs.
- Fixed dozens of rare exceptions in the web application.
- Fixed email notifications incorrectly containing extra context
  messages when subscribed to email notifications for a stream.
- Fixed several longstanding performance issues both in the web
  application and the server, and a small memory leak.
- Fixed several subtle bugs in error reporting internals.
- Fixed multiple subtle deadlocks in database locking code.
- Fixed several subtle bugs in the compose box.
- Fixed LaTeX being misrendered in desktop, email and push notifications.
- Fixed several subtle internationalization bugs.
- Fixed multiple subtle linkification bugs.
- Fixed many subtle bugs in settings.
- Fixed nginx configuration for HTTP/3.
- Added explicit SAML configuration documentation for Authentik.
- Clarified dozens of ambiguous details and minor errors in API
  documentation.
- Reworked the main database indexes used to fetch messages.
- Reimplemented the internals of the audit logging system.
- Many structural improvements to the permission settings internals
  working towards permission settings being group-based.
- Many structural improvements to the web app codebase. About 25% of
  the web codebase is now TypeScript, most of the legacy Bootstrap
  code has been deleted, and most import cycles have been cut.
- Added new request parsing framework based on Pydantic 2.
- Upgraded many dependencies.

#### Upgrade notes for 8.0

- Installations using the [Mobile Push Notifications
  Service][mobile-push] now regularly upload [basic
  metadata][mobile-push-metadata] about the organizations hosted by
  the installation to the Mobile Push Notifications
  Service. Previously, basic metadata was uploaded only when uploading
  usage statistics was also enabled via the `SUBMIT_USAGE_STATISTICS`
  setting.
- This release contains several expensive migrations, most notably
  `0472_add_message_realm_id_indexes.py`,
  `0485_alter_usermessage_flags_and_add_index.py`, and
  `0486_clear_old_data_for_unused_usermessage_flags.py`. Migration
  `0486`, in particular, cleans up stale that should only be present
  on Zulip servers that were originally installed with Zulip 1.3.x or
  older. If your server has millions of messages, plan for the
  migrations in this release to take 15 minutes or more to complete.
- Minor: User group names starting with `@`, `role:`, `user:`, and
  various certain other special patterns are now forbidden. In the
  unlikely event that existing user groups have names matching these
  patterns, they will be automatically renamed on upgrade.
- The behavior of the `AUTH_LDAP_ADVANCED_REALM_ACCESS_CONTROL` has
  subtly changed. Previously, using this setting at all would block
  LDAP authentication in organizations that are configured to use LDAP
  authentication but not explicitly configured with advanced access
  controls. This behavior was removed to simplify hosting multiple
  organizations with different LDAP configuration preferences.

[mobile-push-metadata]: ../production/mobile-push-notifications.md#uploading-usage-statistics

## Zulip Server 7.x series

### Zulip Server 7.5

_Released 2023-11-16_

- CVE-2023-47642: Invalid metadata access for formerly subscribed streams.
  It was discovered by the Zulip development team that active users who had
  previously been subscribed to a stream incorrectly continued being able to use
  the Zulip API to access metadata for that stream. As a result, users who had
  been removed from a stream, but still had an account in the organization,
  could still view metadata for that stream (including the stream name,
  description, settings, and an email address used to send emails into the
  stream via the incoming email integration). This potentially allowed users to
  see changes to a stream’s metadata after they had lost access to the stream.
  This bug was present in all Zulip releases prior to Zulip Server 7.5.
- Fixed a bug where [backups](../production/export-and-import.md#backups) might
  be written using `postgresql-client-16`, which could not be straightforwardly
  restored into a Zulip instance, as the format is not backwards-compatible, and
  Zulip does not yet support PostgreSQL 16.
- Renamed the `reactivate_stream` management command to `unarchive_stream`, to
  match terminology in the app, and [documented
  it](https://zulip.com/help/archive-a-channel#unarchiving-archived-channels).
- Fixed a regression, introduced in 6.0, where users created via the API or LDAP
  would have English set as their language, ignoring the configured realm
  default.
- Improved [documentation on `AUTH_LDAP_ADVANCED_REALM_ACCESS_CONTROL`](../production/authentication-methods.md#restricting-ldap-user-access-to-specific-organizations).
- Improved error messages for subdomains being reserved versus being in use.
- Upgraded Python dependencies.

### Zulip Server 7.4

_Released 2023-09-15_

- CVE-2023-4863: Upgrade vulnerable `libwebp` dependency.
- Fixed a left sidebar layout bug affecting languages like Russian
  with very long translations of certain menu items.
- Fixed a bug in the reverse proxy misconfiguration warnings
  introduced in 7.2.
- Fixed a bug causing some exception report emails generated by the
  Zulip server to be unpleasantly verbose.
- Fixed the compose area “Enter sends” configuration incorrectly
  advertising “Enter” instead of “Return” on macOS systems.
- Fixed a CSS bug in the password reset form introduced in 7.3.
- Improved troubleshooting guide discussion of restarting services.
- Upgrade dependencies.

### Zulip Server 7.3

_Released 2023-08-25_

- CVE-2023-32678: Users who used to be subscribed to a private stream, and have
  since been removed from it, retained the ability to edit messages/topics and
  delete messages that they used to have access to, if other relevant
  organization permissions allowed these actions. For example, a user may have
  still been able to edit or delete their old messages they had posted in such a
  private stream.
- Fixed a bug, introduced in Zulip Server 7.0, which would cause uploaded files
  attached to some messages to be mistakenly deleted after some, but not all,
  messages linking to the uploaded file were deleted by the user. See our
  [blog post](https://blog.zulip.com/2023/08/25/uploaded-file-data-loss-incident/) for more details.
- Fixed a bug, introduced in Zulip Server 7.2 in the
  [operating system upgrade process](../production/upgrade.md#upgrading-the-operating-system),
  which would cause errors of the form
  `venv was not set up for this Python version`.
- Fixed a bug, introduced in Zulip Server 7.2, when the
  [email gateway](../production/email-gateway.md)
  was used in conjunction with a
  [reverse proxy](../production/reverse-proxies.md).
- Improved the performance of
  [resolving](https://zulip.com/help/resolve-a-topic) or
  [moving](https://zulip.com/help/move-content-to-another-topic) long topics.
- Fixed bad rendering of stream links in
  [stream descriptions](https://zulip.com/help/change-the-channel-description).
- Fixed broken and misaligned images in Zulip welcome emails.
- Fixed YouTube video previews to be ordered in the order they are linked, not
  reverse order.
- Upgraded Python requirements.
- Updated puppet dependencies.
- Improved the [Sentry integration](https://zulip.com/integrations/sentry),
  including making the “Test plugin” button in Sentry work properly.
- Reduced memory usage by replacing a custom error reporting handler with the
  default Django implementation. This will result in a slight change in the
  format of server exception emails. Such emails should be rare in most
  self-hosted systems; installations with a large amount of server exception
  volume should be using the
  [Sentry integration](../subsystems/logging.md#sentry-error-logging).
- Updated the
  [data export tool](../production/export-and-import.md#data-export)
  to handle bots created in very early versions of Zulip Server.
- Fixed a bug with the
  [data export tool](../production/export-and-import.md#data-export)
  and deleted users in group DMs.
- Added a `./manage.py reactivate-stream` command to reactivate archived
  streams.
- Fixed links in the documentation to
  [Modify Zulip](../production/modify.md)
  and
  [Upgrade Zulip](../production/upgrade.md)
  pages.
- Linked the documentation on how to
  [host multiple Zulip](../production/multiple-organizations.md)
  organizations on one server.
- Fixed missing images in documentation for the
  [“XKCD” bot](https://zulip.com/integrations/xkcd).
- Fixed “Back to login page” button alignment in the desktop app.
- Added a reference to
  [PostgreSQL upgrades](../production/upgrade.md#upgrading-postgresql)
  in the
  [release upgrade](../production/upgrade.md#upgrading-to-a-release)
  section.
- Clarified that PostgreSQL versions must match in
  "[Restoring backups](../production/export-and-import.md#restoring-backups)"
  section, and explain how to do that.
- Reformatted Changelog.

### Zulip Server 7.2

_Released 2023-07-05_

- Started logging a more accurate, detailed, and actionable error messages when
  [common reverse proxy misconfigurations][proxies] are detected.

- Improved [reverse proxy documentation][proxies] to clarify that trust of
  `X-Forwarded-Proto` is also necessary.

- Removed [reverse proxy][proxies] nginx configuration files when the
  [`loadbalancer.ips`](../production/system-configuration.md#ips)
  setting has been unset.
- Improved error-handling of scheduled emails, so they cannot attempt infinite
  deliveries of a message with no recipients.
- Fixed a bug with the
  [PGroonga integration](../subsystems/full-text-search.md#multi-language-full-text-search)
  that would cause the PostgreSQL server to crash when a search was run.
- Fixed a bug that would cause some messages not to be marked as read.
- Fixed a bug that still showed file-upload banners after re-opening the compose
  box.
- Fixed a bug that prevented file uploads with very unusual file names.
- Adjusted the bot icon to make it more visible on the light theme.
- Fixed minor rendering issues on the “press enter to send” indicator.
- Fixed the scrollbar behavior on the stream settings page.
- Improved error reporting when a Slack token fails to validate during
  [import](https://zulip.com/help/import-from-slack#export-your-slack-data),
  such as a token having too few permissions.
- Added support for IPv6
  [nameservers in the nginx configuration](../production/system-configuration.md#nameserver).
- Updated translations.

[proxies]: ../production/reverse-proxies.md#configuring-zulip-to-trust-proxies

### Zulip Server 7.1

_Released 2023-06-13_

- Added checks to check that Zulip is being installed on a
  [supported CPU and OS architecture](../production/requirements.md).
- Improved error-handling around the
  [`upgrade-postgresql`](../production/upgrade.md#upgrading-postgresql)
  tool.
- Fixed a couple bugs in database migrations as part of the upgrade that could
  cause the upgrade to fail to complete.
- Fixed a bug where
  [scheduled messages](https://zulip.com/help/schedule-a-message) with `@all`
  would fail to send.
- Fixed a bug which would sometimes cause the `j` and `k` keys to not be able to
  be typed in the compose box.
- Fixed anonymous access to the “download” link on images in
  [public-access streams](https://zulip.com/help/public-access-option).
- Changed the default DNS resolver in nginx’s configuration to match the
  system’s; this fixes deployments which use the
  [S3 storage backend](../production/upload-backends.md)
  and did not run `systemd-resolved`, like Docker and some versions of Debian.
- Updated several pieces of documentation.
- Updated translations, including new translations for Luri (Bakhtiari),
  Brazilian Portuguese, and Tagalog.

### Zulip Server 7.0

_Released 2023-05-31_

#### Highlights

- Many significant visual changes as part of Zulip's ongoing redesign
  project, including message feed headers, background color, mention
  colors, dates and times, compose box banners, icons, and
  tooltips. Many further improvements are planned for future releases.
- Added support for unmuting a topic in a muted stream, previously the
  4th most upvoted GitHub issue.
- Redesigned the permissions settings for message editing, topic
  editing, and moving topics to have a cleaner model.
- New compose box features: Scheduling a message to be sent later, a
  nicer stream picker, and the ability to switch between stream and
  private messages.
- Numerous improvements to the help center, including documentation
  for how to complete many common tasks in the Zulip mobile apps.
- Redesigned the interface and permissions model for moving topics to
  be independent from message content editing, providing a cleaner
  experience and better configurability.
- Renamed "Private messages" to "Direct messages" across the user
  interface, including search operators. We expect further API changes
  to be integrated gradually over coming releases due to backwards
  compatibility considerations.
- Added a new personal privacy setting for to what extent the user's
  email address should be shared with other users in the organization;
  previously this was solely controlled by organization
  administrators. This is presented to the user during account
  creation, including for users imported from other chat products.
- Added support for the upcoming Debian 12 release.

#### Full feature changelog

- Added full support for using JWT authentication to integrate Zulip
  with another application.
- Added support for SAML Single-Logout initiated by the Zulip server
  (SP-initiated Single Logout).
- Added new stream setting controlling which users can remove other
  subscribers from the stream.
- Added new setting to control when messages are marked as read when
  scrolling.
- Added notification bot messages when another user adds you to or
  removes you from a user group.
- Added additional confirmation dialogs for actions deserving caution,
  including marking all messages as read, removing the last user from a
  private stream, and disabling all notifications for direct messages.
- Added support for PostgreSQL 15, and removed support for PostgreSQL 11.
- Added new `z` keyboard shortcut to view a message in context.
- Added new `=` keyboard shortcut to upvote an existing emoji reaction.
- Changed the `s` keyboard shortcut to be a toggle, replacing the
  previous model that required both `s` and `S` keyboard shortcuts.
- Clarified automated notifications when moving and resolving topics.
- New webhook integrations: Rundeck.
- Reworked linkifiers to use URL templates for the URL patterns.
- Improved left sidebar to show more topics within the current stream,
  and more private message conversations, especially when many are
  unread.
- Reworked the internals of the main message feed scrollbar, fixing
  several longstanding bugs.
- Improved many interaction details in the settings subsystem,
  including how files are uploaded, hover behaviors, etc.
- Improved the logged out experience to suggest logging in to see more
  streams in the left sidebar.
- Improved many subtle details of compose box autocomplete, file
  uploads, and error handling. Browser undo now works more
  consistently in the compose box.
- Improved subscriber management in stream settings to support sorting
  users and seeing their user cards after a click.
- Improved previously unspecified behavior when multiple overlapping
  linkifiers applied to syntax within a message.
- Improved subject lines for email notifications in topics that have
  been resolved so that email clients will thread them with the
  pre-resolution topic.
- Improved how the Slack data import tool handles Slack threads.
- Improved the Slack incoming integration's handling of fancier Slack
  syntax.
- Improved notification format for most Git integrations.
- Improved onboarding emails with better content and links to guides.
- Improved how uploaded files are served with the S3 file uploads
  backend to better support browser caching.
- Improved the instructions for data imports from third-party tools to
  be much more detailed.
- Improved the web application's main loading indicator.
- Improved the visuals of todo and poll widgets.
- Improved the content of onboarding emails.
- Improved default for whether to include the Zulip realm name in
  the subject line of email notifications.
- Improved rendering format for emoji inside headings.
- Improved performance of rendering message views.
- Improved capabilities of compliance exports, including new CSV format.
- Fixed missing localization for dates/times in the message feed.
- Fixed a subtle issue causing files uploaded via the incoming email
  gateway to not be viewable.
- Fixed a subtle compose box issue that could cause a message to be
  sent twice.
- Fixed several subtle bugs involving messages that failed to send.
- Fixed several subtle bugs in message feed loading and rendering.
- Fixed several subtle live-update bugs involving moving messages.
- Fixed several error handling bugs in the message edit UI.
- Fixed an issue where newly created users could get email
  notifications for messages from Welcome Bot.
- Fixed an issue the management command to garbage-collect uploaded
  files that are no longer used in a message was not running in cron.
- Fixed noticeable lag when marking messages as unread in the web app.
- Fixed a bug that could cause duplicate mobile push notifications.
- Fixed several error handling issues with the data export process.
- Fixed several subtle issues affecting certain container runtimes.
- Added support for configurable hooks to be run when upgrading the
  Zulip server.
- Added support for using TLS to secure the RabbitMQ connection.
- The Zulip API now includes a `ignored_parameters_unsupported` field
  to help client developers debug when they are attempting to use a
  parameter that the Zulip server does not support.
- Migrated web application error reporting to use Sentry.
- Significant portions of the original Bootstrap CSS framework have
  been deleted. This is an ongoing project.
- Converted many JavaScript modules to TypeScript.
- Reorganized the codebase, with new web/, help/, and api_docs/
  top-level directories.
- Upgraded many third-party dependencies, including to Django 4.2 LTS.

#### Upgrade notes for 7.0

- When the [S3 storage backend](../production/upload-backends.md) is used for
  storing file uploads, those contents are now fetched by nginx, cached locally
  on the server, and served to clients; this lets clients cache the contents,
  and saves them a redirect. However, it may require administrators adjust the
  size of the server's cache if they have a large deploy; see the
  [documentation](../production/upload-backends.md#s3-local-caching).
- Removed the `application_server.no_serve_uploads` setting in
  `/etc/zulip/zulip.conf`, as all uploads requests go through Zulip now.
- Installations using the previously undocumented [JWT authentication
  feature](../production/authentication-methods.md#json-web-tokens-jwt) will
  need to make minor adjustments in the format of JWT requests; see the
  documentation for details on the new format.
- High volume log files like `server.log` are now by default retained
  for 14 days, configured via the `access_log_retention_days`
  [deployment
  option](../production/system-configuration.md). This
  replaces a harder to understand size-based algorithm that was not
  easily configurable.
- The URL patterns for
  [linkifiers](https://zulip.com/help/add-a-custom-linkifier) have
  been migrated from a custom format string to RFC 6570 URL
  templates. A database migration will automatically migrate existing
  linkifiers correctly in the vast majority of cases, but some fancier
  linkifiers may require manual adjustment to generate correct URLs
  following this upgrade.
- PostgreSQL 11 is no longer supported; if you are currently using it, you will
  need to [upgrade PostgreSQL](../production/upgrade.md#upgrading-postgresql)
  before upgrading Zulip.
- Installations that deploy Zulip behind a [reverse proxy][reverse-proxy-docs]
  should make sure the proxy is configured to set the `X-Forwarded-Proto` HTTP
  header, and that [`loadbalancer.ips` is accurate][loadbalancer-ips] for the
  reverse proxy's IP; the documentation has updated its example configurations.
- Zulip's Twitter preview integration has been disabled due to Twitter
  desupporting the API that it relied on.

[reverse-proxy-docs]: ../production/reverse-proxies.md
[loadbalancer-ips]: ../production/reverse-proxies.md#configuring-zulip-to-trust-proxies

## Zulip Server 6.x series

### Zulip Server 6.2

_Released 2023-05-19_

- CVE-2023-28623: Fixed a vulnerability that would allow users to sign up for a
  Zulip Server account with an unauthorized email address, despite the server
  being configured to require that email addresses be in LDAP. Specifically, if
  the organization permissions don't require invitations to join, and the only
  configured authentication backends were `ZulipLDAPAuthBackend` and some other
  external authentication backend (any aside from `ZulipLDAPAuthBackend` and
  `EmailAuthBackend`), then an unprivileged remote attacker could have created a
  new account in the organization with an arbitrary email address in their
  control that was not in the organization's LDAP directory.
- CVE-2023-32677: Fixed a vulnerability which allowed users to invite new users
  to streams when inviting them to the server, even if they did not have
  [permission to invite existing users to streams](https://zulip.com/help/configure-who-can-invite-to-channels).
  This did not allow users to invite others to streams that they themselves were
  not a member of, and only affected deployments with the rare configuration of
  a permissive
  [realm invitation policy](https://zulip.com/help/restrict-account-creation#change-who-can-send-invitations)
  and a strict
  [stream invitation policy](https://zulip.com/help/configure-who-can-invite-to-channels).
- Fixed a bug that could cause duplicate push notifications when using the
  mobile push notifications service.
- Fixed several bugs in the Zulip server and PostgreSQL version upgrade
  processes.
- Fixed multiple Recent conversations display bugs for private message
  conversations.
- Fixed the left sidebar stream list exiting “more topics” during background
  re-rendering, and a related rendering bug.
- Fixed a bug where uploaded files sent via the email gateway were not correctly
  associated with the message’s sender.
- Improved error handling for certain puppet failures.
- Silenced a distracting `caniuse browserlist` warning in install/upgrade
  output.
- Simplified UI for inviting new users to make it easy to select the default
  streams.
- Fixed GPG check error handling for PGroonga apt repository.
- Documented how to manage email address changes when using the LDAP backend.
- Documented how to use SMTP without authentication.
- Documented that the Zulip mobile/desktop apps now only support Zulip Server
  4.0 and newer (released 22 months ago), following our 18-month support policy.
- Extracted the documentation on modifying Zulip to a dedicated page.
- Added a new `send_welcome_bot_message` management command, to allow the
  sysadmin to send Welcome Bot messages manually after a data import.
- Added new `RABBITMQ_USE_TLS` and `RABBITMQ_PORT` settings for installations
  wanting to configure the RabbitMQ connection with a remote RabbitMQ host.
- Added a new `timesync` deployment option to allow installations to override
  Zulip’s default of `chrony` for time synchronization.
- Upgraded dependencies for security and bug fixes.

### Zulip Server 6.1

_Released 2023-01-23_

- Fixed a bug that caused the web app to not load on Safari 13 and lower;
  affected users would only see a blank page.
- Recent conversations now displays the “Participants” column for private
  messages too.
- Fixed minor bugs in “Recent conversations” focus and re-rendering.
- Fixed bugs that caused some unicode emoji to be incorrectly unavailable.
- Fixed subtle display bugs rendering the left sidebar.
- Fixed a bug causing the message feed to briefly show a “no matching messages”
  notice while loading.
- Fixed a double escaping display bug when displaying user names in an error
  notice.
- Fixed an unhandled exception when displaying user cards if the current user
  has an invalid timezone configured.
- Fixed a subtle interaction bug with the compose box preview widget.
- Added a workaround for a bug in Chromium affecting older versions of the Zulip
  desktop app that would cause horizontal lines to appear between messages.
- Stopped clipping the tops of tall characters in stream and topic names.
- Use internationalized form of “at” in message timestamps.
- Updated translations.
- Fixed the “custom” value for the
  “[delay before sending message notification emails](https://zulip.com/help/email-notifications)”
  setting.
- Fixed an error which prevented users from changing
  [stream-specific notification settings](https://zulip.com/help/channel-notifications#configure-notifications-for-a-single-channel).
- Fixed the redirect from `/apps` to https://zulip.com/apps/.
- Started preserving timezone information in
  [Rocket.Chat imports](https://zulip.com/help/import-from-rocketchat).
- Updated the Intercom integration to return success on `HEAD`
  requests, which it uses to verify its configuration.
- Documented how each [rate
  limit](../production/securing-your-zulip-server.md#6-understand-zulips-rate-limiting-system)
  category is used.
- Documented the `reset_authentication_attempt_count` command for when users
  lock themselves out.
- Documented the
  [full S3 bucket policy](../production/upload-backends.md#s3-bucket-policy)
  for avatar and uploads buckets.
- Clarified what the `--email` value passed to the installer will be used for.
- Hid harmless "non-existent database" warnings during initial installation.
- Forced a known locale when upgrading PostgreSQL, which avoids errors when
  using some terminal applications.
- Verified that PostgreSQL was running after upgrading it, in case a previous
  try at an upgrade left it stopped.
- Updated custom emoji migration 0376 to be a single SQL statement, and no
  longer crash when no active owners were found.
- Replaced `transifex-client` internationalization library with new
  `transifex-cli`.
- Began respecting proxy settings when installing `shellcheck` and `shfmt`
  tools.
- Fixed the invitation code to signal a user data validation error, and not a
  server error, if an invalid “invite as” value was given.
- Renamed internal exceptions to end with `Error`.

### Zulip Server 6.0

_Released 2022-11-17_

#### Highlights

- Users can now mark messages as unread.
- Added support for viewing read receipts, along with settings
  allowing both organizations and individual users to disable them.
- Added new compose box button to navigate to the conversation being
  composed to, when that is different from the current view.
- Added a scroll-to-bottom button, analogous to the `End` shortcut,
  that appears only when scrolling using the mouse.
- Added support for up to 2 custom profile fields being highlighted in
  a user's profile summary popover, and added support for a new
  Pronouns custom field type designed to take advantage of
  it. Redesigned the custom profile fields administrative UI.
- Redesigned the left sidebar to better organize pinned and inactive
  streams, highlight topics where the user was mentioned, and better
  advertise streams that the current user can subscribe to.
- Redesigned the private messages experience in the left sidebar to
  make browsing conversations more ergonomic, with a similar usage
  pattern to browsing the topics within a stream.
- Improved "Recent topics" and renamed it to "Recent conversations"
  with the addition of including private messages in the view. The
  timestamp links now go to the latest message in the topic, arrow key
  navigation was improved, topics containing unread mentions are now
  highlighted, as well as many other bug fixes or subtle improvements.
- Messages containing 3 or fewer emoji reactions now display the names
  of reacting users alongside the emoji. This eliminates the need to
  mouse over emoji reactions to find out who reacted in the vast
  majority of cases.
- Replaced the previous "Unavailable" status with a "Go invisible" feature
  that is more useful and intuitive.
- The right sidebar now displays user status messages by default, with
  an optional compact design available.
- The [public access option][public-access-option] was enhanced to
  skip the login page by default, support switching themes and
  languages, and add many other UI improvements.
- Incoming webhook integrations now support filtering which classes of events
  are sent into Zulip; this can be invaluable when the third-party service
  doesn't support configuring which events to send to Zulip.
- Added support for Ubuntu 22.04.
- Removed support for Debian 10 and PostgreSQL 10 due to their
  approaching end-of-life upstream.
- New integrations: Azure DevOps, RhodeCode, wekan.

[public-access-option]: https://blog.zulip.com/2022/05/05/public-access-option/

#### Full feature changelog

- Redesigned the message actions popover to be better organized.
- Redesigned moving messages to have a cleaner, more consistent UI that is no
  longer combined with the message editing UI. One can now choose to send
  automated notices when moving messages within a stream, not only between
  streams.
- Redesigned full user profiles to have a cleaner look and also
  display user IDs, which can be important when using the API. Users
  can now administer bot stream subscriptions from the bot's full
  profile.
- Redesigned the gear menu to display basic details about the Zulip
  organization, server, and its version.
- Redesigned several organization settings pages to have more
  consistent design.
- Redesigned the footer for self-hosted Zulip servers. The footer now has just a
  few key links, rather than being almost identical to the footer for the
  zulip.com website.
- Redesigned the 500 error pages for self-hosted Zulip servers to be
  clearer and link to the Zulip server troubleshooting guide.
- Redesigned the interface for configuring message editing and
  deletion permissions to be easier to understand.
- Added support for emoji added in unicode versions since 2017, which
  had previously been unavailable in Zulip. Users using the deprecated
  "Google blobs" emoji set are automatically migrated to the modern
  "Google" emoji set. The "Google blobs" emoji set remains available
  for users who prefer it, with any new emoji that were added to the
  Unicode standard since 2017 displayed in the modern "Google" style.
- Added support for changing the role of bots in the UI; previously,
  this was only possible via the API.
- Added confirmation modals for various destructive actions, such as
  deactivating bots.
- Added new summary statistics on the organization analytics
  page. Fixed several bugs with the display of analytics graphs.
- Added support for administrators sending a final email to a user as
  part of deactivating their Zulip account.
- Added API endpoint to get a single stream by ID.
- Added beta support for user groups to have subgroups, and for some
  permissions settings to be managed using user groups. Over the
  coming releases, we plan to migrate all Zulip permissions settings
  to be based on this more flexible groups-based system. We currently
  expect this migration to be fully backwards-compatible.
- Added a new compliance export management command.
- Zulip's automated emails use the `X-Auto-Response-Suppress` header
  to reduce auto-responder replies.
- Changed various icons to be more intuitive. The bell-based icon for
  muted topics has been replaced by a more standard muted speaker icon.
- Reworked how a new user's language is set to prefer their browser's
  configured language over the organization's configured
  language. This organization-level setting has been renamed to
  "Language for automated messages and invitation emails" to reflect
  what it actually does following this change.
- Organized the Drafts panel to prioritize drafts matching the current
  view.
- Added an automated notification to the "stream events" topic when
  changing a stream's privacy settings.
- Added support for conveniently overriding the default rate-limiting rules.
- Improved the search typeahead to show profile pictures for users.
- Improved typeahead matching algorithm for stream/user/emoji names
  containing multiple spaces and other corner cases.
- Improved the help center, including better display of keyboard
  shortcuts, mobile documentation for common workflows and many polish
  improvements.
- Improved API documentation, including a new page on roles and
  permissions, an audit to correct missing **Changes** entries, and
  new documentation for several previously undocumented endpoints.
- Improved Python static type-checking to make use of Django stubs for
  `mypy`, fixing many minor bugs in the process.
- Improved RealmAuditLog to cover several previously unauditable changes.
- Improved the experience for users who have not logged in for a long
  time, and receive an email or push notification about a private
  message or personal mention. These users are now automatically soft
  reactivated at the time of the notification, for a smoother
  experience when they log in.
- Improved the Tornado server-to-client push system's sharding system
  to support realm regular expressions and experimental support for
  splitting a single realm across multiple push server processes.
- Improved user deactivation modal to provide details about bots and
  invitations that will be disabled.
- Improve matching algorithm for left sidebar stream filtering.
- Improved several integrations, including CircleCI, Grafana, Harbor,
  NewRelic, and the Slack compatible incoming webhook. Git webhooks
  now use a consistent algorithm for choosing shortened commit IDs to
  display.
- Improved mention typeahead and rendering for cases where mention
  syntax appears next to symbols.
- Improved browser window titles used by the app to be clearer.
- Improved the language in message notification emails explaining
  why the notification was sent.
- Improved interface for accessing stream email addresses.
- Reordered the organization settings panels to be more intuitive.
- Increased timeout for processing slow requests from 20s to 60s.
- Removed the "user list in left sidebar in narrow windows" setting.
- Removed limits that prevented replying to Zulip email notifications multiple
  times or, several days after receiving them.
- Fixed numerous bugs and performance issues with the Rocket.Chat data
  import tool. Improved importing emoji from Slack.
- Fixed several bugs where drafts could fail to be saved.
- Fixed a bug where copy-paste would incorrectly copy an entire message.
- Fixed the app's main loading page to not suggest reloading until
  several seconds have passed.
- Fixed multiple bugs that could cause the web app to flood the server
  with requests after the computer wakes up from suspend.
- Fixed a bug where public streams imported from other chat systems
  could incorrectly be configured as public streams without shared
  history, a configuration not otherwise possible in Zulip.
- Fixed several subtle bugs involving editing custom profile field
  configuration.
- Fixed several bugs involving compose box keyboard shortcuts.
- Fixed dozens of settings UI interaction design bugs.
- Fixed subtle caching bugs in the URL preview system.
- Fixed several rare race conditions in the server implementation.
- Fixed many CSS corner cases issues involving content overflowing containers.
- Fixed entering an emoji in the mobile web app using an emoji
  keyboard.
- Fixed Enter being processed incorrectly when inputting a character
  into Zulip phonetically via an IME composing session.
- Fixed several subtle bugs with confirmation links.
- Fixed a subtle performance issue for full-text search for uncommon words.
- Fixed the estimator for the size of public data exports.
- Fixed "mark all as read" requiring a browser reload.
- Major improvements to our documentation for setting up the development
  environment and for joining the project as a new contributor.
- Extracted several JavaScript modules to share code with the mobile
  app.
- Replaced several Python linters with Ruff, an incredibly fast
  Python linter written in Rust.
- Upgraded many third-party dependencies including Django 4.1, and
  substantially modernized the Python codebase.

#### Upgrade notes for 6.0

- Installations using [docker-zulip][docker-zulip] will need to [upgrade
  PostgreSQL][docker-zulip-upgrade-database] before upgrading to Zulip
  6.0, because the previous default of PostgreSQL 10 is no longer
  supported by this release.
- Installations using the AzureAD authentication backend will need to
  update `/etc/zulip/zulip-secrets.conf` after upgrading. The
  `azure_oauth2_secret` secret was renamed to
  `social_auth_azuread_oauth2_secret`, to match our other external
  authentication methods.
- This release contains an expensive migration,
  `0419_backfill_message_realm`, which adds data to a new `realm`
  column in the message table. Expect it to run for 10-15 minutes per
  million messages in the database. The new column is not yet used in
  this release, so this migration can be run in the background for
  installations hoping to avoid extended downtime.
- Custom profile fields with "Pronouns" in their name and the "short
  text" field type were converted to the new "Pronouns" field type.

[docker-zulip-upgrade-database]: https://github.com/zulip/docker-zulip/#upgrading-zulipzulip-postgresql-to-14

## Zulip Server 5.x series

### Zulip Server 5.7

_Released 2022-11-16_

- CVE-2022-41914: Fixed the verification of the SCIM account
  management bearer tokens to use a constant-time comparator. Zulip
  Server 5.0 through 5.6 checked SCIM bearer tokens using a comparator
  that did not run in constant time. For organizations with SCIM
  account management enabled, this bug theoretically allowed an
  attacker to steal the SCIM bearer token, and use it to read and
  update the Zulip organization’s user accounts. In practice, this
  vulnerability may not have been practical or exploitable. Zulip
  Server installations which have not explicitly enabled SCIM are not
  affected.
- Fixed an error with deactivating users with `manage.py sync_ldap_user_data`
  when `LDAP_DEACTIVATE_NON_MATCHING_USERS` was enabled.
- Fixed several subtle bugs that could lead to browsers reloading
  repeatedly when the server was updated.
- Fixed a live-update bug when changing certain notifications
  settings.
- Improved error logs when sending push notifications to the push
  notifications service fails.
- Upgraded Python requirements.

### Zulip Server 5.6

_Released 2022-08-24_

- CVE-2022-36048: Change the Markdown renderer to only rewrite known
  local links as relative links, rather than rewriting all local
  links. This fix also protects against a vulnerability in the Zulip
  mobile app (CVE-2022-35962).
- Added hardening against timing attacks to an internal authentication check.
- Improved documentation for hosting multiple organizations on a server.
- Updated dependencies.
- Updated translations.

### Zulip Server 5.5

_Released 2022-07-21_

- CVE-2022-31168: Fix authorization check for changing bot roles. Due
  to an incorrect authorization check in Zulip Server 5.4 and all prior
  releases, a member of an organization could craft an API call that
  would grant organization administrator privileges to one of their bots.
- Added new options to the `restore-backup` tool to simplify restoring
  backups on a system with a different configuration.
- Updated translations, including major updates to the Mongolian and
  Serbian translations.

### Zulip Server 5.4

_Released 2022-07-11_

- CVE-2022-31134: Exclude private file uploads from [exports of public
  data](https://zulip.com/help/export-your-organization#export-data-in-an-importable-format).
  We would like to thank Antoine Benoist for bringing this issue to our attention.
- Upgraded python requirements.
- Improved documentation for load balancers to mention CIDR address
  ranges.
- Documented an explicit list of supported CPU architectures.
- Switched `html2text` to run as a subprocess, rather than a Python
  module, as its GPL license is not compatible with Zulip’s.
- Replaced `markdown-include` python module with a reimplementation,
  as its GPL license is not compatible with Zulip’s.
- Relicensed as GPL the `tools/check-thirdparty` developer tool which
  verifies third-party licenses, due to a GPL dependency by way of
  `python-debian`.
- Closed a potential race condition in the Tornado server, with events
  arriving at exactly the same time as request causing server errors.
- Added a tool to help automate more of the release process.

### Zulip Server 5.3

_Released 2022-06-21_

- CVE-2022-31017: Fixed message edit event exposure in
  protected-history streams.
  Zulip allows a stream to be configured as [private with protected
  history](https://zulip.com/help/channel-permissions#private-channels),
  which means that new subscribers should only see messages sent after
  they join. However, due to a logic bug in Zulip Server 2.1.0 through
  5.2, when a message was edited, the server would incorrectly send an
  API event that included both the edited and old content of the
  message to all of the stream’s current subscribers, regardless of
  whether they could see the original message. The impact of this
  issue was reduced by the fact that this API event is ignored by
  official clients, so it could only be observed by a user using a
  modified client or their browser’s developer tools.
- Adjusted upgrade steps to cause servers using PostgreSQL 14 to
  upgrade to PostgreSQL 14.4, which fixes an important potential
  database corruption issue.
- Upgraded the asynchronous request handling to use Tornado 6.
- Fixed a crash when displaying the error message for a failed attempt
  to create a stream.
- Optimized the steps during `upgrade-zulip`, to reduce the amount of
  server downtime.
- Added a `--skip-restart` flag to `upgrade-zulip` which prepares the
  new version, but does not restart the server into it.
- Stopped mirroring the entire remote Git repository directly into
  `/srv/zulip.git`. This mirroring removed local branches and confused
  the state of previous deployments.
- Fixed a bug which could cause the `delete_old_unclaimed_attachments`
  command-line tool to remove attachments that were still referenced
  by deleted (but not yet permanently removed) messages.
- Stopped enabling `USE_X_FORWARDED_HOST` by default, which was
  generally unneeded; the proxy documentation now clarifies when it is
  necessary.
- Fixed the nginx configuration to include the default system-level
  nginx modules.
- Only attempt to fix the `certbot` SSL renewal configuration if HTTPS
  is enabled; this addresses a regression in Zulip Server 5.2, where
  the upgrade would fail if an improperly configured certificate
  existed, but was both expired and not in use.
- Improved proxy and database backup documentation.

### Zulip Server 5.2

_Released 2022-05-03_

- Fixed a performance regression in the UI, introduced in 5.0, when
  opening the compose box.
- Fixed a bug which could intermittently cause URL previews to fail,
  if Zulip was being run in Docker or in low-memory environments.
- Fixed an issue which would cause PostgreSQL 10 and PostgreSQL 11 to
  attempt to write each WAL log to S3, even if S3 WAL
  backups/replication were not configured.
- Fixed an issue which prevented the SCIM integration from
  deactivating users.
- Fixed a bug that resulted in an “You unsubscribed” notice
  incorrectly appearing when new messages arrived in a topic being
  viewed via a “near” link.
- Fixed digest emails being incorrectly sent if a user was deactivated
  after the digest was enqueued but before it was processed.
- Fixed warning about `EMAIL_HOST_PASSWORD` being unset when
  explicitly set to empty.
- Fixed incomplete tracebacks when timeouts happen during Markdown
  rendering.
- Fixed some older versions of Zulip Server not being considered when
  comparing for the likely original version of `settings.py`.
- Stopped using the `database_password` if it is set but
  `database_user` is not.
- Stopped trying to fix LetsEncrypt certificate configuration if they
  were not currently in use.
- Sorted and prettified the output of the
  `check-database-compatibility` tool.
- Split the large `zerver/lib/actions.py` file into many files under
  `zerver/actions/`. This non-functional change was backported to
  ensure it remains easy to backport other changes.
- Updated documentation to reflect that current mobile apps are only
  guaranteed to be compatible with Zulip Server 3.0 and later; they
  may also work with earlier versions, with a degraded experience.

### Zulip Server 5.1

_Released 2022-04-01_

- Fixed upgrade bug where preexisting animated emoji would still
  always animate in statuses.
- Improved check that prevents servers from accidentally downgrading,
  to not block upgrading servers that originally installed Zulip
  Server prior to mid-2017.
- Fixed email address de-duplication in Slack imports.
- Prevented an extraneous scrollbar when a notification banner was
  present across the top.
- Fixed installation in LXC containers, which failed due to `chrony`
  not being runnable there.
- Prevented a "push notifications not configured" warning from
  appearing in the new user default settings panel even when push
  notifications were configured.
- Fixed a bug which, in uncommon configurations, would prevent Tornado
  from being restarted during upgrades; users would be able to log in,
  but would immediately be logged out.
- Updated translations.

### Zulip Server 5.0

_Released 2022-03-29_

#### Highlights

- New [resolve topic](https://zulip.com/help/resolve-a-topic) feature
  allows marking topics as ✔ completed. It’s a lightweight way to
  manage a variety of workflows, including support interactions,
  answering questions, and investigating issues.
- Administrators may enable the option to create [web-public
  streams](https://zulip.com/help/public-access-option). Web-public
  streams can be viewed by anyone on the Internet without creating an
  account in your organization.
- Users can now select a status emoji alongside their status
  message. Status emoji are shown next to the user's name in the
  sidebars, message feed, and compose box. Animated status emoji will
  only animate on hover.
- Redesigned the compose box, adding formatting buttons for bold,
  italics and links as well as visual improvements. New button for
  inserting global times into your message.
- Redesigned "Stream settings" to be much more usable, with separate
  tabs for personal settings, global settings, and membership, and
  more consistent style with the rest of Zulip's settings.
- Stream creation was redesigned with a much cleaner interface,
  especially for selecting initial subscribers.
- Redesigned "Full user profile" widget to show the user's stream and
  user group subscriptions. Administrators can unsubscribe a user from
  streams directly from their full profile.
- Reorganized personal and organization settings to have clearer
  labels and make it easier to find privacy settings.
- Organization administrators can now configure the default personal
  preference settings for new users joining the organization.
- Most permissions settings now support choosing which roles have the
  permission, rather than just allowing administrators or everyone.
- Permanent links to conversations now correctly redirect if the
  target message has been moved to a new stream or topic.
- Added a data import tool for migrating from Rocket.Chat. Mattermost
  data import now supports importing uploaded files.
- Improved handling of messages containing many images; now up to 20
  images can be previewed in a single message (up from 5), and a new
  grid layout will be used.
- OpenID Connect joins SAML, LDAP, Google, GitHub, Azure Active
  Directory, and more as a supported Single Sign-On provider.
- SAML authentication now supports syncing custom profile
  fields. Additionally, SAML authentication now supports automatic
  account creation and IdP-initiated logout.
- Added SCIM integration for synchronizing accounts with an external
  user database.
- Added support for installation on ARM platforms (including Mac M1).
- Removed support for Ubuntu 18.04, which no longer receives upstream
  security support for key Zulip dependencies.

#### Upgrade notes for 5.0

- This release contains a migration, `0009_confirmation_expiry_date_backfill`,
  that can take several minutes to run on a server with millions of
  messages of history.
- The `TERMS_OF_SERVICE` and `PRIVACY_POLICY` settings have been
  removed in favor of a system that supports additional policy
  documents, such as a code of conduct. See the [updated
  documentation](../production/settings.md) for the new system.

#### Full feature changelog

- Timestamps in Zulip messages are now permanent links to the message
  in its thread.
- Added support for invitation links with configurable expiry,
  including links that never expire. Deactivating a user now disables
  all invitations that the user had sent.
- Added support for expanding the compose box to be full-screen.
- Added support for filtering events in webhooks.
- Added support for overriding Zulip's defaults for new users in your
  organization.
- Added support for referring to a user group with a silent mention.
- Added new personal privacy setting controlling whether typing
  notifications are sent to other users.
- Added new personal setting controlling whether `Esc` navigates the
  user to the default view.
- Split stream creation policy into separate settings for private,
  public, and web-public streams.
- New integrations: Freshstatus, Lidarr, Open Collective, Radarr,
  Sonarr, SonarQube.
- Message edit notifications now indicate how many messages were
  moved, when only part of a topic was moved.
- Muted topic records are now moved when an entire topic is moved.
- Search views that don't mark messages as read now have an
  explanatory notice if any unread messages are present.
- Added new "Scroll to bottom" widget hovering over the message feed.
- Changed the default emoji set from Google Classic to Google Modern.
- User groups mentions now correctly function as silent mentions when
  inside block quotes.
- Messages that have been moved (but not otherwise edited) are now
  displayed as MOVED, not EDITED.
- Reworked the UI for selecting a stream when moving topics.
- Redesigned modals in the app to have more consistent and cleaner UX.
- Added new topic filter widget in left sidebar zoomed view.
- Redesigned Welcome Bot onboarding experience.
- Redesigned hover behavior for timestamps and time mentions.
- Messages sent by muted users can now be rehidden after being
  revealed. One can also now mute deactivated users.
- Rewrote help center guides for new organizations and users, and made
  hundreds of other improvements to help center content and organization.
- Reimplemented the image lightbox's pan/zoom functionality to be
  nicer, allowing us to enable it be default.
- Added styled loading page for the web application.
- Webhook integrations now support specifying the target stream by ID.
- Notifications now differentiate user group mentions from personal mentions.
- Added support for configuring how long the server should wait before
  sending email notifications after a mention or PM.
- Improved integrations: BigBlueButton, GitHub, Grafana, PagerDuty,
  and many more.
- Improved various interaction and performance details in "Recent topics".
- Improved styling for poll and todo list widgets.
- Zulip now supports configuring the database name and username when
  using a remote PostgreSQL server. Previously, these were hardcoded
  to "zulip".
- Migrated many tooltips to prettier tooltips powered by TippyJS.
- Autocomplete is now available when editing topics.
- Typeahead for choosing a topic now consistently fetches the full set
  of historical topics in the stream.
- Changed "Quote and reply" to insert quoted content at the cursor when
  the compose box is not empty.
- The compose box now has friendly UI for messages longer than 10K characters.
- Compose typeahead now opens after typing only "@".
- Improved the typeahead sorting for choosing code block languages.
- Many additional subtle usability improvements to compose typeahead.
- Adjusted permissions to only allow administrators to override
  unicode emoji with a custom emoji of the same name.
- New "Manage this user" option in user profile popovers simplifies moderation.
- New automated notifications when changing global stream settings
  like description and message retention policy.
- Drafts are now advertised more prominently, in the left sidebar.
- Drafts and message edit history now correctly render widgets like
  spoilers and global times.
- Improved the tooltip formatting for global times.
- LDAP userAccountControl logic now supports FreeIPA quirks.
- Fixed a problem where self-hosted servers that permuted the IDs of
  their users by using the data export/import tools might send mobile
  push notifications to the wrong devices.
- Fixed various bugs resulting in missing translations; most
  importantly in the in-application search/markdown/hotkeys help widgets.
- Fixed several bugs that prevented browser undo from working in the
  compose box.
- Fixed search typeahead not working once you've added a full-text keyword.
- Fixed linkifier validation to prevent invalid linkifiers.
- Fixed `Ctrl+.` shortcut not working correctly with empty topics.
- Fixed numerous corner case bugs with email and mobile push notifications.
- Fixed a bug resulting in long LaTeX messages failing to render.
- Fixed buggy logic displaying users' last active time.
- Fixed confusing "delete stream" language for archiving streams.
- Fixed exceptions in races involving messages being deleted while
  processing a request to add emoji reactions, mark messages as read,
  or sending notifications.
- Fixed most remaining 500 errors seen in Zulip Cloud (these were
  already quite rare, so this process involved debugging several rare
  races, timeouts, and error handling bugs.).
- Fixed subtle bugs involving composing messages to deactivated users.
- Fixed subtle bugs with reloading the page while viewing settings
  with "Recent topics" as the default view.
- Fixed bug where pending email notifications could be lost when restarting
  the Zulip server.
- Fixed "require topics" setting not being enforced for API clients.
- Fixed several subtle Markdown rendering bugs.
- Fixed several bugs with message edit history and stream/topic moves.
- Fixed multiple subtle bugs that could cause compose box content to
  not be properly saved as drafts in various situations.
- Fixed several server bugs involving rare race conditions.
- Fixed a bug where different messages in search results would be
  incorrectly shown with a shared recipient bar despite potentially
  not being temporally adjacent.
- Fixed lightbox download button not working with the S3 upload backend.
- Increased default retention period before permanently removing
  deleted messages from 7 days to 30 days.
- Rate limiting now supports treating all Tor exit nodes as a single IP.
- Changed "From" header in invitation emails to no longer include the
  name of the user who sent the invitation, to prevent anti-phishing
  software from flagging invitations.
- Added support for uploading animated PNGs as custom emoji.
- Renamed "Night mode" to "Dark theme".
- Added the mobile app's notification sound to desktop sound options,
  as "Chime".
- Reworked the `manage.py help` interface to hide Django commands that are
  useless or harmful to run on a production system. Also deleted
  several useless management commands.
- Improved help and functionality of several management commands. New
  create_realm management command supports some automation workflows.
- Added `RealmAuditLog` logging for most administrative actions that
  were previously not tracked.
- Added automated testing of the upgrade process from previous releases,
  to reduce the likelihood of problems upgrading Zulip.
- Attempting to "upgrade" to an older version now gives a clear error
  message.
- Optimized critical parts of the message sending code path for large
  organizations.
- Optimized creating streams in very large organizations.
- Certain unprintable Unicode characters are no longer permitted in
  topic names.
- Added IP-based rate limiting for unauthenticated requests.
- Added documentation for Zulip's rate-limiting rules.
- Merged the API endpoints for a user's personal settings into the
  /settings endpoint with a cleaner interface.
- The server API now supports marking messages as unread, allowing
  this upcoming mobile app feature to work with Zulip 5.0.
- Added to the API most page-load parameters used by the web app
  application that were missing from the `/register` API.
- Simplified the infrastructure for rendering API documentation so
  that only a few pages require Markdown templates in addition to the
  OpenAPI specification file.
- Corrected many minor issues with the API documentation.
- Major improvements to both the infrastructure and content for
  Zulip's ReadTheDocs documentation for contributors and sysadmins.
- Major improvements to the mypy type-checking, discovered via
  using the django-stubs project to get Django stubs.
- Renamed main branch from `master` to `main`.

## Zulip Server 4.x series

### Zulip Server 4.11

_Released 2022-03-15_

- CVE-2022-24751: Zulip Server 4.0 and above were susceptible to a
  race condition during user deactivation, where a simultaneous access
  by the user being deactivated may, in rare cases, allow continued
  access by the deactivated user. This access could theoretically
  continue until one of the following events happens:
  - The session expires from memcached; this defaults to two weeks, and
    is controlled by SESSION_COOKIE_AGE in /etc/zulip/settings.py
  - The session cache is evicted from memcached by other cached data.
  - The server is upgraded, which clears the cache.
- Updated translations.

### Zulip Server 4.10

_Released 2022-02-25_

- CVE-2022-21706: Reusable invitation links could be improperly used
  for other organizations.
- CVE-2021-3967: Enforce that regenerating an API key must be done
  with an API key, not a cookie. Thanks to nhiephon
  (twitter.com/\_nhiephon) for their responsible disclosure of this
  vulnerability.
- Fixed a bug with the `reindex-textual-data` tool, where it would
  sometimes fail to find the libraries it needed.
- Pin PostgreSQL to 10.19, 11.14, 12.9, 13.5 or 14.1 to avoid a
  regression which caused deploys with PGroonga enabled to
  unpredictably fail database queries with the error
  `variable not found in subplan target list`.
- Fix ARM64 support; however, the wal-g binary is not yet supported on
  ARM64 (zulip/zulip#21070).

### Zulip Server 4.9

_Released 2022-01-24_

- CVE-2021-43799: Remote execution of code involving RabbitMQ.
- Closed access to RabbitMQ port 25672; initial installs tried to
  close this port, but failed to restart RabbitMQ for the
  configuration.
- Removed the `rabbitmq.nodename` configuration in `zulip.conf`; all
  RabbitMQ instances will be reconfigured to have a nodename of
  `zulip@localhost`. You can remove this setting from your
  `zulip.conf` configuration file, if it exists.
- Added missing support for the Camo image proxy in the Docker
  image. This resolves a longstanding issue with image previews, if
  enabled, appearing as broken images for Docker-based installs.
- Fixed a bug which allowed a user to edit a message to add a wildcard
  mention when they did not have permissions to send such messages
  originally.
- Fixed a bug in the tool that corrects database corruption caused by
  updating the operating system hosting PostgreSQL, which previously
  omitted some indexes from its verification. If you updated the
  operating system of your Zulip instance from Ubuntu 18.04 to 20.04,
  or from Debian 9 to 10, you should run the tool,
  even if you did so previously; full details and instructions are
  available in the previous blog post.
- Began routing requests from the Camo image proxy through a
  non-Smokescreen proxy, if one is configured; because Camo includes
  logic to deny access to private subnets, routing its requests
  through Smokescreen is generally not necessary.
- Fixed a bug where changing the Camo secret required running
  `zulip-puppet-apply`.
- Fixed `scripts/setup/compare-settings-to-template` to be able to run
  from any directory.
- Switched Let's Encrypt renewal to use its own timer, rather than our
  custom cron job. This fixes a bug where occasionally `nginx` would
  not reload after getting an updated certificate.
- Updated documentation and tooling to note that installs using
  `upgrade-zulip-from-git` require 3 GB of RAM, or 2 GB and at least 1
  GB of swap.

### Zulip Server 4.8

_Released 2021-12-01_

- CVE-2021-43791: Zulip could fail to enforce expiration dates
  on confirmation keys, allowing users to potentially use expired
  invitations, self-registrations, or realm creation links.
- Began installing Smokescreen to harden Zulip against SSRF attacks by
  default. Zulip has offered Smokescreen as an option since Zulip
  4.0. Existing installs which configured an outgoing proxy which is
  not on `localhost:4750` will continue to use that; all other
  installations will begin having a Smokescreen installation listening
  on 127.0.0.1, which Zulip will proxy traffic through. The version of
  Smokescreen was also upgraded.
- Replaced the camo image proxy with go-camo, a maintained
  reimplementation that also protects against SSRF attacks. This
  server now listens only on 127.0.0.1 when it is deployed as part of
  a standalone deployment.
- Began using camo for images displayed in URL previews. This improves
  privacy and also resolves an issue where an image link to a third
  party server with an expired or otherwise invalid SSL certificate
  would trigger a confusing pop-up window for Zulip Desktop users.
- Fixed a bug which could cause Tornado to shut down improperly
  (causing an immediate full-page reload for their clients) when
  restarting a heavily loaded Zulip server.
- Updated Python dependencies.
- Truncated large “remove” mobile notification events so that marking
  hundreds of private messages or other notifiable messages as read at
  once won’t exceed Apple’s 4 KB notification size limit.
- Slack importer improvements:
  - Ensured that generated fake email addresses for Slack bots are
    unique.
  - Added support for importing Slack exports from a directory, not
    just a .zip file.
  - Provided better error messages with invalid Slack tokens.
  - Added support for non-ASCII Unicode folder names on Windows.
- Add support for V3 Pagerduty webhook.
- Updated documentation for Apache SSO, which now requires additional
  configuration now that Zulip uses a C extension (the `re2` module).
- Fixed a bug where an empty name in a SAML response would raise an
  error.
- Ensured that `deliver_scheduled_emails` and
  `deliver_scheduled_messages` did not double-deliver if run on
  multiple servers at once.
- Extended Certbot troubleshooting documentation.
- Fixed a bug in soft deactivation catch-up code, in cases where a
  race condition had created multiple subscription deactivation
  entries for a single user and single stream in the audit log.
- Updated translations, including adding a Sinhala translation.

### Zulip Server 4.7

_Released 2021-10-04_

- CVE-2021-41115: Prevent organization administrators from affecting
  the server with a regular expression denial-of-service attack
  through linkifier patterns.

### Zulip Server 4.6

_Released 2021-09-23_

- Documented official support for Debian 11 Bullseye, now that it is
  officially released by Debian upstream.
- Fixed installation on Debian 10 Buster. Upstream infrastructure had
  broken the Python `virtualenv` tool on this platform, which we've
  worked around for this release.
- Zulip releases are now distributed from https://download.zulip.com/server/,
  replacing the old `www.zulip.org` server.
- Added support for LDAP synchronization of the `is_realm_owner` and
  `is_moderator` flags.
- `upgrade-zulip-from-git` now uses `git fetch --prune`; this ensures
  `upgrade-zulip-from-git master` with return an error rather than
  using a stale cached version of the `master` branch, which was
  renamed to `main` this month.
- Added a new `reset_authentication_attempt_count` management command
  to allow sysadmins to manually reset authentication rate limits.
- Fixed a bug that caused the `upgrade-postgresql` tool to
  incorrectly remove `supervisord` configuration for `process-fts-updates`.
- Fixed a rare migration bug when upgrading from Zulip versions 2.1 and older.
- Fixed a subtle bug where the left sidebar would show both old and
  new names for some topics that had been renamed.
- Fixed incoming email gateway support for configurations
  with the `http_only` setting enabled.
- Fixed issues where Zulip's outgoing webhook, with the
  Slack-compatible interface, had a different format from Slack's
  documented interface.
- The installation and upgrade documentations now show the latest
  release's version number.
- Backported many improvements to the ReadTheDocs documentation.
- Updated translation data from Transifex.

### Zulip Server 4.5

_Released 2021-07-25_

- Added a tool to fix potential database corruption caused by host OS
  upgrades (was listed in 4.4 release notes, but accidentally omitted).

### Zulip Server 4.4

_Released 2021-07-22_

- Fixed a possible denial-of-service attack in Markdown fenced code
  block parsing.
- Smokescreen, if installed, now defaults to only listening on
  127.0.0.1; this prevents it from being used as an open HTTP proxy if
  it did not have other firewalls protecting incoming port 4750.
- Fixed a performance/scalability issue for installations using the S3
  file uploads backend.
- Fixed a bug where users could turn other users’ messages they could
  read into widgets (e.g., polls).
- Fixed a bug where emoji and avatar image requests were sent through
  Camo; doing so does not add any security benefit, and broke custom
  emoji that had been imported from Slack in Zulip 1.8.1 or earlier.
- Changed to log just a warning, instead of an exception, in the case
  that the `embed_links` worker cannot fetch previews for all links in
  a message within the 30-second timeout. Each preview request within
  a message already has a 15-second timeout.
- Ensured `psycopg2` is installed before starting
  `process_fts_updates`; otherwise, it might fail to start several
  times before the package was installed.
- Worked around a bug in supervisor where, when using SysV init,
  `/etc/init.d/supervisor restart` would only have stopped, not
  restarted, the process.
- Modified upgrade scripts to better handle failure, and suggest next
  steps and point to logs.
- Zulip now hides the “show password” eye icon that IE and Edge
  browsers place in password inputs; this duplicated the
  already-present JavaScript-based functionality.
- Fixed “OR” glitch on login page if SAML authentication is enabled
  but not configured.
- The `send_test_email` management command now shows the full SMTP
  conversation on failure.
- Provided a `change_password` management command which takes a
  `--realm` option.
- Fixed `upgrade-zulip-from-git` crashing in CSS source map generation
  on 1-CPU systems.
- Added an `auto_signup` field in SAML configuration to auto-create
  accounts upon first login attempt by users which are authenticated
  by SAML.
- Provided better error messages when `puppet_classes` in `zulip.conf`
  are mistakenly space-separated instead of comma-separated.
- Updated translations for many languages.

### Zulip Server 4.3

_Released 2021-06-02_

- Fixed exception when upgrading older servers with the
  `JITSI_SERVER_URL` setting set to `None` to disable Jitsi.
- Fixed GIPHY integration dropdown appearing when the server
  doesn't have a GIPHY API key configured.
- The GIPHY API library is no longer loaded for users who are not
  actively using the GIPHY integration.
- Improved formatting for Grafana integration.
- Fixed previews of Dropbox image links.
- Fixed support for storing avatars/emoji in non-S3 upload backends.
- Fixed an overly strict database constraint for code playgrounds.
- Tagged user status strings for translation.
- Updated translation data from Transifex.

### Zulip Server 4.2

_Released 2021-05-13_

- Fixed exception in purge-old-deployments when upgrading on
  a system that has never upgraded using Git.
- Fixed installation from a directory readable only by root.

### Zulip Server 4.1

_Released 2021-05-13_

- Fixed exception upgrading to the 4.x series from older releases.

### Zulip Server 4.0

_Released 2021-05-13_

#### Highlights

- Code blocks now have a copy-to-clipboard button and can be
  integrated with external code playgrounds, making it convenient to
  work with code while discussing it in Zulip.
- Added a new organization [Moderator role][user-roles].
  Many permissions settings for sensitive features now support only
  allowing moderators and above to use the feature.
- Added a native Giphy integration for sending animated GIFs.
- Added support for muting another user.
- "Recent topics" is no longer beta, no longer an overlay, supports
  composing messages, and is now the default view. The previous
  default view, "All messages", is still available, and the default
  view can now be configured via "Display settings".
- Completed API documentation for Zulip's real-time events system. It
  is now possible to write a decent Zulip client with minimal
  interaction with the Zulip server development team.
- Added new organization settings: wildcard mention policy.
- Integrated [Smokescreen][smokescreen], an outgoing proxy designed to
  help protect against SSRF attacks; outgoing HTTP requests that can
  be triggered by end users are routed through this service.
  We recommend that self-hosted installations configure it.
- This release contains more than 30 independent changes to the [Zulip
  API](https://zulip.com/api/changelog), largely to support new
  features or make the API (and thus its documentation) clearer and
  easier for clients to implement. Other new API features support
  better error handling for the mobile and terminal apps.
- The frontend internationalization library was switched from i18next
  to FormatJS.
- The button for replying was redesigned to show the reply recipient
  and be more obvious to users coming from other chat apps.
- Added support for moving topics to private streams, and for configuring
  which roles can move topics between streams.

[user-roles]: https://zulip.com/help/user-roles

#### Upgrade notes for 4.0

- Changed the Tornado service to use 127.0.0.1:9800 instead of
  127.0.0.1:9993 as its default network address, to simplify support
  for multiple Tornado processes. Since Tornado only listens on
  localhost, this change should have no visible effect unless another
  service is using port 9800.
- Zulip's top-level puppet classes have been renamed, largely from
  `zulip::foo` to `zulip::profile::foo`. Configuration referencing
  these `/etc/zulip/zulip.conf` will be automatically updated during
  the upgrade process, but if you have a complex deployment or you
  maintain `zulip.conf` is another system (e.g., with the [manual
  configuration][docker-zulip-manual] option for
  [docker-zulip][docker-zulip]), you'll want to manually update the
  `puppet_classes` variable.
- Zulip's supervisord configuration now lives in `/etc/supervisor/conf.d/zulip/`
- Consider enabling [Smokescreen][smokescreen]
- Private streams can no longer be default streams (i.e. the ones new
  users are automatically added to).
- New `scripts/start-server` and `scripts/stop-server` mean that
  one no longer needs to use `supervisorctl` directly for these tasks.
- As this is a major release, we recommend [carefully updating the
  inline documentation in your
  `/etc/zulip/settings.py`][update-settings-docs]. Notably, we rewrote the
  template to be better organized and more readable in this release.
- The web app will now display a warning in the UI if the Zulip server
  has not been upgraded in more than 18 months.
  template to be better organized and more readable.
- The next time users log in to Zulip with their password after
  upgrading to this release, they will be logged out of all active
  browser sessions (i.e. the web and desktop apps). This is a side
  effect of improved security settings (increasing the minimum entropy
  used when salting passwords from 71 bits to 128 bits).
- We've removed the partial Thumbor integration from Zulip. The
  Thumbor project appears to be dead upstream, and we no longer feel
  comfortable including it in Zulip from a security perspective. We
  hope to introduce a fully supported thumbnailing integration in our next
  major release.

[docker-zulip-manual]: https://github.com/zulip/docker-zulip#manual-configuration
[smokescreen]: ../production/deployment.md#customizing-the-outgoing-http-proxy
[update-settings-docs]: ../production/upgrade.md#updating-settingspy-inline-documentation

#### Full feature changelog

- Added new [release lifecycle documentation](release-lifecycle.md).
- Added support for subscribing another stream's membership to a stream.
- Added RealmAuditLog for most settings state changes in Zulip; this
  data will facilitate future features showing a log of activity by
  a given user or changes to an organization's settings.
- Added support for using Sentry for processing backend exceptions.
- Added documentation for using `wal-g` for continuous PostgreSQL backups.
- Added loading spinners for message editing widgets.
- Added live update of compose placeholder text when recipients change.
- Added keyboard navigation for popover menus that were missing it.
- Added documentation for all [zulip.conf settings][zulip-conf-settings].
- Added dozens of new notification sound options.
- Added menu option to unstar all messages in a topic.
- Added confirmation dialog before unsubscribing from a private stream.
- Added confirmation dialog before deleting your profile picture.
- Added types for all parameters in the API documentation.
- Added API endpoint to fetch user details by email address.
- Added API endpoint to fetch presence details by user ID.
- Added new LDAP configuration options for servers hosting multiple organizations.
- Added new `@**|user_id**` mention syntax intended for use in bots.
- Added preliminary support for Zulip on Debian 11; this
  release is expected to support Debian 11 without any further changes.
- Added several useful new management commands, including
  `change_realm_subdomain` and `delete_user`.
- Added support for subscribing all members of a user group to a stream.
- Added support for sms: and tel: links.
- Community topic editing time limit increased to 3 days for members.
- New integrations: Freshping, Jotform, UptimeRobot, and a JSON
  formatter (which is particularly useful when developing a new
  integration).
- Updated integrations: Clubhouse, NewRelic, Bitbucket, Zabbix.
- Improved formatting of GitHub and GitLab integrations.
- Improved the user experience for multi-user invitations.
- Improved several rendered-message styling details.
- Improved design of `<time>` widgets.
- Improved format of `nginx` logs to include hostname and request time.
- Redesigned the left sidebar menu icons (now `\vdots`, not a chevron).
- The Zoom integration is now stable (no longer beta).
- Favicon unread counts are more attractive and support large numbers.
- Zulip now displays the total number of starred messages in the left
  sidebar by default; over 20% of users had enabled this setting manually.
- Presence circles for users are now shown in mention typeahead.
- Email notifications for new messages are now referred to as a
  "Message notification email", not a "Missed message email".
- Zulip now sets List-Unsubscribe headers in outgoing emails with
  unsubscribe links.
- Password forms now have a "Show password" widget.
- Fixed performance issues when creating hundreds of new users in
  quick succession (e.g., at the start of a conference or event).
- Fixed performance issues in organizations with thousands of online users.
- Fixed numerous rare exceptions when running Zulip at scale.
- Fixed several subtle installer bugs.
- Fixed various UI and accessibility issues in the registration and new
  user invitation flows.
- Fixed live update and UI bugs with streams being deactivated or renamed.
- Fixed a subtle Firefox bug with `Esc` breaking keyboard accessibility.
- Fixed name not being populated currently with Apple authentication.
- Fixed several subtle bugs in the "Stream settings" UI.
- Fixed error handling for incoming emails that fail to send.
- Fixed a subtle bug with timestamps for messages that take a long
  time to send.
- Fixed missing horizontal scrollbar for overflowing rendered LaTeX.
- Fixed visual issues with bottoms areas of both sidebars.
- Fixed several error handling bugs with outgoing webhooks.
- Fixed bugs with recipient bar UI for muting and topic editing.
- Fixed highlighting of adjacent alert words.
- Fixed many settings API endpoints with unusual string encoding.
- Fixed wildcard mentions in blockquotes not being treated as silent.
- Increased size of typeahead box for mentions from 5 to 8.
- Typeahead now always ranks exact string matches first.
- Tooltips have been migrated from Bootstrap to TippyJS, and added
  in many places that previously just had `title` attributes.
- Zulip now consistently uses the Source Code Pro font for code
  blocks, rather than varying by operating system.
- Redesigned "Alert words" settings UI.
- Linkifiers can now be edited in their settings page.
- Tables in settings UI now have sticky headers.
- Confirmation dialogs now consistently use Confirm/Cancel as button labels.
- Refactored typeahead and emoji components to be shareable with the
  mobile codebase.
- Switched to `orjson` for JSON serialization, resulting in better
  performance and more standards-compliant validation.
- Outgoing webhooks now enforce a 10 second timeout.
- Image previews in a Zulip message are now unconditionally proxied by
  Camo to improve privacy, rather than only when the URL was not HTTPS.
- Replaced the old CasperJS frontend test suite with Puppeteer.
- Split the previous `api_super_user` permission into
  `can_create_user` and `can_forge_sender` (used for mirroring).
- Various API endpoints creating objects now return the ID of the
  created object.
- Fixed screen reader accessibility of many components, including
  the compose box, message editing, popovers, and many more.
- Fixed transparency issues uploading some animated GIFs as custom emoji.
- Improved positioning logic for inline YouTube previews.
- Improved performance of several high-throughput queue processors.
- Improved performance of queries that fetch all active subscribers to
  a stream or set of streams.
- Improved performance of sending messages to streams with thousands
  of subscribers.
- Upgraded our ancient forked version of bootstrap, on a path towards
  removing the last forked dependencies from the codebase.
- Upgraded Django to 3.1 (as well as essentially every other dependency).
- Updated web app codebase to use many modern ES6 patterns.
- Upgraded Zulip's core font to Source Sans 3, which supports more languages.
- Relabeled :smile: and :stuck_out_tongue: emoji to use better codepoints.
- Reduced the size of Zulip's main JavaScript bundle by removing `moment.js`.
- Server logs now display the version number for Zulip clients.
- Simplified logic for responsive UI with different browser sizes.
- Fixed several subtle bugs in the compose and message-edit UIs.
- Reduced the steady-state load for an idle Zulip server.
- Removed HipChat import tool, because HipChat has been long EOL.
- Reformatted the Python codebase with Black, and the frontend
  codebase with Prettier.
- Migrated testing from CircleCI to GitHub Actions.

[zulip-conf-settings]: ../production/system-configuration.md

## Zulip Server 3.x series

### Zulip Server 3.4

_Released 2021-04-14_

- CVE-2021-30487: Prevent administrators from moving topics to
  disallowed streams.
- CVE-2021-30479: Prevent guest user access to `all_public_streams`
  API.
- CVE-2021-30478: Prevent API super users from forging messages to
  other organizations.
- CVE-2021-30477: Prevent outgoing webhook bots from sending arbitrary
  messages to any stream.
- Fixed a potential HTML injection bug in outgoing emails.
- Fixed Postfix configuration error which would prevent outgoing email
  to any email address containing `.`, `+`, or starting with `mm`, when
  configured to use the local Postfix to deliver outgoing email.
- Fixed a backporting error which caused the
  `manage.py change_user_role` tool to not work for `admin`, `member`,
  or `guest` roles.
- Add support for logout events sent from modern versions of the
  desktop application.
- Upgraded minor python dependencies.
- Minor documentation fixes.

### Zulip Server 3.3

_Released 2020-12-01_

- Guest users should not be allowed to post to streams marked “Only
  organization full members can post.” This flaw has existed since
  the feature was added in Zulip Server 3.0.
- Permit outgoing mail from postfix; this resolves a bug introduced in
  Zulip Server 3.2 which prevented Zulip from sending outgoing mail if
  the local mail server (used mostly for incoming mail) was also used
  for outgoing email (`MAIL_HOST='localhost'`).
- Ensure that the `upgrade-postgres` tool upgrades the cluster’s data
  to the specific PostgreSQL version requested; this resolves a bug
  where, now that PostgreSQL 13 has been released, `upgrade-postgres`
  would attempt to upgrade to that version and not PostgreSQL 12.
- Replace the impenetrably-named `./manage.py knight` with
  `./manage.py change_user_role`, and extend it to support
  “Organization owner” roles.
- Handle realm emojis that have been manually deleted more gracefully.

### Zulip Server 3.2

_Released 2020-09-15_

- Switched from `libmemcached` to `python-binary-memcached`, a
  pure-Python implementation; this should eliminate memcached
  connection problems affecting some installations.
- Removed unnecessary `django-cookies-samesite` dependency, which had
  its latest release removed from PyPI (breaking installation of Zulip
  3.1).
- Limited which local email addresses Postfix accepts when the
  incoming email integration is enabled; this prevents the enumeration
  of local users via the email system.
- Fixed incorrectly case-sensitive email validation in `REMOTE_USER`
  authentication.
- Fixed search results for `has:image`.
- Fixed ability to adjust "Who can post on the stream" configuration.
- Fixed display of "Permission [to post] will be granted in n days"
  for n > 365.
- Support providing `nginx_listen_port` setting in conjunction with
  `http_only` in `zulip.conf`.
- Improved upgrade documentation.
- Removed internal ID lists which could leak into the events API.

### Zulip Server 3.1

_Released 2020-07-30_

- Removed unused `short_name` field from the User model. This field
  had no purpose and could leak the local part of email addresses
  when email address visibility was restricted.
- Fixed a bug where loading spinners would sometimes not be displayed.
- Fixed incoming email gateway exception with unstructured headers.
- Fixed AlertWords not being included in data import/export.
- Fixed Twitter previews not including a clear link to the tweet.
- Fixed compose box incorrectly opening after uploading a file in a
  message edit widget.
- Fixed exception in SAML integration with encrypted assertions.
- Fixed an analytics migration bug that could cause upgrading from 2.x
  releases to fail.
- Added a Thinkst Canary integration (and renamed the old one, which
  was actually an integration for canarytokens.org).
- Reformatted the frontend codebase using prettier. This change was
  included in this maintenance release to ensure backporting patches
  from `main` remains easy.

### Zulip Server 3.0

_Released 2020-07-16_

#### Highlights

- Added support for Ubuntu 20.04 Focal. This release drops support
  for Ubuntu 16.04 Xenial and Debian 9 Stretch.
- Redesigned the top navbar/search area to be much cleaner and show
  useful data like subscriber counts and stream descriptions in
  default views.
- Added a new "Recent topics" widget, which lets one browse recent
  and ongoing conversations at a glance. We expect this widget to
  replace "All messages" as the default view in Zulip in the
  next major release.
- Redesigned "Notification settings" to have an intuitive table
  format and display any individual streams with non-default settings.
- Added support for moving topics between streams. This was by far
  Zulip's most-requested feature.
- Added automatic theme detection using prefers-color-scheme.
- Added support for GitLab and Sign in with Apple authentication.
- Added an organization setting controlling who can use private messages.
- Added support for default stream groups, which allow organizations
  to offer options of sets of streams when new users sign up.
  Currently can only be managed via the Zulip API.
- The Zulip server now sets badge counts for the iOS mobile app.
- Quote-and-reply now generates a handy link to the quoted message.
- Upgraded Django from 1.11.x to the latest LTS series, 2.2.x.
- Added integrations for ErrBit, Grafana, Thinkst Canary, and Alertmanager.
- Extended API documentation to have detailed data on most responses,
  validated against the API's actual implementation and against all
  tests in our extensive automated test suite.
- Added support for programmable message retention policies, both a
  global/default policy and policies for specific streams.
- Added a new incoming webhook API that accepts messages in the format
  used by Slack's incoming webhooks API.
- Introduced the Zulip API feature level, a concept that will greatly
  simplify the implementation of mobile, terminal, and desktop clients
  that need to talk to a wide range of supported Zulip server
  versions, as well as the [Zulip API
  changelog](https://zulip.com/api/changelog).
- Our primary official domain is now zulip.com, not zulipchat.com.

#### Upgrade notes for 3.0

- Logged in users will be logged out during this one-time upgrade to
  transition them to more secure session cookies.
- This release contains dozens of database migrations, but we don't
  anticipate any of them being particularly expensive compared to
  those in past major releases.
- Previous versions had a rare bug that made it possible to create two
  user accounts with the same email address, preventing either from
  logging in. A migration in this release adds a database constraint
  that will fix this bug. The new migration will fail if any such
  duplicate accounts already exist; you can check whether this will
  happen be running the following in a [management shell][manage-shell]:
  ```python
  from django.db.models.functions import Lower
  UserProfile.objects.all().annotate(email_lower=Lower("delivery_email"))
      .values('realm_id', 'email_lower').annotate(Count('id')).filter(id__count__gte=2)
  ```
  If the command returns any accounts, you need to address the
  duplicate accounts before upgrading. Zulip Cloud only had two
  accounts affected by this bug, so we expect the vast majority of
  installations will have none.
- This release switches Zulip to install PostgreSQL 12 from the upstream
  PostgreSQL repository by default, rather than using the default
  PostgreSQL version included with the operating system. Existing Zulip
  installations will continue to work with PostgreSQL 10; this detail is
  configured in `/etc/zulip/zulip.conf`. We have no concrete plans to
  start requiring PostgreSQL 12, though we do expect it to improve
  performance. Installations that would like to upgrade can follow
  [our new PostgreSQL upgrade guide][postgresql-upgrade].
- The format of the `JWT_AUTH_KEYS` setting has changed to include an
  [algorithms](https://pyjwt.readthedocs.io/en/latest/algorithms.html)
  list: `{"subdomain": "key"}` becomes
  `{"subdomain": {"key": "key", "algorithms": ["HS256"]}}`.
- Added a new organization owner permission above the previous
  organization administrator. All existing organization
  administrators are automatically converted into organization owners.
  Certain sensitive administrative settings are now only
  editable by organization owners.
- The changelog now has a section that makes it easy to find the
  Upgrade notes for all releases one is upgrading across.

[manage-shell]: ../production/management-commands.md#managepy-shell
[postgresql-upgrade]: ../production/upgrade.md#upgrading-postgresql

#### Full feature changelog

- Added new options in "Manage streams" to sort by stream activity or
  number of subscribers.
- Added new options to control whether the incoming email integration
  prefers converting the plain text or HTML content of an email.
- Added server support for creating an account from mobile/terminal apps.
- The Zulip desktop apps now do social authentication (Google, GitHub,
  etc.) via an external browser.
- Added support for BigBlueButton as video chat provider.
- Added support for setting an organization-wide default language for
  code blocks.
- Added an API endpoint for fetching a single user.
- Added built-in rate limiting for password authentication attempts.
- Added data export/import support for organization logo and icon.
- Added documentation for several more API endpoints.
- Added new email address visibility option hiding real email
  addresses from organization administrators in the Zulip UI.
- Added new "Mention time" Markdown feature to communicate about times
  in a time-zone-aware fashion.
- Added new "Spoiler" Markdown feature to hide text until interaction.
- Added a new API that allows the mobile/desktop/terminal apps to
  open uploaded files in an external browser that may not be logged in.
- Added several database indexes that significantly improve
  performance of common queries.
- Added an organization setting to disable the compose box video call feature.
- Added a user setting to disable sharing one's presence information
  with other users.
- Added support for IdP-initiated SSO in the SAML authentication backend.
- Added new "messages sent over time" graph on /stats.
- Added support for restricting SAML authentication to only some Zulip
  organizations.
- Added `List-Id` header to outgoing emails for simpler client filtering.
- Changed how avatar URLs are sent to clients to dramatically improve
  network performance in organizations with 10,000s of user accounts.
- Redesigned all of our avatar/image upload widgets to have a cleaner,
  simpler interface.
- Normal users can now see invitations they sent via organization settings.
- Rewrote the Zoom video call integration.
- Polished numerous subtle elements of Zulip's visual design.
- Dramatically improved the scalability of Zulip's server-to-client
  push system, improving throughput by a factor of ~4.
- Improved handling of GitHub accounts with several email addresses.
- Improved "Manage streams" UI to clearly identify personal settings
  and use pills for adding new subscribers.
- Improved Sentry, Taiga, GitHub, GitLab, Semaphore, and many other integrations.
- Improved "Muted topics" UI to show when a topic was muted.
- Improved the UI for "Drafts" and "Message edit history" widgets.
- Improved left sidebar popovers to clearly identify administrative actions.
- Rewrote substantial parts of the Zulip installer to be more robust.
- Replaced the chevron menu indicators in sidebars with vertical ellipses.
- Removed the right sidebar "Group PMs" widget. It's functionality is
  available in the left sidebar "Private messages" widget.
- Removed the Google Hangouts integration, due to Google's support for
  it being discontinued.
- Removed a limitation on editing topics of messages more than a week old.
- The Gitter data import tool now supports importing multiple Gitter
  rooms into a single Zulip organization.
- Missed-message emails and various onboarding content are now tagged
  for translation.
- Redesigned the notice about large numbers of unread messages to be
  a banner (no longer a modal) and to use a better trigger.
- Cleaned up dozens of irregularities in how the Zulip API formats
  data when returning it to clients.
- Extended stream-level settings for who can post to a stream.
- Extended GET /messages API to support a more intuitive way to
  request the first unread or latest message as the anchor.
- Muted topics will now only appear behind "more topics".
- Improved UI for picking which streams to invite new users to.
- Improved UI for reviewing one's muted topics.
- Improved UI for message edit history.
- Fixed many minor issues with Zulip's Markdown processors.
- Fixed many subtle issues with the message editing UI.
- Fixed several subtle issues with the default nginx configuration.
- Fixed minor issues with various keyboard shortcuts.
- Fixed UI bugs with Zulip's image lightbox.
- Specifying `latex` or `text` as the language for a code block now
  does LaTeX syntax highlighting (`math` remains the recommended code
  block language to render LaTeX syntax into display math).
- Fixed performance problems when adding subscribers in organizations
  with thousands of streams.
- Fixed performance issues with typeahead and presence in
  organizations with 10,000s of total users.
- Fixed guest users being added to the notifications stream
  unconditionally.
- Fixed inconsistencies in the APIs for fetching users and streams.
- Fixed several subtle bugs with local echo in rare race conditions.
- Fixed a subtle race that could result in semi-duplicate emoji reactions.
- Fixed subtle click-handler bugs with the mobile web UI.
- Improved defaults to avoid OOM kills on low RAM servers when running
  expensive tools like `webpack` or Slack import.
- Added loading indicators for scrolling downwards and fixed several
  subtle bugs with the message feed discovered as a result.
- Added a migration to fix invalid analytics data resulting from a
  missing unique constraint (and then add the constraint).
- Dramatically simplified the process for adding a new authentication backend.
- Added webhook support for AnsibleTower 9.x.y.
- Essentially rewrote our API documentation using the OpenAPI format,
  with extensive validation to ensure its accuracy as we modify the API.
- Removed New User Bot and Feedback Bot. Messages they had sent are
  migrated to have been sent by Notification Bot.
- Removed the "pointer" message ID from Zulip, a legacy concept dating
  to 2012 that predated tracking unread messages in Zulip and has
  largely resulted in unexpected behavior for the last few years.
- Reduced visual size of emoji in message bodies for a cleaner look.
- Replaced file upload frontend with one supporting chunked upload.
  We expect this to enable uploading much larger files using Zulip in
  future releases.
- Improved error messages when trying to invite a user with an
  existing, deactivated, account.
- Improved server logging format to refer to users with
  `userid@subdomain` rather than referencing email addresses.
- Improved warnings when sending wildcard mentions to large streams.
- Migrated the frontend codebase to use native ES6 data structures.
- Migrated settings for notifications streams to our standard UX model.
- Various security hardening changes suggested by the PySA static analyzer.
- Modernized the codebase to use many Python 3.6 and ES6 patterns.
- Integrated isort, a tool which ensures that our Python codebase
  has clean, sorted import statements.
- Integrated PySA, a tool for detecting security bugs in Python
  codebases using the type-checker.
- Integrated semgrep, and migrated several regular expression based
  linter rules to use its Python syntax-aware parser.
- Added tooling to automatically generate all screenshots in
  integration docs.
- Restructured the backend for Zulip's system administrator level
  settings system to be more maintainable.
- This release largely completes the SCSS refactoring of the codebase.
- Replaced our CasperJS frontend integration test system with Puppeteer.
- Extracted the typeahead and Markdown libraries for reuse in the
  mobile apps.
- Removed the legacy websockets-based system for sending messages. This
  system was always a hack, was only ever used for one endpoint, and
  did not provide a measurable latency benefit over HTTP/2.

## Zulip Server 2.1.x series

### Zulip Server 2.1.8

_Released 2021-08-11_

- Fixed possible `0257_fix_has_link_attribute.py` database migration
  failure, which would cause errors during the upgrade process.

### Zulip Server 2.1.7

_Released 2020-06-25_

- CVE-2020-15070: Fix privilege escalation vulnerability with custom
  profile fields and direct write access to Zulip's PostgreSQL database.
- Changed default memcached authentication username to zulip@localhost,
  fixing authentication problems when servers change their hostname.

### Zulip Server 2.1.6

_Released 2020-06-17_

- Fixed use of Python 3.6+ syntax in 2.1.5 release that prevented
  installation on Ubuntu 16.04.

### Zulip Server 2.1.5

_Released 2020-06-16_

- CVE-2020-12759: Fix reflected XSS vulnerability in Dropbox webhook.
- CVE-2020-14194: Prevent reverse tabnapping via topic header links.
- CVE-2020-14215: Fixed use of invitation role data from expired
  invitations on signup via external authentication methods.
- CVE-2020-14215: Fixed buggy `0198_preregistrationuser_invited_as`
  database migration from the 2.0.0-rc1 release, which incorrectly added
  the administrator role to invitations.
- CVE-2020-14215: Added migration to clear the administrator role from
  any invitation objects already corrupted by the buggy version of the
  `0198_preregistrationuser_invited_as` migration.
- Fixed missing quoting of certain attributes in HTML templates.
- Allow /etc/zulip to be a symlink (for [docker-zulip][docker-zulip]).
- Disabled access from insecure Zulip Desktop releases below version 5.2.0.
- Adjusted Slack import documentation to help administrators avoid OOM
  kills when doing Slack import on low-RAM systems.
- Fixed a race condition fetching users' personal API keys.
- Fixed a few bugs with Slack data import.

#### Upgrade notes for 2.1.5

Administrators of servers originally installed with Zulip 1.9 or older
should audit for unexpected [organization
administrators][audit-org-admin] following this upgrade, as it is
possible CVE-2020-14215 caused a user to incorrectly join as an
organization administrator in the past. See the release blog post for
details.

[audit-org-admin]: https://zulip.com/help/user-roles

### Zulip Server 2.1.4

_Released 2020-04-16_

- Fixed a regression in 2.1.3 that impacted creating the very first
  organization via our data import tools.
- Remove the old `tsearch_extras` PostgreSQL extension, which was causing
  an exception restoring backups on fresh Zulip servers that had been
  generated on systems that had been upgraded from older Zulip releases.
- Removed fetching GitHub contributor data from static asset build
  process. This makes `upgrade-zulip-from-git` much more reliable.
- Updated translation data from Transifex.
- Support for Ubuntu 16.04 Xenial and Debian 9 Stretch is now deprecated.

### Zulip Server 2.1.3

_Released 2020-04-01_

- CVE-2020-9444: Prevent reverse tabnapping attacks.
- CVE-2020-9445: Remove unused and insecure modal_link feature.
- CVE-2020-10935: Fix XSS vulnerability in local link rewriting.
- Blocked access from Zulip Desktop versions below 5.0.0. This
  behavior can be adjusted by editing `DESKTOP_*_VERSION`
  in `/home/zulip/deployments/current/version.py`.
- Restructured server initialization to simplify initialization of
  Docker containers (eliminating common classes of user error).
- Removed buggy feedback bot (`ENABLE_FEEDBACK`).
- Migrated GitHub authentication to use the current encoding.
- Fixed support for restoring a backup on a different minor release
  (in the common case they have the same database schema).
- Fixed restoring backups with memcached authentication enabled.
- Fixed preview content (preheaders) for many emails.
- Fixed buggy text in missed-message emails with PM content disabled.
- Fixed buggy loading spinner in "emoji format" widget.
- Fixed sorting and filtering users in organization settings.
- Fixed handling of links to deleted streams.
- Fixed check-rabbitmq-consumers monitoring.
- Fixed copy-to-clipboard button for outgoing webhook bots.
- Fixed logging spam from soft_deactivation cron job.
- Fixed email integration handling of emails with nested MIME structure.
- Fixed Unicode bugs in incoming email integration.
- Fixed error handling for Slack data import.
- Fixed incoming webhook support for AWX 9.x.y.
- Fixed a couple missing translation tags.
- Fixed "User groups" settings UI bug for administrators.
- Fixed data import tool to reset resource limits after importing
  data from a free plan organization on zulip.com.
- Changed the SAML default signature algorithm to SHA-256, overriding
  the SHA-1 default used by python3-saml.

### Zulip Server 2.1.2

_Released 2020-01-16_

- Corrected fix for CVE-2019-19775 (the original fix was affected by
  an unfixed security bug in Python's urllib, CVE-2015-2104).
- Migrated data for handling replies to missed-message emails from
  semi-persistent Redis to the fully persistent database.
- Added authentication for Redis and memcached even in configurations
  where these are running on localhost, for add hardening against
  attacks from malicious processes running on the Zulip server.
- Improved logging for misconfigurations of LDAP authentication.
- Improved error handling for invalid LDAP configurations.
- Improved error tracebacks for invalid memcached keys.
- Fixed support for using LDAP with email address visibility
  limited to administrators.
- Fixed styling of complex markup within /me messages.
- Fixed left sidebar duplicating some group private message threads.
- Fixed the "Mentions" narrow being unable to mark messages as read.
- Fixed error handling bug preventing rerunning the installer.
- Fixed a few minor issues with migrations for upgrading from 2.0.x.

### Zulip Server 2.1.1

_Released 2019-12-13_

- Fixed upgrading to 2.1.x with the LDAP integration enabled in a
  configuration where `AUTH_LDAP_REVERSE_EMAIL_SEARCH` is newly
  required, but is not yet set.
- Reimplemented `--postgres-missing-dictionaries` installer option,
  used with our new support for a DBaaS managed database.
- Improved documentation for `AUTH_LDAP_REVERSE_EMAIL_SEARCH`.

### Zulip Server 2.1.0

_Released 2019-12-12_

#### Highlights

- Added support for Debian 10. Removed support for EOL Ubuntu 14.04.
- Added support for SAML authentication.
- Removed our dependency on `tsearch_extras`, making it possible to
  run a production Zulip server against any PostgreSQL database
  (including those where one cannot install extensions, like Amazon RDS).
- Significantly improved the email->Zulip gateway, and added [nice
  setup documentation](../production/email-gateway.md). It now
  should be possible to subscribe a Zulip stream to an email list and
  have a good experience.
- Added an option for hiding access to user email addresses from
  other users. While counterproductive for most corporate
  communities, for open source projects and other volunteer
  organizations, this can be a critical anti-spam feature.
- Added a new setting controlling which unread messages are counted in
  the favicon, title, and desktop app.
- Support for showing inline previews of linked webpages has moved
  from alpha to beta. See the upgrade notes below for some changes in
  how it is configured.
- Added support for importing an organization from Mattermost (similar
  to existing Slack/HipChat/Gitter import tools). Slack import now
  supports importing data only included in corporate exports,
  including private messages and shared channels.
- Added Markdown support and typeahead for mentioning topics.
- Email notifications have been completely redesigned with a minimal,
  readable style inspired by GitHub's email notifications.
- We merged significant preparatory work for supporting RHEL/CentOS in
  production. We're now interested in beta testers for this feature.
- Reorganized Zulip's documentation for sysadmins, and added [new
  documentation](../production/modify.md)
  on maintaining a fork of Zulip.
- Added new `streams:public` search operator that searches the public
  history of all streams in the organization (even before you joined).
- Added support for sending email and mobile push notifications for
  wildcard mentions (@all and @everyone). Previously, they only
  triggered desktop notifications; now, that's configurable.

#### Upgrade notes for 2.1.0

- The defaults for Zulip's now beta inline URL preview setting have changed.
  Previously, the server-level `INLINE_URL_EMBED_PREVIEW` setting was
  disabled, and organization-level setting was enabled. Now, the
  server-level setting is enabled by default, and the organization-level
  setting is disabled. As a result, organization administrators can
  configure this feature entirely in the UI. However, servers that had
  previously [enabled previews of linked
  websites](https://zulip.com/help/image-video-and-website-previews) will
  lose the setting and need to re-enable it.
- We rewrote the Google authentication backend to use the
  `python-social-auth` system we use for other third-party
  authentication systems. For this release, the old variable names
  still work, but users should update the following setting names in
  their configuration as we will desupport the old names in a future
  release:
  - In `/etc/zulip/zulip-secrets.conf`, `google_oauth2_client_secret`
    is now called with `social_auth_google_secret`.
  - In `/etc/zulip/settings.py`, `GOOGLE_OAUTH2_CLIENT_ID` should be
    replaced with `SOCIAL_AUTH_GOOGLE_KEY`.
  - In `/etc/zulip/settings.py`, `GoogleMobileOauth2Backend` should
    be replaced with called `GoogleAuthBackend`.
- Installations using Zulip's LDAP integration without
  `LDAP_APPEND_DOMAIN` will need to configure two new settings telling
  Zulip how to look up a user in LDAP given their email address:
  `AUTH_LDAP_REVERSE_EMAIL_SEARCH` and `AUTH_LDAP_USERNAME_ATTR`. See
  the [LDAP configuration
  instructions](../production/authentication-methods.md#ldap-including-active-directory)
  for details. You can use the usual `manage.py query_ldap` method to
  verify whether your configuration is working correctly.
- The Zulip web and desktop apps have been converted to directly count
  all unread messages, replacing an old system that just counted the
  (recent) messages fully fetched by the web app. This one-time
  transition may cause some users to notice old messages that were
  sent months or years ago "just became unread". What actually
  happened is the user never read these messages, and the Zulip web app
  was not displaying that. Generally, the fix is for users to simply
  mark those messages as read as usual.
- Previous versions of Zulip's installer would generate the secrets
  `local_database_password` and `initial_password_salt`. These
  secrets don't do anything, as they only modify behavior of a Zulip
  development environment. We recommend deleting those lines from
  `/etc/zulip/zulip-secrets.conf` when you upgrade to avoid confusion.
- This release has a particularly expensive database migration,
  changing the `UserMessage.id` field from an `int` to a `bigint` to
  support more than 2 billion message deliveries on a Zulip server.
  It runs in 2 phases: A first migration that doesn't require the
  server to be down (which took about 4 hours to process the 250M rows
  on chat.zulip.org, and a second migration that does require downtime
  (which took about 60 seconds for chat.zulip.org). You can check the
  number of rows for your server with `UserMessage.objects.count()`.

  We expect that most Zulip servers can happily just use the normal
  upgrade process with a few minutes of downtime. Zulip servers with
  over 1M messages may want to first upgrade to [this
  commit](https://github.com/zulip/zulip/commit/b008515d63841e1c0a16ad868d3d67be3bfc20ca)
  using `upgrade-zulip-from-git`, following the instructions to avoid
  downtime, and then upgrade to the new release.

#### Full feature changelog

- Added sortable columns to all tables in settings pages.
- Added web app support for self-service public data exports.
- Added 'e' keyboard shortcut for editing currently selected message.
- Added support for unstarring all starred messages.
- Added support for using `|` as an OR operator in sidebar search features.
- Added direct download links for Android APKs to our /apps/ page.
- Added a responsive design for our /integrations/ pages.
- Added typeahead for slash commands.
- Added more expansive moderation settings for who can create streams,
  edit user groups, or invite other users to join streams.
- Added new Bitbucket Server, Buildbot, Harbor, Gitea and Redmine integrations.
- Added proper open graph tags for linking to a Zulip organization.
- Added organization setting to disable users uploading new avatars
  (for use with LDAP synchronization).
- Added support for completely disabling the file upload feature.
- Added a new "external account" custom profile field type, making it
  convenient to link to profiles on GitHub, Twitter, and other tools.
- Added support for choosing which email address to use in GitHub auth.
- Added a new setting to control whether inactive streams are demoted.
- Added web app support for new desktop app features: inline reply
  from notifications, and detecting user presence from OS APIs.
- Added Markdown support for headings, implemented using `# heading`,
  and removed several other unnecessary differences from CommonMark.
- Added local echo when editing messages for a more responsive experience.
- Changes to global notification settings for stream messages now
  affect existing subscriptions where the user had not explicitly
  changed the notification settings, as expected.
- The default setting value is now to send mobile push notifications
  if the user was recently online.
- Fixed issues with positioning and marking messages as read when
  doing a search where some results are unread messages.
- The private messages widget shows much deeper history of private
  message conversations in a scrollable widget (1K PMs of history).
- When there are dozens of unread topics, topic lists in the left
  sidebar now show at most 8 topics, with the rest behind "more topics".
- New users now see their most recent 20 messages as unread, to
  provide a better onboarding experience.
- Redesigned the in-app "keyboard shortcuts" popover to be more usable.
- Redesigned the interactions on several settings pages.
- Significantly improved the visual spacing around bulleted lists,
  blockquotes, and code blocks in Zulip's message feed.
- Extended buttons to visit links in topics to all URLs, not just
  URLs added by a linkifier.
- Extended several integrations to cover more events and fix bugs, and
  rewrote formatting for dozens of integrations for cleaner punctuation.
- The beta "weekly digest emails" feature is again available as an
  organization-level configuration option, after several improvements.
- The administrative UI for managing bots now nicely links to the
  bot's owner.
- Restructured "private messages" widget to have a cleaner design.
- Significantly improved performance of the backend Markdown processor.
- Significantly improved help center documentation of dozens of features.
- Simplified and internationalized some notification bot messages.
- The compose box placeholder now shows users active status.
- Clicking the "EDITED" text on a message now pops message edit history.
- Adjusted the default streams in new realms to be easier to
  understand for new users.
- Improved default nginx TLS settings for stronger security.
- Improved UI of administrative user management UI.
- Improved error messages for various classes of invalid searches.
- Improved styling of both Markdown unordered and numbered lists.
- Compose typeahead now autofills stream field if only subscribed to
  one stream.
- Bot users can now post to announcement-only streams if their owners
  can (this preserves the pre-existing security model).
- User full names now must use characters valid in an email from line.
- Settings pages that normal users cannot modify are now hidden by default.
- The `has:link`, `has:attachment`, and `has:image` search keywords
  have been redesigned to correctly handle corner cases like links in
  code blocks.
- Replaced title attributes with nice tooltips in the message feed and
  buddy list.
- Fixed incorrect caching settings for the Zulip API, which could result
  in browsers appearing to display old content or remark messages unread.
- Fixed a bug that prevented sending mobile push notifications when the
  user was recently online via the mobile app.
- Fixed buggy handling of LaTeX in quote-and-reply.
- Fixed buggy rendering of bulleted lists inside blockquotes.
- Fixed several bugs with CORS in the nginx configuration.
- Fixed error message for GitHub login attempts with a deactivated account.
- Fixed email gateway issues with non-Latin characters in stream names.
- Fixed endless re-synchronization of LDAP user avatars (which
  could cause user-visible performance issues for desktop/web clients).
- Fixed all known bugs with advanced LDAP data synchronization.
- Fixed numbered list handling of blank lines between blocks.
- Fixed performance issues that made users soft-deactivated for over a
  year unable to return to the app.
- Fixed missing -X GET/POST parameters in API docs curl examples. The
  API documentation for curl examples is now automatically generated
  with automated tests for the examples to prevent future similar bugs.
- Fixed multi-line /me messages only working for the sender.
- Fixed password strength meter not updating on paste.
- Fixed numerous errors and omissions in the API documentation. Added
  a test suite comparing the API documentation to the implementation.
- Fixed copy/paste of blocks of messages in Firefox.
- Fixed problems with exception reporting when memcached is down.
- Fixed pinned streams being incorrectly displayed as inactive.
- Fixed password reset page CSS for desktop app.
- Fixed "more topics" appearing for new streams, where we can be
  confident we already have all the topics cached in the browser.
- Fixed some subtle bugs with event queues and message editing.
- Fixed real-time sync for reactions and message edits on a message
  sent to a private stream with shared history before the current user
  joined that stream.
- Fixed several subtle real-time sync issues with "stream settings".
- Fixed a few subtle Markdown processor bugs involving emoji.
- Fixed several issues where linkifiers validation was overly restrictive.
- Fixed several rare/minor UI consistency issues in the left sidebar.
- Fixed issues involving saving a message edit before file upload completes.
- Fixed issues with pasting images into the compose box from Safari.
- Fixed email gateway bot being created with incorrectly cached permissions.
- Fixed guest users seeing UI widgets they can't use.
- Fixed several issues with click handlers incorrectly closing compose.
- Fixed buggy behavior of /me messages not ending with a paragraph.
- Fixed several major UI issues with the mobile web app.
- Fixed HTML styling when copy-pasting content out of Zulip's night theme.
- Fixed obscure traceback with Virtualenv 16.0.0 unexpectedly installed.
- Added a new visual tool for testing webhook integrations.
- Rewrote the Google authentication backend to use python-social-auth,
  removing Zulip's original 2013-era SSO authentication backend.
- The `/server_settings` API now advertises supported authentication
  methods alongside details on how to render login/registration buttons.
- Rewrote HTML/CSS markup for various core components to be more
  easily modified.
- Removed the legacy static asset pipeline; everything now uses webpack.
- Renamed the system bot Zulip realm to "zulipinternal" (was "zulip").
- Switched our scrollbars to use simplebar, fixing many subtle
  scrollbar-related bugs in the process.
- Enabled webpack code splitting and deduplication.
- Started migrating our frontend codebase to TypeScript.

## Zulip Server 2.0.x series

### Zulip Server 2.0.8

_Released 2019-12-12_

- CVE-2019-19775: Close open redirect in thumbnail view.

### Zulip Server 2.0.7

_Released 2019-11-21_

- CVE-2019-18933: Fix insecure account creation via social authentication.
- Added backend enforcement of zxcvbn password strength checks.

### Zulip Server 2.0.6

_Released 2019-09-23_

- Updated signing keys for the PGroonga repository for Debian 9.
- Fixed creation of linkifiers with URLs containing &.
- Fixed a subtle bug that could cause the message list to suddenly
  scroll up in certain rare race conditions.

### Zulip Server 2.0.5

_Released 2019-09-11_

- CVE-2019-16215: Fix DoS vulnerability in Markdown LINK_RE.
- CVE-2019-16216: Fix MIME type validation.
- Fixed email gateway postfix configuration for Ubuntu 18.04.
- Fixed support for hidden_by_limit messages in Slack import.
- Fixed confusing output from the `knight` management command.

### Zulip Server 2.0.4

_Released 2019-06-29_

- Fixed several configuration-dependent bugs that caused
  restore-backup to crash.
- Fixed a table layout bug in "deactivated users" settings.
- Fixed an exception when administrators edited bot users when custom
  profile fields were configured in the organization.
- Fixed a bug enabling the PGRoonga search backend with older PostgreSQL.
- Fixed getting personal API key when passwords are disabled.

### Zulip Server 2.0.3

_Released 2019-04-23_

- Added documentation for upgrading the underlying OS version.
- Made uwsgi buffer size configurable (relevant for sites putting
  Zulip behind a proxy that adds many HTTP headers).
- Fixed loss of LaTeX syntax inside quote-and-reply.
- Fixed virtualenv-related bug when upgrading Zulip when the system
  virtualenv package is 16.0.0 or newer (no supported platform has
  such a version by default, but one can install it manually).
- Fixed `manage.py query_ldap` test tool (broken in 2.0.2).
- Fixed several bugs in new backup and restore tools.
- Fixed minor bugs with YouTube previews.

### Zulip Server 2.0.2

_Released 2019-03-15_

- Fixed a regression in the Puppet configuration for S3 upload backend
  introduced in 2.0.1.
- Fixed a too-fast fade for "Saved" in organization settings.
- Fixed a white flash when loading a browser in night mode.
- Fixed a few bugs in new LDAP synchronization features.
- Fixed a buggy validator for custom stream colors.
- Fixed a confusing "Subscribe" button appearing for guest users.
- Updated translations, including a new Italian translation.

### Zulip Server 2.0.1

_Released 2019-03-04_

- Fixed handling of uploaded file routing on Ubuntu 14.04.
- Fixed buggy behavior of branding logos in night theme.
- Fixed handling of deployment directories being owned by root.
- The styling of "unavailable" status icons is now less prominent.
- The "deactivated realm" error page now auto-refreshes, to handle
  realm reactivation.
- Updated documentation to avoid recommending realm deactivation as
  a preferred approach to prepare for backups.
- Added support for using multiple organizations with same LDAP
  backend configuration.

### Zulip Server 2.0.0

_Released 2019-03-01_

#### Highlights

- Added automation for synchronizing user avatars, custom profile
  fields, disabled status, and more from LDAP/active directory.
- Added support for explicitly setting oneself as "away" and "user
  status" messages.
- Added a built-in /poll slash command for lightweight polls.
- Added experimental support for using Zoom as the video chat
  provider. We now support Jitsi, Google Hangouts, and Zoom.
- Added support for branding the top-left corner of the logged in app
  with an organization's logo.
- Zulip's "Guest users" feature is no longer experimental.
- The HipChat/Stride data import tool is no longer experimental.
  Our HipChat and Slack import tools are now well-tested with millions
  of messages, 10,000s of users, and 100,000s of uploaded files.
- Added a built-in tool for backups and restoration.
- Deprecated support for Ubuntu 14.04. Zulip 2.0.x will continue to
  support Ubuntu 14.04, but Zulip 2.1.0 will remove support for
  installing on Ubuntu 14.04.

#### Upgrade notes for 2.0.0

- This release adds support for submitting basic usage statistics to
  help the Zulip core team. This feature can be enabled only if a server
  is using the [Mobile Push Notification Service][mobile-push],
  and is enabled by default in that case. To disable it, set
  `SUBMIT_USAGE_STATISTICS = False` in `/etc/zulip/settings.py`.

#### Full feature changelog

- Added support for CentOS 7 in the development environment
  provisioning process. This is an important step towards production
  CentOS/RHEL 7 support.
- Added a new invitation workflow with reusable links.
- Added a new Azure Active Directory authentication integration.
  New authentication backends supported by python-social-auth can now be
  added with just a few dozen lines of code.
- Added API documentation for user groups and custom emoji.
- Administrators can now easily delete a topic.
- Added display of a user's role (administrator, guest, etc.) in
  various relevant places.
- Added support for sending "topic" rather than the legacy "subject"
  for the topic in most API endpoints.
- Added helpful notifications for some common webhook
  misconfigurations.
- Added organization setting to control whether users are allowed to
  include message content in missed-message emails (for compliance).
- Added an automated notification when streams are renamed.
- Added support for changing the default notification sound.
- Added Ctrl+. shortcut for narrowing to current compose recipient.
- Added icons to indicate which "organization settings" tabs are
  available to regular users.
- Added a tool for migrating from S3 to the local file uploads backend.
- Added protocol for communicating version incompatibility to mobile apps.
- Added support for copying avatar and other profile data when
  creating a second account on a Zulip server with a given email address.
- Added /digest endpoint for viewing the current digest email on the web.
- Added alert for when a user sends a message when scrolled too far up.
- Added internationalization for outgoing emails.
- Added a Review Board integration, and improved numerous existing integrations.
- Added support for multi-line messages for the /me feature.
- Added Markdown rendering of text when displaying custom profile fields.
- Added "silent mentions" syntax (`@_**Tim Abbott**`), which show
  visually, but don't trigger a notification to the target user.
- Added support for using lightbox in compose preview.
- Changes in date no longer force a repeated recipient bar. This
  fixes a common source of confusion for new users.
- Suppressed notifications when quoting a message mentioning yourself.
- Message editing now has the compose widgets for emoji, video calls, etc.
- Message editing now has a Markdown preview feature just like compose.
- Message editing now uses same "Enter-sends" behavior as compose.
- Organization administrators can now edit users' custom profile fields.
- Optimized performance of data import from Slack, HipChat, etc.
- Improved "new user" emails to clearly indicator login details.
- Improved the UI for "drafts" and "message edit history".
- Improved linkifier handling of languages with character alphabets.
- Improved accessibility of emoji rendering in messages bodies.
- Eliminated UI lag when using "Quote and reply".
- Expanded production documentation for more unusual deployment options.
- Expanded set of characters allowed in custom linkifiers.
- Optimized development provisioning; now takes 2s in the no-op case.
- Zulip's help center now has nicely generated open graph tags.
- Fixed missing API authentication headers for mobile file access.
- Fixed various select and copy-paste issues.
- Fixed various back button bugs in settings UI.
- Fixed various mobile web visual issues.
- Fixed unnecessary resizing of animated custom emoji.
- Fixed several performance issues for organizations with 1000s of streams.
- Fixed various error handling bugs sending push notifications.
- Fixed handling of diacritics in user-mention typeahead.
- Fixed several bugs with importing data into Zulip's S3 backend.
- Fixed display of full recipients list in "private messages" hover.
- Fixed bugs involving muting and renamed streams.
- Fixed soft-deactivation performance issues with many thousands of users.
- Countless behind-the-scenes improvements to Zulip's codebase,
  tooling, automated tests, error handling, and APIs.

## Zulip Server 1.9.x series

### Zulip Server 1.9.2

_Released 2019-01-29_

This release migrates Zulip off a deprecated Google+ API (necessary
for Google authentication to continue working past March 7), and
contains a few bug fixes for the installer and Slack import. It has
minimal changes for existing servers not using Google authentication.

- Updated the Google auth integration to stop using a deprecated and
  soon-to-be-removed Google+ authentication API.
- Improved installer error messages for common configuration problems.
- Fixed several bugs in Slack, Gitter, and HipChat import tools.
- Fixed a subtle bug in garbage-collection of the node_modules cache.
- Optimized performance of Slack import for organizations with
  thousands of users.

### Zulip Server 1.9.1

_Released 2018-11-30_

This release is primarily intended to improve the experience for new
Zulip installations; it has minimal changes for existing servers.

- Added support for getting multi-domain certificates with setup-certbot.
- Improved various installer error messages and sections of the
  installation documentation to help avoid for common mistakes.
- The Google auth integration now always offers an account chooser.
- Fixed buggy handling of avatars in Slack import.
- Fixed nginx configuration for mobile API authentication to access uploads.
- Updated translation data, including significant new Italian strings.

### Zulip Server 1.9.0

_Released 2018-11-07_

#### Highlights

- Support for Ubuntu 18.04 and Debian 9 (our first non-Ubuntu
  platform!). We expect to deprecate support for installing a new
  Zulip server on Ubuntu 14.04 in the coming months, in preparation
  for Ubuntu 14.04’s end-of-life in April 2019.
- New data import tools for HipChat and Gitter. The Slack importer
  is now out of beta.
- Zulip Python process startup time is about 30% faster; this effort
  resulted in upstream contributions to fix significant performance
  bugs in django-bitfield, libthumbor, and pika.
- You can now configure custom (organization-specific) fields for user
  profiles; Zulip can now serve as your organization’s employee
  directory.
- Zulip now supports using Google Hangouts instead of Jitsi as the
  video chat provider.
- Users can now configure email and mobile push notifications for
  all messages in a stream (useful for low-traffic
  streams/organizations), not just for messages mentioning them.
- New [stream settings](https://zulip.com/help/channel-permissions#private-channels)
  control whether private stream subscribers can access history
  from before they joined, and allow configuring streams to only
  allow administrators to post.
- Zulip now has experimental support for guest users (intended
  for use cases like contractors who the organization only wants
  to have access to a few streams).
- New native integrations for Ansible Tower, Appveyor, Clubhouse,
  Netlify, and Zabbix; Zulip now has over 100 native integrations (in
  addition to hundreds more available via Zapier and IFTTT).
- New translations for Ukrainian, Portuguese, Indonesian, Dutch, and
  Finnish. Zulip now has complete or nearly-complete translations
  for German, Spanish, French, Portuguese, Russian, Ukrainian,
  Czech, Finnish, and Turkish. Partial translations for Chinese,
  Dutch, Korean, Polish, Japanese, and Indonesian cover the majority
  of the total strings in the project.

#### Upgrade notes for 1.9.0

- Zulip 1.9 contains a significant database migration that can take
  several minutes to run. The upgrade process automatically minimizes
  disruption by running this migration first, before beginning the
  user-facing downtime. However, if you'd like to watch the downtime
  phase of the upgrade closely, we recommend
  running them first manually
  as well as the usual trick of doing an apt upgrade first.

#### Full feature changelog

- Added an organization setting for message deletion time limits.
- Added an organization setting to control who can edit topics.
- Added Ctrl+K keyboard shortcut for getting to search (same as /, but
  works even when you're inside compose).
- Renamed the hotkey for starring a message to Ctrl+S.
- Added the new `SOCIAL_AUTH_SUBDOMAIN` setting, which all servers using
  both GitHub authentication and hosting multiple Zulip organizations
  should set (see [the docs for details](../production/multiple-organizations.md#authentication)).
- Added automatic thumbnailing of images, powered by thumbor. The new
  THUMBOR_URL setting controls this feature; it is disabled by default
  in this release, because the mobile apps don't support it yet.
- Added documentation on alternative production deployment options.
- Added Gitter and HipChat data import tools.
- Added support for using both LDAPAuthBackend and EmailAuthBackend.
- Added support for rendering message content written in right-to-left
  languages in a right-to-left style.
- Added support for compose keyboard shortcuts in message edit UI.
- Added a fast database index supporting the "Private messages" narrow.
- Added a notification setting for whether to send "new login" emails.
- Dramatically expanded our API documentation to cover many more endpoints.
- Optimized the performance of loading Zulip in an organization with
  thousands of users and hundreds of bot users.
- Optimized production release tarballs to save about 40MB of size.
- Dropped support for the EmojiOne and Apple emoji sets, and added
  support for the Google modern emoji set.
- Removed the "Delete streams" administration page; one can delete
  streams directly on "Manage streams".
- Removed support code for the (long-deprecated) legacy desktop app.
- Fixed several bugs with progress bars when uploading files.
- Fixed several bugs in `manage.py register_server`.
- Fixed several minor real-time sync issues with stream settings.
- Fixed some tricky corner cases with the web app's caching model and
  narrowing to the first unread message.
- Fixed confusing intermediate states of group PMs online indicators.
- Fixed several subtle unread count corner case bugs.
- Fixed several installer issues to make it easier to Dockerize Zulip.
- Fixed several subtle issues with both the LDAP/Active Directory
  integration and its documentation, making it much easier to set up.
- Fixed several minor bugs and otherwise optimized search typeahead.
- Fixed a bad nginx configuration interaction with servers that have
  misconfigured IPv6.
- Fixed most of the caveats on the Slack data import tool.
- Fixed memcached cache size issues for organizations over 10,000 users.
- Zulip's data export system has full support for all features, and
  tests to ensure that it stays that way.
- Rewrote user documentation for dozens of integrations.
- Rewrote the GitHub authentication backend (and more generally our
  python-social-auth integration) to make it easier to add new auth methods.
- Upgraded to modern versions of most of our stale dependencies.
- Updated our CSS toolchain to support hot module reloading.
- Updated numerous pages within the /help/ site.
- We no longer require re-authing to sign up after trying to log in with
  an OAuth authentication backend (GitHub or Google).
- Made major improvements to the help center.
- Improved system for configuring the S3 file uploads backend.
- Improved emoji typeahead sorting.
- Improved Zulip's layout for windows with a width around 1024px.
- Improved Zulip's generic error handling behavior for webhooks.
- Improved keyboard navigation of settings and popovers.
- Renamed "realm filters" to "linkifiers", at least in the UI.
- Converted several layered-checkbox settings to clearer dropdowns.
- Cleaned up some legacy APIs still using email addresses.
- Made arrow-key navigation work within right and left sidebar search.
- Fixed performance issues of the right sidebar user list with 5000+
  user accounts on a server.
- Emails and several other onboarding strings are now tagged for
  translation.
- Optimized the performance of importing Zulip by about 30%. This
  significantly decreases the load spike when restarting a Zulip server.
- Optimized the performance of development provisioning; a no-op
  provision now completes in about 3.5s.
- Migrated our static asset pipeline to webpack.
- Our steady work on codebase quality and our automated test suite
  continues. Backend test coverage is now an incredible 98%.

## Zulip Server 1.8.x series

### Zulip Server 1.8.1

_Released 2018-05-07_

- Added an automated tool (`manage.py register_server`) to sign up for
  the [mobile push notifications service][mobile-push].
- Improved rendering of block quotes in mobile push notifications.
- Improved some installer error messages.
- Fixed several minor bugs with the new Slack import feature.
- Fixed several visual bugs with the new compose input pills.
- Fixed several minor visual bugs with night mode.
- Fixed bug with visual clipping of "g" in the left sidebar.
- Fixed an issue with the LDAP backend users' Organization Unit (OU)
  being cached, resulting in trouble logging in after a user was moved
  between OUs.
- Fixed a couple subtle bugs with muting.

### Zulip Server 1.8.0

_Released 2018-04-17_

#### Highlights

- Dramatically simplified the server installation process; it's now possible
  to install Zulip without first setting up outgoing email.
- Added experimental support for importing an organization's history
  from Slack.
- Added a new "night mode" theme for dark environments.
- Added a video call integration powered by Jitsi.
- Lots of visual polish improvements.
- Countless small bugfixes both in the backend and the UI.

**Security and privacy:**

- Several important security fixes since 1.7.0, which were released
  already in 1.7.1 and 1.7.2.
- The security model for private streams has changed. Now
  organization administrators can remove users, edit descriptions, and
  rename private streams they are not subscribed to. See Zulip's
  security model documentation for details.
- On Ubuntu 16.04, the local uploads backend now does the same security
  checks that the S3 backend did before serving files to users.
  Ubuntu 14.04's version of nginx is too old to support this and so
  the legacy model is the default; we recommend upgrading.
- Added an organization setting to limit creation of bots.
- Refactored the authentication backends codebase to be much easier to
  verify.
- Added a user setting to control whether email notifications include
  message content (or just the fact that there are new messages).

**Visual and UI:**

- Added a user setting to translate emoticons/smileys to emoji.
- Added a user setting to choose the emoji set used in Zulip: Google,
  Twitter, Apple, or Emoji One.
- Expanded setting for displaying emoji as text to cover all display
  settings (previously only affected reactions).
- Overhauled our settings system to eliminate the old "save changes"
  button system.
- Redesigned the "uploaded files" UI.
- Redesigned the "account settings" UI.
- Redesigned error pages for the various email confirmation flows.
- Our emoji now display at full resolution on retina displays.
- Improved placement of text when inserting emoji via picker.
- Improved the descriptions and UI for many settings.
- Improved visual design of the help center (/help/).

**Core chat experience:**

- Added support for mentioning groups of users.
- Added a setting to allow users to delete their messages.
- Added support for uploading files in the message-edit UI.
- Redesigned the compose are for private messages to use pretty pills
  rather than raw email addresses to display recipients.
- Added new Ctrl+B, Ctrl+I, Ctrl+L compose shortcuts for inserting
  common syntax.
- Added warning when linking to a private stream via typeahead.
- Added support for automatically-numbered Markdown lists.
- Added a big warning when posting to #announce.
- Added a notification when drafts are saved, to make them more
  discoverable.
- Added a fast local echo to emoji reactions.
- Messages containing just a link to an image (or an uploaded image)
  now don't clutter the feed with the URL: we just display the image.
- Redesigned the API for emoji reactions to support the full range of
  how emoji reactions are used.
- Fixed most of the known (mostly obscure) bugs in how messages are
  formatted in Zulip.
- Fixed "more topics" to correctly display all historical topics for
  public streams, even though from before a user subscribed.
- Added a menu item to mark all messages as read.
- Fixed image upload file pickers offering non-image files.
- Fixed some subtle bugs with full-text search and Unicode.
- Fixed bugs in the "edit history" HTML rendering process.
- Fixed popovers being closed when new messages come in.
- Fixed unexpected code blocks when using the email mirror.
- Fixed clicking on links to a narrow opening a new window.
- Fixed several subtle bugs with the email gateway system.
- Fixed layering issues with mobile Safari.
- Fixed several obscure real-time synchronization bugs.
- Fixed handling of messages with a very large HTML rendering.
- Fixed several bugs around interacting with deactivated users.
- Fixed interaction bugs with unread counts and deleting messages.
- Fixed support for replacing deactivated custom emoji.
- Fixed scrolling downwards in narrows.
- Optimized how user avatar URLs are transmitted over the wire.
- Optimized message sending performance a bit more.
- Fixed a subtle and hard-to-reproduce bug that resulted in every
  message being condensed ([More] appearing on every message).
- Improved typeahead's handling of editing an already-completed mention.
- Improved syntax for inline LaTeX to be more convenient.
- Improved syntax for permanent links to streams in Zulip.
- Improved behavior of copy-pasting a large number of messages.
- Improved handling of browser undo in compose.
- Improved saved drafts system to garbage-collect old drafts and sort
  by last modification, not creation.
- Removed the legacy "Zulip labs" autoscroll_forever setting. It was
  enabled mostly by accident.
- Removed some long-deprecated Markdown syntax for mentions.
- Added support for clicking on a mention to see a user's profile.
- Links to logged-in content in Zulip now take the user to the
  appropriate upload or view after a user logs in.
- Renamed "Home" to "All messages", to avoid users clicking on it too
  early in using Zulip.
- Added a user setting to control whether the organization's name is
  included in email subject lines.
- Fixed uploading user avatars encoded using the CMYK mode.

**User accounts and invites:**

- Added support for users in multiple realms having the same email.
- Added a display for whether the user is logged-in in logged-out
  pages.
- Added support for inviting a new user as an administrator.
- Added a new organization settings page for managing invites.
- Added rate-limiting on inviting users to join a realm (prevents spam).
- Added an organization setting to disable welcome emails to new users.
- Added an organization setting to ban disposable email addresses
  (I.e.. those from sites like mailinator.com).
- Improved the password reset flow to be less confusing if you don't
  have an account.
- Split the Notifications Stream setting in two settings, one for new
  users, the other for new streams.

**Stream subscriptions and settings:**

- Added traffic statistics (messages/week) to the "Manage streams" UI.
- Fixed numerous issues in the "stream settings" UI.
- Fixed numerous subtle bugs with the stream creation UI.
- Changes the URL scheme for stream narrows to encode the stream ID,
  so that they can be robust to streams being renamed. The change is
  backwards-compatible; existing narrow URLs still work.

**API, bots, and integrations:**

- Rewrote our API documentation to be much more friendly and
  expansive; it now covers most important endpoints, with nice examples.
- New integrations: ErrBot, GoCD, Google Code-In, Opbeat, Groove,
  Raygun, Insping, Dialogflow, Dropbox, Front, Intercom,
  Statuspage.io, Flock and Beeminder.
- Added support for embedded interactive bots.
- Added inline preview + player for Vimeo videos.
- Added new event types and fixed bugs in several webhook integrations.
- Added support for default bots to receive messages when they're
  mentioned, even if they are not subscribed.
- Added support for overriding the topic is all incoming webhook integrations.
- Incoming webhooks now send a private message to the bot owner for
  more convenient testing if a stream is not specified.
- Rewrote documentation for many integrations to use a cleaner
  numbered-list format.
- APIs for fetching messages now provide more metadata to help clients.

**Keyboard shortcuts:**

- Added new "basics" section to keyboard shortcuts documentation.
- Added a new ">" keyboard shortcut for quote-and-reply.
- Added a new "p" keyboard shortcut to jump to next unread PM thread.
- Fixed several hotkeys scope bugs.
- Changed the hotkey for compose-private-message from "C" to "x".
- Improve keyboard navigation of left and right sidebars with arrow keys.

**Mobile apps backend:**

- Added support for logging into the mobile apps with RemoteUserBackend.
- Improved mobile notifications to support narrowing when one clicks a
  mobile push notification.
- Statistics on the fraction of strings that are translated now
  include strings in the mobile apps as well.

**For server admins:**

- Added certbot support to the installer for getting certificates.
- Added support for hosting multiple domains, not all as subdomains of
  the same base domain.
- Added a new nagios check for the Zulip analytics state.
- Fixed buggy APNs logic that could cause extra exception emails.
- Fixed a missing dependency for the localhost_sso auth backend.
- Fixed subtle bugs in garbage-collection of old node_modules versions.
- Clarified instructions for server settings (especially LDAP auth).
- Added missing information on requesting user in many exception emails.
- Improved Tornado retry logic for connecting to RabbitMQ.
- Added a server setting to control whether digest emails are sent.

**For Zulip developers:**

- Migrated the codebase to use the nice Python 3 typing syntax.
- Added a new /team/ page explaining the team, with a nice
  visualization of our contributors.
- Dramatically improved organization of developer docs.
- Backend test coverage is now 95%.

#### Upgrade notes for 1.8.0

This major release has no special upgrade notes.

## Zulip Server 1.7.x series

### Zulip Server 1.7.2

_Released 2018-04-12_

This is a security release, with a handful of cherry-picked changes
since 1.7.1. All Zulip server admins are encouraged to upgrade
promptly.

- CVE-2018-9986: Fix XSS issues with frontend Markdown processor.
- CVE-2018-9987: Fix XSS issue with muting notifications.
- CVE-2018-9990: Fix XSS issue with stream names in topic typeahead.
- CVE-2018-9999: Fix XSS issue with user uploads. The fix for this
  adds a Content-Security-Policy for the `LOCAL_UPLOADS_DIR` storage
  backend for user-uploaded files.

Thanks to Suhas Sunil Gaikwad for reporting CVE-2018-9987 and w2w for
reporting CVE-2018-9986 and CVE-2018-9990.

### Zulip Server 1.7.1

_Released 2017-11-21_

This is a security release, with a handful of cherry-picked changes
since 1.7.0. All Zulip server admins are encouraged to upgrade
promptly.

This release includes fixes for the upgrade process, so server admins
running a version from before 1.7 should upgrade directly to 1.7.1.

- CVE-2017-0910: On a server with multiple realms, a vulnerability in
  the invitation system allowed an authorized user of one realm to
  create an account on any other realm.
- The Korean translation is now complete, a huge advance from almost
  nothing in 1.7.0. The French translation is now nearly complete,
  and several other languages have smaller updates.
- The installer now sets LC_ALL to a known locale, working around an
  issue where some dependencies fail to install in some locales.
- We fixed a bug in the script that runs after upgrading Zulip (so
  the fix applies when upgrading to this version), where the
  garbage-collection of old deployments sometimes wouldn't preserve
  the immediate last deployment.

### Zulip Server 1.7.0

_Released 2017-10-25_

#### Highlights

**Web**

- We’ve completely redesigned our onboarding process to explain Zulip,
  and especially topics, to new users.
- We’ve built a beautiful new emoji picker with categories, a
  showcase, and much better data. Note the clean, underscore-free
  display!
- The emails sent by Zulip are more consistent, readable, and visually
  interesting.
- Chinese (Simplified) and Japanese join Spanish, German, and Czech in
  having the user interface fully translated, in addition to partial
  translations for many other languages. We also fixed many small
  issues where strings weren’t tagged for translation.
- Many pages have been redesigned to be easier to use and visually
  cleaner, including the settings pages and the user documentation at
  /help, /integrations, and /apps.

**Mobile and Desktop support**

- Zulip Server 1.7 adds several new APIs that are critical for mobile
  app performance and that let the app track unread messages. If
  you’re using the mobile apps at all (iOS or Android), you will
  definitely want to upgrade to Zulip 1.7.
- The iOS and Android apps can receive push notifications
  (configurable, naturally) for events like PMs and @-mentions. While
  Zulip Server 1.6 has basic support for these, 1.7 brings a new,
  clearer format to notifications, and gives each user more options
  for finer-grained control.
- The new Electron desktop app is out of beta and replaces our legacy
  desktop apps.

**Backend and scaling**

- Zulip now runs exclusively on Python 3. This is the culmination of
  an 18-month migration effort. We are very excited about this!
- We’ve added an automatic "soft deactivation" process, which
  dramatically improves performance for organizations with a large
  number of inactive users, without any impact on those users’
  experience if they later come back.
- Zulip's performance at scale has improved significantly. Performance
  now scales primarily with number of active users (not total
  users). As an example, chat.zulip.org serves 400 monthly active
  users and about 3500 total users, on one VM with just 8GB of RAM and
  a CPU consistently over 90% idle.

#### Upgrade notes for 1.7.0

- Zulip 1.7 contains some significant database migrations that can
  take several minutes to run. The upgrade process automatically
  minimizes disruption by running these first, before beginning the
  user-facing downtime. However, if you'd like to watch the downtime
  phase of the upgrade closely, we recommend
  running them first manually
  as well as the usual trick of doing an apt upgrade first.

- We've removed support for an uncommon legacy deployment model where
  a Zulip server served multiple organizations on the same domain.
  Installs with multiple organizations now require each organization
  to have its own subdomain.

  This change should have no effect for the vast majority of Zulip
  servers that only have one organization. If you manage a server
  that hosts multiple organizations, you'll want to read [our guide on
  multiple organizations](../production/multiple-organizations.md).

- We simplified the configuration for our password strength checker to
  be much more intuitive. If you were using the
  `PASSWORD_MIN_ZXCVBN_QUALITY` setting,
  [it has been replaced](https://github.com/zulip/zulip/commit/a116303604e362796afa54b5d923ea5312b2ea23) by
  the more intuitive `PASSWORD_MIN_GUESSES`.

#### Full feature changelog

- Simplified the process for installing a new Zulip server, as well as
  fixing the most common road bumps and confusing error messages.
- Added a new "incoming webhook" bot type, limited to only sending
  messages into Zulip, for better security.
- Added experimental support for outgoing webhooks.
- Added support for changing the notifications stream.
- Added 'u' hotkey to show a user's profile.
- Added '-' hotkey to toggle collapsing a message.
- Added an organization setting to require topics in stream messages.
- Added an organization setting to control whether edit history is available.
- Added a confirmation dialogue when inviting many users to a new stream.
- Added new notification setting to always get push notifications on a stream.
- Added new "getting started" guides to the user documentation.
- Added support for installing a Zulip server from a Git checkout.
- Added support for mentioning a user when editing a message.
- Added Opsgenie, Google Code-In, Google Search, and xkcd integrations.
- Added support for organization administrators deleting private streams.
- Added support for using any LDAP attribute for login username.
- Added support for searching by group-pm-with.
- Added support for mentioning users when editing messages.
- Added a much prettier prompt for enabling desktop notifications.
- Added a new PHYSICAL_ADDRESS setting to be used in outgoing emails
  to support compliance with anti-spam regulations.
- Dramatically improved the search typeahead experience when using
  multiple operators.
- Improved design for /stats page and added a link to it in the gear menu.
- Improved how timestamps are displayed across the product.
- Improved the appearance of mention/compose typeahead.
- Improved lightbox to support panning and zooming on images.
- Improved "more topics" to fetch all historical topics from the server.
- Improved scrollbars across the site to look good on Windows and Linux.
- Improved visual design of stream management UI.
- Improved management of disk space, especially when deploying with
  Git frequently.
- Improve mention typeahead sort order to prioritize recent senders in
  a stream.
- Swapped the 'q' and 'w' hotkeys to better match the UI.
- Fixed most issues with the registration flow, including adding OAuth
  support for mobile and many corner case problems.
- Significantly improved sort ordering for the emoji picker.
- Fixed most accessibility errors detected by major accessibility
  checker tools.
- Extracted Zulip's Python API and bots ecosystem into its own
  repository, zulip/python-zulip-api.
- Enter hotkey now opens compose in empty narrows.
- Significantly improved performance of "starred messages" and
  "mentions" database queries through new indexes.
- Upgraded to Django 1.11.x.
- Upgraded to a more modern version of the SourceSansPro font.
- Redesigned several settings subpages to be visually cleaner.
- Redesigned Zulip's error pages to feature cute illustrations.
- Dramatically improved the user typeahead algorithm to suggest
  relevant users even in large organizations with 1000s of accounts.
- Fixed log rotation structural issues which wasted a lot of disk.
- Updated notification settings to not require a "save changes" button.
- Rewrote the documentation for almost all of our integrations to be
  much clearer and more consistent through use of Markdown and macros.
- Restructured Zulip's management commands to use a common system for
  accessing realms and users.
- Made starting editing a message you just sent not require a round trip.
- Dramatically increased test coverage of the frontend codebase.
- Dramatically improved the responsive mobile user experience.
- Changed the right sidebar search to ignore diacritics.
- Overhauled error handling in the new user registration flows.
- Fixed minor bugs in several webhook integrations.
- Fixed several local echo bugs involving mentions and line-wrapping.
- Fixed various inconsistent old-style buttons in settings pages.
- Fixed some obscure bugs with uploading files.
- Fixed issues with deactivating realm emoji.
- Fixed rendering of emoji in tweet previews.
- Fixed buggy translation caching which filled local storage.
- Fixed handling of desktop and mobile apps in new-login emails.
- Fixed caching of source repository in upgrade-zulip-from-git.
- Fixed numerous minor internationalization bugs.
- Fixed several bugs with the LDAP authentication backend.
- Fixed several corner case bugs with push notification.
- Fixed rendering of realm emoji in missed-message emails.
- Fixed various endpoints incorrectly using the PUT HTTP method.
- Fixed bugs in scrolling up using the home key repeatedly.
- Fixed a bug where private messages from multiple users could be
  included in a single missed-message email.
- Fixed issues with inconsistent visual display of @-all mentions.
- Fixed zombie process leaks on servers with <4GB of RAM.
- Fixed Markdown previews of /me messages.
- Fixed a subtle bug involving timestamps of locally echoed messages.
- Fixed the behavior of key combinations like Ctrl+Enter in the compose box.
- Worked around Google Compute Engine's default boto configuration,
  which broke Zulip (and any other app using boto).
- Zulip now will gracefully handle the PostgreSQL server being restarted.
- Optimized marking an entire topic as read.
- Switched from npm to yarn for downloading JS packages.
- Switched the function of the 'q' and 'w' search hotkeys.
- Simplified the settings for configuring senders for our emails.
- Emoji can now be typed with spaces, e.g., entering "robot face" in
  the typeahead as well as "robot_face".
- Improved title and alt text for Unicode emoji.
- Added development tools to make iterating on emails and error pages easy.
- Added backend support for multi-use invite links (no UI for creating yet).
- Added a central debugging log for attempts to send outgoing emails.
- Added a deprecation notice for the legacy QT-based desktop app.
- Removed most remaining legacy API format endpoints.
- Removed the obsolete shortname-based syntax.
- Removed the old django-guardian dependency.
- Removed several obsolete settings.
- Partially completed migration to webpack as our static asset bundler.

## Zulip Server 1.6.x and older

### Zulip Server 1.6.0

_Released 2017-06-06_

#### Highlights

- A complete visual redesign of the logged-out pages, including login,
  registration, integrations, etc.
- New visual designs for numerous UI elements, including the emoji
  picker, user profile popovers, sidebars, compose, and many more.
- A complete redesign of the Zulip settings interfaces to look a lot
  nicer and be easier to navigate.
- Organization admins can now configure the login and registration
  pages to show visitors a nice organization profile with custom text
  and images, written in Markdown.
- Massively improved performance for presence and settings pages,
  especially for very large organizations (1000+ users).
- A dozen useful new keyboard shortcuts, from editing messages to
  emoji reactions to drafts and managing streams.
- Typing notifications for private message threads.
- Users can now change their own email address.
- New saved-drafts feature.
- The server can now run on a machine with as little as 2GB of RAM.
- The new [Electron desktop app][electron-app] and new
  [React Native mobile app for iOS][ios-app] are now the recommended
  Zulip apps.
- Mobile web now works much better, especially on iOS.
- Support for sending mobile push notifications via
  [a new forwarding service][mobile-push]
- Complete translations for Spanish, German, and Czech (and
  expanded partial translations for Japanese, Chinese, French,
  Hungarian, Polish, Dutch, Russian, Bulgarian, Portuguese,
  Serbian, Malayalam, Korean, and Italian).

[mobile-push]: ../production/mobile-push-notifications.md
[electron-app]: https://github.com/zulip/zulip-desktop/releases
[ios-app]: https://itunes.apple.com/us/app/zulip/id1203036395

#### Full feature changelog

- Added Basecamp, Gogs, Greenhouse, Home Assistant, Slack, Splunk, and
  WordPress webhook integrations.
- Added LaTeX support to the Markdown processor.
- Added support for filtering branches to all Git integrations.
- Added read-only access to organization-level settings for all users.
- Added UI for managing muted topics and uploaded files.
- Added UI for displaying message edit history.
- Added support for various features needed by new mobile app.
- Added deep links for settings/subscriptions interfaces.
- Added an animation when messages are edited.
- Added support for registration with GitHub auth (not just login).
- Added tracking of uploaded file quotas.
- Added option to display emoji as their alt codes.
- Added new audit log table, to eventually support an auditing UI.
- Added several new permissions-related organization settings.
- Added new endpoint for fetching presence data, useful in employee directories.
- Added typeahead for language for syntax highlighting in code blocks.
- Added support for basic Markdown in stream descriptions.
- Added email notifications on new Zulip logins.
- Added security hardening before serving uploaded files.
- Added new PRIVACY_POLICY setting to provide a Markdown privacy policy.
- Added an icon to distinguish bot users as message senders.
- Added a command-line Slack importer tool using the API.
- Added new announcement notifications on stream creation.
- Added support for some newer Unicode emoji code points.
- Added support for users deleting realm emoji they themselves uploaded.
- Added support for organization administrators deleting messages.
- Extended data available to mobile apps to cover the entire API.
- Redesigned bots UI. Now can change owners and reactivate bots.
- Redesigned the visuals of code blocks to be prettier.
- Changed right sidebar presence UI to only show recently active users
  in large organizations. This has a huge performance benefit.
- Changed color for private messages to look better.
- Converted realm emoji to be uploaded, not links, for better robustness.
- Switched the default password hasher for new passwords to Argon2.
- Increased the paragraph spacing, making multi-paragraph.
- Improved formatting of all Git integrations.
- Improved the UI of the /stats analytics pages.
- Improved search typeahead to support group private messages.
- Improved logic for when the compose box should open/close.
- Improved lightbox to support scrolling through images.
- Improved Markdown support for bulleted lists.
- Improved copy-to-clipboard support in various places.
- Improved subject lines of missed message emails.
- Improved handling of users trying to log in with OAuth without an account.
- Improved UI of off-the-Internet errors to not be hidden in narrow windows.
- Improved rate-limiting errors to be more easily machine-readable.
- Parallelized the backend test suite; now runs 1600 tests in <30s.
- Fixed numerous bugs and performance issues with stream management.
- Fixed an issue with the fake emails assigned to bot users.
- Fixed a major performance issue in stream creation.
- Fixed numerous minor accessibility issues.
- Fixed a subtle interaction between click-to-reply and copy-paste.
- Fixed various formatting issues with /me messages.
- Fixed numerous real-time sync issues involving users changing their
  name, avatar, or email address and streams being renamed.
- Fixed numerous performance issues across the project.
- Fixed various left sidebar ordering and live-updated bugs.
- Fixed numerous bugs with the message editing widget.
- Fixed missing logging / rate limiting on browser endpoints.
- Fixed regressions in Zulip's browser state preservation on reload logic.
- Fixed support for Unicode characters in the email mirror system.
- Fixed load spikes when email mirror is receiving a lot of traffic.
- Fixed the ugly grey flicker when scrolling fast on Macs.
- Fixed previews of GitHub image URLs.
- Fixed narrowing via clicking on desktop notifications.
- Fixed Subscribed/Unsubscribed bookends appearing incorrectly.
- Eliminated the idea of a realm having a canonical domain; now
  there's simply the list of allowed domains for new users.
- Migrated avatars to a user-id-based storage setup (not email-based).
- Trailing whitespace is now stripped in code blocks, avoiding
  unnecessary scrollbars.
- Most API payloads now refer to users primarily by user ID, with
  email available for backwards-compatibility. In the future, we may
  remove email support.
- Cleaned up Zulip's supervisord configuration. A side effect is the
  names of the log files have changed for all the queue workers.
- Refactored various endpoints to use a single code path for security
  hardening.
- Removed support for the `MANDRILL_CLIENT` setting. It hadn't been
  used in years.
- Changed `NOREPLY_EMAIL_ADDRESS` setting to `Name <user@example.com>`
  format.
- Disabled the web tutorial on mobile.
- Backend test coverage is now 93%, with 100% in views code.

### Zulip Server 1.5.2

_Released 2017-06-01_

- CVE-2017-0896: Restricting inviting new users to admins was broken.
- CVE-2015-8861: Insecure old version of Handlebars templating engine.

### Zulip Server 1.5.1

_Released 2017-02-07_

- Fix exception trying to copy node_modules during upgrade process.
- Improved styling of /stats page to remove useless login/register links.

### Zulip Server 1.5.0

_Released 2017-02-06_

#### Highlights

- Completely redesigned the Manage streams interface.
- Added support for emoji reactions to messages.
- Added a lightbox for viewing images and videos.
- Added an extensive user documentation site at /help/.
- Added admin setting to auto-linkify certain strings (useful for
  issue numbers and Git commit IDs).
- Upgraded how the main application runs from FastCGI on Django 1.8 to
  uwsgi and Django 1.10.
- Added preliminary support for open graph previews of links (the
  setting, `INLINE_URL_EMBED_PREVIEW`, is disabled by default in this
  release).

#### Full feature changelog

- Added an emoji picker/browser to the compose box.
- Added Markdown preview support to the compose box.
- Added a new analytics system to track interesting usage statistics.
- Added a /stats page with graphs of the analytics data.
- Added display of subscriber counts in Manage streams.
- Added support for filtering streams in Manage streams.
- Added support for setting a stream description on creation.
- Added support for copying subscribers from existing streams on creation.
- Added several new search/filtering UI elements.
- Added UI for deactivating your own Zulip account.
- Added support for viewing the raw Markdown content of a message.
- Added support for deploying Zulip with subdomains for each realm.
  This entailed numerous changes to ensure a consistent experience.
- Added support for (optionally) using PGRoonga to support full-text
  search in all languages (not just English).
- Added AppFollow, GitLab, Google Calendar, GoSquared, HelloSign,
  Heroku, Librato, Mailchimp, Mention, Papertrail, Sentry, Solano
  Labs, Stripe and Zapier integrations.
- Added a webhook integration for GitHub, replacing the deprecated
  github-services hook.
- Normalized the message formatting for all the Zulip Git integrations.
- Added support for VMware Fusion Vagrant provider for faster OSX
  development.
- Added a shields.io style badge for joining a Zulip server.
- Added admin setting for which email domains can join a realm.
- Added admin setting for controlling who can create streams.
- Added admin setting to limit stream creation to older users.
- Added a notification when you muted a topic.
- Added a new hotkey for muting/unmuting topics.
- Added support for testing websockets to the Nagios plugins.
- Added a configuration option to disable websockets.
- Added support for removing one's own Zulip account.
- Added support for realm admins which auth backends are supported.
- Added new organization type concept. This will be used to control
  whether Zulip is optimized around protecting user privacy
  vs. administrative control.
- Added #**streamName** syntax for linking to a stream.
- Added support for viewing Markdown source of messages.
- Added setting to always send push notifications.
- Added setting to hide private message content in desktop
  notifications.
- Added buttons to download .zuliprc files.
- Added italics and strikethrough support in Markdown implementation.
- Added errors for common installations mistakes (e.g., too little RAM).
- Added a new /authors page showing the contributors to the current
  Zulip version.
- Added illustrations to the 404 and 500 pages.
- Upgraded all Python dependencies to modern versions, including
  Django 1.10 (all of Zulip's patches have been merged into mainline).
- Increased backend test coverage of Python codebase to 90%.
- Increased mypy static type coverage of Python code to 100%.
- Added several new linters (eslint, pep8) and cleaned the codebase.
- Optimized the speed of the Zulip upgrade process, especially with Git.
- Have peer_add events send user_id, not email.
- Fixed problems with RabbitMQ when installing Zulip.
- Fixed JavaScript not being gzip-compressed properly.
- Fixed a major performance bug in the Tornado service.
- Fixed a frontend performance bug creating streams in very large realms.
- Fixed numerous bugs where strings were not properly tagged for translation.
- Fixed several real-time sync bugs, and removed several AJAX calls.
  Zulip should be more performant than ever before.
- Fixed Zulip Tornado service not working with http_proxy set in environment.
- Fixed text overflow in stream subscriptions.
- Fixed CSS issues with message topic editing.
- Fixed several transactionality bugs (e.g., in Huddle creation).
- Fixed missed-message email configuration error handling.
- Fixed annoying @-mentions in Jira integration.
- Fixed various mismatches between frontend and backend Markdown
  implementations.
- Fixed various popover-related UI bugs.
- Fixed duplicate notifications with multiple open Zulip tabs.
- Fixed support for emailing the server administrator about backend exceptions.
- Cleaned up the "edit message" form.
- Eliminated most of the legacy API endpoints.
- Improved typeahead and autocomplete across the application.
  Highlights include much better handling of many users with similar names.
- Improved the color scheme for code blocks.
- Improved the message editing UI in several ways.
- Improved how dates are displayed in the UI.
- Improved default settings for zxcvbn password strength checker.
- Upgraded jQuery to the latest 1.12 release.
- Made numerous improvements to the development tooling.
- Made extensive improvements to code organization.
- Restyled all the registration pages to look nicer and be responsive.
- Extensively refactored views to use common functions for fetching
  stream and message objects.
- Suppressed @-all mentions being treated as mentions on muted
  streams.
- Documented preliminary design for interactive bot system.

### Zulip Server 1.4.3

_Released 2017-01-29_

- CVE-2017-0881: Users could subscribe to invite-only streams.

### Zulip Server 1.4.2

_Released 2016-09-27_

- Upgraded Django to version 1.8.15 (with the Zulip patches applied),
  fixing a CSRF vulnerability in Django (see
  https://www.djangoproject.com/weblog/2016/sep/26/security-releases/),
  and a number of other Django bugs from past Django stable releases
  that largely affects parts of Django that are not used by Zulip.
- Fixed buggy logrotate configuration.

### Zulip Server 1.4.1

_Released 2016-09-03_

- Fixed settings bug upgrading from pre-1.4.0 releases to 1.4.0.
- Fixed local file uploads integration being broken for new 1.4.0
  installations.

### Zulip Server 1.4.0

_Released 2016-08-25_

- Migrated Zulip's python dependencies to be installed via a virtualenv,
  instead of the via apt. This is a major change to how Zulip
  is installed that we expect will simplify upgrades in the future.
- Fixed unnecessary loading of zxcvbn password strength checker. This
  saves a huge fraction of the uncached network transfer for loading
  Zulip.
- Added support for using Ubuntu 16.04 in production.
- Added a powerful and complete realm import/export tool.
- Added nice UI for selecting a default language to display settings.
- Added UI for searching streams in left sidebar with hotkeys.
- Added Semaphore, Bitbucket, and HelloWorld (example) integrations.
- Added new webhook-based integration for Trello.
- Added management command for creating realms through web UI.
- Added management command to send password reset emails.
- Added endpoint for mobile apps to query available auth backends.
- Added Let's Encrypt documentation for getting SSL certificates.
- Added nice rendering of Unicode emoji.
- Added support for pinning streams to the top of the left sidebar.
- Added search box for filtering user list when creating a new stream.
- Added realm setting to disable message editing.
- Added realm setting to time-limit message editing. Default is 10m.
- Added realm setting for default language.
- Added year to timestamps in message interstitials for old messages.
- Added GitHub authentication (and integrated python-social-auth, so it's
  easy to add additional social authentication methods).
- Added TERMS_OF_SERVICE setting using Markdown formatting to configure
  the terms of service for a Zulip server.
- Added numerous hooks to Puppet modules to enable more configurations.
- Moved several useful Puppet components into the main Puppet
  manifests (setting a Redis password, etc.).
- Added automatic configuration of PostgreSQL/memcached settings based
  on the server's available RAM.
- Added scripts/upgrade-zulip-from-git for upgrading Zulip from a Git repo.
- Added preliminary support for Python 3. All of Zulip's test suites now
  pass using Python 3.4.
- Added support for `Name <email@example.com>` format when inviting users.
- Added numerous special-purpose settings options.
- Added a hex input field in color picker.
- Documented new Electron beta app and mobile apps in the /apps/ page.
- Enabled Android Google authentication support.
- Enhanced logic for tracking origin of user uploads.
- Improved error messages for various empty narrows.
- Improved missed message emails to better support directly replying.
- Increased backend test coverage of Python code to 85.5%.
- Increased mypy static type coverage of Python code to 95%. Also
  fixed many string annotations to properly handle Unicode.
- Fixed major i18n-related frontend performance regression on
  /#subscriptions page. Saves several seconds of load time with 1k
  streams.
- Fixed Jinja2 migration bug when trying to register an email that
  already has an account.
- Fixed narrowing to a stream from other pages.
- Fixed various frontend strings that weren't marked for translation.
- Fixed several bugs around editing status (/me) messages.
- Fixed queue workers not restarting after changes in development.
- Fixed Casper tests hanging while development server is running.
- Fixed browser autocomplete issue when adding new stream members.
- Fixed broken create_stream and rename_stream management commands.
- Fixed zulip-puppet-apply exit code when puppet throws errors.
- Fixed EPMD restart being attempted on every puppet apply.
- Fixed message cache filling; should improve perf after server restart.
- Fixed caching race condition when changing user objects.
- Fixed buggy Puppet configuration for supervisord restarts.
- Fixed some error handling race conditions when editing messages.
- Fixed fastcgi_params to protect against the httpoxy attack.
- Fixed bug preventing users with mit.edu emails from registering accounts.
- Fixed incorrect settings docs for the email mirror.
- Fixed APNS push notification support (had been broken by Apple changing
  the APNS API).
- Fixed some logic bugs in how attachments are tracked.
- Fixed unnecessarily resource-intensive RabbitMQ cron checks.
- Fixed old deployment directories leaking indefinitely.
- Fixed need to manually add localhost in ALLOWED_HOSTS.
- Fixed display positioning for the color picker on subscriptions page.
- Fixed escaping of Zulip extensions to Markdown.
- Fixed requiring a reload to see newly uploaded avatars.
- Fixed @all warning firing even for `@all`.
- Restyled password reset form to look nice.
- Improved formatting in reset password links.
- Improved alert words UI to match style of other settings.
- Improved error experience when sending to nonexistent users.
- Portions of integrations documentation are now automatically generated.
- Restructured the URLs files to be more readable.
- Upgraded almost all Python dependencies to current versions.
- Substantially expanded and reorganized developer documentation.
- Reorganized production documentation and moved to ReadTheDocs.
- Reorganized .gitignore type files to be written under var/
- Refactored substantial portions of templates to support subdomains.
- Renamed local_settings.py symlink to prod_settings.py for clarity.
- Renamed email-mirror management command to email_mirror.
- Changed HTTP verb for create_user_backend to PUT.
- Eliminated all remaining settings hardcoded for zulip.com.
- Eliminated essentially all remaining hardcoding of mit.edu.
- Optimized the performance of all the test suites.
- Optimized Django memcached configuration.
- Removed old prototype data export tool.
- Disabled insecure RC4 cipher in nginx configuration.
- Enabled shared SSL session cache in nginx configuration.
- Updated header for Zulip static assets to reflect Zulip being
  open source.

### Zulip Server 1.3.13

_Released 2016-06-21_

- Added nearly complete internationalization of the Zulip UI.
- Added warning when using @all/@everyone.
- Added button offering to subscribe at bottom of narrows to streams
  the user is not subscribed to.
- Added integrations with Airbrake, CircleCI, Crashlytics, IFTTT,
  Transifex, and Updown.io.
- Added menu option to mark all messages in a stream or topic as read.
- Added new Attachment model to keep track of uploaded files.
- Added caching of virtualenvs in development.
- Added mypy static type annotations to about 85% of the Zulip Python codebase.
- Added automated test of backend templates to test for regressions.
- Added lots of detailed documentation on the Zulip development environment.
- Added setting allowing only administrators to create new streams.
- Added button to exit the Zulip tutorial early.
- Added web UI for configuring default streams.
- Added new OPEN_REALM_CREATION setting (default off), providing a UI
  for creating additional realms on a Zulip server.
- Fixed email_gateway_password secret not working properly.
- Fixed missing helper scripts for RabbitMQ Nagios plugins.
- Fixed skipping forward to latest messages ("More messages below" button).
- Fixed netcat issue causing Zulip installation to hang on Scaleway machines.
- Fixed rendering of /me status messages after message editing.
- Fixed case sensitivity of right sidebar fading when compose is open.
- Fixed error messages when composing to invalid PM recipients.
- Fixed LDAP auth backend not working with Zulip mobile apps.
- Fixed erroneous WWW-Authenticate headers with expired sessions.
- Changed "coworkers" to "users" in the Zulip UI.
- Changed add_default_stream REST API to correctly use PUT rather than PATCH.
- Updated the Zulip emoji set (the Android emoji) to a modern version.
- Made numerous small improvements to the Zulip development experience.
- Migrated backend templates to the faster Jinja2 templating system.
- Migrated development environment setup scripts to tools/setup/.
- Expanded test coverage for several areas of the product.
- Simplified the API for writing new webhook integrations.
- Removed most of the remaining JavaScript global variables.

### Zulip Server 1.3.12

_Released 2016-05-10_

- CVE-2016-4426: Bot API keys were accessible to other users in the same realm.
- CVE-2016-4427: Deactivated users could access messages if SSO was enabled.
- Fixed a RabbitMQ configuration bug that resulted in reordered messages.
- Added expansive test suite for authentication backends and decorators.
- Added an option to logout_all_users to delete only sessions for deactivated users.

### Zulip Server 1.3.11

_Released 2016-05-02_

- Moved email digest support into the default Zulip production configuration.
- Added options for configuring PostgreSQL, RabbitMQ, Redis, and memcached
  in settings.py.
- Added documentation on using Hubot to integrate with useful services
  not yet integrated with Zulip directly (e.g., Google Hangouts).
- Added new management command to test sending email from Zulip.
- Added Codeship, Pingdom, Taiga, TeamCity, and Yo integrations.
- Added Nagios plugins to the main distribution.
- Added ability for realm administrators to manage custom emoji.
- Added guide to writing new integrations.
- Enabled camo image proxy to fix mixed-content warnings for http images.
- Refactored the Zulip Puppet modules to be more modular.
- Refactored the Tornado event system, fixing old memory leaks.
- Removed many old-style /json API endpoints
- Implemented running queue processors multithreaded in development,
  decreasing RAM requirements for a Zulip development environment from
  ~1GB to ~300MB.
- Fixed rerendering the complete buddy list whenever a user came back from
  idle, which was a significant performance issue in larger realms.
- Fixed the disabling of desktop notifications from 1.3.7 for new users.
- Fixed the (admin) create_user API enforcing restricted_to_domain, even
  if that setting was disabled for the realm.
- Fixed bugs changing certain settings in administration pages.
- Fixed collapsing messages in narrowed views.
- Fixed 500 errors when uploading a non-image file as an avatar.
- Fixed Jira integration incorrectly not @-mentioning assignee.

### Zulip Server 1.3.10

_Released 2016-01-21_

- Added new integration for Travis CI.
- Added settings option to control maximum file upload size.
- Added support for running Zulip development environment in Docker.
- Added easy configuration support for a remote PostgreSQL database.
- Added extensive documentation on scalability, backups, and security.
- Recent private message threads are now displayed expanded similar to
  the pre-existing "Recent topics" feature.
- Made it possible to set LDAP and EMAIL_HOST passwords in
  /etc/zulip/secrets.conf.
- Improved the styling for the Administration page and added tabs.
- Substantially improved loading performance on slow networks by enabling
  gzip compression on more assets.
- Changed the page title in narrowed views to include the current narrow.
- Fixed several backend performance issues affecting very large realms.
- Fixed bugs where draft compose content might be lost when reloading site.
- Fixed support for disabling the "zulip" notifications stream.
- Fixed missing step in postfix_localmail installation instructions.
- Fixed several bugs/inconveniences in the production upgrade process.
- Fixed realm restrictions for servers with a unique, open realm.
- Substantially cleaned up console logging from run-dev.

### Zulip Server 1.3.9

_Released 2015-11-16_

- Fixed buggy #! lines in upgrade scripts.

### Zulip Server 1.3.8

_Released 2015-11-15_

- Added options to the Python API for working with untrusted server certificates.
- Added a lot of documentation on the development environment and testing.
- Added partial support for translating the Zulip UI.
- Migrated installing Node dependencies to use npm.
- Fixed LDAP integration breaking autocomplete of @-mentions.
- Fixed admin panel reactivation/deactivation of bots.
- Fixed inaccurate documentation for downloading the desktop apps.
- Fixed various minor bugs in production installation process.
- Fixed security issue where recent history on private streams might
  be visible to new users (to the Zulip team) who were invited with that
  private stream as one of their initial streams
  (https://github.com/zulip/zulip/issues/230).
- Major preliminary progress towards supporting Python 3.

### Zulip Server 1.3.7

_Released 2015-10-19_

- Turn off desktop and audible notifications for streams by default.
- Added support for the LDAP authentication integration creating new users.
- Added new endpoint to support Google auth on mobile.
- Fixed desktop notifications in modern Firefox.
- Fixed several installation issues for both production and development environments.
- Improved documentation for outgoing SMTP and the email mirror integration.

## Upgrade notes

This section links to the upgrade notes from past releases, so you can
easily read them all when upgrading across multiple releases.

- [Draft upgrade notes for 14.0](#upgrade-notes-for-140)
- [Upgrade notes for 13.0](#upgrade-notes-for-130)
- [Upgrade notes for 12.0](#upgrade-notes-for-120)
- [Upgrade notes for 11.0](#upgrade-notes-for-110)
- [Upgrade notes for 10.0](#upgrade-notes-for-100)
- [Upgrade notes for 9.0](#upgrade-notes-for-90)
- [Upgrade notes for 8.0](#upgrade-notes-for-80)
- [Upgrade notes for 7.0](#upgrade-notes-for-70)
- [Upgrade notes for 6.0](#upgrade-notes-for-60)
- [Upgrade notes for 5.0](#upgrade-notes-for-50)
- [Upgrade notes for 4.0](#upgrade-notes-for-40)
- [Upgrade notes for 3.0](#upgrade-notes-for-30)
- [Upgrade notes for 2.1.5](#upgrade-notes-for-215)
- [Upgrade notes for 2.1.0](#upgrade-notes-for-210)
- [Upgrade notes for 2.0.0](#upgrade-notes-for-200)
- [Upgrade notes for 1.9.0](#upgrade-notes-for-190)
- [Upgrade notes for 1.8.0](#upgrade-notes-for-180)
- [Upgrade notes for 1.7.0](#upgrade-notes-for-170)

[docker-zulip]: https://github.com/zulip/docker-zulip
[commit-log]: https://github.com/zulip/zulip/commits/main
[latest-changelog]: https://zulip.readthedocs.io/en/latest/overview/changelog.html
