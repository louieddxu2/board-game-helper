import type { SessionUser } from '../../src/shared/types';
import { canEditContributionRule, isTrustedEditor } from '../contributions';
import type { UncertainRuleRow } from './uncertainRuleRecord';

export const questionAccess = (user: SessionUser, enabled: boolean) => ({
  // Used against uncertain_rules by ID or by game. Legacy questions stay private.
  predicate: `(created_by = ? OR (? = 1 AND (visibility = 'public' OR (? = 1 AND review_status = 'pending'))))`,
  bindings: [user.id, Number(enabled), Number(isTrustedEditor(user))] as const,
});

export const questionActions = (row: UncertainRuleRow, user: SessionUser) => ({
  canEdit: canEditContributionRule(row, user) || (row.created_by === user.id && row.visibility === 'public'),
  canReview: isTrustedEditor(user) && row.review_status === 'pending',
  canWithdraw: row.created_by === user.id && row.review_status === 'pending',
  canDelete: user.roles.includes('admin'),
});
