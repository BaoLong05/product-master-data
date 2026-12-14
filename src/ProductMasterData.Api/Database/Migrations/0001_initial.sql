-- Product Master Data v2: initial schema.
-- Applied once by the API's migration runner inside a transaction.

create extension if not exists pg_trgm;
create extension if not exists unaccent;

-- Immutable wrapper so unaccent can be used in generated columns and indexes.
create function f_search_normalize(value text) returns text
    language sql immutable parallel safe strict
    return lower(public.unaccent('public.unaccent'::regdictionary, value));

-- ---------------------------------------------------------------------------
-- Accounts
-- ---------------------------------------------------------------------------
create table users (
    id              bigint generated always as identity primary key,
    user_name       text        not null,
    display_name    text        not null,
    password_hash   text        not null,
    role            text        not null check (role in ('admin', 'staff')),
    is_active       boolean     not null default true,
    security_stamp  uuid        not null default gen_random_uuid(),
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now(),
    constraint users_user_name_not_blank check (btrim(user_name) <> '')
);
create unique index users_user_name_ux on users (lower(user_name));

-- ---------------------------------------------------------------------------
-- Admin-managed catalogs
-- ---------------------------------------------------------------------------
create table customers (
    id           bigint generated always as identity primary key,
    name         text        not null,
    code_prefix  text        not null,
    letter       text        not null default '',
    is_active    boolean     not null default true,
    created_at   timestamptz not null default now(),
    constraint customers_name_not_blank check (btrim(name) <> ''),
    constraint customers_prefix_format check (code_prefix ~ '^[A-Z0-9]{1,6}$')
);
create unique index customers_name_ux on customers (lower(name));

create table product_types (
    id          bigint generated always as identity primary key,
    name        text    not null,
    type_code   text    not null,
    sort_order  integer not null default 0,
    is_active   boolean not null default true,
    constraint product_types_code_format check (type_code ~ '^[A-Z0-9]{1,8}$')
);
create unique index product_types_name_ux on product_types (lower(name));
create unique index product_types_code_ux on product_types (type_code);

create table item_names (
    id          bigint generated always as identity primary key,
    name        text    not null,
    sort_order  integer not null default 0,
    is_active   boolean not null default true
);
create unique index item_names_name_ux on item_names (lower(name));

create table currencies (
    code        text     primary key check (code ~ '^[A-Z]{3}$'),
    name        text     not null,
    decimals    smallint not null default 0 check (decimals between 0 and 4),
    sort_order  integer  not null default 0,
    is_active   boolean  not null default true
);

-- ---------------------------------------------------------------------------
-- Products: one row per sample item. The 27 source columns of the legacy
-- "DATA" sheet are kept; typed where the meaning is clear.
-- ---------------------------------------------------------------------------
create table products (
    id                      bigint generated always as identity primary key,
    entered_at              timestamptz default now(),                   -- DATE (unknown for some legacy rows)
    customer_id             bigint references customers (id),
    customer_name           text,                                        -- Tên Công Ty
    customer_letter         text,                                        -- Tên Công Ty Chữ Cái (Học)
    item_name               text,                                        -- Item Name
    m_code                  text,                                        -- M.CODE
    m_code_legacy_duplicate boolean     not null default false,
    item_code               text,                                        -- Item Code
    product_type            text,                                        -- Product Type
    status                  text,                                        -- Status SP
    approved                boolean,                                     -- KH Duyệt
    sample_order_ref        text,                                        -- Lệnh Sample/SX
    old_region              text,                                        -- Khu vực cũ
    sample_saved_date       date,                                        -- Ngày lưu mẫu
    po                      text,                                        -- PO
    production_order_ref    text,                                        -- Lệnh SX (PDF)
    note                    text,                                        -- Note
    printed_at_text         text,                                        -- Đã In (Ngày giờ)
    disc_name               text,                                        -- Tên Đĩa
    soi                     text,                                        -- SOI
    maso                    text,                                        -- MASO
    denier                  text,                                        -- DENIER
    price_amount            numeric(18, 4),                              -- Giá
    price_currency          text references currencies (code),
    region                  text,                                        -- Khu vực
    quantity                integer,                                     -- Số Lượng
    legacy_pic_url          text,                                        -- PIC (Hình) / PIC URL (text)
    internal_item           text,                                        -- Internal Item
    request                 text,                                        -- Request
    legacy_import_id        bigint,
    legacy_row              integer,
    legacy_source           jsonb,
    created_at              timestamptz not null default now(),
    created_by              bigint references users (id),
    updated_at              timestamptz not null default now(),
    updated_by              bigint references users (id),
    version                 integer     not null default 1,
    deleted_at              timestamptz,
    constraint products_price_needs_currency
        check (price_amount is null or price_currency is not null),
    constraint products_price_not_negative
        check (price_amount is null or price_amount >= 0),
    constraint products_quantity_not_negative
        check (quantity is null or quantity >= 0),
    -- Only rows imported from the legacy sheet may share an M.CODE.
    constraint products_legacy_duplicate_needs_import
        check (not m_code_legacy_duplicate or legacy_import_id is not null),
    -- Lower-cased, accent-free text of every searchable column (trigram index).
    search_text text generated always as (f_search_normalize(
        coalesce(customer_name, '') || ' ' || coalesce(customer_letter, '') || ' ' ||
        coalesce(item_name, '') || ' ' || coalesce(m_code, '') || ' ' ||
        coalesce(item_code, '') || ' ' || coalesce(product_type, '') || ' ' ||
        coalesce(status, '') || ' ' || coalesce(sample_order_ref, '') || ' ' ||
        coalesce(old_region, '') || ' ' || coalesce(po, '') || ' ' ||
        coalesce(production_order_ref, '') || ' ' || coalesce(note, '') || ' ' ||
        coalesce(printed_at_text, '') || ' ' || coalesce(disc_name, '') || ' ' ||
        coalesce(soi, '') || ' ' || coalesce(maso, '') || ' ' ||
        coalesce(denier, '') || ' ' || coalesce(region, '') || ' ' ||
        coalesce(internal_item, '') || ' ' || coalesce(request, '')
    )) stored
);

