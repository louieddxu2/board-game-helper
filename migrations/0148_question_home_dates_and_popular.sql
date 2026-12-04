CREATE INDEX idx_uncertain_admin_added ON uncertain_rules(created_at DESC, id DESC)
  WHERE review_status <> 'pending';
CREATE INDEX idx_uncertain_public_added ON uncertain_rules(created_at DESC, id DESC)
  WHERE visibility = 'public';
CREATE INDEX idx_uncertain_admin_game_updated ON uncertain_rules(game_id, updated_at DESC, id DESC)
  WHERE review_status <> 'pending';
