-- Granting editor or admin cleared the review line on a contributor's rules and games, but not
-- on their uncertain rules. Clear it now for everyone who currently holds either role.
UPDATE uncertain_rules
SET review_status = 'not_required', reviewed_at = NULL
WHERE review_status IN ('pending', 'reviewed')
  AND created_by IN (
    SELECT user_id FROM user_roles WHERE role IN ('admin', 'editor') AND revoked_at IS NULL
  );
