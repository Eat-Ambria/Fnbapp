-- Sales Catalogue's hero-image upload (src/components/SalesCatalogueView.jsx,
-- STORAGE_BUCKET = 'sales-hero-images') has always pointed at a bucket that
-- was never actually created, so every upload fails with "Bucket not found".
-- Mirrors the staff-photos bucket's policy shape: public read, authenticated
-- write (this app's PIN login signs in via supabase.auth.signInWithPassword,
-- so logged-in staff already hold the 'authenticated' role).

insert into storage.buckets (id, name, public, file_size_limit)
values ('sales-hero-images', 'sales-hero-images', true, 5242880)
on conflict (id) do nothing;

create policy "Public read sales-hero-images"
  on storage.objects for select
  to public
  using (bucket_id = 'sales-hero-images');

create policy "Authenticated upload sales-hero-images"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'sales-hero-images');

create policy "Authenticated update sales-hero-images"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'sales-hero-images');

create policy "Authenticated delete sales-hero-images"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'sales-hero-images');
