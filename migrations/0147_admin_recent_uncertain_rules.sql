CREATE INDEX idx_uncertain_admin_recent ON uncertain_rules(updated_at DESC, id DESC)
  WHERE review_status <> 'pending';
