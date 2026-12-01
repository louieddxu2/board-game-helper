ALTER TABLE uncertain_rules ADD COLUMN poll_shared INTEGER NOT NULL DEFAULT 0 CHECK (poll_shared IN (0, 1));

CREATE TABLE uncertain_rule_options (
  question_id TEXT NOT NULL REFERENCES uncertain_rules(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  statement TEXT NOT NULL CHECK (length(trim(statement)) > 0),
  created_at INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  vote_count INTEGER NOT NULL DEFAULT 0 CHECK (vote_count >= 0),
  PRIMARY KEY (question_id, id)
) WITHOUT ROWID;

CREATE TABLE uncertain_rule_votes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  option_id TEXT NOT NULL,
  PRIMARY KEY (user_id, question_id),
  FOREIGN KEY (question_id, option_id) REFERENCES uncertain_rule_options(question_id, id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE INDEX idx_uncertain_rule_votes_option ON uncertain_rule_votes(question_id, option_id);

INSERT INTO uncertain_rule_options (question_id, id, statement, created_at)
SELECT id, 'original', trim(table_ruling), created_at
FROM uncertain_rules WHERE length(trim(table_ruling)) > 0;

-- Keep the original option in sync with the record and BGG export, including
-- writes by a previous Worker version while the migration is being deployed.
CREATE TRIGGER trg_uncertain_option_original_insert
AFTER INSERT ON uncertain_rules WHEN length(trim(NEW.table_ruling)) > 0
BEGIN
  INSERT INTO uncertain_rule_options (question_id, id, statement, created_at)
  VALUES (NEW.id, 'original', trim(NEW.table_ruling), NEW.created_at);
END;

CREATE TRIGGER trg_uncertain_option_original_update
AFTER UPDATE OF table_ruling ON uncertain_rules WHEN NEW.table_ruling IS NOT OLD.table_ruling
BEGIN
  SELECT RAISE(ABORT, 'uncertain_original_has_votes') WHERE EXISTS (
    SELECT 1 FROM uncertain_rule_options WHERE question_id = NEW.id AND id = 'original' AND vote_count > 0
  );
  DELETE FROM uncertain_rule_options
  WHERE question_id = NEW.id AND id = 'original' AND COALESCE(length(trim(NEW.table_ruling)), 0) = 0;
  INSERT INTO uncertain_rule_options (question_id, id, statement, created_at)
  SELECT NEW.id, 'original', trim(NEW.table_ruling), NEW.created_at WHERE length(trim(NEW.table_ruling)) > 0
  ON CONFLICT (question_id, id) DO UPDATE SET statement = excluded.statement;
END;

CREATE TRIGGER trg_uncertain_vote_insert AFTER INSERT ON uncertain_rule_votes
BEGIN
  UPDATE uncertain_rule_options SET vote_count = vote_count + 1
  WHERE question_id = NEW.question_id AND id = NEW.option_id;
END;

CREATE TRIGGER trg_uncertain_vote_update
AFTER UPDATE OF option_id ON uncertain_rule_votes WHEN NEW.option_id <> OLD.option_id
BEGIN
  UPDATE uncertain_rule_options SET vote_count = vote_count - 1
  WHERE question_id = OLD.question_id AND id = OLD.option_id;
  UPDATE uncertain_rule_options SET vote_count = vote_count + 1
  WHERE question_id = NEW.question_id AND id = NEW.option_id;
END;

CREATE TRIGGER trg_uncertain_vote_delete AFTER DELETE ON uncertain_rule_votes
BEGIN
  UPDATE uncertain_rule_options SET vote_count = vote_count - 1
  WHERE question_id = OLD.question_id AND id = OLD.option_id;
END;
