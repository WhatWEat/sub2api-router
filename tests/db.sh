#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .work
fixtures=$(mktemp -d "$PWD/.work/fixtures.XXXXXXXX")
python3 -B - "$fixtures" <<'PY'
from scripts.configure import configure,validate
import sys,json,pathlib
settings=json.load(open('config.example.json'))
out=pathlib.Path(sys.argv[1])
configure(settings,out)
seed=(out/'router.secret').read_bytes()
configure(settings,out)
assert seed==(out/'router.secret').read_bytes()
for k,v in [('model',"' OR 1=1 --"),('group_a',202),('origin','http://invalid.example')]:
    try: validate({**settings,k:v})
    except ValueError: continue
    raise AssertionError(k)
PY
# The isolated database has no published port, outgoing network or host database mount.
id=$(docker run --rm -d --network none --memory 320m --tmpfs /var/lib/postgresql -e POSTGRES_HOST_AUTH_METHOD=trust postgres:18-alpine)
trap 'docker stop -t 2 "$id" >/dev/null' EXIT
for i in {1..40}; do
  if docker exec "$id" pg_isready -U postgres -h 127.0.0.1 >/dev/null; then break; fi
  sleep 1
done
docker exec "$id" mkdir /fixtures
docker cp "$fixtures/install.sql" "$id:/fixtures/install.sql"
docker exec "$id" chmod 644 /fixtures/install.sql
docker exec -i "$id" psql -U postgres -qX -v ON_ERROR_STOP=1 <tests/router.sql
{ echo 'SET ROLE payback_reader; PREPARE report(float8,numeric,numeric) AS'; cat payback/report.sql; echo 'EXECUTE report(0.48,8,0.4);'; } |
  docker exec -i "$id" psql -AtqX -U postgres -v ON_ERROR_STOP=1 |
  python3 -c 'import sys,json; d=json.load(sys.stdin); assert len(d["routes"])==2 and len(d["changes"])==1 and abs(d["changes"][0]["loss"]-0.7524)<1e-6; print("SQL report OK")'
