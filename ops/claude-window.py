"""Read the personal Claude Code /usage screen without a model turn. macOS PTY."""
import fcntl
import json
import os
import pty
import re
import select
import signal
import struct
import sys
import termios
import time
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo


class UsageError(Exception):
    """Fixed reason codes only. The parent never needs screen contents."""


def resize(fd, width):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 60, width, 0, 0))


def plain(data):
    return " ".join(re.sub(r"\x1b\[[\d;?<>]*[A-Za-z]", " ", data.decode(errors="ignore")).split())


def failed(text):
    return re.search(r"Couldn[’']t (?:load|refresh) usage|Failed to (?:load|fetch|refresh)|r to retry", text, re.I)


def screen():
    pid, fd = pty.fork()
    if not pid:
        resize(0, 120)
        os.execvp(sys.argv[1], [sys.argv[1], "--restricted", "--tools", "",
                                "--strict-mcp-config", "--setting-sources", ""])
    try:
        end = time.monotonic() + 14
        stage = "ready"
        retried = False
        width = 115
        data = b""
        while time.monotonic() < end:
            if not select.select([fd], [], [], 0.2)[0]:
                continue
            part = os.read(fd, 65536)
            if not part or len(data) > 500000:
                break
            data += part
            text = plain(data)
            if stage == "ready" and "trust this folder" in text:
                raise UsageError("trust")
            # An error can also be drawn over a previously cached screen. Never
            # interpret that screen as fresh, even when it contains both bars.
            if stage in ("loading", "fresh") and failed(text):
                # Only use the built-in retry key on the explicit /usage error panel.
                # No Enter, no prompt, and the original deadline still applies.
                if not retried and re.search(r"r to retry · Esc to close$", text):
                    time.sleep(1)
                    os.write(fd, b"r")
                    retried, stage, data = True, "loading", b""
                    continue
                raise UsageError("unavailable")
            if stage == "ready" and re.search(r"Claude (Pro|Max)", text) and "❯" in text:
                os.write(fd, b"/usage")
                stage, data = "menu", b""
            elif stage == "menu" and "Show session cost" in text:
                os.write(fd, b"\r")
                stage, data = "loading", b""
            elif ((stage == "loading" and "Current session" in text) or
                  (stage == "fresh" and "Refreshing usage" in text)):
                # Force a complete repaint after the cached frame. Never parse incremental diffs.
                time.sleep(2 if stage == "loading" else 0.75)
                while select.select([fd], [], [], 0)[0]:
                    chunk = os.read(fd, 65536)
                    if not chunk or len(data) > 500000 or time.monotonic() >= end:
                        raise UsageError("fresh")
                    data += chunk
                if failed(plain(data)):
                    raise UsageError("unavailable")
                resize(fd, width)
                width = 115 if width == 116 else 116
                stage, data = "fresh", b""
            elif stage == "fresh" and "Current session" in text and "Esc to close" in text.split("Current session")[-1]:
                return text
        raise UsageError(stage)
    finally:
        os.close(fd)
        try:
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        os.waitpid(pid, 0)


def next_time(clock, zone, day=None):
    tz = ZoneInfo(zone)
    now = datetime.now(tz)
    fmt = "%I:%M%p" if ":" in clock else "%I%p"
    at = datetime.strptime(clock, fmt).time()
    if day:
        date = datetime.strptime(day + " " + str(now.year), "%b %d %Y").date()
        if date < now.date():
            date = date.replace(year=now.year + 1)
    else:
        date = now.date()
    reset = datetime.combine(date, at, tz)
    if not day and reset <= now:
        reset += timedelta(days=1)
    if not now < reset <= now + (timedelta(days=7) if day else timedelta(hours=5)):
        raise UsageError("time")
    return reset.astimezone(timezone.utc).isoformat()


def parse(text):
    clock = r"(\d{1,2}(?::\d{2})?[ap]m) \(([^)]+)\)"
    five = re.search(r"Current session [█▏▎▍▌▋▊▉┃ ]*(\d+)% used (.*?)Current week", text)
    week = re.search(r"Current week \(all models\) [█▏▎▍▌▋▊▉┃ ]*(\d+)% used Resets (\w+ \d+) at " + clock, text)
    if not five or not week or int(five[1]) > 100 or int(week[1]) > 100:
        raise ValueError()
    deadline = re.match("Resets " + clock, five[2])
    if not deadline and (five[2].strip() or five[1] != "0"):
        raise ValueError()
    result = dict(observedAt=datetime.now(timezone.utc).isoformat(), windows=[
        dict(window="5h", usedFraction=int(five[1])/100,
             resetsAt=next_time(*deadline.groups()) if deadline else None),
        dict(window="week", usedFraction=int(week[1])/100,
             resetsAt=next_time(week[3], week[4], week[2]))])
    if "Usage credits are off" in text:
        result["usingOverage"] = False
    return result


if __name__ == "__main__":
    try:
        if not os.environ.get("CLAUDE_CONFIG_DIR"):
            sys.exit(1)
        print(json.dumps(parse(screen())))
    except UsageError as error:
        sys.exit(str(error))
    except (ValueError, KeyError):
        sys.exit("format")
    except Exception:
        sys.exit("unavailable")
