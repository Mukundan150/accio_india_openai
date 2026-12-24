#!/usr/bin/env bash
# Verifies /mcp with the official MCP Inspector, an independent client. Creates one evaluation user
# on the target server and places two simulated orders for it.
#   BASE_URL=http://localhost:3000 bash scripts/inspector-check.sh
set -u
BASE="${BASE_URL:-http://localhost:3000}"
INSPECTOR="@modelcontextprotocol/inspector@2.20.0"
export npm_config_loglevel=silent # npm otherwise echoes the command, token included
json() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const o=JSON.parse(s);console.log(eval(process.argv[1]))})' "$1"; }

TOKEN=$(curl -sf -X POST "$BASE/api/eval/token" -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}' | json 'o.token') || exit 1
run() { npx -y "$INSPECTOR" --cli "$BASE/mcp" --transport http --header "Authorization: Bearer $TOKEN" --format json "$@"; }
ERR=$(mktemp); trap 'rm -f "$ERR"' EXIT
# Prints the exit code and the start of the result; keeps the full result in $OUT.
step() {
  local label="$1"; shift
  OUT=$(run "$@" 2>"$ERR"); local code=$?
  [ -n "$OUT" ] || OUT=$(cat "$ERR")
  printf '%-38s exit=%s %s\n' "$label" "$code" "$(printf '%s' "$OUT" | sed -E 's/conf_[A-Za-z0-9_-]+/conf_[hidden]/g' | tr -d '\n' | cut -c1-230)"
}
call() { local label="$1" tool="$2" args="${3:-}"; [ -n "$args" ] || args='{}'; step "$label" --method tools/call --tool-name "$tool" --tool-args-json "$args"; }
pick() { printf '%s' "$OUT" | json "(o.result ?? o).structuredContent.$1"; }

step "initialize" --method initialize
step "tools/list (schema portability)" --method tools/list --strict
printf '%s' "$OUT" | json '(o.result ?? o).tools.map(t => `  ${t.name}: in[${Object.keys(t.inputSchema.properties ?? {}).join(",")}] out[${Object.keys(t.outputSchema?.properties ?? {}).join(",")}]`).join("\n")'
call "search_restaurants" search_restaurants '{"query":"dosa","max_price":300,"limit":2}'
RESTAURANT=$(pick 'restaurants[0].restaurant_id'); DISH=$(pick 'restaurants[0].matching_dishes[0].dish_id')
call "get_menu $RESTAURANT" get_menu "{\"restaurant_id\":\"$RESTAURANT\",\"max_price\":300}"
call "add_to_cart $DISH" add_to_cart "{\"dish_id\":\"$DISH\"}"
call "view_cart" view_cart
call "preview_order" preview_order
CONFIRMATION=$(pick 'confirmation_id')
call "place_order, no confirmation" place_order
call "place_order, invalid confirmation" place_order '{"confirmation_id":"conf_not_real"}'
call "place_order, previewed" place_order "{\"confirmation_id\":\"$CONFIRMATION\"}"
ORDER=$(pick 'order_id')
call "place_order, same confirmation" place_order "{\"confirmation_id\":\"$CONFIRMATION\"}"
call "track_order" track_order "{\"order_id\":\"$ORDER\"}"
call "add_to_cart, second order" add_to_cart "{\"dish_id\":\"$DISH\"}"
call "preview_order, second order" preview_order
call "place_order, second order" place_order "{\"confirmation_id\":\"$(pick 'confirmation_id')\"}"
call "cancel_order, second order" cancel_order "{\"order_id\":\"$(pick 'order_id')\",\"reason\":\"inspector check\"}"
TOKEN=tge_not_a_real_token; call "bad token" view_cart
