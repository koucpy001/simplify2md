#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export GITHUB_REPOSITORY=local/test

# Override gh before sourcing the publish step. No token or remote is used.
gh() {
  case "$1 $2" in
    "api --paginate")
      if [[ $existing == error ]]; then return 1; fi
      printf '%s\n' "$existing" ;;
    "release create") printf '%s\n' "$*" ;;
    *) echo "Unexpected gh operation: $*" >&2; return 1 ;;
  esac
}

for tag in v0.4.1 v0.4.1-rc3; do
  for draft in v0.0.0 "$tag"; do
    GITHUB_REF_NAME=$tag
    DRAFT_TAG=$draft
    existing=v0.4.0
    result=$(source ./publish.sh)
    flags=()
    if [[ $tag == *-* ]]; then flags+=(--prerelease); fi
    if [[ $draft == "$tag" ]]; then flags+=(--draft); fi
    if [[ ${#flags[@]} == 0 ]]; then flags+=(--latest); fi
    [[ $result == "release create $tag --verify-tag --title simplify2md $tag --notes-file dist/release-notes.md ${flags[*]} dist/simplify2md.exe dist/simplify2md-amd64-installer.exe dist/simplify2md-$tag.apk" ]]
    for existing in "$tag" error; do
      if output=$(source ./publish.sh 2>/dev/null); then exit 1; fi
      [[ -z $output ]]
    done
  done
done
echo 'Publish flags, existing releases and lookup failures OK'
