CREATE OR REPLACE FUNCTION payback.fetch_peak_status()
RETURNS TABLE(source_id bigint,enabled boolean,in_pro boolean,return_usd numeric,hold_seconds integer,ready_since timestamptz,eligible integer,available_usd numeric,usable integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $fn$
SELECT p.source_id,p.enabled,p.in_pro,p.return_usd,p.hold_seconds,p.ready_since,c.eligible,c.available_usd,c.usable
FROM local_peak.policy p CROSS JOIN LATERAL local_peak.capacity(p.source_id,p.five_usd,p.week_usd,now()) c;
$fn$;
REVOKE ALL ON FUNCTION payback.fetch_peak_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION payback.fetch_peak_status() TO payback_reader;
CREATE OR REPLACE VIEW payback.peak_status AS SELECT * FROM payback.fetch_peak_status();
GRANT SELECT ON payback.peak_status TO payback_reader;
