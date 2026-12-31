#!/bin/sh
set -eu
# No reuse of a production profile, DSH home, token or account.
APP=${DSH_TEST_APP:-'/Applications/DeepSeek Harness.app'}
APP_EXE="$APP/Contents/MacOS/DeepSeek Harness"
BASE=$(mktemp -d /private/tmp/data-agent-macos-ci.XXXXXX)
init() {
  mkdir -p "$1/.dsh/profiles/desktop"
  HOME="$1" DSH_HOME="$1/.dsh" ELECTRON_RUN_AS_NODE=1 "$APP_EXE" --input-type=module -e '
    const [a,p]=process.argv.slice(1), dir=a+"/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/";
    const boot=await import(dir+"dsh-app-boot/lib/index.js");
    const {PROFILE_TEMPLATES}=await import(dir+"dsh-official-bundles/lib/index.js");
    boot.initProfile(p,[...PROFILE_TEMPLATES.web.bundles,"@deepseek-ai/dsh-desktop-host"]);
  ' "$APP" "$1/.dsh/profiles/desktop"
}
init "$BASE/online"
node deployment/desktop/manage.mjs install --all --home "$BASE/online" --app "$APP" --apply --desktop-stopped
node deployment/desktop/manage.mjs verify --home "$BASE/online" --app "$APP"
HOME="$BASE/online" DSH_HOME="$BASE/online/.dsh" ELECTRON_RUN_AS_NODE=1 "$APP_EXE" scripts/host-smoke.mjs "$APP" "$BASE/online"
node scripts/prepare-offline.mjs "$BASE/online" "$BASE/pnpm-seed"
init "$BASE/offline"
node deployment/desktop/manage.mjs install --all --home "$BASE/offline" --app "$APP" --offline-seed "$BASE/pnpm-seed" --apply --desktop-stopped
node deployment/desktop/manage.mjs verify --home "$BASE/offline" --app "$APP"
node deployment/desktop/manage.mjs uninstall --analyst query-agent-test --home "$BASE/offline" --app "$APP" --apply --desktop-stopped
node deployment/desktop/manage.mjs rollback --home "$BASE/offline" --app "$APP" --apply --desktop-stopped
node deployment/desktop/manage.mjs verify --home "$BASE/offline" --app "$APP"
printf 'Evidence and offline seed: %s\n' "$BASE"
