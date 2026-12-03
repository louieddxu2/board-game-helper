import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { GameSearch } from '../components/GameSearch';
import { EMPTY_UNCERTAIN_RULE_DRAFT, UncertainRuleFields, type UncertainRuleDraft } from '../components/UncertainRuleFields';
import { useConfirm } from '../context/ConfirmContext';
import { useSession } from '../context/SessionContext';
import { useToast } from '../context/ToastContext';
import { usePageTitle } from '../hooks/usePageTitle';
import { api, ApiError } from '../lib/api';
import { collectEditionOptions, findEditionOption } from '../lib/editionOptions';
import { exactGameNameMatch } from '../lib/gameCatalog';
import { sitePageTitle } from '../lib/gameSeo';
import { localDb } from '../lib/localDb';
import { isIncompleteQuestion, questionDraftTarget, questionInputs, sameQuestionSubmission, type UncertainEntry } from '../lib/uncertainRuleDraft';
import { uncertainRulesApi } from '../lib/uncertainRulesApi';
import { MAX_UNCERTAIN_RULES_PER_RECORD, type ContributionQuota, type GameDetail, type GameSummary } from '../shared/types';
import type { UncertainSubmissionInput } from '../shared/submissionTypes';
import { useContributionDraftAutosave } from './useRuleDraftAutosave';
import { useFormFieldScroll } from './useFormFieldScroll';

const blankEntry = (): UncertainEntry => ({ id: crypto.randomUUID(), draft: EMPTY_UNCERTAIN_RULE_DRAFT, checked: false });

const clearAutomaticEdition = (entry: UncertainEntry): UncertainEntry => {
  if (!entry.automaticEdition) return entry;
  const { draft, automaticEdition } = entry;
  const selected = findEditionOption(draft.editionNotes, automaticEdition);
  return { ...entry, automaticEdition: undefined, draft: { ...draft, editionNotes: draft.editionNotes.filter((name) => name !== selected) } };
};

export const UncertainAddPage = () => {
  usePageTitle(sitePageTitle('記錄不確定的規則'));
  const [searchParams] = useSearchParams();
  const { user, canEdit, uncertainSubmissions } = useSession();
  return user && <UncertainAddForm key={`${user.id}:${searchParams}`} ownerId={user.id} trusted={Boolean(canEdit)}
    enabled={Boolean(uncertainSubmissions)} requestedGame={searchParams.get('game')} requestedName={searchParams.get('name')} />;
};

