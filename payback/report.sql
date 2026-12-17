WITH identities AS MATERIALIZED (SELECT * FROM payback.identities),
history AS (
 SELECT r.*, a.uid,a.plan,i+c n,c::float8/nullif(i+c,0) AS hit
 FROM payback.requests r LEFT JOIN identities a ON r.account_id=a.id
), turns AS (
 SELECT *,lag(uid) OVER w AS src,lag(plan) OVER w AS origin,
 lag(n+o) OVER w AS prior_tokens,lag(hit) OVER w AS prev_hit,
 extract(epoch from (t-lag(t) OVER w))-duration_ms/1000.0 AS gap,
 lead(uid) OVER w AS next_uid,lead(hit) OVER w AS next_hit
 FROM history WINDOW w AS (PARTITION BY kid,sid ORDER BY t,id)
), plus AS (
 SELECT *,coalesce(src<>uid,false) AS switched,
 CASE WHEN next_uid=uid AND next_hit>0.5 THEN next_hit ELSE prev_hit END AS warm,
 coalesce(input_cost/nullif(i,0),$2::numeric/1000000)-coalesce(cache_read_cost/nullif(c,0),$3::numeric/1000000) AS diff
 FROM turns WHERE plan='plus'
), losses AS (
 SELECT *, CASE WHEN switched THEN
 least(gross, greatest(0, least(coalesce(warm,0)*n, prior_tokens)-c)*greatest(0,diff)*coalesce(rate_multiplier,1))
 ELSE 0 END AS full_loss FROM plus
), final AS MATERIALIZED (
 SELECT *, CASE WHEN gap>1800 THEN full_loss*$1::float8 ELSE full_loss END AS loss FROM losses
), buckets AS (
 SELECT uid,account_id,extract(epoch FROM date_trunc('hour',t))::bigint AS hr,
 count(*) AS requests,sum(gross) gross,sum(loss) loss,sum(full_loss) high,
 sum(n) AS tokens,sum(c) cached,count(*) FILTER(WHERE switched) switches,
 extract(epoch FROM max(t))::bigint AS last
 FROM final GROUP BY uid,account_id,hr
), forecast AS (
 SELECT d.*,f.bill,f.waste,f.hits,f.inputs,f.switches,f.recent
 FROM payback.forecast_demand() d LEFT JOIN (
   SELECT gid,sum(gross) bill,sum(loss) waste,sum(c) hits,sum(n) inputs,
          count(*) FILTER(WHERE switched) switches,(array_agg(uid ORDER BY t DESC,id DESC))[1] recent
   FROM final WHERE t BETWEEN now()-interval '5 hours' AND now()
   GROUP BY gid
 ) f ON f.gid=d.gid
), changes AS (
 SELECT uid,src,origin,gid,extract(epoch FROM t)::bigint AS ts,n,c,round(gap,1) gap,gross,loss,full_loss,
 next_uid=uid AND next_hit>0.5 AS confirmed FROM final WHERE switched ORDER BY t DESC,id DESC LIMIT 500
)
SELECT json_build_object(
 'forecast',coalesce((SELECT json_agg(f) FROM forecast f),'[]'::json),
 'series',coalesce((SELECT json_agg(s) FROM payback.group_series() s),'[]'::json),
 'routes',(SELECT json_agg(t ORDER BY t.source_id) FROM payback.peak_status t),
 'ts',floor(extract(epoch FROM now())),
 'accounts',(SELECT json_agg(a ORDER BY id) FROM identities a WHERE plan='plus'),
 'buckets',coalesce((SELECT json_agg(b) FROM buckets b),'[]'::json),
 'changes',coalesce((SELECT json_agg(e) FROM changes e),'[]'::json)
) AS report;
