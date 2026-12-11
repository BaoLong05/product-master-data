-- Per-account permissions for staff (admins implicitly hold all of them).
alter table users add column permissions text[] not null default '{}';

-- Existing staff keep what they could do before: browse, enter and edit samples (no prices).
update users set permissions = '{products.view,products.create,products.edit}' where role = 'staff';
