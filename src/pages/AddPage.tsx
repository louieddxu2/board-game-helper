import { usePageTitle } from '../hooks/usePageTitle';
import { sitePageTitle } from '../lib/gameSeo';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { GameSearch } from '../components/GameSearch';
import { EditionInput } from '../components/EditionInput';
import { PlayerCountInput } from '../components/PlayerCountInput';
import { TagInput } from '../components/TagInput';
import { RuleCategoryInput } from '../components/RuleCategoryInput';
import { ExistingRulesDrawer } from '../components/ExistingRulesDrawer';
import { useSession } from '../context/SessionContext';
import { FirstLoginNickname } from '../components/FirstLoginNickname';
import { GoogleSignIn } from '../components/GoogleSignIn';
import { useConfirm } from '../context/ConfirmContext';
import { useToast } from '../context/ToastContext';
import { ApiError, api } from '../lib/api';
import { collectEditionOptions, mergeEditionOptions } from '../lib/editionOptions';
import { exactGameNameMatch } from '../lib/gameCatalog';
import { localDb, type DraftRecord } from '../lib/localDb';
import { parseRuleDraftImport } from '../lib/ruleDraftImport';
import { hydrateRuleTags } from '../lib/tagHydration';
import { hasRuleDraftContent, ruleDraftSummary } from '../lib/ruleDraftSummary';
import { includeEstablishedRuleLinks, suggestRuleLinks } from '../lib/ruleLinkSuggestions';
import { locateRuleLinks, MAX_RULE_LINKS, rebaseRuleLinks, type RuleLink } from '../shared/ruleLinks';
import { useRuleDraftAutosave } from './useRuleDraftAutosave';
import zhTWCopy from '../content/zh-TW.json';
import { useWorkspaceBrowserBack } from '../workspace/useWorkspaceBrowserBack';
import { uiHistory } from '../workspace/uiHistory';
import type { ContributionQuota, FlowStage, GameDetail, GameSummary, GameVariantSummary, RuleCard, RuleCategory, SubmissionInput, TagSelection } from '../shared/types';

const NO_EXISTING_RULES: RuleCard[] = [];

type RuleInput = {
  id: string;
  statement: string;
  ruleLinks?: RuleLink[];
  commonMistake?: string;
  details?: string;
  flowStage?: FlowStage;
  categories?: RuleCategory[];
  playerCounts?: number[];
  editionNotes?: string[];
  sourceLabel?: string;
  sourceUrl?: string;
  tagSelections?: TagSelection[];
  tagNames?: string[];
};

