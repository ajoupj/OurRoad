CREATE OR REPLACE FUNCTION "core"."require_report_photo"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  rid bigint;
BEGIN
  IF TG_TABLE_NAME = 'report' THEN
    rid := NEW.id;
  ELSE
    rid := OLD.report_id;
  END IF;
  IF EXISTS (SELECT 1 FROM "core"."report" WHERE id = rid AND deleted_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM "core"."report_photo" WHERE report_id = rid) THEN
    RAISE EXCEPTION 'report % has no photo: a report needs exactly one photo', rid
      USING ERRCODE = 'check_violation', CONSTRAINT = 'report_photo_required';
  END IF;
  RETURN NULL;
END
$$;
