import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { uncertainRulePollApi, uncertainRulePollHref } from '../lib/uncertainRulePollApi';
import { RULE_CATEGORY_LABELS, type UncertainRuleOption, type UncertainRulePoll } from '../shared/types';
import { UNCERTAIN_RULE_PREFERENCE_LABEL } from './UncertainRuleFields';

const updateOption = (options: UncertainRuleOption[], option: UncertainRuleOption) => options.some(({ id }) => id === option.id)
  ? options.map((current) => current.id === option.id ? option : current)
  : [...options, option];

export const UncertainRulePollPanel = ({ ruleId, standalone = false }: { ruleId: string; standalone?: boolean }) => {
  const [poll, setPoll] = useState<UncertainRulePoll>();
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);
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

  if (loadError === 404) return <p role="alert">找不到這題，或這題尚未開放給你。</p>;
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
      } else if (error instanceof ApiError && error.code === 'poll_game_hidden') {
        setMessage('遊戲尚未公開，目前無法開放會員試投。');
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

  const share = () => run(async () => {
    const { shared } = await uncertainRulePollApi.share(ruleId, !poll.rule.pollShared);
    setPoll((current) => current && { ...current, rule: { ...current.rule, pollShared: shared } });
    setCopied(false);
  }, '更新試投權限失敗，請再試一次。');

  const copyLink = () => run(async () => {
    await navigator.clipboard.writeText(new URL(uncertainRulePollHref(ruleId), window.location.origin).href);
    setCopied(true);
  }, '複製連結失敗，請再試一次。');

  const settings = [
    ...(poll.rule.categories ?? []).map((category) => RULE_CATEGORY_LABELS[category]),
    ...(poll.rule.playerCounts?.length ? [`${poll.rule.playerCounts.join('、')} 人`] : []),
    ...(poll.rule.editionNotes ?? []),
  ];

  return <section className="uncertain-poll" aria-label="玩法投票" aria-busy={busy}>
    {standalone && <header className="uncertain-poll-heading">
      <Link className="text-action" to={`/games/${encodeURIComponent(poll.game.slug)}`}>{poll.game.displayName}</Link>
      <h1>{poll.rule.question}</h1>
      {poll.rule.details && <p>{poll.rule.details}</p>}
      {settings.length > 0 && <p className="muted">{settings.join('・')}</p>}
    </header>}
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
    <div className="uncertain-poll-actions">
      {poll.canAddOption && !draft && <button type="button" className="text-action" disabled={busy} onClick={() => setDraft({ statement: '' })}>新增玩法</button>}
      {poll.canManage && <button type="button" className="text-action" disabled={busy} onClick={() => void share()}>{poll.rule.pollShared ? '關閉會員試投' : '開放會員試投'}</button>}
      {poll.canManage && poll.rule.pollShared && <button type="button" className="text-action" disabled={busy} onClick={() => void copyLink()}>複製試投連結</button>}
      {copied && <small role="status">已複製試投連結</small>}
    </div>
    {message && <p className="form-error" role="alert">{message}</p>}
  </section>;
};
