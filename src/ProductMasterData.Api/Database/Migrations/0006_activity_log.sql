-- Activity log page: events of one day, newest first.
create index audit_events_occurred_idx on audit_events (occurred_at desc);
