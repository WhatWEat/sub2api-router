#!/bin/bash
# Isolated integration fixture. No host ports or production credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .work
fixtures=$(mktemp -d "$PWD/.work/http.XXXXXXXX")
python3 -B - "$fixtures" <<'PY'
import json,sys
from pathlib import Path
from scripts.configure import configure
configure(json.load(open("config.example.json")),Path(sys.argv[1]))
PY
docker build -q -t sub2api-router-payback-check:local payback
name="router-test-$$"
net=$(docker network create --internal "$name")
db="" auth="" app=""
cleanup(){
  for id in "$app" "$auth" "$db"; do
    if [ -n "$id" ]; then docker stop --time 2 "$id" >/dev/null; fi
  done
  docker network rm "$net" >/dev/null
}
trap cleanup EXIT
db=$(docker run --rm -d --network "$name" --network-alias postgres --memory=300m --tmpfs /var/lib/postgresql -e POSTGRES_PASSWORD="$(openssl rand -hex 24)" postgres:18-alpine)
for i in {1..40}; do
 if docker exec "$db" pg_isready -U postgres -h 127.0.0.1 >/dev/null; then break; fi
 sleep 1
done
docker exec "$db" mkdir /fixtures
docker cp "$fixtures/install.sql" "$db:/fixtures/install.sql"
docker exec "$db" chmod 644 /fixtures/install.sql
docker exec -i "$db" psql -Xq -U postgres -v ON_ERROR_STOP=1 < tests/router.sql >/dev/null
auth=$(docker run -d --rm --network "$name" --network-alias sub2api node:22-alpine node -e '
require("node:http").createServer((r,w)=>{
 const id = r.headers.authorization==="Bearer fixture" ? 101 : 102
 w.end(JSON.stringify({data:{id,role:"admin",status:"active"}}))
}).listen(8080)')
app=$(docker run -d --rm --network "$name" --env-file "$fixtures/payback.env" -e PGHOST=postgres -e PGUSER=payback_reader -e PGDATABASE=postgres sub2api-router-payback-check:local)
docker exec -i "$app" node --input-type=module <<'JS'
import assert from 'node:assert/strict'
const base='http://127.0.0.1:8080/payback/'
const headers={authorization:'Bearer fixture','content-type':'application/json',origin:'https://api.example.com'}
const read=async()=>await (await fetch(base+'data',{headers})).json()
assert.equal((await fetch(base+'data')).status,401)
assert.equal((await fetch(base+'data',{headers:{authorization:'Bearer other'}})).status,403)
const d=await read()
assert.equal(d.routes.length,2)
assert.equal(d.changes.length,1)
assert.equal(d.forecast.find(f=>f.gid===201).key_remaining,75)
assert.equal(d.forecast.find(f=>f.gid===201).bill,1.02)
assert.equal(d.forecast.find(f=>f.gid===201).switches,1)
assert.equal(d.forecast.find(f=>f.gid===202).requests,0)
assert.equal(d.series.filter(b=>b.period==='24h').reduce((sum,b)=>sum+b.amount,0),1.02)
assert.equal(d.costs['11'],123)
assert.equal(d.config.rate,10)
const update=(origin=headers.origin)=>fetch(base+'costs',{method:'POST',headers:{...headers,origin},body:JSON.stringify({version:d.version,mode:'total',fen:1000,ids:[10,11,12]})})
assert.equal((await update('https://other.example.com')).status,403)
assert.equal((await update()).status,200)
assert.equal((await update()).status,409)
assert.deepEqual((await read()).costs,{10:334,11:333,12:333})
console.log('HTTP integration OK')
JS
