-- PRODUCTION ONLY. Separate owner approval required after schema verification.
-- Compare row 1 to the preflight snapshot first. Expect one returned row.
update public.homepage_demo_admission_config
set hourly_budget_units = 40,
    daily_budget_units = 200,
    ip_hour_attempt_limit = 5,
    ip_day_attempt_limit = 12,
    ip_30_day_success_limit = 1
where id = 1
returning id, hourly_budget_units, daily_budget_units, ip_hour_attempt_limit,
          ip_day_attempt_limit, ip_30_day_success_limit, image_enabled, image_concurrency_limit;
