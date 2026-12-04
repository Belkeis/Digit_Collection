-- Run in the Supabase SQL editor. Lists image files that no sample row points to.
-- (Can only happen if an upload succeeded, the DB insert failed AND the clean-up also failed.)
select o.bucket_id, o.name, o.created_at
from storage.objects o
where o.bucket_id in ('original-handwriting','processed-handwriting')
  and not exists (
    select 1 from public.handwriting_samples s
    where s.original_image_path = o.name or s.cropped_image_path = o.name
  )
  and o.created_at < now() - interval '1 hour'
order by o.created_at;
