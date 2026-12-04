#!/bin/sh
# Advance the official checkout before the installer reads its pinned release inputs.
set -eu
repository=$1
[ -e "$repository/.git" ] || exit 0
origin=$(git -C "$repository" remote get-url origin 2>/dev/null) || exit 0
case "$origin" in
  https://github.com/shamcleren/dsh-plugins|https://github.com/shamcleren/dsh-plugins.git|git@github.com:shamcleren/dsh-plugins.git|ssh://git@github.com/shamcleren/dsh-plugins.git) ;;
  *) exit 0 ;;
esac

branch=$(git -C "$repository" symbolic-ref --quiet --short HEAD) || branch=
changes=$(git -C "$repository" status --porcelain)
if [ "$branch" != main ] || [ -n "$changes" ]; then
  printf '%s\n' 'The official release checkout must be on main with no local changes before dhp update.' >&2
  exit 1
fi

git -C "$repository" fetch --no-tags origin refs/heads/main:refs/remotes/origin/main
target=$(git -C "$repository" rev-parse --verify 'refs/remotes/origin/main^{commit}')
if ! git -C "$repository" merge-base --is-ancestor HEAD "$target"; then
  printf '%s\n' 'Local main has commits outside GitHub main. Reconcile them before dhp update.' >&2
  exit 1
fi
git -C "$repository" merge --ff-only --no-overwrite-ignore "$target"
