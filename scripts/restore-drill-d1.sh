#!/usr/bin/env bash
# D1 restore drill (assessment S-6): export a database, import it into a scratch database, compare every table's rows.
#   Local:   scripts/restore-drill-d1.sh --local <persist-dir>    (local D1 is a SQLite file; uses sqlite3)
#   Remote:  scripts/restore-drill-d1.sh --remote <pilot|production>
# Remote mode exports the live database (read-only) and imports into kulfa-restore-test (create it once with
# `npx wrangler d1 create kulfa-restore-test`); it never writes to the live database.
set -euo pipefail
MODE="${1:---local}"; TARGET="${2:-}"; W="${WRANGLER:-npx wrangler}"; OUT="$(mktemp -d)"; STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
trap 'rm -rf "$OUT"' EXIT
start=$(date +%s)
if [ "$MODE" = "--local" ]; then
  SRC_DB="$(ls -S $(find "$TARGET/v3/d1" -name '*.sqlite' -size +0) 2>/dev/null | head -1)"
  [ -n "$SRC_DB" ] || { echo "No local D1 database under $TARGET" >&2; exit 2; }
  sqlite3 "$SRC_DB" .dump > "$OUT/kulfa.sql"
  sqlite3 "$OUT/restored.sqlite" < "$OUT/kulfa.sql"
  q_src() { sqlite3 "$SRC_DB" "$1"; }; q_dst() { sqlite3 "$OUT/restored.sqlite" "$1"; }
else
  DB="kulfa-${TARGET/production/prod}"
  $W d1 export "$DB" --remote --env "$TARGET" --output "$OUT/kulfa.sql" >/dev/null
  $W d1 execute kulfa-restore-test --remote --file "$OUT/kulfa.sql" >/dev/null
  j() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const r=JSON.parse(s)[0].results;console.log(r.map(x=>Object.values(x)[0]).join('\n'))})"; }
  q_src() { $W d1 execute "$DB" --remote --env "$TARGET" --json --command "$1" | j; }; q_dst() { $W d1 execute kulfa-restore-test --remote --json --command "$1" | j; }
fi
restored=$(( $(date +%s) - start ))
fail() { echo "$1" >&2; exit 1; }
tables=$(q_src "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY name")
[ -n "$tables" ] || fail "No tables found in the source: wrong database?"
bad=0; total=0; n=0
for t in $tables; do
  a=$(q_src "SELECT COUNT(*) FROM \"$t\""); b=$(q_dst "SELECT COUNT(*) FROM \"$t\"")
  total=$((total + a)); n=$((n + 1)); [ "$a" = "$b" ] || { echo "MISMATCH $t: $a vs $b"; bad=1; }
done
# Financial control totals, as finance would check them after a restore.
for c in "SELECT COALESCE(SUM(qty_base),0) FROM stock_movements" "SELECT COALESCE(SUM(total_halalas),0) FROM invoices WHERE status='approved'" "SELECT COALESCE(SUM(net_halalas),0) FROM sales_lines"; do
  [ "$(q_src "$c")" = "$(q_dst "$c")" ] || { echo "CONTROL TOTAL DIFFERS: $c"; bad=1; }
done
echo "D1 restore drill $STAMP: export + import ${restored}s; $n tables, $total rows; $([ $bad = 0 ] && echo 'counts and control totals match' || echo 'DIFFERENCES FOUND')"
exit $bad
