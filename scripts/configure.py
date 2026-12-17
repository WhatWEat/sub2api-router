#!/usr/bin/env python3
"""Validate non-secret settings and produce local secrets, SQL and Compose env files."""
import base64
import hashlib
import hmac
import json
import math
import os
from pathlib import Path
import re
import secrets
import sys

ROOT = Path(__file__).resolve().parents[1]


def validate(cfg):
    expected = set(json.loads((ROOT / 'config.example.json').read_text()))
    if not isinstance(cfg, dict) or set(cfg) != expected:
        raise ValueError('config.json fields must match config.example.json')
    if not re.fullmatch(r'https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?', cfg['origin']):
        raise ValueError('origin must be an HTTPS origin without a path')
    if not re.fullmatch(r'[a-zA-Z0-9_.:/-]{1,128}', cfg['model']):
        raise ValueError('invalid model')
    if type(cfg['enable_peak']) is not bool:
        raise ValueError('enable_peak must be boolean')
    for key in ('owner','group_a','group_c','group_pro','hold_seconds','sticky_seconds'):
        if type(cfg[key]) is not int or not 0 < cfg[key] <= 2147483647:
            raise ValueError(key)
    if len({cfg[k] for k in ('group_a','group_c','group_pro')}) != 3:
        raise ValueError('groups must be different')
    for key in ('return_usd','five_hour_usd','week_usd','usd_per_cny','uncached_per_million','cached_per_million','idle_weight'):
        v=cfg[key]
        if type(v) not in (float,int) or not math.isfinite(v) or not 0<=v<=1e8:
            raise ValueError(key)
        if not v and key not in ('idle_weight','cached_per_million'):
            raise ValueError(key)
    if cfg['idle_weight']>1 or cfg['hold_seconds']>86400 or cfg['cached_per_million']>cfg['uncached_per_million']:
        raise ValueError('invalid weight, hold time or token prices')


def render(path,cfg):
    def value(match):
        v=cfg[match.group(1).lower()]
        return str(v).lower() if isinstance(v,bool) else str(v)
    return re.sub(r'__([A-Z_]+)__',value,(ROOT/path).read_text())


def scram(password):
    salt=secrets.token_bytes(16)
    key=hashlib.pbkdf2_hmac('sha256',password.encode(),salt,4096)
    b=lambda data:base64.b64encode(data).decode()
    stored=hashlib.sha256(hmac.digest(key,b'Client Key','sha256')).digest()
    server=hmac.digest(key,b'Server Key','sha256')
    return f'SCRAM-SHA-256$4096:{b(salt)}${b(stored)}:{b(server)}'


def configure(cfg,out):
    validate(cfg)
    os.umask(0o077)
    out.mkdir(exist_ok=True,mode=0o700)
    def secret(file):
        path=out/file
        if not path.exists():
            with path.open('x') as f:
                f.write(secrets.token_hex(32))
        s=path.read_text().strip()
        if not re.fullmatch('[a-f0-9]{64}',s):
            raise ValueError('invalid secret file '+file)
        return s
    password=secret('db.secret')
    seed=secret('router.secret')
    common=dict(ROUTER_OWNER=cfg['owner'],ROUTER_A=cfg['group_a'],ROUTER_C=cfg['group_c'])
    def envfile(name,values):
        (out/name).write_text(''.join(f'{k}={v}\n' for k,v in values.items()))
    envfile('router.env',dict(common,ROUTER_PRO=cfg['group_pro'],ROUTER_SESSION_SEED=seed,
        LOCAL_PEAK_ENABLED=int(cfg['enable_peak']),GATEWAY_OPENAI_WS_STICKY_SESSION_TTL_SECONDS=cfg['sticky_seconds']))
    envfile('payback.env',dict(common,PGPASSWORD=password,SITE_ORIGIN=cfg['origin'],
        **{k.upper():cfg[k] for k in ['usd_per_cny','model','idle_weight','uncached_per_million','cached_per_million']}))
    (out/'install.sql').write_text('\n'.join([
        'BEGIN;', "SET LOCAL lock_timeout='5s';",render('router/preflight.sql',cfg),
        f"ALTER ROLE payback_reader PASSWORD '{scram(password)}';",
        render('router/router.sql',cfg), render('payback/views.sql',cfg),
        render('router/status.sql',cfg), 'COMMIT;']))
    (out/'router.sql').write_text(render('router/router.sql',cfg))


if __name__=='__main__':
    if len(sys.argv)!=1 or not (ROOT/'config.json').is_file():
        sys.exit('Copy config.example.json to config.json, edit it, and run scripts/configure.py')
    configure(json.loads((ROOT/'config.json').read_text()),ROOT/'.runtime')
    print('Local configuration prepared in .runtime/')