-- M.CODE is unique, except between legacy rows flagged as duplicates.
create unique index products_m_code_ux on products (m_code)
    where m_code is not null and not m_code_legacy_duplicate;
create index products_m_code_dup_idx on products (m_code) where m_code_legacy_duplicate;
create index products_item_code_idx on products (item_code);
create index products_customer_id_idx on products (customer_id);
create index products_price_currency_idx on products (price_currency);
create index products_created_by_idx on products (created_by);
create index products_updated_by_idx on products (updated_by);
create index products_active_entered_idx on products (entered_at desc nulls last, id desc) where deleted_at is null;
create index products_search_trgm_idx on products using gin (search_text gin_trgm_ops);
create unique index products_legacy_row_ux on products (legacy_import_id, legacy_row)
    where legacy_import_id is not null;

-- ---------------------------------------------------------------------------
-- Photos: files live on disk under the configured photo root.
-- ---------------------------------------------------------------------------
create table product_photos (
    id                 bigint generated always as identity primary key,
    product_id         bigint      not null references products (id),
    kind               text        not null check (kind in ('order', 'sample', 'legacy')),
    is_current         boolean     not null default true,
    relative_path      text        not null,
    original_file_name text,
    content_type       text        not null,
    byte_size          bigint      not null,
    width              integer     not null,
    height             integer     not null,
    sha256             text        not null,
    created_at         timestamptz not null default now(),
    created_by         bigint references users (id)
);
-- One current order photo and one current sample photo per product.
create unique index product_photos_current_ux on product_photos (product_id, kind)
    where is_current and kind in ('order', 'sample');
create index product_photos_product_idx on product_photos (product_id) where is_current;
create index product_photos_created_by_idx on product_photos (created_by);
create unique index product_photos_legacy_ux on product_photos (product_id, sha256)
    where kind = 'legacy';

-- ---------------------------------------------------------------------------
-- Code counters for generated M.CODE / Item Code numbers.
-- ---------------------------------------------------------------------------
create table code_counters (
    key        text    primary key,
    last_value integer not null check (last_value >= 0)
);

-- ---------------------------------------------------------------------------
-- Excel imports
-- ---------------------------------------------------------------------------
create table imports (
    id                 bigint generated always as identity primary key,
    file_name          text        not null,
    sha256             text        not null,
    worksheet          text        not null,
    rows_inserted      integer     not null,
    duplicate_m_codes  integer     not null,
    invalid_values     integer     not null,
    created_by         bigint      not null references users (id),
    created_at         timestamptz not null default now()
);
create unique index imports_sha256_ux on imports (sha256);
create index imports_created_by_idx on imports (created_by);

alter table products
    add constraint products_legacy_import_fk foreign key (legacy_import_id) references imports (id);

-- ---------------------------------------------------------------------------
-- Append-only audit log
-- ---------------------------------------------------------------------------
create table audit_events (
    id           bigint generated always as identity primary key,
    occurred_at  timestamptz not null default now(),
    actor_id     bigint references users (id),
    action       text        not null,
    target_type  text        not null,
    target_id    bigint,
    details      jsonb       not null default '{}'::jsonb
);
create index audit_events_target_idx on audit_events (target_type, target_id, occurred_at);
create index audit_events_actor_idx on audit_events (actor_id);

create function audit_events_reject_change() returns trigger
    language plpgsql as
$$
begin
    raise exception 'audit_events is append-only';
end;
$$;

create trigger audit_events_no_update_delete
    before update or delete on audit_events
    for each statement execute function audit_events_reject_change();

-- ---------------------------------------------------------------------------
-- Seed data
-- ---------------------------------------------------------------------------
insert into product_types (name, type_code, sort_order) values
    ('Woven Label',   'WL',   1),
    ('Print Label',   'PL',   2),
    ('Heat Transfer', 'HTR',  3),
    ('Hangtag',       'HT',   4),
    ('Ruban Trắng',   'RBW',  5),
    ('Satin Trắng',   'SATW', 6),
    ('Sticker',       'ST',   7);

insert into item_names (name, sort_order) values
    ('WOVEN LABEL',   1),
    ('PRINT LABEL',   2),
    ('HANGTAG',       3),
    ('RUBAN TRẮNG',   4),
    ('SATIN TRẮNG',   5),
    ('STICKER',       6),
    ('HEAT TRANSFER', 7);

insert into currencies (code, name, decimals, sort_order) values
    ('VND', 'Việt Nam đồng', 0, 1),
    ('USD', 'US dollar',     4, 2);
