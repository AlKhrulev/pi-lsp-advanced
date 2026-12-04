#!/bin/sh
set -eu

repo=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
: "${TMPFSDIR:?Set TMPFSDIR to the dedicated temporary filesystem}"
base=$(CDPATH='' cd -- "$TMPFSDIR" && pwd -P)
[ "$base" != / ] || { echo 'TMPFSDIR cannot be the filesystem root' >&2; exit 1; }
available=$(df -Pk "$base" | awk 'NR == 2 { print $4 }')
[ "$available" -ge 524288 ] || { echo 'At least 512 MiB of scratch space is required' >&2; exit 1; }
run=$(mktemp -d "$base/pi-lsp-XXXXXX")
trap 'rm -rf -- "$run"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

export HOME="$run/home" TMPDIR="$run/tmp" TEMP="$run/tmp" TMP="$run/tmp"
export XDG_CACHE_HOME="$run/cache" XDG_CONFIG_HOME="$run/config" XDG_DATA_HOME="$run/data" XDG_STATE_HOME="$run/state"
export PNPM_HOME="$run/pnpm" npm_config_cache="$run/npm-cache" npm_config_userconfig="$run/config/npmrc"
export npm_config_ignore_scripts=true npm_config_update_notifier=false GIT_CONFIG_NOSYSTEM=1
export GIT_CONFIG_GLOBAL="$run/config/gitconfig" PI_SKIP_VERSION_CHECK=1
export JITI_FS_CACHE="$run/jiti" PI_CODING_AGENT_DIR="$run/agent" NODE_COMPILE_CACHE="$run/node-cache"
export PYTHONDONTWRITEBYTECODE=1
mkdir -p "$HOME" "$TMPDIR" "$XDG_CACHE_HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_STATE_HOME" "$PI_CODING_AGENT_DIR" "$run/package"
# Copy the working sources, not an existing dist, node_modules, or user config.
cp -R "$repo/src" "$repo/scripts" "$repo/test" "$repo/docs" "$repo/package.json" "$repo/tsconfig.json" \
  "$repo/README.md" "$repo/CHANGELOG.md" "$repo/LICENSE" "$run/package/"
if [ -f "$repo/pnpm-lock.yaml" ]; then cp "$repo/pnpm-lock.yaml" "$run/package/"; fi
cd "$run/package"
if [ "${1:-}" = --update-lockfile ]; then
  pnpm install --lockfile-only --no-frozen-lockfile --ignore-scripts --store-dir "$run/store"
  cp pnpm-lock.yaml "$repo/pnpm-lock.yaml"
  exit 0
fi
if [ -f pnpm-lock.yaml ]; then frozen=--frozen-lockfile; else frozen=--no-frozen-lockfile; fi
pnpm install "$frozen" --ignore-scripts --store-dir "$run/store" --package-import-method hardlink
pnpm run typecheck
pnpm test --reporter=default --disableConsoleIntercept
node test/fixtures/package-smoke.mjs

# Exercise Pi's Git package path without publishing or accessing a GitHub repository.
git init -q -b smoke "$run/git-package"
cp -R src scripts docs package.json README.md CHANGELOG.md LICENSE "$run/git-package/"
git -C "$run/git-package" add .
git -C "$run/git-package" -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm 'Git install fixture'
ref=$(git -C "$run/git-package" rev-parse HEAD)
export GIT_CONFIG_COUNT=1
export GIT_CONFIG_KEY_0="url.file://$run/git-package.insteadOf"
export GIT_CONFIG_VALUE_0=https://github.com/pi-lsp-fixtures/standalone
source="git:github.com/pi-lsp-fixtures/standalone@$ref"
printf '%s\n' '{"enableInstallTelemetry":false}' > "$PI_CODING_AGENT_DIR/settings.json"
pi install "$source"
test -f "$PI_CODING_AGENT_DIR/git/github.com/pi-lsp-fixtures/standalone/src/index.ts"
test ! -d "$PI_CODING_AGENT_DIR/git/github.com/pi-lsp-fixtures/standalone/dist"
PI_LSP_SMOKE_PACKAGE="$PI_CODING_AGENT_DIR/git/github.com/pi-lsp-fixtures/standalone" node test/fixtures/package-smoke.mjs