const blankRule = (): RuleInput => ({ id: crypto.randomUUID(), statement: '' });
export const AddPage = () => {
  usePageTitle(sitePageTitle('記錄玩錯的規則'));
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, canEdit, isAdmin, loading } = useSession();
  const { confirm } = useConfirm();
  const { showToast } = useToast();
  const [game, setGame] = useState<GameSummary>();
  const [gameQuery, setGameQuery] = useState('');
  const [gameEditionOptions, setGameEditionOptions] = useState<{ gameId: string; options: string[]; variants: GameVariantSummary[] }>();
  // The selected game's published rules, already loaded with it, for the side panel that compares drafts against them.
  const [existingRules, setExistingRules] = useState<{ gameId: string; rules: RuleCard[] }>();
  const [existingRulesOpen, setExistingRulesOpen] = useState(false);
  const [linkDraftId, setLinkDraftId] = useState<string>();
  const [comparedDrafts, setComparedDrafts] = useState<Record<string, { statement: string; gameId: string }>>({});
  const [englishName, setEnglishName] = useState('');
  const [rules, setRules] = useState<RuleInput[]>([blankRule()]);
  const [activeRuleId, setActiveRuleId] = useState(() => rules[0].id);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [draftReady, setDraftReady] = useState(false);
  const [draftReadAttempt, setDraftReadAttempt] = useState(0);
  const [draftReadError, setDraftReadError] = useState(false);
  const [recentGames, setRecentGames] = useState<Array<{ id: string; slug: string; displayName: string; englishName?: string }>>([]);
  const [quota, setQuota] = useState<ContributionQuota>();
  const [pasteImportOpen, setPasteImportOpen] = useState(false);
  const [pasteImportText, setPasteImportText] = useState('');
  // Signing in happens on this page; a new account first sees the optional nickname step, then the form.
  const [firstLogin, setFirstLogin] = useState<{ googleName?: string } | null>(null);
  const closePasteImport = () => {
    setPasteImportOpen(false);
    setPasteImportText('');
    setError('');
  };
  useWorkspaceBrowserBack({ active: pasteImportOpen, onBack: closePasteImport });
  const inputRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  // A new or reopened rule field only exists after the next render; focus it in that commit, still inside the tap.
  const focusRuleAfterRender = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = focusRuleAfterRender.current;
    if (!id) return;
    focusRuleAfterRender.current = null;
    const input = inputRefs.current[id];
    if (!input) return;
    input.focus({ preventScroll: true });
    const field = input.closest('.rule-input-statement');
    if (!field) return;
    const bounds = field.getBoundingClientRect();
    if (!bounds.height) return;
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? window.innerHeight);
    const submit = input.closest('.add-page')?.querySelector('.sticky-submit');
    const submitPosition = submit && getComputedStyle(submit).position;
    const visibleBottom = submit && (submitPosition === 'fixed' || submitPosition === 'sticky')
      ? Math.min(bottom, submit.getBoundingClientRect().top) : bottom;
    // Focus alone can leave the label or the field behind the sticky submit bar.
    if (bounds.top < top + 10 || bounds.bottom > visibleBottom - 10) {
      window.scrollBy({ top: bounds.top - top - 12, behavior: 'instant' });
    }
  });
  const draftSnapshot = useMemo<Omit<DraftRecord, 'id'>>(() => ({
    game: game ? { id: game.id, slug: game.slug, displayName: game.displayName, englishName: game.englishName } : undefined,
    gameQuery, englishName, rules, updatedAt: Date.now(),
  }), [game, gameQuery, englishName, rules]);
  const draftStorage = useRuleDraftAutosave(draftSnapshot, Boolean(user) && draftReady);
  const draftReadyRef = useRef(draftReady);
  draftReadyRef.current = draftReady;
  const selectedGameId = game?.id;
  const shownExistingRules = existingRules && existingRules.gameId === selectedGameId ? existingRules.rules : NO_EXISTING_RULES;
  const linkSuggestions = useMemo(() => Object.fromEntries(Object.entries(comparedDrafts)
    .filter(([, comparison]) => comparison.gameId === selectedGameId)
    .map(([id, comparison]) => [id, suggestRuleLinks(comparison.statement, shownExistingRules)])), [comparedDrafts, selectedGameId, shownExistingRules]);
  const suggestedLinksFor = (rule: RuleInput) => comparedDrafts[rule.id]?.statement === rule.statement ? linkSuggestions[rule.id] ?? [] : [];
  const draftsForComparison = useMemo(() => rules.map((rule) => ({
    statement: rule.statement, tags: (rule.tagSelections ?? []).map((tag) => tag.name),
  })), [rules]);
  const isGeneralContributor = Boolean(user && !canEdit);
  const remainingRules = quota?.remainingRules ?? 0;
  const remainingGames = quota?.remainingGames ?? 0;
  const quotaLimitMessage = '已達本次可新增上限，請查看右上方的投稿說明。';
  const gameSelectionMessage = '你目前無法建立新遊戲，請先選擇一款既有遊戲。詳情請查看右上方的投稿說明。';
  const ruleEntryLocked = isGeneralContributor && (!quota || remainingRules === 0 || (!game && remainingGames === 0));
  const ruleEntryMessage = !quota || remainingRules === 0 ? quotaLimitMessage : gameSelectionMessage;
  const maxRuleInputs = canEdit ? 20 : remainingRules;

  const selectGame = (selected: GameSummary) => {
    const { matchedVariantName, ...baseGame } = selected;
    setGame(baseGame);
    setGameQuery(baseGame.displayName);
    setEnglishName(baseGame.englishName ?? '');
    if (selectedGameId && selectedGameId !== baseGame.id) {
      setRules(current => current.map(rule => rule.ruleLinks?.length ? { ...rule, ruleLinks: undefined } : rule));
    }
    // Searching an expansion selects its base game; keep the expansion as the rules' edition.
    if (matchedVariantName) {
      setRules((current) => current.map((rule) => rule.editionNotes?.length ? rule : { ...rule, editionNotes: [matchedVariantName] }));
    }
  };

  useEffect(() => {
    if (!user || canEdit) { setQuota(undefined); return; }
    let active = true;
    void api.contributions().then((data) => { if (active) setQuota(data.quota); }).catch(() => {
      if (active) setError('暫時無法讀取投稿額度，請稍後再試。');
    });
    return () => { active = false; };
  }, [user?.id, canEdit]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setDraftReady(false);
    setDraftReadError(false);
    const restore = (draft: DraftRecord) => {
      setGame(draft.game ? { ...draft.game, ruleCount: 0, updatedAt: draft.updatedAt } : undefined);
      setGameQuery(draft.gameQuery);
      setEnglishName(draft.game?.englishName ?? draft.englishName ?? '');
      const restored = draft.rules.length ? draft.rules.map(rule => ({
        ...rule, tagSelections: rule.tagSelections ?? rule.tagNames?.map(name => ({ name })) ?? [], tagNames: undefined,
        editionNotes: rule.editionNotes ?? (rule.editionNote ? [rule.editionNote] : []),
        sourceLabel: rule.sourceLabel ?? draft.sourceLabel, sourceUrl: rule.sourceUrl ?? draft.sourceUrl,
      })) : [blankRule()];
      setRules(restored);
      setActiveRuleId(restored[0].id);
    };
    const readDraft = async () => {
      // A search-parameter navigation can reuse this editor before its debounce fires.
      if (draftReadyRef.current && !await draftStorage.saveNow()) {
        if (active) {
          setError('最新草稿尚未儲存，已保留目前編輯內容，請先重試儲存。');
          setDraftReady(true);
        }
        return null;
      }
      return localDb.getDraft();
    };
    void Promise.all([readDraft(), localDb.recentGames().catch(() => [])]).then(async ([draft, recent]) => {
      if (!active || draft === null) return;
      setRecentGames(recent);
      const requestedGame = searchParams.get('game');
      const nameParam = searchParams.get('name') || searchParams.get('gameName');
      const hasDraft = draft && (draft.game || draft.gameQuery.trim() || hasRuleDraftContent(draft));
      const sameIdentifier = requestedGame && [draft?.game?.id, draft?.game?.slug].includes(requestedGame);
      if (hasDraft && (!requestedGame && !nameParam || sameIdentifier)) {
        restore(draft);
        setDraftReady(true);
        return;
      }
      let requested: GameDetail | undefined;
      try { if (requestedGame) requested = (await api.game(requestedGame, false)).game; }
      catch {
        if (!active) return;
        if (hasDraft) restore(draft);
        setError('暫時無法讀取指定遊戲，原草稿已保留。');
        setDraftReady(true);
        return;
      }
      if (!active) return;
      const sameGame = requested ? requested.id === draft?.game?.id
        : nameParam?.trim().toLocaleLowerCase() === (draft?.game?.displayName || draft?.gameQuery)?.trim().toLocaleLowerCase();
      if (hasDraft && !sameGame && hasRuleDraftContent(draft)) {
        const discard = await confirm({ title: '已有其他遊戲的草稿',
          message: `${ruleDraftSummary(draft)}\n\n要捨棄這份草稿，改記錄「${requested?.displayName || nameParam}」嗎？`,
          confirmLabel: '捨棄舊稿並記錄', cancelLabel: '繼續舊稿', tone: 'danger' });
        if (!active) return;
        if (!discard) {
          restore(draft); setDraftReady(true);
          uiHistory.navigate(() => navigate('/add', { replace: true }));
          return;
        }
        try { await draftStorage.clear(); }
        catch {
          if (!active) return;
          restore(draft);
          setError('無法捨棄舊稿，已保留原內容。');
          setDraftReady(true);
          return;
        }
      } else if (hasDraft && sameGame) {
        restore(draft); setDraftReady(true); return;
      }
      if (!active) return;
      setGame(requested);
      setGameQuery(requested?.displayName || nameParam || '');
      setEnglishName(requested?.englishName || '');
      const firstRule = blankRule();
      setRules([firstRule]); setActiveRuleId(firstRule.id);
      setDraftReady(true);
    }).catch(() => {
      if (active) setDraftReadError(true);
    });
    return () => { active = false; };
  }, [searchParams, user?.id, draftReadAttempt, confirm, draftStorage.clear, draftStorage.saveNow, navigate]);

  useEffect(() => {
    if (!selectedGameId) { setGameEditionOptions(undefined); return; }
    let active = true;
    const gameId = selectedGameId;
    const applyOptions = ({ game: detail }: { game: GameDetail }) => {
      if (!active) return;
      setGameEditionOptions({ gameId, options: collectEditionOptions(detail.rules), variants: detail.variants ?? [] });
      void hydrateRuleTags(detail.rules.filter((rule) => rule.status === 'published')).then((rules) => {
        if (active) setExistingRules({ gameId, rules });
      }).catch(() => undefined);
    };
    void api.game(gameId, canEdit, applyOptions).then(applyOptions).catch(() => undefined);
    return () => { active = false; };
  }, [selectedGameId, canEdit]);

  useEffect(() => {
    if (!pasteImportOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closePasteImport();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [pasteImportOpen]);

  const validRules = useMemo(() => rules.filter((rule) => rule.statement.trim()), [rules]);
  const editionOptions = useMemo(() => mergeEditionOptions(
    selectedGameId && gameEditionOptions?.gameId === selectedGameId ? gameEditionOptions.options : [],
    collectEditionOptions(rules),
  ), [selectedGameId, gameEditionOptions, rules]);
  const setRule = (id: string, patch: Partial<RuleInput>) => {
    if (ruleEntryLocked) { showToast(ruleEntryMessage, 'info'); return; }
    setRules((current) => current.map((rule) => rule.id === id ? { ...rule, ...patch } : rule));
  };
  const compareRuleLinks = (ruleId: string, statement: string) => {
    if (!selectedGameId) return;
    setComparedDrafts(current => current[ruleId]?.statement === statement && current[ruleId].gameId === selectedGameId
      ? current : { ...current, [ruleId]: { statement, gameId: selectedGameId } });
  };
  const toggleRuleLink = (draftId: string, link: RuleLink) => {
    setRules(current => current.map(rule => {
      if (rule.id !== draftId || !rule.statement.startsWith(link.text, link.start)) return rule;
      const links = locateRuleLinks(rule.statement, rule.ruleLinks);
      const existing = links.find(entry => entry.start === link.start);
      const others = links.filter(entry => entry.start !== link.start);
      if (existing?.targetRuleId === link.targetRuleId) return { ...rule, ruleLinks: others };
      if (others.length >= MAX_RULE_LINKS || !shownExistingRules.some(target => target.id === link.targetRuleId)) return rule;
      return { ...rule, ruleLinks: locateRuleLinks(rule.statement, [...others, link]) };
    }));
  };
  const selectedLinkDraft = rules.find(rule => rule.id === linkDraftId);
  const drawerLinks = selectedLinkDraft && locateRuleLinks(selectedLinkDraft.statement, selectedLinkDraft.ruleLinks);
  const linkDraft = selectedLinkDraft && drawerLinks ? {
    id: selectedLinkDraft.id, number: rules.indexOf(selectedLinkDraft) + 1, statement: selectedLinkDraft.statement,
    links: drawerLinks, suggestions: includeEstablishedRuleLinks(suggestedLinksFor(selectedLinkDraft), drawerLinks),
    onToggle: (link: RuleLink) => toggleRuleLink(selectedLinkDraft.id, link),
  } : undefined;
  const openExistingRules = (draftId?: string) => {
    setLinkDraftId(draftId);
    setExistingRulesOpen(true);
  };
  const addRuleAfter = (id?: string) => {
    if (ruleEntryLocked) { showToast(ruleEntryMessage, 'info'); return; }
    if (isGeneralContributor && rules.length >= maxRuleInputs) { showToast(quotaLimitMessage, 'info'); return; }
    const next = blankRule();
    setRules((current) => {
      if (!id) return [...current, next];
      const index = current.findIndex((rule) => rule.id === id);
      return [...current.slice(0, index + 1), next, ...current.slice(index + 1)];
    });
    setActiveRuleId(next.id);
    focusRuleAfterRender.current = next.id;
  };
  const removeRule = (id: string) => {
    const remaining = rules.filter((rule) => rule.id !== id);
    const next = remaining.length ? remaining : (isGeneralContributor && maxRuleInputs === 0 ? [] : [blankRule()]);
    setRules(next);
    if (activeRuleId === id && next[0]) setActiveRuleId(next[0].id);
  };

  const applyRuleDraftImport = async (text: string) => {
    try {
      const imported = parseRuleDraftImport(text);
      if (validRules.length && !await confirm({ title: '取代目前草稿？', message: `匯入的 ${imported.rules.length} 條規則會取代目前內容。`, confirmLabel: '匯入草稿' })) return;
      const importedGame = imported.game.id && imported.game.slug ? {
        id: imported.game.id,
        slug: imported.game.slug,
        displayName: imported.game.displayName,
        englishName: imported.game.englishName,
        ruleCount: 0,
        updatedAt: Date.now(),
      } : undefined;
      const importedRules = imported.rules.map((rule) => ({ ...rule, id: crypto.randomUUID(), tagSelections: rule.tagNames?.map((name) => ({ name })) ?? [], tagNames: undefined }));
      setGame(importedGame); setGameQuery(imported.game.displayName); setEnglishName(imported.game.englishName ?? '');
      setRules(importedRules); setActiveRuleId(importedRules[0]?.id ?? blankRule().id);
      setPasteImportText('');
      setPasteImportOpen(false);
      setError('');
    } catch (caught) { setError(caught instanceof Error ? caught.message : '無法匯入草稿。'); }
  };

  const importRuleDraft = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await applyRuleDraftImport(await file.text());
  };

  const importPastedRuleDraft = async () => {
    if (!pasteImportText.trim()) return;
    await applyRuleDraftImport(pasteImportText);
  };

  const submit = async () => {
    if (!user || validRules.length === 0 || saving || (!game && !gameQuery.trim())) return;
    if (isGeneralContributor && (validRules.length > remainingRules || (!game && remainingGames === 0))) {
      showToast(!game && remainingGames === 0 ? gameSelectionMessage : quotaLimitMessage, 'info');
      return;
    }
    setSaving(true); setError('');
    const payload: SubmissionInput = {
      ...(game ? { gameId: game.id } : { newGame: { displayName: gameQuery.trim(), englishName: englishName.trim() || undefined } }),
      idempotencyKey: crypto.randomUUID(),
      rules: validRules.map((rule) => ({
        statement: rule.statement.trim(), commonMistake: rule.commonMistake?.trim() || undefined,
        ...(game && rule.ruleLinks?.length ? {
          ruleLinks: locateRuleLinks(rule.statement.trim(), rule.ruleLinks.map(link => ({
            ...link, start: link.start - (rule.statement.length - rule.statement.trimStart().length),
          }))),
        } : {}),
        details: rule.details?.trim() || undefined, flowStage: rule.flowStage,
        categories: rule.categories, playerCounts: rule.playerCounts, editionNotes: rule.editionNotes,
        sourceLabel: rule.sourceLabel?.trim() || undefined, sourceUrl: rule.sourceUrl?.trim() || undefined,
        tagIds: rule.tagSelections?.flatMap((tag) => tag.id ? [tag.id] : []),
        newTagNames: rule.tagSelections?.flatMap((tag) => tag.id ? [] : [tag.name]),
      })),
    };
    let queued = false;
    try {
      await localDb.addPending(user.id, payload);
      queued = true;
      const result = await api.submit(payload);
      await Promise.all([localDb.removePending(payload.idempotencyKey), draftStorage.clear(), localDb.invalidateHome(), localDb.invalidateGame(result.gameId)]);
      if (result.quota) setQuota(result.quota);
      const firstRule = result.ruleIds?.[0];
      uiHistory.navigate(() => navigate(`/games/${result.gameSlug}${firstRule ? `#rule-${firstRule}` : ''}`, { state: { justAdded: validRules.length, addedRuleIds: result.ruleIds ?? [] } }));
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'PENDING_RULE_LIMIT_REACHED') setError(quotaLimitMessage);
      else if (caught instanceof ApiError && caught.code === 'PENDING_GAME_LIMIT_REACHED') setError(gameSelectionMessage);
      else if (caught instanceof ApiError && caught.code === 'invalid_rule_link_target' && game) {
        await localDb.removePending(payload.idempotencyKey).catch(() => undefined);
        const gameId = game.id;
        const applyRules = async ({ game: detail }: { game: GameDetail }) => {
          const rules = await hydrateRuleTags(detail.rules.filter(rule => rule.status === 'published'));
          setExistingRules(current => current?.gameId === gameId ? { gameId, rules } : current);
        };
        void localDb.invalidateGame(gameId).then(() => api.game(gameId, canEdit, applyRules)).then(applyRules).catch(() => undefined);
        setError('有關聯規則目前無法使用。請開啟「關聯規則」移除無法查看的連結，再送出。');
      } else if (caught instanceof ApiError && caught.status === 401) setError('登入狀態已失效，請重新登入後再送出。');
      else setError(queued ? '尚未成功同步，內容已保留在這台裝置，請稍後再試。' : '目前無法儲存本機備份，尚未送出。請保留此頁或先複製內容。');
    } finally { setSaving(false); }
  };

  const requestSubmit = async () => {
    if (!game && gameQuery.trim()) {
      // A typed catalog name selects that game; only a name the catalog lacks creates a new game.
      const typed = gameQuery.trim();
      let matched: GameSummary | undefined;
      try { matched = exactGameNameMatch((await api.searchGames(typed, undefined, { includeGamesWithoutPublishedRules: true })).games, typed); }
      catch { matched = undefined; }
      if (matched) {
        selectGame(matched);
        showToast(`已選擇既有遊戲「${matched.displayName}」，請確認後再送出。`, 'info');
        return;
      }
    }
    if (!game && gameQuery.trim() && !await confirm({ title: '建立新遊戲？', message: `將以「${gameQuery.trim()}」建立新遊戲並投稿規則。`, confirmLabel: '建立並投稿' })) return;
    await submit();
  };

  const handleCancel = async () => {
    const hasContent = validRules.some((rule) => rule.statement.trim() || rule.commonMistake?.trim()) || Boolean(game || gameQuery.trim());
    if (hasContent) {
      const result = await confirm({ title: '離開草稿？', message: draftStorage.status === 'saved' ? '草稿已自動儲存在這台裝置。' : '離開前會先儲存最新草稿；儲存失敗時會保留目前編輯畫面。', confirmLabel: '離開', cancelLabel: '繼續編輯', discardLabel: '捨棄草稿' });
      if (!result) return;
      if (result === 'discard') {
        setDraftReady(false);
        try {
          await draftStorage.clear();
        } catch {
          setError('無法清除草稿，請稍後再試。');
          setDraftReady(true);
          return;
        }
      } else if (!await draftStorage.saveNow()) {
        setError('草稿儲存失敗，請先重試或複製內容後再離開。');
        return;
      }
    }
    uiHistory.navigate(() => navigate('/', { replace: true }));
  };

  if (firstLogin && user) return <section className="add-page narrow-page">
    <header className="add-page-heading"><h1>記錄玩錯的規則</h1></header>
    <div className="account-card"><h2 style={{ marginTop: 0 }}>登入完成</h2><FirstLoginNickname googleName={firstLogin.googleName} onDone={() => setFirstLogin(null)} /></div>
  </section>;

  if (!loading && !user) return <section className="add-page narrow-page">
    <header className="add-page-heading"><h1>記錄玩錯的規則</h1></header>
    <div className="account-card"><h2 style={{ marginTop: 0, fontSize: 'clamp(1rem, 5vw, 1.5rem)', whiteSpace: 'nowrap' }}>登入後可（有限度地）建立規則</h2>
      <GoogleSignIn onSignedIn={(isFirstLogin, googleName) => { if (isFirstLogin) setFirstLogin({ googleName }); }} />
    </div>
  </section>;

  if (!draftReady) return <section className="add-page narrow-page" aria-busy={!draftReadError}>
    <header className="add-page-heading"><h1>記錄玩錯的規則</h1></header>
    {draftReadError ? <div role="alert"><p>無法讀取這台裝置的草稿，尚未寫入任何新內容。</p><button type="button" className="button secondary" onClick={() => setDraftReadAttempt(value => value + 1)}>重新讀取草稿</button></div> : <p>正在讀取草稿…</p>}
  </section>;

  return <section className="add-page narrow-page">
    <header className="add-page-heading"><h1>記錄玩錯的規則</h1><div className="add-page-actions">
      {isGeneralContributor && <Link className="text-action add-page-help-link" to="/contributions">投稿說明</Link>}
      {isAdmin && <button type="button" className="button secondary rule-draft-import" onClick={() => { setError(''); setPasteImportOpen(true); }}>匯入 JSON</button>}
    </div></header>
    {/* The title row is the same for every role; a contributor's quota sits on its own line beneath it. */}
    {isGeneralContributor && quota && <div className="add-page-quota" aria-label="投稿額度"><span>未審核規則 {quota.pendingRules} / {quota.ruleLimit}</span><span>未審核遊戲 {quota.pendingGames} / {quota.gameLimit}</span></div>}
    {isAdmin && pasteImportOpen && <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="rule-draft-paste-title" onClick={(event) => { if (event.target === event.currentTarget) closePasteImport(); }}>
      <div className="modal rule-draft-import-modal">
        <div className="modal-heading"><h2 id="rule-draft-paste-title">貼上 JSON</h2><button type="button" onClick={closePasteImport} aria-label="關閉">×</button></div>
        <p className="rule-draft-paste-help">直接將 JSON 貼到下方文字框，再匯入到目前的紀錄內容。</p>
        <label>JSON<textarea autoFocus rows={12} value={pasteImportText} onChange={(event) => setPasteImportText(event.target.value)} spellCheck={false} /></label>
        <div className="rule-draft-import-options"><span>也可以</span><label className="button secondary rule-draft-file-import">選擇 JSON 檔案<input className="sr-only" type="file" accept="application/json,.json" onChange={(event) => void importRuleDraft(event)} /></label></div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="modal-actions"><button type="button" className="button secondary" onClick={closePasteImport}>取消</button><div><button type="button" className="button primary" disabled={!pasteImportText.trim()} onClick={() => void importPastedRuleDraft()}>匯入 JSON</button></div></div>
      </div>
    </div>}
    <div className={game ? 'record-game-fields two-columns' : 'record-game-fields'}>
      <div className="record-game-name-field">
        <div className="field-label-row"><span>遊戲名稱 *</span>{game && <button type="button" className="text-action" onClick={() => {
          setGame(undefined); setEnglishName('');
          setRules(current => current.map(rule => rule.ruleLinks?.length ? { ...rule, ruleLinks: undefined } : rule));
        }}>重新選擇</button>}</div>
        {game ? <input value={game.displayName} readOnly aria-label="遊戲名稱" /> : <GameSearch value={gameQuery} onChange={setGameQuery} onSelect={selectGame} includeGamesWithoutPublishedRules placeholder="搜尋或輸入遊戲名稱" />}
        {/* Offered only while the name is empty; once anything is typed or chosen the row is no longer useful. */}
        {!game && !gameQuery.trim() && recentGames.length > 0 && <div className="recent-game-chips"><span>最近：</span><div className="recent-game-chips-list" data-drag-scroll>{recentGames.slice(0, 6).map((recent) => <button type="button" key={recent.id} onClick={() => selectGame({ ...recent, ruleCount: 0, updatedAt: Date.now() })}>{recent.displayName}</button>)}</div></div>}
      </div>
      {/* A new game is named once; the English name shows for a chosen game, or when an import or older draft already carries one so nothing is sent unseen. */}
      {(game || englishName) && <label>英文名稱<input value={englishName} readOnly={Boolean(game)} onChange={(event) => setEnglishName(event.target.value)} /></label>}
    </div>
    <div className="rule-input-list">
      <div className="list-heading"><h2>這次玩錯的規則</h2>{shownExistingRules.length > 0 && <button type="button" className="existing-rules-open" onClick={() => openExistingRules()}>對照既有規則 <b>{shownExistingRules.length}</b></button>}</div>
      {ruleEntryLocked ? <button type="button" className="rule-entry-gate" onClick={() => showToast(ruleEntryMessage, 'info')}>
        {remainingRules === 0 ? '目前沒有可投稿的規則額度' : '請先選擇一款既有遊戲'}
        <small>{remainingRules === 0 ? '請查看右上方的投稿說明。' : '目前無法建立新遊戲，詳見右上方的投稿說明。'}</small>
      </button> : rules.map((rule, index) => {
        const active = activeRuleId === rule.id;
        const linkCount = rule.ruleLinks?.length ?? 0;
        const linkButton = (linkCount > 0 || suggestedLinksFor(rule).length > 0) && <button type="button" className="rule-links-action"
          aria-label={`第 ${index + 1} 條的關聯規則，${linkCount ? `已建立 ${linkCount} 條` : '有候選'}`} aria-haspopup="dialog" onClick={() => openExistingRules(rule.id)}>
          <span>關聯<br />規則</span><b aria-hidden="true">{linkCount || '?'}</b>
        </button>;
        return <div className={`rule-input ${active ? 'active' : 'collapsed'}`} key={rule.id}>
          <div className="rule-input-rail">
            <span className="rule-number">{index + 1}</span>
            {active && <button type="button" className="rule-remove-button" onClick={() => removeRule(rule.id)} aria-label={`移除第 ${index + 1} 條`}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                <path d="M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14M10 10v6m4-6v6" />
              </svg>
            </button>}
          </div>
          {active ? <div className="rule-input-fields">
            <div className="rule-input-statement">
              <label htmlFor={`rule-${rule.id}`}>{zhTWCopy.terms.correctRule} *</label>
              <textarea id={`rule-${rule.id}`} ref={(node) => { inputRefs.current[rule.id] = node; }} rows={2} value={rule.statement}
                onBlur={(event) => compareRuleLinks(rule.id, event.currentTarget.value)}
                onChange={(event) => {
                  const statement = event.target.value;
                  setRule(rule.id, { statement, ...(rule.ruleLinks?.length ? { ruleLinks: rebaseRuleLinks(rule.statement, statement, rule.ruleLinks) } : {}) });
                }} />
            </div>
            <label>{zhTWCopy.terms.mistakeSituation}<textarea rows={2} value={rule.commonMistake ?? ''} onChange={(event) => setRule(rule.id, { commonMistake: event.target.value })} /></label>
            <label>補充說明<textarea rows={2} value={rule.details ?? ''} onChange={(event) => setRule(rule.id, { details: event.target.value })} /></label>
            <TagInput value={rule.tagSelections ?? []} onChange={(tagSelections) => setRule(rule.id, { tagSelections })} canCreate={isAdmin} label="標籤" detectionInput={{ statement: rule.statement, commonMistake: rule.commonMistake, details: rule.details }} />
            <RuleCategoryInput value={rule.categories ?? []} onChange={(categories) => setRule(rule.id, { categories })} />
            <PlayerCountInput value={rule.playerCounts ?? []} onChange={(playerCounts) => setRule(rule.id, { playerCounts })} />
            <EditionInput value={rule.editionNotes ?? []} options={editionOptions}
              variants={selectedGameId && gameEditionOptions?.gameId === selectedGameId ? gameEditionOptions.variants : []}
              onChange={(editionNotes) => setRule(rule.id, { editionNotes })} />
            <div className="two-columns"><label>來源名稱<input value={rule.sourceLabel ?? ''} onChange={(event) => setRule(rule.id, { sourceLabel: event.target.value })} /></label><label>資料網址<input type="url" value={rule.sourceUrl ?? ''} onChange={(event) => setRule(rule.id, { sourceUrl: event.target.value })} /></label></div>
          </div> : <button type="button" className="rule-input-summary" onClick={() => { setActiveRuleId(rule.id); focusRuleAfterRender.current = rule.id; }}>{rule.statement.trim() || `新增${zhTWCopy.terms.correctRule}`}</button>}
          {linkButton}
        </div>;
      })}
      <button type="button" className="add-row-button" onClick={() => addRuleAfter()}>＋新增一條規則</button>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <p className="submission-privacy-note">投稿會公開；帳號資料處理請見 <Link to="/privacy">隱私與資料說明</Link>。</p>
    <ExistingRulesDrawer open={existingRulesOpen && (shownExistingRules.length > 0 || Boolean(linkDraft))} gameName={game?.displayName ?? ''} rules={shownExistingRules}
      drafts={draftsForComparison} linkDraft={linkDraft} onClose={() => setExistingRulesOpen(false)} />
    <div className="sticky-submit"><button type="button" className="button secondary mobile-cancel-btn" onClick={() => void handleCancel()}>取消</button><p className={`submit-info-text draft-status-${draftStorage.status}`} role="status" aria-label="草稿儲存狀態">{draftStorage.status === 'error' ? <>草稿儲存失敗，最新內容尚未保留。<button type="button" className="text-action" onClick={() => void draftStorage.saveNow()}>重試儲存</button></> : draftStorage.status === 'saving' ? '草稿儲存中…' : `草稿已儲存於 ${new Date(draftStorage.savedAt!).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}`}</p><button className="button primary save-button" type="button" disabled={(!game && !gameQuery.trim()) || validRules.length === 0 || saving || ruleEntryLocked} onClick={() => void requestSubmit()}>{saving ? '送出中…' : `送出 ${validRules.length} 條規則`}</button></div>
  </section>;
};
