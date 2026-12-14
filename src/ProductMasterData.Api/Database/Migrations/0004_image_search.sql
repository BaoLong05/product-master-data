-- Search by photo: the region vectors of every photo (float16, back to back), made once per photo.
create table photo_embeddings (
    photo_id     bigint      primary key references product_photos (id) on delete cascade,
    model        text        not null,
    region_count integer     not null,
    vectors      bytea       not null,
    error        text,
    created_at   timestamptz not null default now()
);
