"""First on the path of every Python that a project's check starts (ADR 0081).

An environment can name the project's main folder (`pip install -e .` was run there), and then the
check would test that code and not the thread's. This writes down the first file that Python loads
from there, and the hub then says that the run proves nothing. It changes nothing else.
"""
import os
import sys


def watch():
    note = os.environ.get("HUB_CHECK_NOTE")
    code = os.environ.get("HUB_CHECK_CODE", "") + os.sep
    homes = tuple(home + os.sep for home in os.environ.get("HUB_CHECK_HOME", "").split(os.pathsep) if home)
    if not note or not homes or not hasattr(sys, "addaudithook"):
        return

    def hook(event, args):
        if event not in ("open", "import") or len(args) < 2:
            return
        path = args[0] if event == "open" else args[1]
        # Installed packages and Python itself are not the project's code.
        if not isinstance(path, str) or not path.startswith(homes) or not path.endswith((".py", ".pyc", ".so")):
            return
        if path.startswith(code) or "/lib/python" in path:
            return
        try:
            os.close(os.open(note, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
            with open(note, "w") as stream:
                stream.write(path)
        except OSError:
            pass

    sys.addaudithook(hook)


def next_one():
    """Some Pythons bring a sitecustomize of their own (Homebrew's does). It still runs."""
    from importlib.machinery import PathFinder
    from importlib.util import module_from_spec

    here = os.path.dirname(os.path.abspath(__file__))
    sys.path[:] = [p for p in sys.path if os.path.abspath(p) != here]
    spec = PathFinder.find_spec("sitecustomize", sys.path)
    if spec and spec.loader:
        module = module_from_spec(spec)
        sys.modules["sitecustomize"] = module
        spec.loader.exec_module(module)


watch()
next_one()
