grant usage on schema public to service_role;

grant select, insert, update, delete on public.handwriting_samples    to service_role;
grant select, insert, update, delete on public.submission_rate_limits to service_role;
grant select, insert, update, delete on public.deletion_log           to service_role;
grant select, insert, update, delete on public.admin_users            to service_role;

grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;