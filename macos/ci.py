import argparse
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent
APP = "DesktopPicker.app"
PLIST = f"{APP}/Contents/Info.plist"
EXECUTABLE = f"{APP}/Contents/MacOS/DesktopPicker"
SIGNATURE = f"{APP}/Contents/_CodeSignature/CodeResources"
INPUTS = ("macos", ".gitattributes", ".github/workflows/build-macos-picker.yml")


def parse_version(text):
    if not isinstance(text, str) or not re.fullmatch(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", text):
        raise ValueError(f"Invalid Mac version {text!r}; use X.Y.Z without leading zeroes")
    numbers = tuple(map(int, text.split(".")))
    if not 1 <= numbers[0] <= 9999 or any(number > 99 for number in numbers[1:]):
        raise ValueError("Mac bundle versions require major 1-9999 and minor/patch 0-99")
    return numbers


def git(repo, *args, check=True):
    result = subprocess.run(["git", "-C", str(repo), *args], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if check and result.returncode:
        raise RuntimeError(result.stderr.decode("utf-8", errors="replace").strip())
    return result


def git_text(repo, *args):
    return git(repo, *args).stdout.decode("utf-8").strip()


def entry(repo, revision, path):
    line = git_text(repo, "ls-tree", revision, "--", path)
    if not line:
        return None
    metadata, _ = line.split("\t", 1)
    mode, kind, object_id = metadata.split()
    return mode, kind, object_id


def read_blob(repo, revision, path):
    item = entry(repo, revision, path)
    if item is None or item[1] != "blob":
        raise ValueError(f"Missing file in {revision}: {path}")
    return git(repo, "cat-file", "blob", item[2]).stdout


def version_at(repo, revision):
    version = read_blob(repo, revision, "macos/VERSION").decode("utf-8").strip()
    parse_version(version)
    return version


def plist_version(data):
    info = plistlib.loads(data)
    version = info.get("CFBundleShortVersionString")
    parse_version(version)
    if info.get("CFBundleVersion") != version or info.get("CFBundleExecutable") != "DesktopPicker":
        raise ValueError("Mac app has inconsistent version or executable metadata")
    return version


def built_version(repo, revision):
    app = entry(repo, revision, APP)
    if app is None:
        return None
    if app[1] != "tree":
        raise ValueError(f"{APP} must be an application directory")
    version = plist_version(read_blob(repo, revision, PLIST))
    executable = entry(repo, revision, EXECUTABLE)
    if executable is None or executable[:2] != ("100755", "blob"):
        raise ValueError("Committed DesktopPicker must have executable mode 100755")
    if int(git_text(repo, "cat-file", "-s", executable[2])) == 0:
        raise ValueError("Committed DesktopPicker executable must not be empty")
    read_blob(repo, revision, SIGNATURE)
    return version


def needs_build(version, built):
    target = parse_version(version)
    if built is None:
        return True
    previous = parse_version(built)
    if target < previous:
        raise ValueError(f"Mac version {version} is lower than the committed app version {built}")
    return target > previous


def output_values(values):
    lines = "".join(f"{name}={value}\n" for name, value in values.items())
    print(lines, end="")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            output.write(lines)


def gate(repo):
    source = git_text(repo, "rev-parse", "HEAD")
    version = version_at(repo, source)
    build = needs_build(version, built_version(repo, source))
    output_values({"build": str(build).lower(), "version": version, "source_sha": source})
    print(f"Mac {version}: {'build required' if build else 'already built; skipping macOS runner'}")


def stamp(plist, version):
    parse_version(version)
    info = plistlib.loads(plist.read_bytes())
    info["CFBundleShortVersionString"] = version
    info["CFBundleVersion"] = version
    plist.write_bytes(plistlib.dumps(info, sort_keys=False))


def verify_app(app, version):
    parse_version(version)
    actual = plist_version((app / "Contents/Info.plist").read_bytes())
    if actual != version:
        raise ValueError(f"Built app version {actual} does not match requested version {version}")
    executable = app / "Contents/MacOS/DesktopPicker"
    signature = app / "Contents/_CodeSignature/CodeResources"
    if executable.is_symlink() or not executable.is_file() or executable.stat().st_size == 0:
        raise ValueError("Built app is missing the DesktopPicker executable")
    if not signature.is_file() or not os.access(executable, os.X_OK):
        raise ValueError("Built app is missing its signature or executable permission")


def publish(repo, app, source, version, branch="main"):
    verify_app(app, version)
    source = git_text(repo, "rev-parse", "--verify", f"{source}^{{commit}}")
    if version_at(repo, source) != version:
        raise ValueError("Build source version does not match the requested version")
    git(repo, "check-ref-format", f"refs/heads/{branch}")
    remote = f"refs/remotes/origin/{branch}"
    for attempt in range(3):
        git(repo, "fetch", "--no-tags", "origin", f"+refs/heads/{branch}:{remote}")
        head = git_text(repo, "rev-parse", remote)
        latest = version_at(repo, head)
        if parse_version(latest) > parse_version(version):
            print(f"Skipping outdated Mac {version}; {branch} now requests {latest}")
            return
        if latest != version:
            raise ValueError(f"{branch} no longer requests Mac {version}; refusing to publish")
        if not needs_build(version, built_version(repo, head)):
            print(f"Mac {version} is already committed; nothing to publish")
            return
        if git(repo, "diff", "--quiet", source, head, "--", *INPUTS, check=False).returncode:
            raise ValueError("Mac build inputs changed during compilation; increase macos/VERSION and retry")

        with tempfile.TemporaryDirectory(prefix="color-dropper-publish-") as temporary:
            worktree = Path(temporary) / "repo"
            git(repo, "worktree", "add", "--detach", str(worktree), head)
            try:
                destination = worktree / APP
                if destination.exists():
                    if destination.is_symlink() or not destination.is_dir():
                        raise ValueError(f"Refusing to replace unexpected {APP} path")
                    shutil.rmtree(destination)
                shutil.copytree(app, destination, symlinks=True)
                git(worktree, "add", "--force", "--", APP)
                git(worktree, "update-index", "--chmod=+x", "--", EXECUTABLE)
                changed = git(worktree, "diff", "--cached", "--name-only", "-z").stdout.split(b"\0")
                if not any(changed) or any(path and not path.startswith((APP + "/").encode()) for path in changed):
                    raise ValueError("Generated commit must contain only DesktopPicker.app")
                git(worktree, "-c", "user.name=github-actions[bot]",
                    "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                    "commit", "-m", f"build(macOS): update DesktopPicker.app to {version}")
                pushed = git(worktree, "push", "origin", f"HEAD:refs/heads/{branch}", check=False)
            finally:
                git(repo, "worktree", "remove", "--force", str(worktree))
        if pushed.returncode == 0:
            print(f"Published Mac {version} to {branch}/{APP}")
            return
        git(repo, "fetch", "--no-tags", "origin", f"+refs/heads/{branch}:{remote}")
        if git_text(repo, "rev-parse", remote) == head:
            raise RuntimeError("Cannot push generated app; check Actions contents: write and branch protection.\n"
                               + pushed.stderr.decode("utf-8", errors="replace").strip())
        print(f"{branch} advanced during push; rechecking before retry {attempt + 1}/3")
    raise RuntimeError("Branch kept changing; rerun the workflow to retry publishing")


def main():
    parser = argparse.ArgumentParser(description="Mac native picker version and CI publishing")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("version")
    commands.add_parser("gate")
    for command in ("stamp", "verify", "publish"):
        subparser = commands.add_parser(command)
        subparser.add_argument("path", type=Path)
        subparser.add_argument("--version", required=True)
        if command == "publish":
            subparser.add_argument("--source", required=True)
            subparser.add_argument("--branch", default="main")
    args = parser.parse_args()
    if args.command == "version":
        version = (ROOT / "macos/VERSION").read_text(encoding="utf-8").strip()
        parse_version(version)
        print(version)
    elif args.command == "gate":
        gate(ROOT)
    elif args.command == "stamp":
        stamp(args.path, args.version)
    elif args.command == "verify":
        verify_app(args.path, args.version)
    else:
        publish(ROOT, args.path.resolve(), args.source, args.version, args.branch)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, plistlib.InvalidFileException) as error:
        print(f"Mac build error: {error}", file=sys.stderr)
        sys.exit(1)
