#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
awk '
  /^        run: \|$/ { in_run = 1; next }
  in_run && (/^          / || /^$/) { sub(/^          /, ""); print; next }
  in_run { exit }
' "$root/.github/workflows/saved-hands-storage-alert.yml" > "$tmp/run.sh"

cat > "$tmp/bin/curl" <<'CURL'
#!/usr/bin/env bash
printf '%s\n' "$CURL_RESPONSE"
CURL
cat > "$tmp/bin/gh" <<'GH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$GH_LOG"
case "$1 $2" in
  "issue list")
    while (($#)); do
      if [[ "$1" == --jq ]]; then jq -r "$2" <<<"$ISSUES"; exit; fi
      shift
    done
    printf '%s\n' "$ISSUES"
    ;;
  "issue create") printf 'created\n' ;;
  "issue comment") printf 'commented\n' ;;
  "api --paginate")
    if [[ "$4" == *'/issues?state=open'* ]]; then printf '%s\n' "$ISSUES"; else printf '%s\n' "$COMMENTS"; fi
    ;;
  *) echo "unexpected gh command: $*" >&2; exit 2 ;;
esac
GH
chmod +x "$tmp/bin/curl" "$tmp/bin/gh"

run_case() {
  local name="$1" bytes="$2" threshold="$3" issues="$4" comments="$5" expected="$6" expected_gh="$7"
  : > "$tmp/gh.log"
  local response
  response="$(jq -cn --argjson b "$bytes" '{status:"success",value:{bytes:$b,ceiling:100,percentage:($b)}}')"
  if [[ "$name" == error ]]; then response='{"status":"error","errorMessage":"offline"}'; fi
  if CURL_RESPONSE="$response" ISSUES="$issues" COMMENTS="$comments" GH_LOG="$tmp/gh.log" PATH="$tmp/bin:$PATH" \
      CONVEX_URL=https://example.test GH_REPO=owner/repo THRESHOLD="$threshold" DRY_RUN=false \
      bash "$tmp/run.sh" >"$tmp/out" 2>&1; then result=ok; else result=error; fi
  [[ "$result" == "$expected" ]] || { cat "$tmp/out"; echo "$name: expected $expected, got $result" >&2; exit 1; }
  if [[ "$expected_gh" == none ]]; then
    [[ ! -s "$tmp/gh.log" ]] || { cat "$tmp/gh.log"; echo "$name: unexpected GitHub call" >&2; exit 1; }
  elif [[ "$expected_gh" == suppressed ]]; then
    grep -Fq 'already has today' "$tmp/out" || { cat "$tmp/out"; echo "$name: expected daily suppression" >&2; exit 1; }
    ! grep -Fq 'issue comment' "$tmp/gh.log" || { cat "$tmp/gh.log"; echo "$name: unexpected comment" >&2; exit 1; }
  else
    grep -Fq -- "$expected_gh" "$tmp/out" || { cat "$tmp/out"; cat "$tmp/gh.log"; echo "$name: missing GitHub effect $expected_gh" >&2; exit 1; }
  fi
  printf 'ok %s\n' "$name"
}

no_issues='[]'
stranger='[[{"number":12,"title":"Saved hands storage capacity alert","body":"not ours","user":{"login":"stranger"}}]]'
own_issue='[[{"number":21,"title":"Saved hands storage capacity alert","body":"<!-- saved-hands-storage-alert -->","user":{"login":"github-actions[bot]"},"pull_request":null}]]'
more_issues="$(jq -cn --argjson own "$own_issue" '[range(1; 75) as $n | [{number:$n,title:("Other " + ($n|tostring)),body:"",user:{login:"stranger"},pull_request:null}]] + $own')"
today="$(date -u +%F)"
comments="$(jq -cn --arg d "$today" '[[{user:{login:"github-actions[bot]"},body:("<!-- saved-hands-storage-alert:" + $d + " -->")}]]')"
stranger_comment="$(jq -cn --arg d "$today" '[[{user:{login:"stranger"},body:("<!-- saved-hands-storage-alert:" + $d + " -->")}]]')"
run_case below 79 80 '[]' '[]' ok none
run_case boundary 80 80 '[]' '[]' ok created
run_case above_no_issue 81 80 '[]' '[]' ok created
run_case above_issue_no_comment 81 80 "$own_issue" '[]' ok commented
run_case comment_today 81 80 "$own_issue" "$comments" ok suppressed
run_case stranger_issue 81 80 "$stranger" '[]' ok created
run_case more_than_30 81 80 "$more_issues" '[]' ok commented
run_case stranger_comment 81 80 "$own_issue" "$stranger_comment" ok commented
run_case error 81 80 '[]' '[]' error none
