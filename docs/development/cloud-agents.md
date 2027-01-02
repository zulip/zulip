# Using a cloud coding agent

Cloud coding agents work in a fresh container for each session. This
page explains how to set one up so that the agent can run Zulip's
development server and tests, and not only read and edit the code.

We've tested these instructions with [Claude Code on the
web][claude-code-web]. The script they use should also work with other
agents that run as root in an Ubuntu 24.04 container, as long as the
repository isn't under `/root`, but we haven't tried any.

Before you start, read our [AI use policy][ai-policy].

## Setting up the environment

1. [Create a cloud environment][cloud-environments] for Zulip.

1. Set its network access to **Limited**, keep **Allow package
   managers** checked, and add these to **Allowed domains**. Zulip's
   provisioning process installs packages from them:

   ```text
   packages.groonga.org
   apt.postgresql.org
   ppa.launchpadcontent.net
   ```

1. Start a session in that environment, with `zulip/zulip` or your
   fork as the repository. Use a branch that is up to date with `main`,
   because older ones don't have `provision-cloud-agent`.

## Running Zulip in a session

These are instructions for the agent, and `AGENTS.md` points it to
them.

1. At the start of each session, run this from the root of the
   repository. It installs Zulip's dependencies, starts the services
   that Zulip needs, and builds the development database:

   ```bash
   ./tools/setup/provision-cloud-agent
   ```

   The first run in a session takes about four minutes, and later runs
   take a few seconds. Run it again if the services have stopped, for
   example after the session was idle. Also use it in place of
   `tools/provision` whenever a tool says that you need to provision.

1. Run Zulip's tools as the `zulip` user, because some of them refuse
   to run as root. A login shell for that user starts in the
   repository, with Zulip's virtualenv activated:

   ```bash
   sudo -iu zulip ./tools/test-backend zerver.tests.test_markdown
   sudo -iu zulip ./tools/run-dev
   ```

The agent can take screenshots with the copy of Puppeteer in the
repository, by logging in at `http://localhost:9991/devlogin/`. Chrome
needs the `--no-sandbox` option there.

## Known limitations

A few backend tests fail because they look up `zulip.com`, which
doesn't resolve in the container.

[ai-policy]: ../contributing/contributing.md#ai-use-policy-and-guidelines
[claude-code-web]: https://code.claude.com/docs/en/claude-code-on-the-web
[cloud-environments]: https://code.claude.com/docs/en/cloud-environments
