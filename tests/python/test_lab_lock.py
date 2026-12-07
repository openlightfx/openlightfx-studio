"""Linux lab runner lock regression, separate from the portable unit tier."""
import os
from pathlib import Path
import secrets
import signal
import subprocess
import unittest


class LabLockTests(unittest.TestCase):
    def test_exclusion_and_recovery_after_runner_is_killed(self):
        root = Path(__file__).resolve().parents[2]
        lab_id = f"locktest-{secrets.token_hex(6)}"
        work = root / ".emby-stack" / "labs" / lab_id
        work.mkdir(parents=True, mode=0o700)
        lock = work / ".lock"
        lock.touch(mode=0o600)
        holder = subprocess.Popen(
            ["flock", "--nonblock", str(lock), "python3", "-u", "-c",
             "import sys; print('ready', flush=True); sys.stdin.read()"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            start_new_session=True,
        )
        try:
            self.assertEqual(holder.stdout.readline(), b"ready\n")
            env = dict(os.environ, OLFX_LAB_ID=lab_id)
            env.pop("OLFX_LAB_LOCK_HELD", None)
            blocked = subprocess.run(
                ["node", "scripts/fullstack/lab.mjs", "status"], cwd=root, env=env,
                text=True, capture_output=True, timeout=10,
            )
            self.assertEqual(blocked.returncode, 73)
            self.assertIn(f"Lab {lab_id} is locked by another runner", blocked.stderr)
            os.killpg(holder.pid, signal.SIGKILL)
            holder.wait(timeout=10)
            self.assertTrue(lock.exists())
            recovered = subprocess.run(
                ["node", "scripts/fullstack/lab.mjs", "status"], cwd=root, env=env,
                text=True, capture_output=True, timeout=10,
            )
            self.assertNotEqual(recovered.returncode, 73)
            self.assertIn("Lab not initialized; run start first", recovered.stderr)
        finally:
            if holder.poll() is None:
                os.killpg(holder.pid, signal.SIGKILL)
                holder.wait(timeout=10)
            if holder.stdin:
                holder.stdin.close()
            if holder.stdout:
                holder.stdout.close()
            if holder.stderr:
                holder.stderr.close()
            lock.unlink(missing_ok=True)
            work.rmdir()


if __name__ == "__main__":
    unittest.main()
