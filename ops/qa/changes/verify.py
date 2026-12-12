"""Correctness probes outside timing windows. Run with python3 -B."""
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from benchmark import ENV, MIB, Probe, git, handoff, integrity, seed


def verify(cwd, private, frozen):
    probe = Probe(cwd, private, frozen)
    work = cwd / "measure"
    tracked = work / "0"
    original = tracked.read_bytes()
    tracked.write_bytes(b"staged\n")
    git(cwd, "add", "measure/0")
    tracked.write_bytes(original)
    before = integrity(probe)
    cancel = probe.capture()[2]
    assert cancel["totals"] == [0, 0, 0] and cancel["staged"] == ["measure/0"]
    assert before == integrity(probe)
    git(cwd, "restore", "--staged", "measure/0")

    # AD is present only in the real index. The temporary index starts at HEAD.
    added = work / "added"
    added.write_bytes(b"pending\n")
    git(cwd, "add", "measure/added")
    added.unlink()
    before = integrity(probe)
    canceled = probe.capture()[2]
    assert canceled["totals"] == [0, 0, 0] and canceled["staged"] == ["measure/added"]
    assert before == integrity(probe)
    git(cwd, "restore", "--staged", "measure/added")

    # Replace one line, stage it, then change that same line again.
    rest = original.split(b"\n", 1)[1]
    tracked.write_bytes(b"intermediate\n" + rest)
    git(cwd, "add", "measure/0")
    tracked.write_bytes(b"latest\n" + rest)
    before = integrity(probe)
    partial = probe.capture()
    assert partial[2]["totals"] == [1, 1, 1] and partial[2]["staged"] == ["measure/0"]
    row = partial[2]["rows"][0]
    body = probe.body(partial, row)
    assert before == integrity(probe)
    git(cwd, "add", "measure/0")
    before = integrity(probe)
    staged = probe.capture()
    assert staged[2]["rows"] == partial[2]["rows"]
    assert staged[2]["index"] != partial[2]["index"] and staged[1] != partial[1]
    assert probe.body(partial, row) == (body if frozen else "stale")
    assert before == integrity(probe)
    git(cwd, "restore", "--staged", "measure/0")

    tracked.unlink()
    before = integrity(probe)
    deleted = probe.capture()
    assert deleted[2]["totals"] == [1, 0, original.count(b"\n")]
    assert deleted[2]["rows"][0][2] == "D"
    assert len(probe.body(deleted, deleted[2]["rows"][0])) == 64
    assert before == integrity(probe)

    new = work / "prior"
    new.write_bytes(b"line\n"*15)
    tracked.write_bytes(b"before\n")
    head, complete, count = handoff(cwd)
    assert complete and count == 2
    before = integrity(probe)
    boundary = probe.capture(boundary=True)[2]
    assert boundary["head"] == head
    assert next(r for r in boundary["rows"] if r[1] == "measure/prior")[-2:] == [15, 0]
    assert before == integrity(probe)

    tracked.write_bytes(b"after!\n")
    git(cwd, "add", "measure/0", "measure/prior")
    git(cwd, "commit", "-qm", "test: simulated editing run")
    assert handoff(cwd)[1:] == [True, 0]
    before = integrity(probe)
    assert probe.capture()[2]["totals"] == [0, 0, 0]
    start = boundary["target"]
    end = probe.capture(start, boundary=True)
    assert end[2]["totals"] == [1, 1, 1]
    assert end[2]["rows"][0][1] == "measure/0"
    assert probe.capture(start)[2]["totals"] == [1, 1, 1]
    assert before == integrity(probe)
    old = probe.body(end, end[2]["rows"][0])
    tracked.write_bytes(b"before\n")
    assert probe.capture(start)[2]["totals"] == [0, 0, 0]
    probe.collect([start, end[2]["target"]])
    assert probe.body(end, end[2]["rows"][0]) == old
    git(cwd, "restore", "--", "measure/0")

    # Same-size rewrite from another writer between the first scan and validation.
    with ThreadPoolExecutor(1) as writer:
        def replace():
            writer.submit(tracked.write_bytes, b"second\n").result()
        tracked.write_bytes(b"first!\n")
        race = probe.capture(interfere=replace)
    assert race[3] == 1 and race[2]["totals"] == [1, 1, 1]
    body = probe.body(race, race[2]["rows"][0])
    tracked.write_bytes(b"third!\n")
    assert probe.body(race, race[2]["rows"][0]) == (body if frozen else "stale")
    git(cwd, "restore", "--", "measure/0")

    (work / "ignored").write_text("placeholder")
    (work / "1").rename(work / "renamed ü\tfile")
    (work / "binary").write_bytes(b"\x00\xff")
    (work / "empty").touch()
    (work / "2").chmod(0o755)
    before = integrity(probe)
    mixed = probe.capture()
    assert mixed[2]["totals"] == [4, 0, 0]
    by_name = {r[1]: r for r in mixed[2]["rows"]}
    assert by_name["measure/renamed ü\tfile"][:3] == ["measure/1", "measure/renamed ü\tfile", "R100"]
    assert by_name["measure/binary"][-2:] == [None, None]
    assert by_name["measure/empty"][-2:] == [0, 0]
    assert by_name["measure/2"][3:5] == ["100644", "100755"]
    assert before == integrity(probe)
    for row in mixed[2]["rows"]:
        assert len(probe.body(mixed, row)) == 64

    for name, reason in [(".env.qa", "excluded"), ("link", "excluded"), ("excess", "limit")]:
        forbidden = work / name
        if name == "link":
            forbidden.symlink_to(private.parent / "outside")
        else:
            forbidden.write_bytes(b"x" * (11*MIB if name == "excess" else 1))
        size = probe.size()
        try:
            probe.capture()
        except ValueError as error:
            assert str(error) == reason
        else:
            raise AssertionError("unsafe capture")
        assert size == probe.size()
        forbidden.unlink()
    probe.collect([])
    assert probe.size() == 0


if __name__ == "__main__":
    if not __debug__:
        sys.exit("Run with assertions enabled")
    for frozen in [True, False]:
        with tempfile.TemporaryDirectory(prefix="changes-verify-") as temp:
            root = Path(temp).resolve()
            ENV["HOME"] = str(root)
            cwd = seed(root)
            assert cwd.is_relative_to(root) and (cwd / ".git").is_file()
            verify(cwd, root / "private", frozen)
            print("ok", "frozen" if frozen else "live")
