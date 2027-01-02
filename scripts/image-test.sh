#!/bin/sh
# Checks a built image before it is pushed: what it says it is, what is in it, and that it starts on an empty database
# from deploy/compose.yaml, config.json and .env alone. Usage: sh scripts/image-test.sh <image>
set -eu

image=$1
version=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)

label() {
  docker image inspect --format "{{index .Config.Labels \"org.opencontainers.image.$1\"}}" "$image"
}
is() {
  [ "$(label "$1")" = "$2" ] || { echo "image-test: the label $1 is '$(label "$1")', not '$2'" >&2; exit 1; }
}
is version "$version"
is licenses AGPL-3.0-only
is source https://github.com/maxitect/stralgo

docker run --rm --network none --entrypoint sh "$image" -ec '
  for file in LICENSE dist/web/licenses.md dist/web/LICENSE-bricolage-grotesque; do
    [ -s "/app/$file" ] || { echo "image-test: no $file" >&2; exit 1; }
  done
  found=$(find /app -path /app/node_modules -prune -o \( -name ".env*" -o -name config.json -o -name .private -o -name "*.test.js" -o -name "test-*" \) -print)
  [ -z "$found" ] || { echo "image-test: must not be in the image: $found" >&2; exit 1; }
'

dir=$(mktemp -d)
project=stralgo-image-test-$$
compose() {
  docker compose --project-name "$project" --project-directory "$dir" -f "$dir/compose.yaml" -f "$dir/no-port.yaml" "$@"
}
trap 'compose down --volumes >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
trap 'exit 1' INT TERM

cp deploy/compose.yaml "$dir/compose.yaml"
cp config.example.json "$dir/config.json"
chmod 755 "$dir"
chmod 644 "$dir/config.json"
sed -e "s/^ADDON_TOKEN=.*/ADDON_TOKEN=$(openssl rand -hex 32)/" \
  -e "s/^AUTH_SECRET=.*/AUTH_SECRET=$(openssl rand -hex 32)/" .env.example >"$dir/.env"
printf '\nSTRALGO_CONFIG=./config.json\nSTRALGO_IMAGE=%s\n' "$image" >>"$dir/.env"
# No port of this machine is taken: /health is read from inside
printf 'services:\n  app:\n    ports: !reset []\n' >"$dir/no-port.yaml"

if ! compose up --detach --wait --no-build app; then
  compose logs app >&2
  exit 1
fi
compose exec -T app node -e 'fetch("http://127.0.0.1:8080/health").then(async (r) => {
  const body = await r.json();
  console.log(r.status, JSON.stringify(body));
  process.exit(r.status === 200 && body.status === "ok" ? 0 : 1);
})'
echo "image-test: $image is version $version and starts"
