-- A clean database returns no rows. Checks effective privileges, including
-- grants inherited from PUBLIC or another role and column-only grants.
WITH public_relations AS (
  SELECT oid, relname, relkind
  FROM pg_catalog.pg_class
  WHERE relnamespace = 'public'::regnamespace
    AND relkind IN ('r', 'p', 'f', 'm', 'v')
), disallowed(role_name, privilege) AS (
  VALUES ('anon', 'SELECT'), ('anon', 'INSERT'), ('anon', 'UPDATE'), ('anon', 'DELETE'),
         ('anon', 'TRUNCATE'), ('anon', 'REFERENCES'), ('anon', 'TRIGGER'), ('anon', 'MAINTAIN'),
         ('authenticated', 'TRUNCATE'), ('authenticated', 'REFERENCES'),
         ('authenticated', 'TRIGGER'), ('authenticated', 'MAINTAIN')
)
SELECT relname AS relation_name, role_name, privilege
FROM public_relations CROSS JOIN disallowed
WHERE NOT (relkind = 'v' AND relname = 'public_customer_stories'
           AND role_name = 'anon' AND privilege = 'SELECT')
  AND (has_table_privilege(role_name, oid, privilege)
       OR CASE WHEN privilege IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
          THEN has_any_column_privilege(role_name, oid, privilege) ELSE false END)
ORDER BY relation_name, role_name, privilege;
