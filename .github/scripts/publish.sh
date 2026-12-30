#!/usr/bin/env bash
set -euo pipefail

tag=${GITHUB_REF_NAME:?}
# Include drafts visible to the publishing token. A failed lookup must stop publication.
tags=$(gh api --paginate "repos/${GITHUB_REPOSITORY:?}/releases?per_page=100" --jq '.[].tag_name') || exit 1
if grep -Fxq -- "$tag" <<< "$tags"; then
  echo "::error::Release $tag already exists. Existing notes and assets were preserved." >&2
  exit 1
fi

flags=()
if [[ ! $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  flags+=(--prerelease)
fi
if [[ $tag == "${DRAFT_TAG:-}" ]]; then
  flags+=(--draft)
elif [[ ${#flags[@]} == 0 ]]; then
  flags+=(--latest)
fi

gh release create "$tag" --verify-tag \
  --title "simplify2md $tag" \
  --notes-file dist/release-notes.md \
  "${flags[@]}" \
  dist/simplify2md.exe \
  dist/simplify2md-amd64-installer.exe \
  "dist/simplify2md-$tag.apk"
