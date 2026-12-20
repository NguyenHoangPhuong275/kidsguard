-- KidsGuard reference demo seed SQL (dev/test reference).
-- Production/runtime demo seeding runs through server/src/services/demo-seed.js
-- (and server/src/scripts/seed.js CLI) so each first-time parent gets an
-- idempotent, transaction-locked seed tied to their own parent_id.
--
-- Example manual CLI usage in local dev:
--   node server/src/scripts/seed.js --email parent@example.com

BEGIN;

INSERT INTO parents (google_sub, email, name, timezone)
VALUES ('demo-google-sub-local', 'demo-parent@example.com', 'Phụ huynh Demo', 'Asia/Ho_Chi_Minh')
ON CONFLICT (google_sub) DO NOTHING;

WITH target_parent AS (
  SELECT id FROM parents WHERE google_sub = 'demo-google-sub-local'
),
inserted_children AS (
  INSERT INTO children (parent_id, display_name, google_email, birth_year, timezone, primary_source, is_demo, status)
  SELECT tp.id, c.display_name, c.google_email, c.birth_year, 'Asia/Ho_Chi_Minh', 'mock', true, 'active'
  FROM target_parent tp
  CROSS JOIN (
    VALUES
      ('Minh Anh (Demo)', 'minhanh.demo@example.com', 2015),
      ('Gia Huy (Demo)', 'giahuy.demo@example.com', 2012)
  ) AS c(display_name, google_email, birth_year)
  ON CONFLICT (parent_id, display_name) WHERE is_demo = true DO NOTHING
  RETURNING id, display_name
)
SELECT * FROM inserted_children;

COMMIT;
