#!/usr/bin/env bash
# Runs the script of .github/workflows/saved-hands-storage-alert.yml, taken
# from the workflow file itself, against stand-in `curl` and `gh` commands.
# Nothing here talks to Convex or GitHub. `pnpm verify` runs it (test:alert).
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
  local name="$1" bytes="$2" threshold="$3" issues="$4" comments="$5" expected="$6" expected_gh="$7" dry_run="${8:-false}" convex_url="${9-https://example.test}"
  : > "$tmp/gh.log"
  local response
  response="$(jq -cn --argjson b "$bytes" '{status:"success",value:{bytes:$b,ceiling:100,percentage:($b)}}')"
  if [[ "$name" == error ]]; then response='{"status":"error","errorMessage":"offline"}'; fi
  # Convex's own JSON, which writes whole numbers as floats.
  if [[ "$name" == floats* ]]; then response='{"status":"success","value":{"bytes":0.0,"ceiling":209715200.0,"percentage":0.0}}'; fi
  if CURL_RESPONSE="$response" ISSUES="$issues" COMMENTS="$comments" GH_LOG="$tmp/gh.log" PATH="$tmp/bin:$PATH" \
      CONVEX_URL="$convex_url" GH_REPO=owner/repo THRESHOLD="$threshold" DRY_RUN="$dry_run" \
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
  if [[ "$expected_gh" != none ]]; then
    # Only issues a maintainer labelled are looked at.
    grep -Fq 'issues?state=open&labels=needs-human&' "$tmp/gh.log" || { cat "$tmp/gh.log"; echo "$name: the lookup is not limited to needs-human" >&2; exit 1; }
  fi
  if [[ "$expected_gh" == created ]]; then
    grep -Fq -- '--label needs-human --label status:ready --label type:chore' "$tmp/gh.log" || { cat "$tmp/gh.log"; echo "$name: the new issue lacks its labels" >&2; exit 1; }
    ! grep -Fq 'issue comment' "$tmp/gh.log" || { cat "$tmp/gh.log"; echo "$name: commented as well as created" >&2; exit 1; }
  fi
  if [[ "$expected_gh" == commented ]]; then
    ! grep -Fq 'issue create' "$tmp/gh.log" || { cat "$tmp/gh.log"; echo "$name: created as well as commented" >&2; exit 1; }
  fi
  if [[ "$dry_run" == true ]]; then
    grep -Fq 'Dry run: would find or open issue' "$tmp/out" || { cat "$tmp/out"; echo "$name: the dry run printed nothing" >&2; exit 1; }
  fi
  printf 'ok %s\n' "$name"
}

title='Saved hands storage capacity alert'
mark='<!-- saved-hands-storage-alert -->'
issue() { # number, title, body, author, and "pr" for a pull request
  jq -cn --argjson n "$1" --arg t "$2" --arg b "$3" --arg u "$4" --arg pr "${5:-}" \
    '[[{number:$n,title:$t,body:$b,user:{login:$u},pull_request:(if $pr == "pr" then {url:"x"} else null end)}]]'
}
own_issue="$(issue 21 "$title" "$mark" 'github-actions[bot]')"
# A stranger's copy of the alert's issue: same title, same marker.
stranger="$(issue 12 "$title" "$mark" stranger)"
bot_no_marker="$(issue 13 "$title" 'not the alert' 'github-actions[bot]')"
bot_other_title="$(issue 14 'Another issue' "$mark" 'github-actions[bot]')"
bot_pull_request="$(issue 15 "$title" "$mark" 'github-actions[bot]' pr)"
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
run_case bot_issue_without_marker 81 80 "$bot_no_marker" '[]' ok created
run_case bot_issue_other_title 81 80 "$bot_other_title" '[]' ok created
run_case bot_pull_request 81 80 "$bot_pull_request" '[]' ok created
run_case more_than_30 81 80 "$more_issues" '[]' ok commented
run_case stranger_comment 81 80 "$own_issue" "$stranger_comment" ok commented
run_case dry_run 81 80 "$own_issue" '[]' ok none true
run_case error 81 80 '[]' '[]' error none
# A threshold that is not a percentage, or no Convex URL, stops the run
# before anything is read: 150 would never alert, and -5 always would.
run_case threshold_over_100 81 150 '[]' '[]' error none
run_case threshold_negative 81 -5 '[]' '[]' error none
run_case threshold_not_a_number 81 high '[]' '[]' error none
run_case no_convex_url 81 80 '[]' '[]' error none false ''
# Byte counts are printed whole, in the log line and in the issue's text.
run_case floats_below 0 80 '[]' '[]' ok none
grep -Fq '(0/209715200 bytes)' "$tmp/out" || { cat "$tmp/out"; echo "floats_below: byte counts not printed whole" >&2; exit 1; }
run_case floats_dry_run 0 0 '[]' '[]' ok none true
grep -Fq '**0 of 209715200 bytes**' "$tmp/out" || { cat "$tmp/out"; echo "floats_dry_run: byte counts not printed whole" >&2; exit 1; }
