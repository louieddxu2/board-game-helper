CREATE TABLE uncertain_rule_submissions (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  UNIQUE (author_id, idempotency_key)
);
CREATE INDEX idx_uncertain_rule_submissions_game ON uncertain_rule_submissions(game_id);

ALTER TABLE uncertain_rules ADD COLUMN submission_id TEXT REFERENCES uncertain_rule_submissions(id) ON DELETE SET NULL;
ALTER TABLE uncertain_rules ADD COLUMN review_status TEXT NOT NULL DEFAULT 'not_required'
  CHECK (review_status IN ('not_required', 'pending', 'reviewed'));
ALTER TABLE uncertain_rules ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public'));
ALTER TABLE uncertain_rules ADD COLUMN reviewed_at INTEGER;

CREATE INDEX idx_uncertain_rules_submission ON uncertain_rules(submission_id);
CREATE INDEX idx_uncertain_rules_pending_owner ON uncertain_rules(created_by, created_at, id) WHERE review_status = 'pending';
CREATE INDEX idx_uncertain_rules_pending_game ON uncertain_rules(game_id) WHERE review_status = 'pending';
CREATE INDEX idx_uncertain_rules_public_game ON uncertain_rules(game_id, created_at, id) WHERE visibility = 'public';
CREATE INDEX idx_uncertain_rules_private_owner_game ON uncertain_rules(created_by, game_id, created_at, id) WHERE visibility = 'private';

-- Regular contributions have an independent six-rule limit. This guard covers
-- simultaneous batches and edits that return a published question to review.
CREATE TRIGGER uncertain_rules_pending_quota_insert BEFORE INSERT ON uncertain_rules
WHEN NEW.review_status = 'pending'
BEGIN
  SELECT RAISE(ABORT, 'pending_rule_limit') WHERE EXISTS (
    SELECT 1 FROM uncertain_rules WHERE created_by = NEW.created_by AND review_status = 'pending' LIMIT 1 OFFSET 5
  );
END;

CREATE TRIGGER uncertain_rules_pending_quota_update BEFORE UPDATE OF review_status ON uncertain_rules
WHEN NEW.review_status = 'pending' AND OLD.review_status <> 'pending'
BEGIN
  SELECT RAISE(ABORT, 'pending_rule_limit') WHERE EXISTS (
    SELECT 1 FROM uncertain_rules WHERE created_by = NEW.created_by AND review_status = 'pending' LIMIT 1 OFFSET 5
  );
END;
