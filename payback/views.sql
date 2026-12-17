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
