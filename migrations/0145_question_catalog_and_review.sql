ALTER TABLE games ADD COLUMN contribution_empty INTEGER NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN uncertain_public_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN uncertain_updated_at INTEGER NOT NULL DEFAULT 0;

WITH counts AS (
  SELECT game_id, COUNT(*) AS total, MAX(updated_at) AS latest
  FROM uncertain_rules WHERE visibility = 'public' GROUP BY game_id
)
UPDATE games SET uncertain_public_count = counts.total, uncertain_updated_at = counts.latest
FROM counts WHERE games.id = counts.game_id;

CREATE INDEX idx_games_with_public_questions ON games(id)
  WHERE visibility = 'public' AND merged_into_game_id IS NULL AND uncertain_public_count > 0;
CREATE INDEX idx_games_with_recent_public_questions ON games(uncertain_updated_at DESC, id)
  WHERE visibility = 'public' AND merged_into_game_id IS NULL AND uncertain_public_count > 0;
CREATE INDEX idx_uncertain_public_recent ON uncertain_rules(game_id, updated_at DESC, id DESC) WHERE visibility = 'public';

CREATE TRIGGER uncertain_catalog_insert AFTER INSERT ON uncertain_rules WHEN NEW.visibility = 'public'
BEGIN
  UPDATE games SET uncertain_public_count = uncertain_public_count + 1,
    uncertain_updated_at = MAX(uncertain_updated_at, NEW.updated_at) WHERE id = NEW.game_id;
END;

CREATE TRIGGER uncertain_catalog_update AFTER UPDATE OF visibility, game_id, updated_at ON uncertain_rules
WHEN OLD.visibility = 'public' OR NEW.visibility = 'public'
BEGIN
  UPDATE games SET uncertain_public_count = uncertain_public_count - 1,
    uncertain_updated_at = COALESCE((SELECT updated_at FROM uncertain_rules INDEXED BY idx_uncertain_public_recent
      WHERE game_id = OLD.game_id AND visibility = 'public' ORDER BY updated_at DESC, id DESC LIMIT 1), 0)
    WHERE id = OLD.game_id AND OLD.visibility = 'public' AND (NEW.visibility <> 'public' OR NEW.game_id <> OLD.game_id);
  UPDATE games SET uncertain_public_count = uncertain_public_count
    + CASE WHEN OLD.visibility <> 'public' OR NEW.game_id <> OLD.game_id THEN 1 ELSE 0 END,
    uncertain_updated_at = MAX(uncertain_updated_at, NEW.updated_at)
    WHERE id = NEW.game_id AND NEW.visibility = 'public';
END;

CREATE TRIGGER uncertain_catalog_delete AFTER DELETE ON uncertain_rules WHEN OLD.visibility = 'public'
BEGIN
  UPDATE games SET uncertain_public_count = uncertain_public_count - 1,
    uncertain_updated_at = COALESCE((SELECT updated_at FROM uncertain_rules INDEXED BY idx_uncertain_public_recent
      WHERE game_id = OLD.game_id AND visibility = 'public' ORDER BY updated_at DESC, id DESC LIMIT 1), 0)
    WHERE id = OLD.game_id;
END;

CREATE TRIGGER hide_empty_game_after_question_withdrawal AFTER DELETE ON uncertain_rules
BEGIN
  UPDATE games SET visibility = 'hidden', contribution_empty = 1
    WHERE id = OLD.game_id AND review_status = 'pending' AND visibility = 'public' AND merged_into_game_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM uncertain_rules WHERE game_id = OLD.game_id)
      AND NOT EXISTS (SELECT 1 FROM rules WHERE game_id = OLD.game_id AND status = 'published');
END;

CREATE TRIGGER uncertain_option_limit BEFORE INSERT ON uncertain_rule_options
WHEN NOT EXISTS (SELECT 1 FROM uncertain_rule_options WHERE question_id = NEW.question_id AND id = NEW.id)
  AND EXISTS (SELECT 1 FROM uncertain_rule_options WHERE question_id = NEW.question_id LIMIT 1 OFFSET 11)
BEGIN
  SELECT RAISE(ABORT, 'uncertain_option_limit');
END;
