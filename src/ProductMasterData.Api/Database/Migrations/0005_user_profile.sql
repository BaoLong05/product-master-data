-- Profile page: contact details and a profile picture for each account.
alter table users
    add column email             text,
    add column phone             text,
    add column avatar_path       text,
    add column avatar_updated_at timestamptz;
