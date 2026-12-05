# syntax=docker/dockerfile:1

# A Zulip development environment, for Anthropic's OSS Scanner
# (https://github.com/anthropics/oss-scanner).  The scanner builds
# this with a clone of the repository as the build context, with
# network access; the audit then runs as root in /src, without
# network access or an entrypoint.  threat_model.md explains how to
# use the environment.

FROM ubuntu:24.04

ENV LANG=C.UTF-8

RUN \
    # Let packages start their services when installed, as they do
    # outside Docker, so that tools/provision can use them.
    ln -nsf /bin/true /usr/sbin/policy-rc.d \
    && apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        ca-certificates \
        git \
        python3 \
        sudo \
    && rm -rf /var/lib/apt/lists/* \
    && userdel --remove ubuntu \
    && useradd --create-home --shell /bin/bash zulip \
    && echo 'zulip ALL=(ALL) NOPASSWD:ALL' >/etc/sudoers.d/zulip \
    # The audit runs as root, in a checkout owned by zulip.
    && git config --system --add safe.directory /src

COPY --chmod=755 <<'EOF' /usr/local/bin/zulip-start-services
#!/bin/sh
# Containers started from this image have no init system to start
# the services that the development environment uses.
set -e
for service in postgresql rabbitmq-server redis-server memcached; do
    service "$service" start
done
EOF

COPY --chown=zulip:zulip . /src
WORKDIR /src
USER zulip

RUN ./tools/provision \
    # RabbitMQ names its node after the hostname, which differs in
    # every container; see tools/droplets/new-droplet-image.  Without
    # systemd, stopping RabbitMQ finds the node by its name, so stop
    # it before renaming it.
    && sudo service rabbitmq-server stop \
    && sudo perl -pi -e 's/#?NODENAME=.*/NODENAME=zulip\@localhost/' /etc/rabbitmq/rabbitmq-env.conf \
    && sudo rm -rf /var/lib/rabbitmq/mnesia/ \
    && sudo service rabbitmq-server start \
    && sudo scripts/setup/configure-rabbitmq \
    && for service in memcached redis-server rabbitmq-server postgresql; do \
        sudo service "$service" stop; \
    done
