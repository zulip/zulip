#!/usr/bin/env bash
# Build a Nosa image from a commit on GitHub and deploy it to the VPS.
#
# Usage: tools/nosa/release.sh [git-ref]   (default: origin/main)
#
# Steps: check the ref is pushed -> build image pinned to the commit ->
# push to ghcr.io -> on the VPS: back up, switch image, start (migrations
# run automatically when the container boots) -> health check.
# On failure, prints the tools/nosa/rollback.sh command to run.
set -euo pipefail

VPS="${NOSA_VPS:-kelpyadmin@184.168.122.14}"
REMOTE_DIR=/opt/zulip/docker-zulip
IMAGE=ghcr.io/nguyentvnhat/nosa-chat
GIT_URL=https://github.com/nguyentvnhat/nosa_chat.git
BUILD_DIR="${NOSA_BUILD_DIR:-$HOME/.cache/nosa-docker}"
REF="${1:-origin/main}"

cd "$(dirname "$0")/../.."

echo "== 1/5 Check the commit is on GitHub"
git fetch -q origin
SHA=$(git rev-parse --verify "$REF^{commit}")
TAG=${SHA:0:7}
if [ -z "$(git branch -r --contains "$SHA")" ]; then
    echo "Commit $TAG is not pushed to origin; push it first." >&2
    exit 1
fi
git log -1 --format='   %h %s' "$SHA"

echo "== 2/5 Build $IMAGE:$TAG"
if docker image inspect "$IMAGE:$TAG" >/dev/null 2>&1; then
    echo "   Already built, skipping."
else
    if [ -d "$BUILD_DIR/.git" ]; then
        git -C "$BUILD_DIR" pull -q --ff-only
    else
        git clone -q https://github.com/zulip/docker-zulip.git "$BUILD_DIR"
    fi
    # The last commit that changed what provisioning installs; Docker
    # reuses the clone and provisioned layers while it stays the same.
    DEPS_SHA=$(git log -1 --format=%H "$SHA" -- \
        package.json pnpm-lock.yaml pnpm-workspace.yaml \
        pyproject.toml uv.lock version.py \
        tools/provision tools/setup scripts/lib scripts/setup)
    echo "   Dependencies as of ${DEPS_SHA:0:7}"
    docker build \
        --build-arg ZULIP_GIT_URL="$GIT_URL" \
        --build-arg ZULIP_DEPS_REF="$DEPS_SHA" \
        --build-arg ZULIP_GIT_REF="$SHA" \
        -f tools/nosa/Dockerfile \
        -t "$IMAGE:$TAG" "$BUILD_DIR"
fi

echo "== 3/5 Push to ghcr.io"
docker push "$IMAGE:$TAG"

echo "== 4/5 Deploy on $VPS (sudo may ask for your password)"
# Upload the script first so sudo's password prompt reads from the terminal.
ssh "$VPS" 'cat > /tmp/nosa-deploy.sh' <<'REMOTE'
set -euo pipefail
IMAGE=$1 TAG=$2 DIR=$3
cd "$DIR"
OLD=$(sed -n 's/^    image: "\(.*\)"$/\1/p' compose.override.yaml)
echo "   Current image: $OLD"
if [ "$OLD" = "$IMAGE:$TAG" ]; then
    echo "   Already running $TAG."
    exit 0
fi

echo "   Pull new image before stopping anything"
docker compose pull -q zulip

STAMP=$(date +%Y%m%d-%H%M%S)
mkdir -p /opt/zulip/backups
echo "   Back up database + /data volume -> /opt/zulip/backups/$STAMP-${OLD##*:}.tar.gz"
docker compose exec -T zulip /sbin/entrypoint.sh app:backup >/dev/null
docker compose run --rm --no-deps -T -v /opt/zulip/backups:/backup zulip \
    tar czf "/backup/$STAMP-${OLD##*:}.tar.gz" -C /data .
ls -1t /opt/zulip/backups/*.tar.gz | tail -n +6 | xargs -r rm --
echo "$OLD" > /opt/zulip/backups/previous-image

sed -i "s|^    image: \".*\"$|    image: \"$IMAGE:$TAG\"|" compose.override.yaml
echo "   Start $TAG (runs migrations)"
if ! docker compose up -d --wait zulip; then
    echo "!! Container is not healthy. Last log lines:"
    docker compose logs --tail 40 zulip
    exit 1
fi
REMOTE
ssh -t "$VPS" "sudo bash /tmp/nosa-deploy.sh '$IMAGE' '$TAG' '$REMOTE_DIR'"

echo "== 5/5 Health check"
code=$(curl -s -o /dev/null -w '%{http_code}' https://chat.uway.asia/login/)
if [ "$code" != 200 ]; then
    echo "!! https://chat.uway.asia/login/ returned $code." >&2
    echo "   Roll back with: tools/nosa/rollback.sh" >&2
    exit 1
fi
echo "Deployed $TAG: https://chat.uway.asia"
