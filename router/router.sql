CREATE SCHEMA IF NOT EXISTS local_peak;
REVOKE ALL ON SCHEMA local_peak FROM PUBLIC;
CREATE TABLE IF NOT EXISTS local_peak.policy(
 source_id bigint PRIMARY KEY CHECK(source_id IN (__GROUP_A__,__GROUP_C__)),
 enabled boolean NOT NULL DEFAULT true,
 return_usd numeric NOT NULL DEFAULT __RETURN_USD__ CHECK(return_usd>0),
 five_usd numeric NOT NULL DEFAULT __FIVE_HOUR_USD__ CHECK(five_usd>0),
 week_usd numeric NOT NULL DEFAULT __WEEK_USD__ CHECK(week_usd>0),
 hold_seconds int NOT NULL DEFAULT __HOLD_SECONDS__ CHECK(hold_seconds BETWEEN 0 AND 86400),
 in_pro boolean NOT NULL DEFAULT false, ready_since timestamptz,
 changed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO local_peak.policy(source_id,enabled,return_usd,five_usd,week_usd,hold_seconds)
SELECT id,__ENABLE_PEAK__,__RETURN_USD__,__FIVE_HOUR_USD__,__WEEK_USD__,__HOLD_SECONDS__
FROM (VALUES (__GROUP_A__),(__GROUP_C__)) AS sources(id)
ON CONFLICT(source_id) DO UPDATE SET enabled=excluded.enabled,return_usd=excluded.return_usd,
five_usd=excluded.five_usd,week_usd=excluded.week_usd,hold_seconds=excluded.hold_seconds;
CREATE TABLE IF NOT EXISTS local_peak.events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, happened_at timestamptz NOT NULL DEFAULT now(),
 source_id bigint NOT NULL, in_pro boolean NOT NULL, reason text NOT NULL,
 eligible int NOT NULL, exhausted int NOT NULL, available_usd numeric NOT NULL
);

-- Never treat a transport error, a queue, an unsupported model or a missing
-- snapshot as evidence that all of the Plus quota is gone.
CREATE OR REPLACE FUNCTION local_peak.capacity(g bigint, five_usd numeric, week_usd numeric, observed timestamptz)
RETURNS TABLE(eligible int,exhausted int,available_usd numeric,usable int)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $cap$
 WITH snapshots AS (
   SELECT a.id, a.rate_limit_reset_at blocked, a.overload_until, a.temp_unschedulable_until,
     CASE WHEN pg_input_is_valid(a.extra->>'codex_5h_reset_at','timestamptz')
          THEN (a.extra->>'codex_5h_reset_at')::timestamptz END hr,
     CASE WHEN pg_input_is_valid(a.extra->>'codex_7d_reset_at','timestamptz')
          THEN (a.extra->>'codex_7d_reset_at')::timestamptz END wr,
     CASE WHEN (a.extra->>'codex_5h_used_percent') ~ '^[0-9]+([.][0-9]+)?$'
          THEN (a.extra->>'codex_5h_used_percent')::numeric END h,
     CASE WHEN (a.extra->>'codex_7d_used_percent') ~ '^[0-9]+([.][0-9]+)?$'
          THEN (a.extra->>'codex_7d_used_percent')::numeric END w
   FROM public.account_groups ag JOIN public.accounts a ON a.id=ag.account_id
   WHERE ag.group_id=g AND a.deleted_at IS NULL AND a.platform='openai'
     AND a.status='active' AND a.schedulable AND a.type='oauth'
     AND a.credentials->>'plan_type'='plus'
     AND (NOT a.auto_pause_on_expired OR a.expires_at IS NULL OR a.expires_at>observed)
 ), flags AS (
 SELECT *,
   (coalesce(h>=100 AND hr>observed,false) OR coalesce(w>=100 AND wr>observed,false)
    OR coalesce(blocked>observed AND
       (abs(extract(epoch FROM blocked-hr))<=10 OR abs(extract(epoch FROM blocked-wr))<=10),false)) dry,
   coalesce(greatest(blocked,overload_until,temp_unschedulable_until)<=observed,true) free,
   CASE WHEN hr<=observed THEN 100 ELSE 100-coalesce(h,100) END remaining,
   CASE WHEN wr<=observed THEN 100 ELSE 100-coalesce(w,100) END weekly
 FROM snapshots
 )
 SELECT count(*)::int,count(*) FILTER(WHERE dry)::int,
   coalesce(sum(greatest(0,least(five_usd*remaining/100,week_usd*weekly/100))) FILTER(WHERE NOT dry AND free),0),
   count(*) FILTER(WHERE NOT dry AND free)::int
 FROM flags
