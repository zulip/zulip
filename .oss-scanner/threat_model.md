# Zulip threat model

## What Zulip is

Zulip is a team chat server: a Django application (`zerver/`, plus
`corporate/` for billing, `zilencer/` for the mobile push notification
service, and `analytics/`), a Tornado server that delivers real-time
events (`zerver/tornado/`), queue workers (`zerver/worker/`), and a
TypeScript web app (`web/`). `zproject/urls.py` and the files it
includes list the endpoints; most are documented at
<https://zulip.com/api/>.

A single server can host many organizations ("realms"), each on its
own subdomain. Zulip Cloud hosts many thousands of organizations on
shared servers, so isolation between organizations is critical, as is
any way for one user to degrade the server for every organization on
it.

The help center (`starlight_help/src/content/docs/`, published at
<https://zulip.com/help/>) documents who can see what and who can do
what, such as which roles can access private channels, user email
addresses, or organization exports. Behavior that is inconsistent with
the help center is a vulnerability.

## Who is trusted

Trusted:

- Server administrators: anyone with shell access to the server, who
  can edit `/etc/zulip/` (`settings.py`, `zulip.conf`,
  `zulip-secrets.conf`), or who can run `manage.py` commands. They
  already control all data; see
  `docs/production/securing-your-zulip-server.md`.
- The services Zulip uses: PostgreSQL, RabbitMQ, Redis, memcached, and
  the S3 bucket for uploaded files. Data read back from them is
  trusted; for example, values in memcached are pickled.
- Backups that a server administrator restores with
  `scripts/setup/restore-backup`.

Not trusted, from least to most privileged:

- Anyone on the Internet: signup, login, and password reset flows;
  web-public channels, which logged-out visitors can read when an
  organization enables them; incoming webhook payloads; and email
  sent to the incoming email gateway (`zerver/lib/email_mirror.py`).
- Guests, the most restricted role, then members and moderators.
- Bots, which must not be able to do more than their owner can.
- Organization administrators and owners. They configure their own
  organization, and may only access the data that the help center
  says they can; for example, they may export private data only as
  the organization export documentation describes. They must not be
  able to access other organizations, run code on the server, or read
  server secrets.
- Self-hosted Zulip servers that register with the push notification
  service (`zilencer/`, `zerver/lib/remote_server.py`). A server must
  not be able to affect another server's registration, devices, push
  notifications, or billing.
- Data from other chat products being imported: Slack, Mattermost,
  Rocket.Chat, and Microsoft Teams exports (`zerver/data_import/`).
  On servers that enable `MAX_WEB_DATA_IMPORT_SIZE_MB`, such as Zulip
  Cloud, anyone creating an organization can upload a Slack export,
  so file names, paths within the archive, JSON contents, and the
  URLs of attached files are attacker-controlled.
- Content fetched from the Internet: link previews
  (`zerver/lib/url_preview/`), images being thumbnailed
  (`zerver/lib/thumbnail.py`), responses to outgoing webhooks, and
  responses from SAML, OpenID Connect, and other authentication
  providers (`zproject/backends.py`).

## What matters most

- Access control: messages (`access_message` and `has_message_access`
  in `zerver/lib/message.py`), channels (`zerver/lib/streams.py`),
  user groups and the permission settings based on them
  (`zerver/lib/user_groups.py`), and uploaded files
  (`zerver/views/upload.py`, `zerver/lib/upload/`).
- The events system (`zerver/lib/events.py`, `zerver/tornado/`): an
  event must only reach clients of users who may see its contents.
- Message rendering: Markdown (`zerver/lib/markdown/`) and the web
  app's handling of rendered HTML and other user-controlled content
  (`web/src/`, `web/templates/`).
- Authentication (`zproject/backends.py`, `zerver/views/auth.py`),
  including API keys, sessions, invitations, and email confirmation
  links.
- Organization data export and import (`zerver/lib/export.py`,
  `zerver/data_import/`).
- Integrations (`zerver/webhooks/`) and the incoming email gateway.
- The push notification service (`zilencer/`) and billing
  (`corporate/`).
- The production configuration in `puppet/zulip/` and `puppet/kandra/`
  (Zulip Cloud's configuration), and the install, upgrade, and backup
  scripts in `scripts/`.

## Not vulnerabilities

- Anything that requires being a server administrator, or control of
  the services listed as trusted above.
- Features that exist only in the development environment, such as
  logging in as any user at `/devlogin` (`DevAuthBackend`), the pages
  in `zerver/views/development/` and `zproject/dev_urls.py`, and
  everything in `tools/`. A finding must apply with production
  settings (`zproject/prod_settings_template.py`), unless it explains
  how it violates the security model of the development environment
  itself.
- Requests to internal addresses made by the server on a user's
  behalf, unless they bypass the proxy. In production, Zulip sends its
  outgoing HTTP requests through Smokescreen, which denies access to
  non-public IP addresses (`zerver/lib/outgoing_http.py`); Camo, the
  image proxy, has equivalent logic of its own. The development
  environment has no Smokescreen.
- Known vulnerabilities in third-party dependencies that are not
  reachable through Zulip.
- Denial of service that needs a large volume of requests rather than
  a few expensive ones, and missing rate limits on actions that have
  no security impact.

## How we rate severity

- Critical: remote code execution, or reading or modifying data in
  organizations the attacker has no account in, or taking over
  arbitrary accounts, without user interaction.
- High: a guest or member reading private messages, private channels,
  or uploaded files they don't have access to; escalating to
  administrator or owner; stored cross-site scripting that runs in
  other users' sessions; remote code execution by an organization
  administrator; one user making the server unusable for every
  organization on it.
- Medium: leaking information that the help center says is hidden,
  such as email addresses or the names of private channels;
  bypassing a permission setting without access to private content;
  attacks that need unlikely user interaction.
- Low: hardening, and issues where an administrator affects only
  their own organization in ways close to what they can already do.

## How to use this environment

The image is Zulip's development environment, set up by
`tools/provision` as described in `docs/development/`. The checkout at
`/src` belongs to the `zulip` user, and Zulip's development tools
refuse to run as root, so run them as `zulip`, with the Python
virtualenv activated. Use `runuser`, not `su -c`, which starts a new
session that `tools/run-dev` cannot run in:

```bash
zulip-start-services  # Start PostgreSQL, RabbitMQ, Redis and memcached first
runuser -u zulip -- bash -c 'source .venv/bin/activate && ./tools/test-backend --parallel=1 zerver.tests.test_message_fetch'
```

- The preferred reproducer is a test, added to the relevant file in
  `zerver/tests/`, that fails because of the vulnerability; see
  `docs/testing/testing-with-django.md` and the helpers in
  `zerver/lib/test_classes.py`. Run only the tests you need, and pass
  `--parallel=1` or `--parallel=2`: the audit has 2 CPUs, but
  `test-backend` defaults to one process per CPU of the host.
- The test database has users with every role in the `zulip`
  organization (`self.example_user("polonius")` is a guest), and two
  more organizations, `lear` and `zephyr` (`self.lear_user("king")`,
  `self.mit_user("starnine")`), for testing isolation between
  organizations.
- `./tools/test-js-with-node` runs the web app's unit tests.
- `./tools/run-dev` starts the development server on port 9991, with
  the `zulip` organization at `http://localhost:9991`. Its users
  include `desdemona@zulip.com` (owner), `iago@zulip.com`
  (administrator), `shiva@zulip.com` (moderator), `hamlet@zulip.com`
  (member), and `polonius@zulip.com` (guest);
  `./manage.py print_initial_password <email>` prints a user's
  password and API key.
- The development server's database has no other organization.
  Create one with
  `./manage.py create_realm "Other Org" owner@other.example "Other Owner" --string-id=other --password=<password>`,
  and add its host to `/etc/hosts`, as in
  `127.0.0.1 zulipdev.com other.zulipdev.com`; without network
  access, `zulipdev.com` names do not resolve. It is then at
  `http://other.zulipdev.com:9991`.
- On the development server, requests reach Django from 127.0.0.1
  with a server name of `localhost`, so `validate_account_and_subdomain`
  in `zerver/decorator.py` skips checking that the user belongs to
  the organization whose subdomain they requested. Demonstrate any
  problem with isolation between organizations with a test instead.
