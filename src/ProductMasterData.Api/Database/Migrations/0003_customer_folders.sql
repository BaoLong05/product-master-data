-- Browsing items by company ("folders"): group and filter on the company name quickly.
create index products_customer_name_idx on products (customer_name, entered_at desc nulls last) where deleted_at is null;
