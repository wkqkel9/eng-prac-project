"""Compatibility entry point for the current full learning browser suite."""
from pathlib import Path
import runpy
runpy.run_path(str(Path(__file__).with_name('learning.browser.py')), run_name='__main__')
