# docker-zulip's Dockerfile, with the build stage split so that Docker
# can reuse the clone and the provisioned dependencies between builds.
# tools/nosa/release.sh builds it with a docker-zulip checkout as the
# context, for entrypoint.sh and the other files the image copies.
#
# ZULIP_DEPS_REF is the last commit that changed the dependencies; the
# layers up to provisioning are rebuilt only when it changes.
# ZULIP_GIT_REF is the commit to build.
FROM ubuntu:24.04 AS base

# Set up working locales and upgrade the base image
ENV LANG="C.UTF-8"

ARG UBUNTU_MIRROR

# hadolint ignore=DL3005,DL3008,DL3009
RUN apt-get -q update && \
    apt-get -q dist-upgrade -y && \
    DEBIAN_FRONTEND=noninteractive \
    apt-get -q install --no-install-recommends -y ca-certificates git locales python3 sudo tzdata && \
    touch /var/mail/ubuntu && chown ubuntu /var/mail/ubuntu && userdel -r ubuntu && \
    useradd -d /home/zulip -m zulip -u 1000

FROM base AS build

RUN echo 'zulip ALL=(ALL:ALL) NOPASSWD:ALL' >> /etc/sudoers

USER zulip
WORKDIR /home/zulip

ARG ZULIP_GIT_URL
ARG ZULIP_DEPS_REF

# A full clone, since tools/cache-zulip-git-version needs the history
# to describe the version.
RUN git clone "$ZULIP_GIT_URL" zulip && \
    git -C zulip checkout -q "$ZULIP_DEPS_REF"

WORKDIR /home/zulip/zulip

RUN SKIP_VENV_SHELL_WARNING=1 ./tools/provision --build-release-tarball-only

ARG ZULIP_GIT_REF

LABEL org.opencontainers.image.source="https://github.com/zulip/docker-zulip"
LABEL org.opencontainers.image.licenses="Apache-2.0"
LABEL org.opencontainers.image.title="Zulip Server"
LABEL org.opencontainers.image.version="$ZULIP_GIT_REF"
LABEL org.opencontainers.image.documentation="https://zulip.readthedocs.io/projects/docker/en/latest/"

# Provisioning again picks up any dependency change since
# ZULIP_DEPS_REF, and is quick when there is none.
RUN git fetch -q origin && \
    git checkout -q "$ZULIP_GIT_REF" && \
    SKIP_VENV_SHELL_WARNING=1 ./tools/provision --build-release-tarball-only && \
    uv run --no-sync ./tools/build-release-tarball docker && \
    mv /tmp/tmp.*/zulip-server-docker.tar.gz /tmp/zulip-server-docker.tar.gz


# In the second stage, we build the production image from the release tarball
FROM base

ENV DATA_DIR="/data"

# Then, with a second image, we install the production release tarball.
COPY --from=build /tmp/zulip-server-docker.tar.gz /root/
COPY custom_zulip_files/ /root/custom_zulip

WORKDIR /root
RUN \
    # Make sure Nginx is started by Supervisor.
    dpkg-divert --add --rename /etc/init.d/nginx && \
    ln -s /bin/true /etc/init.d/nginx && \
    mkdir -p "$DATA_DIR" && \
    tar -xf zulip-server-docker.tar.gz && \
    rm -f zulip-server-docker.tar.gz && \
    mv zulip-server-docker zulip && \
    cp -rf /root/custom_zulip/* /root/zulip && \
    rm -rf /root/custom_zulip && \
    /root/zulip/scripts/setup/install --hostname="docker-zulip.local" --email="docker-zulip" \
      --puppet-classes="zulip::profile::docker" --postgresql-version=14 && \
    rm -f /etc/zulip/zulip-secrets.conf /etc/zulip/settings.py && \
    # Zulip checks for /.dockerenv (as RUNNING_IN_DOCKER) to tailor
    # error messages to this image's SETTING_* environment variables.
    # The Docker engine creates that marker at runtime, but Kubernetes
    # container runtimes (containerd, CRI-O) do not; bake it into the
    # image so detection does not depend on the container runtime.
    touch /.dockerenv && \
    apt-get -qq autoremove --purge -y && \
    apt-get -qq clean && \
    rm -rf /var/lib/apt/lists/* /tmp/* /var/tmp/*

COPY entrypoint.sh /sbin/entrypoint.sh
COPY zulip-certbot-setup /usr/local/sbin/zulip-certbot-setup

VOLUME ["$DATA_DIR"]
EXPOSE 25 80 443

HEALTHCHECK --interval=10s --timeout=5s --retries=3 --start-period=300s \
    CMD ["curl", "-isfL", "--insecure", "http://localhost/health"]

ENTRYPOINT ["/sbin/entrypoint.sh"]
CMD ["app:run"]
