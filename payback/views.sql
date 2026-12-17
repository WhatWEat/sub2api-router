CREATE SCHEMA IF NOT EXISTS payback;
REVOKE ALL ON SCHEMA payback FROM PUBLIC;
CREATE OR REPLACE FUNCTION payback.fetch_identities()
RETURNS TABLE (id bigint, uid bigint, plan text, deleted boolean, enabled boolean, blocked_until timestamptz, h5 text, d7 text, hreset text, dreset text, checked text, groups bigint[], label varchar, added timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $fetch$

SELECT a.id, CASE WHEN a.credentials->>'plan_type'='plus' THEN
 min(a.id) OVER(PARTITION BY coalesce(nullif(a.credentials->>'chatgpt_account_id',''),'local_'||a.id),a.credentials->>'plan_type')
 ELSE a.id END AS uid,
 coalesce(a.credentials->>'plan_type','other') AS plan,
 a.deleted_at IS NOT NULL AS deleted, a.schedulable AND a.status='active' AS enabled,
 greatest(a.rate_limit_reset_at,a.temp_unschedulable_until,a.overload_until) AS blocked_until,
 a.extra->>'codex_5h_used_percent' AS h5, a.extra->>'codex_7d_used_percent' AS d7,
 a.extra->>'codex_5h_reset_at' AS hreset, a.extra->>'codex_7d_reset_at' AS dreset,
 a.extra->>'codex_usage_updated_at' AS checked,
 ARRAY(SELECT group_id FROM public.account_groups g WHERE g.account_id=a.id AND group_id IN (__GROUP_A__,__GROUP_C__) ORDER BY group_id) AS groups, a.name AS label, a.created_at AS added
FROM public.accounts a WHERE a.platform='openai';
$fetch$;
REVOKE ALL ON FUNCTION payback.fetch_identities() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION payback.fetch_identities() TO payback_reader;
CREATE OR REPLACE VIEW payback.identities WITH (security_barrier=true) AS
 SELECT * FROM payback.fetch_identities();
CREATE OR REPLACE FUNCTION payback.fetch_requests()
RETURNS TABLE (id bigint, t timestamptz, account_id bigint, kid bigint, gid bigint, sid text, i integer, c integer, o integer, gross numeric, duration_ms integer, input_cost numeric, cache_read_cost numeric, rate_multiplier numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $fetch$

SELECT id,created_at AS t,account_id,api_key_id AS kid,group_id AS gid,md5(session_id) AS sid,
 input_tokens AS i,cache_read_tokens AS c,output_tokens AS o,actual_cost AS gross,duration_ms,
 input_cost,cache_read_cost,rate_multiplier
FROM public.usage_logs
WHERE user_id=__OWNER__ AND group_id IN (__GROUP_A__,__GROUP_C__)
 AND model='__MODEL__' AND inbound_endpoint='/v1/responses' AND coalesce(session_id,'')<>'';
$fetch$;
REVOKE ALL ON FUNCTION payback.fetch_requests() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION payback.fetch_requests() TO payback_reader;
CREATE OR REPLACE VIEW payback.requests WITH (security_barrier=true) AS
 SELECT * FROM payback.fetch_requests();
GRANT USAGE ON SCHEMA payback TO payback_reader;
GRANT SELECT ON payback.requests,payback.identities TO payback_reader;
-- Standalone ledger. Only append access; NULL clears an assignment.
CREATE TABLE IF NOT EXISTS payback.cost_history(
 revision bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 uid bigint NOT NULL,
 fen bigint CHECK (fen BETWEEN 0 AND 1000000000),
 changed_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT(uid,fen) ON payback.cost_history TO payback_reader;
-- Only expose grouped amounts. The first and last buckets are clipped to
-- the rolling range before summation.
CREATE OR REPLACE FUNCTION payback.group_series()
RETURNS TABLE(gid bigint,period text,slot bigint,amount numeric,plus_amount numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $fetch$
 WITH costs AS (
  SELECT l.group_id, l.created_at, l.actual_cost,
         CASE WHEN a.credentials->>'plan_type'='plus' THEN l.actual_cost ELSE 0 END AS plus
  FROM public.usage_logs l LEFT JOIN public.accounts a ON a.id=l.account_id
  WHERE l.user_id=__OWNER__ AND l.group_id IN (__GROUP_A__,__GROUP_C__) AND l.created_at<=now()
 ), periods(period,since,step) AS (
  VALUES ('5h',now()-interval '5 hours',interval '30 minutes'),
         ('today',date_trunc('day',now(),'Asia/Shanghai'),interval '1 hour'),
         ('24h',now()-interval '24 hours',interval '1 hour'),
         ('7d',now()-interval '168 hours',interval '1 day'),
         ('all','-infinity'::timestamptz,interval '1 day')
 )
 SELECT c.group_id,p.period,extract(epoch from date_bin(p.step,c.created_at,timestamptz '2000-01-01 00:00:00+08'))::bigint,
        sum(c.actual_cost),sum(c.plus)
 FROM costs c JOIN periods p ON c.created_at>=p.since
 GROUP BY 1,2,3
$fetch$;
REVOKE ALL ON FUNCTION payback.group_series() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION payback.group_series() TO payback_reader;

-- Demand by original group, including Pro fallback. Never return the API key value.
CREATE OR REPLACE FUNCTION payback.forecast_demand()
RETURNS TABLE(gid bigint, h30 numeric, h1 numeric, h3 numeric, h5 numeric, requests bigint,
              five_usd numeric,week_usd numeric,key_remaining numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $fetch$
 WITH rate AS (
  SELECT group_id,coalesce(sum(actual_cost) FILTER(WHERE created_at>=now()-interval '30 minutes'),0)*2 h30,coalesce(sum(actual_cost) FILTER(WHERE created_at>=now()-interval '1 hour'),0) h1,
    coalesce(sum(actual_cost) FILTER(WHERE created_at>=now()-interval '3 hours'),0)/3 h3,
    sum(actual_cost)/5 h5, count(*) FILTER(WHERE inbound_endpoint='/v1/responses') n
  FROM public.usage_logs
  WHERE group_id IN (__GROUP_A__,__GROUP_C__) AND user_id=__OWNER__ AND created_at BETWEEN now()-interval '5 hours' AND now()
  GROUP BY group_id
 ), limits AS (
  SELECT group_id,CASE WHEN count(*)=1 AND min(quota)>0 THEN greatest(0,min(quota-quota_used)) END AS remaining
  FROM public.api_keys WHERE group_id IN (__GROUP_A__,__GROUP_C__) AND user_id=__OWNER__ AND deleted_at IS NULL AND status='active'
  GROUP BY group_id
 )
 SELECT p.source_id,coalesce(r.h30,0),coalesce(r.h1,0),coalesce(r.h3,0),coalesce(r.h5,0),coalesce(r.n,0),
        p.five_usd,p.week_usd,l.remaining
 FROM local_peak.policy p LEFT JOIN rate r ON r.group_id=p.source_id
 LEFT JOIN limits l ON l.group_id=p.source_id WHERE p.source_id IN (__GROUP_A__,__GROUP_C__)
$fetch$;
REVOKE ALL ON FUNCTION payback.forecast_demand() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION payback.forecast_demand() TO payback_reader;