const UncertainAddForm = ({ ownerId, trusted, enabled, requestedGame, requestedName }: {
  ownerId: string; trusted: boolean; enabled: boolean; requestedGame: string | null; requestedName: string | null;
}) => {
  const navigate = useNavigate();
  const { confirm } = useConfirm();
  const { showToast } = useToast();
  const keepRecordFieldVisible = useFormFieldScroll('page');
  const [game, setGame] = useState<GameSummary>();
  const [gameQuery, setGameQuery] = useState(requestedName ?? '');
  const [englishName, setEnglishName] = useState('');
  const [detail, setDetail] = useState<GameDetail>();
  const [entries, setEntries] = useState<UncertainEntry[]>(() => [blankEntry()]);
  const [activeId, setActiveId] = useState(() => entries[0].id);
  // Only an entry just opened or added takes focus.
  const [focusId, setFocusId] = useState<string>();
  const [invalidId, setInvalidId] = useState<string>();
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const [draftReady, setDraftReady] = useState(false);
  const [draftReadError, setDraftReadError] = useState(false);
  const [draftReadAttempt, setDraftReadAttempt] = useState(0);
  const [quota, setQuota] = useState<ContributionQuota>();
  const [quotaFailed, setQuotaFailed] = useState(false);
  const [quotaAttempt, setQuotaAttempt] = useState(0);
  const lastSubmission = useRef<UncertainSubmissionInput | undefined>(undefined);
  const maxEntries = trusted ? MAX_UNCERTAIN_RULES_PER_RECORD : quota?.remainingRules ?? 0;
  const storedDraft = useMemo(() => ({ game, gameQuery, englishName, entries, activeId }), [game, gameQuery, englishName, entries, activeId]);
  const storage = useMemo(() => ({
    save: (snapshot: typeof storedDraft) => localDb.saveQuestionDraft(ownerId, { ...snapshot, lastSubmission: lastSubmission.current }),
    clear: () => localDb.clearQuestionDraft(ownerId),
  }), [ownerId]);
  const autosave = useContributionDraftAutosave(storedDraft, draftReady, storage);

  const selectGame = (selected: GameSummary) => {
    const { matchedVariantName, id, slug, displayName, englishName, ruleCount, updatedAt } = selected;
    setGame({ id, slug, displayName, englishName, ruleCount, updatedAt });
    setGameQuery(displayName);
    // The search result may supply an edition only for entries without a manual selection.
    setEntries((current) => current.map((entry) => {
      const next = clearAutomaticEdition(entry);
      if (!matchedVariantName || next.draft.editionNotes.length) return next;
      return { ...next, automaticEdition: matchedVariantName, draft: { ...next.draft, editionNotes: [matchedVariantName] } };
    }));
  };

  const reopenGamePicker = () => {
    setGame(undefined);
    setEnglishName('');
    setEntries((current) => current.map(clearAutomaticEdition));
  };

  useEffect(() => {
    let active = true;
    setDraftReadError(false);
    const requested = requestedGame ? api.game(requestedGame, false).then(result => result.game).catch(() => undefined) : undefined;
    void Promise.all([localDb.getQuestionDraft(ownerId), requested]).then(async ([draft, found]) => {
      if (!active) return;
      const isDifferentGame = found ? draft?.game?.id !== found.id
        : Boolean(!requestedGame && requestedName && draft?.gameQuery.trim() !== requestedName.trim());
      const hasContent = draft?.entries.some(entry => entry.draft.question.trim() || isIncompleteQuestion(entry));
      const keepDraft = draft && (!isDifferentGame || (hasContent && !await confirm({
        title: '改記另一款遊戲？', message: '這台裝置已留有另一款遊戲的問題草稿。',
        confirmLabel: '捨棄草稿並切換', cancelLabel: '繼續原草稿',
      })));
      if (!active) return;
      if (keepDraft && draft.entries.length) {
        lastSubmission.current = draft.lastSubmission;
        setGame(draft.game);
        setGameQuery(draft.gameQuery);
        setEnglishName(draft.englishName);
        setEntries(draft.entries);
        setActiveId(draft.entries.some(entry => entry.id === draft.activeId) ? draft.activeId : draft.entries[0].id);
      } else if (found) selectGame(found);
      setDraftReady(true);
    }).catch(() => { if (active) setDraftReadError(true); });
    return () => { active = false; };
  }, [confirm, draftReadAttempt, ownerId, requestedGame, requestedName]);

  useEffect(() => {
    if (trusted) return;
    let active = true;
    setQuotaFailed(false);
    void api.contributions('question').then(data => { if (active) setQuota(data.quota); })
      .catch(() => { if (active) setQuotaFailed(true); });
    return () => { active = false; };
  }, [trusted, ownerId, quotaAttempt]);

  useEffect(() => {
    setDetail(undefined);
    if (!game) return;
    let active = true;
    void api.game(game.id, false).then(({ game: found }) => { if (active) setDetail(found); }).catch(() => undefined);
    return () => { active = false; };
  }, [game?.id]);
  const editionOptions = useMemo(() => collectEditionOptions(detail?.rules ?? []), [detail]);

  const validEntries = entries.filter((entry) => entry.draft.question.trim());
  const incompleteEntry = entries.find(isIncompleteQuestion);
  const target = questionDraftTarget(storedDraft);
  const input = { ...target, rules: questionInputs(entries) };
  const canReplay = Boolean(lastSubmission.current && sameQuestionSubmission(lastSubmission.current, input));
  const setEntry = (entry: UncertainEntry, patch: Partial<UncertainEntry>) => {
    if (invalidId === entry.id && !isIncompleteQuestion({ ...entry, ...patch })) setInvalidId(undefined);
    setEntries((current) => current.map((item) => item.id === entry.id ? { ...item, ...patch } : item));
  };
  const updateDraft = (entry: UncertainEntry, draft: UncertainRuleDraft) => {
    const automaticEdition = entry.automaticEdition ? findEditionOption(draft.editionNotes, entry.automaticEdition) : undefined;
    setEntry(entry, { draft, automaticEdition });
  };
  const open = (id: string) => { setActiveId(id); setFocusId(id); };
  const addEntry = () => {
    if (entries.length >= maxEntries) return;
    const next = blankEntry();
    setEntries((current) => [...current, next]);
    open(next.id);
  };
  const removeEntry = (id: string) => {
    const remaining = entries.filter((entry) => entry.id !== id);
    const next = remaining.length ? remaining : [blankEntry()];
    setEntries(next);
    if (invalidId === id) setInvalidId(undefined);
    if (activeId === id) setActiveId(next[0].id);
  };

  const save = async () => {
    const typed = gameQuery.trim();
    if (submitting.current || (!game && !typed)) return;
    if (incompleteEntry) {
      setInvalidId(incompleteEntry.id);
      if (activeId === incompleteEntry.id) questionRef.current?.focus();
      else open(incompleteEntry.id);
      return;
    }
    if (!validEntries.length || (!canReplay && validEntries.length > maxEntries)) return;
    submitting.current = true;
    setSaving(true);
    let queuedKey: string | undefined;
    let accepted = false;
    try {
      if (!game && !canReplay) {
        const found = exactGameNameMatch((await api.searchGames(typed, undefined, { includeGamesWithoutPublishedRules: true })).games, typed);
        if (found) { selectGame(found); showToast(`已選擇既有遊戲「${found.displayName}」，請確認後再送出。`, 'info'); return; }
        if (!trusted && !quota?.remainingGames) { showToast('目前無法建立新遊戲，請選擇既有遊戲。', 'info'); return; }
        if (!await confirm({ title: '建立新遊戲？', message: `將以「${typed}」建立新遊戲。在記下玩錯的規則之前，它不會出現在網站的搜尋與列表裡。`, confirmLabel: trusted ? '建立並儲存' : '建立並送出' })) return;
      }
      const previous = (await localDb.getPending(ownerId)).find(item => item.kind === 'question' && sameQuestionSubmission(item.payload, input));
      const idempotencyKey = (canReplay && lastSubmission.current?.idempotencyKey) || previous?.id || crypto.randomUUID();
      const submission = { ...input, idempotencyKey };
      lastSubmission.current = submission;
      await autosave.saveNow();
      await localDb.addPendingQuestion(ownerId, submission);
      queuedKey = idempotencyKey;
      const response = await uncertainRulesApi.create(target, input.rules, idempotencyKey, { expectedAuthorId: ownerId });
      accepted = true;
      await autosave.clear();
      await localDb.removePending(idempotencyKey);
      const count = response.uncertainRules.length;
      showToast(trusted
        ? (response.gameCreated ? `已建立遊戲並記下 ${count} 題不確定的規則` : `已記下 ${count} 題不確定的規則`)
        : `已送出 ${count} 題不確定的規則，等待審核。`);
      const first = response.uncertainRules[0]?.id;
      navigate(`/games/${encodeURIComponent(response.gameSlug)}${first ? `#question-${encodeURIComponent(first)}` : ''}`);
    } catch (error) {
      if (accepted) { showToast('伺服器已收到紀錄，本機清理未完成。再試一次會使用原本的送出紀錄。', 'info'); return; }
      if (error instanceof ApiError && [400, 403, 404, 409].includes(error.status)) {
        if (queuedKey && error.code !== 'submission_account_changed') await localDb.setPendingError(queuedKey, error.code).catch(() => undefined);
        if (error.code === 'submission_account_changed') { showToast('登入帳號已變更，記錄已留在原帳號的待送清單。', 'info'); return; }
        lastSubmission.current = undefined;
        await autosave.saveNow();
        if (!trusted) setQuotaAttempt(value => value + 1);
        showToast(error.code === 'PENDING_RULE_LIMIT_REACHED' ? '未審核問題已達上限。' : error.code === 'PENDING_GAME_LIMIT_REACHED'
          ? '未審核遊戲已達上限。' : '無法送出，請確認內容與權限後再試。', 'error');
      } else {
        showToast(queuedKey ? '暫時無法送出，已保留在此裝置待重試。' : '未能送出，請稍後再試。', 'error');
      }
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const action = trusted ? '儲存' : '送出';
  if (!draftReady) return <section className="add-page narrow-page" aria-busy={!draftReadError}>
    <header className="add-page-heading"><h1>記錄不確定的規則</h1></header>
    {draftReadError ? <div role="alert"><p>無法讀取這台裝置的草稿。</p><button type="button" className="button secondary"
      onClick={() => setDraftReadAttempt(value => value + 1)}>重新讀取草稿</button></div> : <p>正在讀取草稿…</p>}
  </section>;

  return <section className="add-page narrow-page uncertain-add-page" onFocus={keepRecordFieldVisible} onClick={keepRecordFieldVisible}>
    <header className="add-page-heading"><h1>記錄不確定的規則</h1>
      {!trusted && <div className="add-page-actions"><Link className="text-action add-page-help-link" to="/contributions?kind=question">投稿說明</Link></div>}
    </header>
    {!trusted && quota && <div className="add-page-quota" aria-label="投稿額度"><span>未審核問題 {quota.pendingRules} / {quota.ruleLimit}</span><span>未審核遊戲 {quota.pendingGames} / {quota.gameLimit}</span></div>}
    {quotaFailed && <div role="alert"><p>暫時無法讀取投稿額度。</p><button type="button" className="text-action" onClick={() => setQuotaAttempt(value => value + 1)}>重試</button></div>}
    <div inert={saving} className={game ? 'record-game-fields two-columns' : 'record-game-fields'}>
      <div className="record-game-name-field">
        <div className="field-label-row"><span>遊戲名稱 *</span>{game && <button type="button" className="text-action" onClick={reopenGamePicker}>重新選擇</button>}</div>
        {game ? <input value={game.displayName} readOnly aria-label="遊戲名稱" /> : <GameSearch value={gameQuery} onChange={setGameQuery} onSelect={selectGame} includeGamesWithoutPublishedRules placeholder="搜尋或輸入遊戲名稱" />}
      </div>
      {game ? game.englishName && <label>英文名稱<input value={game.englishName} readOnly /></label>
        : gameQuery.trim() && <label>英文名稱（新遊戲可填）<input value={englishName} onChange={(event) => setEnglishName(event.target.value)} /></label>}
    </div>
    <div inert={saving} className="rule-input-list">
      <div className="list-heading"><h2>這次不確定的規則</h2><span>{validEntries.length} 題</span></div>
      {entries.map((entry, index) => <div className={`rule-input ${entry.id === activeId ? 'active' : 'collapsed'}`} key={entry.id}>
        <span className="rule-number">{index + 1}</span>
        {entry.id === activeId ? <div className="uncertain-entry-fields">
          <UncertainRuleFields value={entry.draft} onChange={(draft) => updateDraft(entry, draft)} editionOptions={editionOptions} variants={detail?.variants ?? []}
            autoFocus={entry.id === focusId} questionRef={questionRef} questionError={entry.id === invalidId ? `第 ${index + 1} 題還沒填問題` : undefined} />
          <label className="checkbox-row"><input type="checkbox" checked={entry.checked} onChange={(event) => setEntry(entry, { checked: event.target.checked })} />已查過BGG無答案</label>
        </div> : <button type="button" className="rule-input-summary" onClick={() => open(entry.id)}>{entry.draft.question.trim() || '新增不確定的問題'}</button>}
        <button type="button" className="remove-button" onClick={() => removeEntry(entry.id)} aria-label={`移除第 ${index + 1} 題`}>×</button>
      </div>)}
      {entries.length < maxEntries && <button type="button" className="add-row-button" onClick={addEntry}>＋新增一題</button>}
    </div>
    <div className="sticky-submit">
      <button type="button" className="button secondary mobile-cancel-btn" disabled={saving} onClick={() => navigate(-1)}>取消</button>
      <p className="submit-info-text">{!enabled ? '只有管理員看得到不確定的規則。'
        : trusted ? '這次記錄會顯示給登入會員。' : quota?.remainingRules === 0 ? '未審核問題已達上限。' : '審核通過後，其他登入會員可看到這次投稿。'}</p>
      <button className="button primary save-button" type="button" disabled={saving || (!canReplay && (!maxEntries || validEntries.length > maxEntries))
        || (!validEntries.length && !incompleteEntry) || (!game && !gameQuery.trim())} onClick={() => void save()}>
        {saving ? `${action}中…` : validEntries.length ? `${action} ${validEntries.length} 題` : action}
      </button>
    </div>
    {autosave.status === 'error' && <p className="form-error" role="alert">暫時無法儲存本機草稿。<button type="button" className="text-action" onClick={() => void autosave.saveNow()}>重試</button></p>}
  </section>;
};
