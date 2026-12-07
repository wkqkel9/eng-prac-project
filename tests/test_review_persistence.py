import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class ReviewPersistenceTest(unittest.TestCase):
    def test_restart_owner_check_and_single_resume(self):
        with tempfile.TemporaryDirectory() as directory:
            env = {**os.environ, 'REVIEW_DB': str(Path(directory) / 'review.db')}
            def run(code):
                result = subprocess.run([sys.executable, '-c', 'import json; import review_graph as r; ' + code], env=env,
                    cwd=Path(__file__).resolve().parents[1], capture_output=True, text=True, check=True)
                return json.loads(result.stdout)
            proposal = run('print(json.dumps(r.propose("a", [{"expression_id":"sample", "outcome":"incorrect"}])) )')
            restored = run('print(json.dumps(r.pending_for("a")))')
            self.assertEqual(proposal['thread_id'], restored['thread_id'])
            thread = proposal['thread_id']
            self.assertIsNone(run(f'print(json.dumps(r.decide("b", "{thread}", True)))'))
            self.assertTrue(run(f'print(json.dumps(r.decide("a", "{thread}", True)))')['approved'])
            self.assertIsNone(run(f'print(json.dumps(r.decide("a", "{thread}", True)))'))


if __name__ == '__main__':
    unittest.main()
