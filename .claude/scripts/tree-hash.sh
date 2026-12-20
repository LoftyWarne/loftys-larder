#!/bin/sh
# Prints the git tree hash of the working tree as `git add -A` would stage it,
# untracked files included, without touching the real index.
#
#   (no option)    leaves out docs/session-notes.md, because every review and
#                  verify pass writes its record there
#   --code         also leaves out docs/ and the Markdown files at the root, so
#                  it changes only when something that runs has changed
#   --with-notes   leaves nothing out, to catch any edit at all
set -eu

cd "$(git rev-parse --show-toplevel)"

tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
cp "$(git rev-parse --git-path index)" "$tmp"

drop() {
  GIT_INDEX_FILE=$tmp git rm -r --cached --quiet --ignore-unmatch -- "$@"
}

GIT_INDEX_FILE=$tmp git add -A
case "${1-}" in
  --with-notes) ;;
  --code) drop docs ':(glob)*.md' ;;
  '') drop docs/session-notes.md ;;
  *)
    echo "unknown option: $1" >&2
    exit 2
    ;;
esac
GIT_INDEX_FILE=$tmp git write-tree
