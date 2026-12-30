#!/usr/bin/env bash
# Run from the workspace root. Never install dependencies or change the parent shell.
set -eu

is_node26() {
  [ -x "$1" ] && [[ "$("$1" --version 2>/dev/null)" == v26.* ]]
}

original="$(command -v node || true)"
if ! is_node26 "$original"; then
  for bin in "${NVM_DIR:-$HOME/.nvm}"/versions/node/v26.*/bin; do
    if is_node26 "$bin/node"; then
      export PATH="$bin:$PATH"
      break
    fi
  done
fi
selected="$(command -v node || true)"
if ! is_node26 "$selected"; then
  echo "Node 26 is required. Install it with nvm or put its bin directory on PATH." >&2
  exit 1
fi

need_dependencies() {
  if [ ! -x node_modules/.bin/tsc ] || [ ! -x node_modules/.bin/vite ]; then
    echo "Missing local tsc or Vite. In the locked project root run bash scripts/preflight.sh -- npm ci --no-audit" >&2
    exit 1
  fi
}

case "${1:-}" in
  "")
    printf 'Parent node: %s\nWrapper node: %s (%s)\n' "${original:-missing}" "$selected" "$(node -v)"
    for tool in npm npx rg jq python3; do
      printf '%s: %s\n' "$tool" "$(command -v "$tool" || echo missing)"
    done
    [ ! -x .venv/bin/python ] || echo "Python environment: ./.venv/bin/python"
    if [ -d node_modules ]; then echo "node_modules: present"; else echo "node_modules: missing"; fi
    echo 'PATH changes apply only inside the wrapper. Use bash scripts/preflight.sh -- <command> [args...]'
    ;;
  --)
    shift
    [ "$#" -gt 0 ] || { echo 'Missing command after --' >&2; exit 2; }
    case "$1 ${2:-} ${3:-}" in
      "npm test "*|"npm run test"*|"npm run build"|"npm run typecheck"|"npm run dev"|"npm run preview")
        need_dependencies ;;
    esac
    exec "$@"
    ;;
  --check)
    case "${2:-}" in
      worker)
        need_dependencies
        exec node --import ./tests/register-ts.mjs --test tests/worker.test.mjs tests/api-handlers.test.mjs tests/proxy.test.mjs tests/pdf.test.mjs ;;
      routes)
        need_dependencies
        node --import ./tests/register-ts.mjs --test tests/worker.test.mjs tests/routes.test.mjs tests/components-and-contracts.test.mjs
        exec npm run test:build ;;
      fast)
        need_dependencies
        npm run typecheck
        export PERF_SKIP_REAL=1
        exec npm test ;;
      *) echo 'Expected --check worker, routes or fast' >&2; exit 2 ;;
    esac
    ;;
  *) echo 'Use -- <command> [args...] or --check worker|routes|fast' >&2; exit 2 ;;
esac
