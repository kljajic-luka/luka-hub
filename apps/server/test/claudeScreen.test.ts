import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// Exercise the shipped reader without starting Claude, opening a PTY or accessing a login.
it("waits through a refreshing repaint and reads only the all-models week", () => {
  const helper = fileURLToPath(new URL("../../../ops/claude-window.py", import.meta.url));
  const output = execFileSync("python3", ["-I", "-c", `
import runpy, sys, json
from unittest.mock import patch
reader = runpy.run_path(sys.argv[1])
g = reader["screen"].__globals__
g["next_time"] = lambda *args: "future"
fresh = ("Current session ███████▌ 15% used Resets 2:20pm (Europe/Belgrade) "
         "Current week (all models) █ 2% used Resets Dec 17 at 11am (Europe/Belgrade) "
         "Current week (Fable) █▌ 3% used Resets Dec 17 at 11am (Europe/Belgrade) "
         "Usage credits are off Esc to close")
frames = iter(["Claude Max ❯", "Show session cost", "Couldn’t load usage data r to retry · Esc to close", "Current session",
               "Refreshing usage " + fresh.replace("2% used", "65% used"), fresh])
with patch.dict(g, {"resize": lambda *args: None}), patch("pty.fork", return_value=(123, 7)), \\
     patch("os.read", side_effect=lambda *args: next(frames).encode()), patch("os.write") as write, \\
     patch("os.close"), patch("os.kill"), patch("os.waitpid"), patch("time.sleep"), \\
     patch("select.select", side_effect=lambda *args: ([7] if args[-1] else [], [], [])):
    result = reader["parse"](reader["screen"]())
    assert [c.args[1] for c in write.call_args_list] == [b"/usage", bytes([13]), b"r"]
idle = reader["parse"](fresh.replace("███████▌ 15% used Resets 2:20pm (Europe/Belgrade)", "0% used").replace("Usage credits are off", ""))
print(json.dumps([result, idle]))
`, helper], { encoding: "utf8" });
  const [reading, idle] = JSON.parse(output);
  expect(reading.usingOverage).toBe(false);
  expect(reading.windows.map((w: { usedFraction: number }) => w.usedFraction)).toEqual([0.15, 0.02]);
  expect(idle.windows[0]).toMatchObject({ usedFraction: 0, resetsAt: null });
  expect(idle.usingOverage).toBeUndefined();
});

it("rejects a persistent load error and a failure drawn over cached usage", () => {
  const helper = fileURLToPath(new URL("../../../ops/claude-window.py", import.meta.url));
  execFileSync("python3", ["-I", "-c", `
import runpy, sys
from unittest.mock import patch
r = runpy.run_path(sys.argv[1])
for failed in [["Couldn't load usage data r to retry · Esc to close"] * 2,
               ["Current session", "Current session 0% used Couldn’t load usage data Esc to close"]]:
    frames = iter(["Claude Pro ❯", "Show session cost", *failed])
    with patch.dict(r["screen"].__globals__, {"resize": lambda *args: None}), patch("pty.fork", return_value=(123, 7)), \\
         patch("os.read", side_effect=lambda *args: next(frames).encode()), patch("os.write"), \\
         patch("os.close"), patch("os.kill"), patch("os.waitpid"), patch("time.sleep"), \\
         patch("select.select", side_effect=lambda *args: ([7] if args[-1] else [], [], [])):
        try:
            r["screen"]()
            raise AssertionError("accepted failed usage")
        except r["UsageError"] as e:
            assert str(e) == "unavailable"
`, helper]);
});
