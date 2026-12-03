import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { UNCERTAIN_RULE_PREFERENCE_LABEL, UncertainRuleFields, uncertainRuleInput, type UncertainRuleDraft } from '../components/UncertainRuleFields';
import { UncertainRulePollPanel } from '../components/UncertainRulePollPanel';
import { useConfirm } from '../context/ConfirmContext';
import { useToast } from '../context/ToastContext';
import { buildUncertainRuleAiPrompt, buildUncertainRulePost } from '../lib/uncertainRulePost';
import { ApiError } from '../lib/api';
import { collectEditionOptions } from '../lib/editionOptions';
import { uncertainRulesApi } from '../lib/uncertainRulesApi';
import { RULE_CATEGORY_LABELS, type GameDetail, type GameSummary, type UncertainRule } from '../shared/types';
import { useWorkspaceBrowserBack } from '../workspace/useWorkspaceBrowserBack';

const formatDate = (timestamp: number) => {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

export const checkStatusLabel = (rule: UncertainRule) => rule.checkedAt === null ? '沒查過BGG' : `已查過BGG無答案・${formatDate(rule.checkedAt)}`;

/** The optional settings in one line, as a recorded rule's card shows them. */
const settingsLabel = (rule: UncertainRule) => [
  ...(rule.categories ?? []).map((category) => RULE_CATEGORY_LABELS[category]),
  ...(rule.playerCounts?.length ? [`${rule.playerCounts.join('、')} 人`] : []),
  ...(rule.editionNotes ?? []),
].join('・');

export const UncertainRulesPanel = ({ game, onGameReviewed }: {
  game: GameDetail;
  onGameReviewed?(review: Pick<GameSummary, 'reviewStatus' | 'reviewedAt' | 'reviewedByNickname'>): void;
}) => {
  const { confirm } = useConfirm();
  const { showToast } = useToast();
  const [rules, setRules] = useState<UncertainRule[]>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<UncertainRule>();
  const [busyId, setBusyId] = useState<string>();
  const [openPollId, setOpenPollId] = useState<string>();
  const { hash } = useLocation();

  const load = () => {
    setLoadFailed(false);
    uncertainRulesApi.list(game.id).then((response) => setRules(response.uncertainRules)).catch(() => setLoadFailed(true));
  };
  useEffect(load, [game.id]);
  useEffect(() => {
    if (rules?.some(rule => hash === `#question-${encodeURIComponent(rule.id)}`)) {
      document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView?.({ block: 'start' });
    }
  }, [hash, rules?.length]);

  const replace = (rule: UncertainRule) => setRules((current) => current?.some((candidate) => candidate.id === rule.id)
    ? current.map((candidate) => candidate.id === rule.id ? rule : candidate)
    : [...(current ?? []), rule]);
  const toggleSelected = (id: string) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const setChecked = async (rule: UncertainRule, checked: boolean) => {
    setBusyId(rule.id);
    try { replace((await uncertainRulesApi.update(game.id, rule.id, { checked, ...editVersion(rule) })).uncertainRule); }
    catch (error) { showToast(questionWriteError(error, '更新失敗，請稍後再試。'), 'error'); }
    finally { setBusyId(undefined); }
  };
  const review = async (rule: UncertainRule) => {
    setBusyId(rule.id);
    try {
      const result = await uncertainRulesApi.review(game.id, rule.id, rule.updatedAt);
      replace(result.uncertainRule);
      if (result.gameReview) onGameReviewed?.(result.gameReview);
      showToast('已通過審核。');
    } catch (error) { showToast(questionWriteError(error, '審核失敗，請稍後再試。'), 'error'); }
    finally { setBusyId(undefined); }
  };
  const remove = async (rule: UncertainRule) => {
    const action = removeAction(rule);
    if (!(await confirm({ title: `${action}這個不確定的規則？`, message: rule.question, confirmLabel: action, tone: 'danger' }))) return;
    setBusyId(rule.id);
    try {
      await uncertainRulesApi.remove(game.id, rule.id, editVersion(rule));
      setRules((current) => current?.filter((candidate) => candidate.id !== rule.id));
      setSelected((current) => { const next = new Set(current); next.delete(rule.id); return next; });
    } catch (error) { showToast(questionWriteError(error, `${action}失敗，請稍後再試。`), 'error'); }
    finally { setBusyId(undefined); }
  };
  const selectedRules = (rules ?? []).filter((rule) => selected.has(rule.id));
  const copy = async (forAi: boolean) => {
    const text = (forAi ? buildUncertainRuleAiPrompt : buildUncertainRulePost)(game, selectedRules);
    try {
      await navigator.clipboard.writeText(text);
      showToast(forAi ? `已複製 ${selectedRules.length} 題給 AI 翻譯` : `已複製 ${selectedRules.length} 題的發文`);
    } catch { showToast('複製失敗，請稍後再試。', 'error'); }
  };

  return <section className="uncertain-rules" aria-label="不確定的桌遊規則">
    <div className="uncertain-rules-toolbar">
      <span className="muted">{selectedRules.length ? `已選 ${selectedRules.length} 題` : '勾選要一起問的題目'}</span>
      <button type="button" className="button secondary" disabled={selectedRules.length === 0} onClick={() => void copy(false)}>複製發文</button>
      <button type="button" className="button secondary" disabled={selectedRules.length === 0} onClick={() => void copy(true)}>複製給 AI</button>
    </div>
    <div className="uncertain-rule-list">
      {loadFailed && <div className="game-load-error" role="alert"><p>暫時無法載入。</p><button type="button" className="button secondary" onClick={load}>重新載入</button></div>}
      {!loadFailed && !rules && <p className="muted">載入中…</p>}
      {hash.startsWith('#question-') && rules && !rules.some(rule => hash === `#question-${encodeURIComponent(rule.id)}`) && <p className="muted">目前無法查看這個問題。</p>}
      {rules?.length === 0 && <div className="empty-state"><p>還沒有記下不確定的規則。</p><Link className="text-action" to={`/add?kind=question&game=${encodeURIComponent(game.slug)}`}>記下第一題</Link></div>}
      {rules?.map((rule) => <div className="uncertain-rule-item" id={`question-${rule.id}`} key={rule.id}>
        <label className="uncertain-rule-pick">
          <input type="checkbox" checked={selected.has(rule.id)} onChange={() => toggleSelected(rule.id)} />
          <span><strong>{rule.question}</strong>
            {rule.tableRuling && <small>{UNCERTAIN_RULE_PREFERENCE_LABEL}：{rule.tableRuling}</small>}
            {rule.details && <small>{rule.details}</small>}
            {settingsLabel(rule) && <small className="uncertain-rule-settings">{settingsLabel(rule)}</small>}
            {rule.reviewStatus === 'pending' && <small>待審核</small>}
            <small className={rule.checkedAt === null ? 'uncertain-rule-status unchecked' : 'uncertain-rule-status'}>{checkStatusLabel(rule)}</small>
          </span>
        </label>
        <div className="uncertain-rule-actions">
          <button type="button" className="text-action" aria-expanded={openPollId === rule.id}
            onClick={() => setOpenPollId((current) => current === rule.id ? undefined : rule.id)}>玩法投票</button>
          {rule.canReview && <button type="button" className="text-action" disabled={busyId === rule.id} onClick={() => void review(rule)}>通過審核</button>}
          {rule.canEdit !== false && <>
            <button type="button" className="text-action" disabled={busyId === rule.id} onClick={() => void setChecked(rule, true)}>{rule.checkedAt === null ? '已查過BGG無答案' : '重新查過BGG'}</button>
            {rule.checkedAt !== null && <button type="button" className="text-action" disabled={busyId === rule.id} onClick={() => void setChecked(rule, false)}>改回沒查過BGG</button>}
            <button type="button" className="text-action" disabled={busyId === rule.id} onClick={() => setEditing(rule)}>編輯</button>
          </>}
          {(rule.canDelete !== false || rule.canWithdraw || rule.canReview) && <button type="button" className="danger-link" disabled={busyId === rule.id} onClick={() => void remove(rule)}>{removeAction(rule)}</button>}
        </div>
        {openPollId === rule.id && <UncertainRulePollPanel ruleId={rule.id} />}
      </div>)}
    </div>
    {editing && <UncertainRuleEditor game={game} rule={editing} onClose={() => setEditing(undefined)}
      onSaved={(rule) => { replace(rule); setEditing(undefined); }} />}
  </section>;
};

const removeAction = (rule: UncertainRule) => rule.canDelete !== false ? '刪除' : rule.canWithdraw ? '撤回' : '退回投稿';
const editVersion = (rule: UncertainRule) => rule.canEdit === undefined ? {} : { baseUpdatedAt: rule.updatedAt };

const questionWriteError = (error: unknown, fallback: string) => {
  if (!(error instanceof ApiError)) return fallback;
  switch (error.code) {
    case 'PENDING_RULE_LIMIT_REACHED': return '未審核問題已達上限，無法再次送審。';
    case 'uncertain_original_has_votes': return '原有玩法已有投票。若玩法不同，請新增另一個選項。';
    case 'uncertain_option_limit': return '這題的玩法選項已達上限。';
    case 'rule_changed_while_editing': return '問題已變更，請重新載入後再試。';
    default: return fallback;
  }
};

const UncertainRuleEditor = ({ game, rule, onClose, onSaved }: { game: GameDetail; rule: UncertainRule; onClose(): void; onSaved(rule: UncertainRule): void }) => {
  const { showToast } = useToast();
  const [draft, setDraft] = useState<UncertainRuleDraft>({
    question: rule.question, tableRuling: rule.tableRuling ?? '', details: rule.details ?? '',
    categories: rule.categories ?? [], playerCounts: rule.playerCounts ?? [], editionNotes: rule.editionNotes ?? [],
  });
  const [saving, setSaving] = useState(false);
  const editionOptions = useMemo(() => collectEditionOptions(game.rules), [game.rules]);
  useWorkspaceBrowserBack({ active: true, onBack: onClose });
  const save = async () => {
    if (!draft.question.trim()) return;
    setSaving(true);
    try { onSaved((await uncertainRulesApi.update(game.id, rule.id, { ...uncertainRuleInput(draft), ...editVersion(rule) })).uncertainRule); }
    catch (error) {
      showToast(questionWriteError(error, '儲存失敗，請稍後再試。'), 'error');
    }
    finally { setSaving(false); }
  };
  return <div className="modal-backdrop uncertain-rule-editor-backdrop" role="presentation">
    <form className="modal uncertain-rule-editor" role="dialog" aria-modal="true" aria-labelledby="uncertain-rule-editor-title" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="modal-heading"><h2 id="uncertain-rule-editor-title">編輯不確定的規則</h2><button type="button" aria-label="關閉" onClick={onClose}>×</button></div>
      <UncertainRuleFields value={draft} onChange={setDraft} editionOptions={editionOptions} variants={game.variants ?? []} autoFocus />
      <div className="confirm-dialog-actions"><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="submit" className="button primary" disabled={saving || !draft.question.trim()}>{saving ? '儲存中…' : '儲存'}</button></div>
    </form>
  </div>;
};
