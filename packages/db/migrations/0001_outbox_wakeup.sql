-- Tells listening workers that work was queued. The notification is delivered only if the
-- transaction commits, so nobody is told about work that was rolled back.
CREATE FUNCTION flowforge_notify_outbox() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('flowforge_outbox', '');
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER outbox_entry_wakeup AFTER INSERT ON "outbox_entry" FOR EACH STATEMENT EXECUTE FUNCTION flowforge_notify_outbox();
