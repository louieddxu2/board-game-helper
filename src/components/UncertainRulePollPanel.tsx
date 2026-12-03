import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../lib/api';
import { uncertainRulePollApi } from '../lib/uncertainRulePollApi';
import type { UncertainRuleOption, UncertainRulePoll } from '../shared/types';
import { UNCERTAIN_OPTION_LIMIT } from '../shared/contentTypes';
import { UNCERTAIN_RULE_PREFERENCE_LABEL } from './UncertainRuleFields';

const updateOption = (options: UncertainRuleOption[], option: UncertainRuleOption) => options.some(({ id }) => id === option.id)
  ? options.map((current) => current.id === option.id ? option : current)
  : [...options, option];

export const UncertainRulePollPanel = ({ ruleId }: { ruleId: string }) => {
  const [poll, setPoll] = useState<UncertainRulePoll>();
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [draft, setDraft] = useState<{ id?: string; statement: string }>();

  useEffect(() => {
    let active = true;
    uncertainRulePollApi.open(ruleId).then((result) => {
      if (active) { setPoll(result); setLoadError(undefined); }
    }).catch((error: unknown) => {
      if (active) setLoadError(error instanceof ApiError ? error.status : 0);
    });
    return () => { active = false; };
  }, [ruleId, attempt]);

  const retry = () => {
    setLoadError(undefined);
    setAttempt((value) => value + 1);
  };

  if (loadError === 404) return <p role="alert">這題已無法查看。</p>;
  if (loadError !== undefined) return <div role="alert"><p>玩法投票載入失敗。</p><button type="button" className="text-action" onClick={retry}>重新載入</button></div>;
  if (!poll) return <p role="status">載入玩法中…</p>;

  const run = async (action: () => Promise<void>, errorMessage: string) => {
    setBusy(true);
    setMessage('');
    try { await action(); }
    catch (error) {
      if (error instanceof ApiError && error.code === 'poll_vote_conflict') {
        setMessage('選項或你的投票已有更新，請再確認。');
        setPoll(undefined);
        retry();
      } else if (error instanceof ApiError && error.status === 404) {
        setPoll(undefined);
        setLoadError(404);
      } else if (error instanceof ApiError && error.code === 'uncertain_option_limit') {
        setMessage(`每題最多 ${UNCERTAIN_OPTION_LIMIT} 個玩法選項。`);
      } else {
        setMessage(errorMessage);
      }
    } finally { setBusy(false); }
  };

  const vote = (optionId: string) => run(async () => {
    const saved = await uncertainRulePollApi.vote(ruleId, poll.myOptionId, optionId === poll.myOptionId ? null : optionId);
    const counts = new Map(saved.counts.map(({ id, voteCount }) => [id, voteCount]));
    setPoll((current) => current && { ...current, myOptionId: saved.myOptionId, options: current.options.map((option) => ({
      ...option, voteCount: counts.get(option.id) ?? option.voteCount,
    })) });
  }, '投票儲存失敗，請再試一次。');

  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft?.statement.trim()) return;
    const id = draft.id ?? crypto.randomUUID();
    setDraft({ ...draft, id });
    void run(async () => {
      const { option } = await uncertainRulePollApi.add(ruleId, id, draft.statement);
      setPoll((current) => current && { ...current, options: updateOption(current.options, option) });
      setDraft(undefined);
    }, '玩法儲存失敗，請再試一次。');
  };

  const archive = (option: UncertainRuleOption) => run(async () => {
    const saved = await uncertainRulePollApi.archive(ruleId, option.id, !option.archived);
    setPoll((current) => current && { ...current, options: updateOption(current.options, saved.option) });
  }, '更新選項失敗，請再試一次。');

  const remove = (option: UncertainRuleOption) => run(async () => {
    await uncertainRulePollApi.remove(ruleId, option.id);
    setPoll(current => current && { ...current, options: current.options.filter(candidate => candidate.id !== option.id) });
  }, '目前無法移除這個選項，請重新載入確認票數。');

  return <section className="uncertain-poll" aria-label="玩法投票" aria-busy={busy}>
    {poll.options.length === 0 && <p className="muted">目前還沒有玩法選項。</p>}
    {poll.options.length > 0 && <ul className="uncertain-poll-options" aria-label="玩法選項">
      {poll.options.map((option) => {
        const selected = poll.myOptionId === option.id;
        return <li className={selected ? 'uncertain-poll-option is-selected' : 'uncertain-poll-option'} key={option.id}>
          <div className="uncertain-poll-statement">{option.statement}{option.archived && <small>已封存</small>}</div>
          <div className="uncertain-poll-actions">
            <button type="button" className={`button ${selected ? 'primary' : 'secondary'}`} aria-pressed={selected}
              aria-label={`${selected ? '撤回投票' : UNCERTAIN_RULE_PREFERENCE_LABEL}：${option.statement}，${option.voteCount} 票`}
              disabled={busy || (option.archived && !selected)} onClick={() => void vote(option.id)}>
              {selected ? '撤回投票' : UNCERTAIN_RULE_PREFERENCE_LABEL} <span>{option.voteCount} 票</span>
            </button>
            {poll.canManage && <button type="button" className="text-action" disabled={busy}
              aria-label={`${option.archived ? '恢復' : '封存'}玩法：${option.statement}`}
              onClick={() => void archive(option)}>{option.archived ? '恢復' : '封存'}</button>}
            {poll.canAddOption && option.id !== 'original' && option.voteCount === 0 && <button type="button" className="text-action"
              disabled={busy} aria-label={`移除玩法：${option.statement}`} onClick={() => void remove(option)}>移除</button>}
          </div>
        </li>;
      })}
    </ul>}
    {draft && <form className="uncertain-poll-form" onSubmit={add}>
      <label>玩法<textarea autoFocus rows={2} maxLength={2000} value={draft.statement} disabled={busy}
        onChange={(event) => setDraft({ statement: event.target.value })} /></label>
      <div className="uncertain-poll-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={() => setDraft(undefined)}>取消</button>
        <button type="submit" className="button primary" disabled={busy || !draft.statement.trim()}>儲存玩法</button>
      </div>
    </form>}
    {poll.canAddOption && !draft && <div>
      {poll.options.length < UNCERTAIN_OPTION_LIMIT
        ? <button type="button" className="text-action" disabled={busy} onClick={() => setDraft({ statement: '' })}>新增玩法</button>
        : <p className="muted">每題最多 {UNCERTAIN_OPTION_LIMIT} 個玩法選項。</p>}
    </div>}
    {message && <p className="form-error" role="alert">{message}</p>}
  </section>;
};
