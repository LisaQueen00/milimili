#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME="milimili-m64-test-$(uuidgen | tr A-Z a-z)"
export COMPOSE_FILE="$PWD/../infrastructure/compose.yaml:$PWD/../infrastructure/compose.test.yaml"
export COMPOSE_ENV_FILES=/dev/null
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
export NATS_TOKEN=$(openssl rand -hex 32)
export M64_WEB_PORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
export ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:$M64_WEB_PORT
if [[ -z "${M64_CHROME:-}" ]]; then
  for browser in "$HOME"/Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell; do
    if [[ -x "$browser" ]]; then export M64_CHROME="$browser"; fi
  done
fi
export UV_CACHE_DIR="$PWD/.venv/.uv-cache"
export PYTHON_DOTENV_DISABLED=1
echo "$COMPOSE_PROJECT_NAME"
private_dir=$(mktemp -d)
export CHAT_KEY_FILE="$private_dir/chat.key"
export ALLOW_LOCAL_HTTP=1 ACK_WAIT=3
cleanup() {
  docker compose down
  for volume in postgres_data nats_data; do
    docker volume rm "${COMPOSE_PROJECT_NAME}_$volume"
  done
  unlink "$CHAT_KEY_FILE"
  rmdir "$private_dir"
}
trap cleanup EXIT
docker compose up -d postgres nats
for attempt in {1..60}; do
  if docker compose exec -T postgres pg_isready -U milimili >/dev/null; then break; fi
  sleep 1
done
addr=$(docker compose port postgres 5432)
[[ "$addr" == 127.0.0.1:* ]]
export DATABASE_URL="postgresql+psycopg://milimili:$POSTGRES_PASSWORD@$addr/milimili"
export M64_TEST_ADDR="$addr"
uv run --locked alembic upgrade de1404e5a3c4
uv run --locked python -m tests.legacy seed
uv run --locked alembic upgrade head
uv run --locked python -m tests.legacy verify
uv run --locked python -m scripts.seed_roles
export M64_NATS_ADDR=$(docker compose port nats 4222)
export NATS_URL="nats://$M64_NATS_ADDR"
uv run --locked python -m scripts.init_chat_key
if [[ "${1:-}" == handoff ]]; then
  uv run --locked python -m tests.test_handoff
  exit
fi
if [[ "${1:-}" == load ]]; then
  M64_LOAD=1 ACK_WAIT=60 uv run --locked python -m tests.test_reliable
  exit
fi
if [[ "${1:-}" == pressure ]]; then
  uv run --locked python -m tests.test_pressure
  exit
fi
if [[ "${1:-}" == browser-auth ]]; then
  uv run --locked python -m tests.test_devices
elif [[ "${1:-}" != quick ]]; then
uv run --locked python -m tests.test_mailbox_capacity
uv run --locked python -m tests.test_devices
uv run --locked python -m tests.test_origin_cors
uv run --locked python -m tests.test_login_disable_concurrency
uv run --locked python -m tests.test_disable_login_concurrency
uv run --locked python -m tests.test_activity_refresh
export M64_NATS_ADDR=$(docker compose port nats 4222)
for suite in conversation_models conversation_access_service direct_conversation_service \
    direct_conversation_concurrency group_conversation_service group_member_service \
    group_join_service group_leave_service group_remove_service group_dissolve_service; do
  uv run --locked python -m "tests.test_$suite"
done
fi
uv run --locked python -m tests.test_reliable
