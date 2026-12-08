import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import project_env


ROOT = Path(__file__).resolve().parents[1]


class ProjectEnvTest(unittest.TestCase):
    def test_server_reads_explicit_shared_file_without_overwriting_process_environment(self):
        with TemporaryDirectory() as directory:
            config = Path(directory) / "shared settings.env"
            config.write_text(
                "SUPABASE_URL=https://file.example.test\nSUPABASE_ANON_KEY='fixture$with#symbols'\n",
                encoding="utf-8",
            )
            result = subprocess.run(
                [sys.executable, "-c", "import server; "
                 "assert server.SUPABASE_URL == 'https://shell.example.test'; "
                 "assert server.SUPABASE_ANON_KEY == 'fixture$with#symbols'"],
                cwd=ROOT,
                env={"PATH": os.defpath, "POLYTECH_ENV_FILE": str(config),
                     "SUPABASE_URL": "https://shell.example.test", "PYTHONDONTWRITEBYTECODE": "1"},
                capture_output=True,
                text=True,
            )
        self.assertEqual(result.returncode, 0)

    def test_config_selection_and_missing_explicit_file(self):
        with TemporaryDirectory() as directory:
            base = Path(directory)
            checkout = base / "checkout"
            checkout.mkdir()
            shared = base / "config" / "polytech-agent" / ".env"
            shared.parent.mkdir(parents=True)
            local = checkout / ".env"
            with patch.object(project_env, "ROOT", checkout), patch.dict(
                os.environ, {"XDG_CONFIG_HOME": str(base / "config")}, clear=True
            ):
                self.assertIsNone(project_env.env_file())
                local.touch()
                self.assertEqual(project_env.env_file(), local)
                shared.touch()
                self.assertEqual(project_env.env_file(), shared)
                os.environ["POLYTECH_ENV_FILE"] = "missing.env"
                with self.assertRaisesRegex(FileNotFoundError, "POLYTECH_ENV_FILE"):
                    project_env.env_file()

    def test_monitor_uses_shared_config_and_matching_state_path_from_another_directory(self):
        with TemporaryDirectory() as directory:
            base = Path(directory).resolve()
            config = base / "shared settings.env"
            state = base / "monitor state"
            config.write_text(f"AWS_MONITOR_STATE_DIR='{state}'\n", encoding="utf-8")
            log = base / "compose.log"
            docker = base / "docker"
            docker.write_text('#!/bin/sh\nprintf "%s\\n" "$AWS_MONITOR_STATE_DIR" "$@" >> "$TEST_LOG"\n',
                              encoding="utf-8")
            docker.chmod(0o700)
            result = subprocess.run(
                ["bash", str(ROOT / "bin" / "start_aws_monitor.sh")],
                cwd=base,
                env={"PATH": f"{base}{os.pathsep}{os.environ.get('PATH', os.defpath)}",
                     "POLYTECH_ENV_FILE": str(config), "TEST_LOG": str(log), "PYTHONDONTWRITEBYTECODE": "1"},
                capture_output=True,
                text=True,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            prefix = [str(state), "compose", "--env-file", str(config), "-f", "automation/compose.yml"]
            self.assertEqual(log.read_text(encoding="utf-8").splitlines(), [
                *prefix, "config", "--quiet",
                *prefix, "up", "-d", "--build", "aws-monitor",
                *prefix, "up", "-d", "n8n",
            ])
            self.assertTrue((state / "inbox.key").is_file())


if __name__ == "__main__":
    unittest.main()
