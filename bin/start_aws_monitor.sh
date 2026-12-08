#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
compose() {
    bash bin/compose_with_env.sh -f automation/compose.yml "$@"
}

AWS_MONITOR_STATE_DIR=$(python3 project_env.py aws-monitor-state-dir)
export AWS_MONITOR_STATE_DIR
compose config --quiet
install -d -m 700 "$AWS_MONITOR_STATE_DIR"
python3 - "$AWS_MONITOR_STATE_DIR/inbox.key" <<'PY'
import os
import secrets
import sys

try:
    # The enclosing directory is private; the non-root container reads this mounted file.
    fd = os.open(sys.argv[1], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
except FileExistsError:
    pass
else:
    with os.fdopen(fd, "w", encoding="utf-8") as key_file:
        key_file.write(secrets.token_hex(32))
PY

compose up -d --build aws-monitor
if [[ "${1:-}" == --install ]]; then
    python3 - "$AWS_MONITOR_STATE_DIR/inbox.key" <<'PY' | compose run --rm -T --entrypoint sh n8n -ec '
        umask 077
        input=$(mktemp)
        trap "rm -f \"$input\"" EXIT
        cat > "$input"
        n8n import:credentials --input="$input"
    '
import json
import sys
from pathlib import Path

print(json.dumps([{
    "id": "AwsInboxHeader08",
    "name": "AWS 원문 점검 우편함 키",
    "type": "httpHeaderAuth",
    "data": {"name": "X-Inbox-Key", "value": Path(sys.argv[1]).read_text().strip()},
}]))
PY
    compose run --rm -T n8n import:workflow --input=/workflows/aws-reading.n8n.json
    compose run --rm -T n8n publish:workflow --id=AwsReadingWatch8
    compose run --rm -T n8n import:workflow --input=/workflows/aws-daily-review.n8n.json
    compose run --rm -T n8n publish:workflow --id=AwsDailyReview7
    workflows=$(compose run --rm -T n8n list:workflow)
    active_workflows=$(compose run --rm -T n8n list:workflow --active=true)
    if grep -q '^AwsReviewGmail|' <<< "$active_workflows"; then
        compose run --rm -T n8n unpublish:workflow --id=AwsReviewGmail
    fi
    if ! grep -q '^AwsReviewDiscord|' <<< "$workflows"; then
        compose run --rm -T n8n import:workflow --input=/workflows/aws-review-discord.n8n.json
    fi
fi
compose up -d n8n
if [[ "${1:-}" == --install ]]; then
    compose restart n8n
fi
