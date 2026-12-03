import type { UncertainRuleOption, UncertainRulePoll, UncertainRuleVoteResult } from '../shared/types';
import { mutation, uncachedRead } from './api';

const path = (ruleId: string) => `/api/uncertain-rules/${encodeURIComponent(ruleId)}/poll`;

export const uncertainRulePollApi = {
  open: (ruleId: string) => uncachedRead<UncertainRulePoll>(path(ruleId), 'personal vote and current counts are read only when the question opens'),
  add: (ruleId: string, id: string, statement: string) => mutation<{ option: UncertainRuleOption }>(`${path(ruleId)}/options`, {
    method: 'POST', body: JSON.stringify({ id, statement }),
  }),
  vote: (ruleId: string, previousOptionId: string | null, optionId: string | null) => mutation<UncertainRuleVoteResult>(`${path(ruleId)}/vote`, {
    method: 'PUT', body: JSON.stringify({ previousOptionId, optionId }),
  }),
  archive: (ruleId: string, optionId: string, archived: boolean) => mutation<{ option: UncertainRuleOption }>(`${path(ruleId)}/options/${encodeURIComponent(optionId)}`, {
    method: 'PATCH', body: JSON.stringify({ archived }),
  }),
  remove: (ruleId: string, optionId: string) => mutation<{ ok: true }>(`${path(ruleId)}/options/${encodeURIComponent(optionId)}`, {
    method: 'DELETE',
  }),
};
