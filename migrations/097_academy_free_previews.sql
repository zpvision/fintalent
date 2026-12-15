-- Historical free_preview values are intentionally never used as public grants.
CREATE UNIQUE INDEX IF NOT EXISTS course_tariffs_course_id_id ON course_tariffs(course_id,id);
CREATE TABLE IF NOT EXISTS academy_free_previews (
 id text PRIMARY KEY,
 course_id bigint NOT NULL REFERENCES courses(id),
 version_id bigint NOT NULL REFERENCES academy_program_versions(id),
 lesson_key text NOT NULL,
 enabled boolean NOT NULL DEFAULT false,
 external_confirmed boolean NOT NULL DEFAULT false,
 external_sources jsonb NOT NULL DEFAULT '[]',
 title text NOT NULL,
 UNIQUE(version_id,lesson_key),
 UNIQUE(course_id,id)
);
CREATE INDEX IF NOT EXISTS academy_free_previews_enabled ON academy_free_previews(course_id) WHERE enabled;
CREATE TABLE IF NOT EXISTS academy_free_preview_tariffs (
 course_id bigint NOT NULL,
 preview_id text NOT NULL,
 tariff_id bigint NOT NULL,
 PRIMARY KEY(preview_id,tariff_id),
 FOREIGN KEY(course_id,preview_id) REFERENCES academy_free_previews(course_id,id) ON DELETE CASCADE,
 FOREIGN KEY(course_id,tariff_id) REFERENCES course_tariffs(course_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS academy_free_preview_tariffs_tariff ON academy_free_preview_tariffs(course_id,tariff_id);

CREATE OR REPLACE FUNCTION academy_free_preview_tariff_removed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM course_tariffs WHERE id=OLD.tariff_id)
 AND NOT EXISTS(SELECT 1 FROM academy_free_preview_tariffs WHERE preview_id=OLD.preview_id)
 AND EXISTS(SELECT 1 FROM courses WHERE id=OLD.course_id AND pricing_mode='tariffs') THEN
  UPDATE academy_free_previews SET enabled=false WHERE id=OLD.preview_id;
 END IF;
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS academy_free_preview_tariff_removed ON academy_free_preview_tariffs;
CREATE TRIGGER academy_free_preview_tariff_removed AFTER DELETE ON academy_free_preview_tariffs
 FOR EACH ROW EXECUTE FUNCTION academy_free_preview_tariff_removed();

CREATE OR REPLACE FUNCTION academy_free_preview_pricing_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM academy_free_preview_tariffs WHERE course_id=NEW.id;
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS academy_free_preview_pricing_changed ON courses;
CREATE TRIGGER academy_free_preview_pricing_changed AFTER UPDATE OF pricing_mode ON courses
 FOR EACH ROW WHEN(OLD.pricing_mode IS DISTINCT FROM NEW.pricing_mode)
 EXECUTE FUNCTION academy_free_preview_pricing_changed();

CREATE OR REPLACE VIEW academy_public_previews AS
 SELECT p.id,p.course_id,p.version_id,p.lesson_key,p.external_confirmed,c.slug,c.title AS course_title,
  l.lesson->>'title' AS title,l.lesson->>'description' AS description,l.lesson->'blocks' AS blocks,
  cp.id AS program_id, m.position AS module_order,l.position AS lesson_order,
  ARRAY(SELECT tariff_id FROM academy_free_preview_tariffs WHERE preview_id=p.id ORDER BY tariff_id) AS tariff_ids,
  p.external_sources
 FROM academy_free_previews p
 JOIN courses c ON c.id=p.course_id
 JOIN users owner ON owner.id=c.owner_id AND NOT owner.is_blocked
 JOIN academy_course_programs cp ON cp.course_id=c.id
 JOIN academy_program_versions v ON v.id=p.version_id AND v.program_id=cp.id
 JOIN academy_version_releases rel ON rel.version_id=v.id AND rel.course_id=c.id
 JOIN academy_program_revision_heads h ON h.version_id=v.id
 JOIN academy_program_revisions r ON r.id=h.published_revision_id AND r.version_id=v.id
 JOIN academy_program_version_drafts d ON d.version_id=v.id
 CROSS JOIN LATERAL jsonb_array_elements(r.content->'modules') WITH ORDINALITY AS m(module,position)
 CROSS JOIN LATERAL jsonb_array_elements(m.module->'lessons') WITH ORDINALITY AS l(lesson,position)
 WHERE p.enabled AND c.status='published' AND l.lesson->>'key'=p.lesson_key
 AND m.module->>'status'='published' AND l.lesson->>'status'='published'
 AND l.lesson->>'self_paced'='true'
 AND NOT EXISTS(SELECT 1 FROM academy_cohorts WHERE program_version_id=v.id)
 AND EXISTS(SELECT 1 FROM course_access_settings WHERE id=true AND public_access)
 AND (c.pricing_mode='single' OR EXISTS(SELECT 1 FROM academy_free_preview_tariffs WHERE preview_id=p.id))
 AND EXISTS(
  SELECT 1 FROM jsonb_array_elements(d.content->'modules') dm
  CROSS JOIN LATERAL jsonb_array_elements(dm->'lessons') dl
  WHERE dm->>'status'='published' AND dl->>'status'='published'
   AND dl->>'key'=p.lesson_key AND dl->>'self_paced'='true'
 );

CREATE TABLE IF NOT EXISTS academy_free_preview_events (
 course_id bigint NOT NULL,
 preview_id text NOT NULL,
 view_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('open','play','cta')),
 user_id bigint REFERENCES users(id),
 guest_hash text REFERENCES course_referral_guests(token_hash),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(preview_id,view_id,kind),
 FOREIGN KEY(course_id,preview_id) REFERENCES academy_free_previews(course_id,id),
 CHECK((user_id IS NULL) <> (guest_hash IS NULL))
);
CREATE INDEX IF NOT EXISTS academy_free_preview_events_period ON academy_free_preview_events(course_id,occurred_at) WHERE kind='open';
CREATE INDEX IF NOT EXISTS academy_free_preview_events_account ON academy_free_preview_events(course_id,user_id,occurred_at DESC) WHERE kind='open' AND user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS academy_free_preview_events_guest ON academy_free_preview_events(course_id,guest_hash,occurred_at DESC) WHERE kind='open' AND guest_hash IS NOT NULL;
CREATE TABLE IF NOT EXISTS academy_free_preview_conversions (
 interest_id bigint PRIMARY KEY REFERENCES course_interests(id) ON DELETE CASCADE,
 preview_id text NOT NULL,
 view_id uuid NOT NULL,
 event_kind text NOT NULL DEFAULT 'open' CHECK(event_kind='open'),
 FOREIGN KEY(preview_id,view_id,event_kind) REFERENCES academy_free_preview_events(preview_id,view_id,kind)
);
CREATE INDEX IF NOT EXISTS academy_free_preview_conversions_view ON academy_free_preview_conversions(preview_id,view_id);

