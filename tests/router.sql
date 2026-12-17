CREATE TABLE public.accounts(id bigint primary key, status text DEFAULT 'active',schedulable boolean DEFAULT true, platform text DEFAULT 'openai',type text DEFAULT 'oauth', credentials jsonb DEFAULT '{"plan_type":"plus"}',extra jsonb DEFAULT '{}',rate_limit_reset_at timestamptz,overload_until timestamptz,temp_unschedulable_until timestamptz,deleted_at timestamptz,expires_at timestamptz,auto_pause_on_expired bool DEFAULT true);
CREATE TABLE public.groups(id bigint,platform text DEFAULT 'openai',status text DEFAULT 'active',deleted_at timestamptz,is_exclusive bool DEFAULT true,name text DEFAULT 'Pro');
CREATE TABLE public.account_groups(account_id bigint,group_id bigint);
CREATE TABLE public.users(id bigint,role text,status text,deleted_at timestamptz);
INSERT INTO public.users VALUES (101,'admin','active',NULL);
ALTER TABLE public.accounts ADD COLUMN created_at timestamptz DEFAULT now(),ADD COLUMN name varchar DEFAULT 'demo';
CREATE TABLE public.api_keys(id bigint,group_id bigint,user_id bigint,status text,quota numeric,quota_used numeric,deleted_at timestamptz);
INSERT INTO public.api_keys VALUES(777,201,101,'active',100,25,NULL);
CREATE TABLE public.usage_logs(id bigint, created_at timestamptz,account_id bigint,api_key_id bigint,group_id bigint, user_id bigint DEFAULT 101, session_id text DEFAULT 'same',model text DEFAULT 'gpt-6.3-astra',inbound_endpoint text DEFAULT '/v1/responses', input_tokens int,cache_read_tokens int,output_tokens int DEFAULT 500,actual_cost numeric,duration_ms int DEFAULT 100,input_cost numeric,cache_read_cost numeric,rate_multiplier numeric DEFAULT 1);
INSERT INTO public.groups(id,name) VALUES(201,'Plus-A'),(202,'Plus-C'),(203,'Pro');
INSERT INTO public.accounts(id) VALUES(1),(10),(11),(12),(13),(14);
UPDATE public.accounts SET credentials='{"plan_type":"pro"}' WHERE id=1;
INSERT INTO public.account_groups VALUES(1,203),(10,201),(11,201),(12,202),(13,202),(14,201);
INSERT INTO public.usage_logs(id,created_at,account_id,api_key_id,group_id,input_tokens,cache_read_tokens,actual_cost) VALUES
 (1,now()-interval '30 s',10,777,201,1000,99000,0.1),
 (2,now()-interval '20 s',11,777,201,100000,0,0.82),
 (3,now()-interval '10 s',11,777,201,1000,99000,0.1);
UPDATE public.accounts SET extra=jsonb_build_object('codex_5h_used_percent',0,'codex_5h_reset_at',now()+interval '3 hours','codex_7d_used_percent',10,'codex_7d_reset_at',now()+interval '2 days');
UPDATE public.accounts SET extra=extra||'{"codex_7d_used_percent":100}' WHERE id=14;
\i /fixtures/install.sql
\i /fixtures/install.sql
DO $$
BEGIN
 ASSERT NOT local_peak.route(201) AND NOT local_peak.route(202);
 UPDATE public.accounts SET temp_unschedulable_until=now()+interval '1 minute' WHERE id IN(10,11);
 ASSERT NOT local_peak.route(201),'network or concurrency must not trigger';
 UPDATE public.accounts SET temp_unschedulable_until=NULL,extra=extra||'{"codex_5h_used_percent":100}' WHERE id=10;
 ASSERT NOT local_peak.route(201),'still one free';
 UPDATE public.accounts SET temp_unschedulable_until=NULL,extra=extra||'{"codex_5h_used_percent":100}' WHERE id=11;
 ASSERT local_peak.route(201) AND NOT local_peak.route(202),'isolated fallback A';
 UPDATE public.accounts SET extra=extra||'{"codex_5h_used_percent":100}' WHERE id IN(12,13);
 ASSERT local_peak.route(202) AND local_peak.route(201),'both enter';
 UPDATE public.accounts SET extra=extra||jsonb_build_object('codex_5h_reset_at',now()-interval '5 seconds') WHERE id=10;
 ASSERT local_peak.route(201) AND (SELECT ready_since IS NULL FROM local_peak.policy WHERE source_id=201),'one reset insufficient';
 UPDATE public.accounts SET extra=extra||'{"codex_5h_used_percent":4}' WHERE id=11;
 ASSERT local_peak.route(201) AND (SELECT ready_since IS NULL FROM local_peak.policy WHERE source_id=201),'below $35';
 UPDATE public.accounts SET extra=extra||'{"codex_5h_used_percent":0,"codex_7d_used_percent":99}' WHERE id=11;
 ASSERT local_peak.route(201),'week ceiling applied';
 ASSERT (SELECT ready_since IS NULL FROM local_peak.policy WHERE source_id=201),'under $35 after weekly cap';
 UPDATE public.accounts SET extra=extra||'{"codex_7d_used_percent":50}' WHERE id=11;
 ASSERT local_peak.route(201),'hold';
 ASSERT (SELECT ready_since IS NOT NULL FROM local_peak.policy WHERE source_id=201),'timer started';
 UPDATE local_peak.policy SET ready_since=now()-interval '299 seconds' WHERE source_id=201;
 ASSERT local_peak.route(201),'before hold';
 UPDATE public.accounts SET extra=extra||'{"codex_5h_used_percent":52}' WHERE id=11;
 ASSERT local_peak.route(201);
 ASSERT (SELECT ready_since IS NULL FROM local_peak.policy WHERE source_id=201),'recovery cancelled';
 UPDATE public.accounts SET extra=extra||'{"codex_5h_used_percent":0}' WHERE id=11;
 ASSERT local_peak.route(201);
 UPDATE local_peak.policy SET ready_since=now()-interval '301 seconds' WHERE source_id=201;
 ASSERT NOT local_peak.route(201) AND local_peak.route(202),'A returned, C still in Pro';
 UPDATE public.accounts SET extra=extra||'{"codex_5h_used_percent":0}' WHERE id=13;
 UPDATE public.accounts SET schedulable=false WHERE id=1;
 ASSERT NOT local_peak.route(202),'emergency if Pro unavailable';
 ASSERT NOT local_peak.route(203);
END $$;
TABLE local_peak.events;

DO $test$
BEGIN
 ASSERT NOT has_table_privilege('payback_reader','public.accounts','SELECT');
 ASSERT NOT has_table_privilege('payback_reader','public.usage_logs','UPDATE');
 ASSERT NOT has_table_privilege('payback_reader','local_peak.policy','UPDATE');
END $test$;
SET ROLE payback_reader;
SELECT count(*) FROM payback.peak_status;
INSERT INTO payback.cost_history(uid,fen) VALUES(11,123);
SELECT count(*) FROM payback.identities;
