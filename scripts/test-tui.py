"""Smoke test the real Pi TUI without reading the system clipboard or calling a model."""
import errno
import fcntl
import os
from pathlib import Path
import pty
import select
import signal
import struct
import tempfile
import termios
import time

ROOT = Path(__file__).resolve().parents[1]


def check(mode, dropped, folder):
    pid, fd = pty.fork()
    if pid == 0:
        os.chdir(ROOT)
        os.environ["TERM"] = "xterm-256color"
        os.execvp("pi", ["pi", "--offline", "--no-session", "--no-mcp", "-ne", "-ns", "-np",
                         "-e", str(ROOT / "scripts/tui-probe.js"), "--tui-mode", mode])

    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 30, 110, 0, 0))
    buffer = b""

    def expect(marker, timeout=5):
        nonlocal buffer
        end = time.monotonic() + timeout
        while marker not in buffer and select.select([fd], [], [], max(0, end - time.monotonic()))[0]:
            try:
                data = os.read(fd, 65536)
            except OSError as error:
                if error.errno == errno.EIO:
                    break
                raise
            if not data:
                break
            buffer += data
        if marker not in buffer:
            raise AssertionError(f"{mode}: missing {marker!r}; terminal tail: {buffer[-1200:]!r}")
        before, buffer = buffer.split(marker, 1)
        return before

    try:
        clipboard_key = b"\x1b[118;7u"  # Ctrl+Alt+V in the Kitty keyboard protocol.
        startup = expect(b"tui-probe")
        os.write(fd, clipboard_key)
        first_attachment = expect(b"[Image]")
        assert b"[Paste]" not in startup + first_attachment, f"{mode}: unexpected paste button"
        os.write(fd, b"\r")
        expect(b"copypasta-test:original-image")

        def drop(path):
            os.write(fd, b"\x1b[200~" + os.fsencode(path) + b" \x1b[201~")

        drop(dropped)
        expect(b"[File: drop example.txt ]")
        os.write(fd, b"\r")
        expect(b"copypasta-test:local-file")

        drop(folder)
        expect(b"[Folder:")
        os.write(fd, b"\r")
        expect(b"copypasta-test:local-folder")

        os.write(fd, clipboard_key)
        expect(b"[Image]")
        drop(dropped)
        expect(b"[File: drop example.txt ]")
        os.write(fd, b"/copypasta remove\r")
        expect(b"Remove an attachment")
        os.write(fd, b"\x1b[A\r\r")  # A second Enter must not submit before removal.
        assert b"copypasta-test:" not in expect(b"Removed [Image]")
        os.write(fd, b"\r")
        expect(b"copypasta-test:local-file")

        os.write(fd, clipboard_key)
        expect(b"[Image]")
        drop(folder)
        expect(b"[Folder:")
        os.write(fd, b"/copypasta c\t")
        expect(b"/copypasta clear")
        os.write(fd, b"\r\x1b[200~ordinary text\x1b[201~\r")
        expect(b"copypasta-test:ordinary-text")

        os.write(fd, clipboard_key)
        expect(b"[Image]")
        os.write(fd, clipboard_key)
        expect(b"[Image]")
        os.write(fd, b"/copypasta remove 8\r")
        expect(b"Usage: /copypasta [paste | remove | clear]")
        os.write(fd, b"/copypasta r\t")
        expect(b"/copypasta remove")
        os.write(fd, b"\r")
        expect(b"Remove an attachment")
        os.write(fd, b"\x1b[A\r")  # Remove the older of two identically labeled images.
        expect(b"Removed [Image]")
        os.write(fd, b"\r")
        expect(b"copypasta-test:original-image")
        assert dropped.is_file() and folder.is_dir(), "A source attachment was deleted"
        print(f"{mode}: passed", flush=True)
    finally:
        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        end = time.monotonic() + 2
        while os.waitpid(pid, os.WNOHANG)[0] == 0:
            if time.monotonic() >= end:
                os.kill(pid, signal.SIGKILL)
                os.waitpid(pid, 0)
                break
            time.sleep(0.05)
        os.close(fd)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="copypasta-tui-") as directory:
        dropped = Path(directory) / "drop example.txt "
        dropped.touch()
        folder = Path(directory) / ("drop folder " + "a" * 96)
        folder.mkdir()
        for mode in ("fullscreen", "regular"):
            check(mode, dropped, folder)
