#!/bin/sh
# Looks for the private terms of .private/scan-terms.txt (one per line, # for comments) and prints
# where each match is, never the term. Matches are whole words, in any case.
#
#   scan-private-terms.sh            every ref of the repository: file versions, paths, commits, tags
#   scan-private-terms.sh --prs      titles, descriptions, comments and reviews of the pull requests (needs gh)
#
# SCAN_TERMS names another term list. Exit: 0 no match, 1 matches, 2 the scan did not run.
# A clone holds no closed pull request: run it in a `git clone --mirror` of the public repository too.
set -eu

fail() {
  echo "scan: $1" >&2
  exit 2
}

mode=${1:-history}
case $mode in history | --prs) ;; *) fail 'usage: scan-private-terms.sh [--prs]' ;; esac

git rev-parse --git-dir >/dev/null || fail 'not in a git repository'
root=$(git rev-parse --show-toplevel 2>/dev/null) || root=.
cd "$root"
list=${SCAN_TERMS:-.private/scan-terms.txt}
[ -f "$list" ] || fail "no term list at $list"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 2' INT TERM

# An empty pattern would match every line
tr -d '\r' <"$list" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e '/^#/d' -e '/^$/d' >"$work/terms"
[ -s "$work/terms" ] || fail "$list holds no term"
: >"$work/found"

matches() {
  grep -a -i -w -F -f "$work/terms" "$@"
}

# Reads text on stdin and records `<label>:<line>` for each matching line
search() {
  matches -n | cut -d: -f1 | while read -r line; do echo "$1:$line" >>"$work/found"; done
}

history() {
  # Every object once, with one of the paths it has had
  git rev-list --objects --all >"$work/objects" || fail 'cannot list the history'
  cut -d' ' -f1 "$work/objects" | git cat-file --batch-check='%(objectname) %(objecttype)' >"$work/types"
  paste -d' ' "$work/types" "$work/objects" >"$work/typed"
  while read -r sha type _ path; do
    case $type in
      blob)
        # A path that holds a term is not printed
        if printf '%s\n' "$path" | matches -q; then
          echo "path of blob $sha" >>"$work/found"
          path='(path withheld)'
        fi
        git cat-file blob "$sha" | search "$path (blob $sha)"
        ;;
      commit | tag) git cat-file "$type" "$sha" | search "$type $sha" ;;
      tree)
        if [ -n "$path" ] && printf '%s\n' "$path" | matches -q; then echo "path of tree $sha" >>"$work/found"; fi
        ;;
    esac
  done <"$work/typed"
  git for-each-ref --format='%(refname)' >"$work/refs"
  search 'ref name, line of git for-each-ref' <"$work/refs"
}

prs() {
  numbers=$(gh pr list --state all --limit 1000 --json number --jq '.[].number') || fail 'gh cannot list the pull requests'
  for number in $numbers; do
    gh pr view "$number" --json title,body --jq '.title, .body' >"$work/text" || fail "gh cannot read #$number"
    search "#$number title and description" <"$work/text"
    for kind in "issues/$number/comments" "pulls/$number/comments" "pulls/$number/reviews"; do
      gh api --paginate "repos/{owner}/{repo}/$kind" --jq '.[].body // empty' >"$work/text" || fail "gh cannot read $kind"
      search "#$number ${kind%%/*} ${kind##*/}" <"$work/text"
    done
  done
}

if [ "$mode" = --prs ]; then prs; else history; fi

if [ -s "$work/found" ]; then
  cat "$work/found"
  echo "scan: $(wc -l <"$work/found" | tr -d ' ') matches" >&2
  exit 1
fi
echo 'scan: no match'