$cap$;

CREATE OR REPLACE FUNCTION local_peak.route(g bigint) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog AS $route$
DECLARE
 cfg local_peak.policy%ROWTYPE;
 cap record;
 active boolean;
 since_time timestamptz;
 observed timestamptz;
 why text;
 pro_available boolean;
BEGIN
 IF g IS NULL OR g NOT IN(__GROUP_A__,__GROUP_C__) THEN RETURN false; END IF;
 SELECT * INTO cfg FROM local_peak.policy WHERE source_id=g FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 observed:=clock_timestamp();
 SELECT * INTO cap FROM local_peak.capacity(g,cfg.five_usd,cfg.week_usd,observed);
 active:=cfg.in_pro; since_time:=cfg.ready_since;
 IF NOT cfg.enabled OR cap.eligible=0 OR NOT EXISTS(
  SELECT 1 FROM public.groups WHERE id=__GROUP_PRO__ AND platform='openai' AND status='active'
    AND deleted_at IS NULL AND is_exclusive AND name='Pro'
 ) THEN
  active:=false; since_time:=NULL; why:='disabled_or_empty';
 ELSIF NOT active THEN
  active:=cap.exhausted=cap.eligible;
  since_time:=NULL; why:='plus_quota_exhausted';
 ELSE
  IF cap.available_usd>=cfg.return_usd THEN
    since_time:=coalesce(since_time,observed);
    IF observed-since_time>=make_interval(secs=>cfg.hold_seconds) THEN
      active:=false; since_time:=NULL; why:='plus_stable';
    END IF;
  ELSE
    since_time:=NULL;
  END IF;
 END IF;
 IF active AND cap.usable>0 THEN
  SELECT EXISTS(
   SELECT 1 FROM public.accounts a JOIN public.account_groups ag ON ag.account_id=a.id
   WHERE ag.group_id=__GROUP_PRO__ AND a.deleted_at IS NULL AND a.status='active' AND a.schedulable
   AND coalesce(greatest(a.rate_limit_reset_at,a.temp_unschedulable_until,a.overload_until)<=observed,true)
   AND (NOT a.auto_pause_on_expired OR a.expires_at IS NULL OR a.expires_at>observed)
   AND NOT (a.type='apikey' AND coalesce((a.extra->>'quota_daily_limit')::numeric,0)>0
     AND coalesce((a.extra->>'quota_daily_used')::numeric,0)>=(a.extra->>'quota_daily_limit')::numeric
     AND coalesce((a.extra->>'quota_daily_start')::timestamptz+interval '24 hours'>observed,false))
  ) INTO pro_available;
  IF NOT pro_available THEN
    active:=false; since_time:=NULL; why:='pro_unavailable';
  END IF;
 END IF;
 IF active<>cfg.in_pro OR since_time IS DISTINCT FROM cfg.ready_since THEN
  UPDATE local_peak.policy SET in_pro=active,ready_since=since_time,
    changed_at=CASE WHEN in_pro<>active THEN observed ELSE changed_at END WHERE source_id=g;
 END IF;
 IF active<>cfg.in_pro THEN
   INSERT INTO local_peak.events(source_id,in_pro,reason,eligible,exhausted,available_usd)
   VALUES(g,active,why,cap.eligible,cap.exhausted,cap.available_usd);
 END IF;
 RETURN active;
END
$route$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA local_peak FROM PUBLIC;