CREATE OR REPLACE FUNCTION academy_attribute_free_preview_interest() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.user_id IS NULL OR COALESCE(NEW.contact_email,'')='' OR COALESCE(NEW.contact_phone,'')='' THEN
  RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' AND COALESCE(OLD.contact_email,'')<>'' AND COALESCE(OLD.contact_phone,'')<>'' THEN
  RETURN NEW;
 END IF;
 INSERT INTO academy_free_preview_conversions(interest_id,preview_id,view_id)
 SELECT NEW.id,e.preview_id,e.view_id
 FROM academy_free_preview_events e
 WHERE e.course_id=NEW.course_id AND e.kind='open' AND e.occurred_at<=statement_timestamp()
 AND (e.user_id=NEW.user_id OR e.guest_hash IN(
  SELECT token_hash FROM course_referral_guests WHERE claimed_by=NEW.user_id
 ))
 ORDER BY e.occurred_at DESC,e.preview_id,e.view_id LIMIT 1
 ON CONFLICT(interest_id) DO NOTHING;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS academy_attribute_free_preview_interest ON course_interests;
CREATE TRIGGER academy_attribute_free_preview_interest AFTER INSERT OR UPDATE OF contact_email,contact_phone ON course_interests
 FOR EACH ROW EXECUTE FUNCTION academy_attribute_free_preview_interest();
