"""Select the private settings file used by the app and Compose launchers."""

import os
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parent


def env_file() -> Path | None:
    explicit = os.environ.get("POLYTECH_ENV_FILE")
    if explicit:
        path = ROOT / Path(explicit).expanduser()
        if not path.is_file():
            raise FileNotFoundError("POLYTECH_ENV_FILE이 가리키는 설정 파일을 찾을 수 없습니다.")
        return path

    config_home = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    shared = config_home / "polytech-agent" / ".env"
    for path in (ROOT / shared, ROOT / ".env"):
        if path.is_file():
            return path
    return None


def load_env_file() -> None:
    path = env_file()
    if path is None:
        return
    for raw_line in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        name, value = line.removeprefix("export ").split("=", 1)
        value = value.strip()
        if len(value) >= 2 and value[0] in ("'", '"') and value[0] == value[-1]:
            value = value[1:-1]
        os.environ.setdefault(name.strip(), value)


def aws_monitor_state_dir() -> Path:
    state_home = Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local" / "state")
    default = state_home / "my-agent-aws-monitor"
    return ROOT / Path(os.environ.get("AWS_MONITOR_STATE_DIR") or default).expanduser()


if __name__ == "__main__":
    try:
        command = sys.argv[1:]
        if command == ["env-file"]:
            print(env_file() or "")
        elif command == ["aws-monitor-state-dir"]:
            load_env_file()
            print(aws_monitor_state_dir())
        else:
            sys.exit("사용법: python3 project_env.py {env-file|aws-monitor-state-dir}")
    except OSError as error:
        sys.exit(str(error))
