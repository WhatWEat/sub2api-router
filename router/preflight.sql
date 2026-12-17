-- Only for a dedicated Sub2API database. Refuse to take over existing roles.
DO $check$
BEGIN
 IF NOT EXISTS(SELECT FROM public.users WHERE id=__OWNER__ AND role='admin' AND status='active' AND deleted_at IS NULL)
 THEN RAISE EXCEPTION 'Owner must be an active administrator'; END IF;
 IF (SELECT count(*) FROM public.groups WHERE id IN (__GROUP_A__,__GROUP_C__,__GROUP_PRO__)
    AND platform='openai' AND is_exclusive AND deleted_at IS NULL AND status='active')<>3
 OR NOT EXISTS(SELECT FROM public.groups WHERE id=__GROUP_PRO__ AND name='Pro')
 THEN RAISE EXCEPTION 'Check the three exclusive active OpenAI groups and the Pro name'; END IF;
 IF EXISTS(SELECT account_id FROM public.account_groups WHERE group_id IN (__GROUP_A__,__GROUP_C__,__GROUP_PRO__)
           GROUP BY account_id HAVING count(*)>1)
 THEN RAISE EXCEPTION 'The three groups must have disjoint accounts'; END IF;
 IF EXISTS(SELECT FROM public.account_groups g JOIN public.accounts a ON g.account_id=a.id
           WHERE g.group_id IN (__GROUP_A__,__GROUP_C__) AND a.deleted_at IS NULL
             AND (a.type<>'oauth' OR a.credentials->>'plan_type' IS DISTINCT FROM 'plus'))
 THEN RAISE EXCEPTION 'Only Plus OAuth accounts are supported in the source groups'; END IF;
 IF EXISTS(SELECT FROM public.account_groups g JOIN public.accounts a ON g.account_id=a.id
           WHERE g.group_id=__GROUP_PRO__ AND a.deleted_at IS NULL AND a.credentials->>'plan_type'='plus')
 THEN RAISE EXCEPTION 'Do not assign Plus accounts to the reserve group'; END IF;
 IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='payback_reader') THEN
  IF to_regnamespace('payback') IS NOT NULL OR to_regnamespace('local_peak') IS NOT NULL THEN
   RAISE EXCEPTION 'Check existing schemas first';
  END IF;
  CREATE ROLE payback_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT CONNECTION LIMIT 4;
 ELSIF to_regclass('payback.router_install') IS NULL OR EXISTS(
  SELECT FROM pg_roles WHERE rolname='payback_reader' AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
 ) THEN RAISE EXCEPTION 'Refusing to modify an existing role'; END IF;
END $check$;
CREATE SCHEMA IF NOT EXISTS payback;
CREATE TABLE IF NOT EXISTS payback.router_install(
 singleton boolean PRIMARY KEY CHECK(singleton),
 owner_id bigint, group_a bigint,group_c bigint,group_pro bigint
);
INSERT INTO payback.router_install VALUES (true,__OWNER__,__GROUP_A__,__GROUP_C__,__GROUP_PRO__) ON CONFLICT DO NOTHING;
DO $check$
BEGIN
 IF NOT EXISTS(SELECT FROM payback.router_install WHERE owner_id=__OWNER__ AND group_a=__GROUP_A__ AND group_c=__GROUP_C__ AND group_pro=__GROUP_PRO__)
 THEN RAISE EXCEPTION 'Group/owner change requires reviewed migration'; END IF;
END $check$;
ALTER ROLE payback_reader SET default_transaction_read_only=on;
ALTER ROLE payback_reader SET statement_timeout='8s';
