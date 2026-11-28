import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { FavoriteLimitDialog } from '../components/FavoriteLimitDialog';
import { CompactRuleCard, RuleCard } from '../components/RuleCard';
import { RuleFilters } from '../components/RuleFilters';
import { useSession } from '../context/SessionContext';
import { useGamePageMeta } from '../hooks/useGamePageMeta';
import { useSiteMode } from '../hooks/useSiteMode';
import { useRuleFilters } from '../hooks/useRuleFilters';
import { useToast } from '../context/ToastContext';
import { api, ApiError, supersedeGameRefreshes } from '../lib/api';
import { writeHomeMode } from '../lib/homeMode';
import { localDb } from '../lib/localDb';
import { applyRuleImportance, updateRuleImportanceCount } from '../lib/ruleImportance';
import { canUserEditRule } from '../lib/rulePermissions';
import { hydrateRuleTags } from '../lib/tagHydration';
import type { PersonalHomeGame } from '../shared/types';
import type { RuleCard as RuleCardType, TagSummary } from '../shared/types';
import { ExternalResourcesDialog, GameEditor, RuleEditor } from './GamePageDialogs';
import { UncertainRulesPanel } from './UncertainRulesPanel';
import { useGameDetail } from './useGameDetail';

const NO_RULES: RuleCardType[] = [];

const estimateTitleWidthUnits = (title: string) => Math.max(1, Math.ceil(Array.from(title).reduce((total, character) => (
  total + (character === ' ' ? 0.35 : character.charCodeAt(0) <= 0x7f ? 0.6 : 1)
), 0)));

export const GamePage = () => {
  const { identifier = '' } = useParams();
  const location = useLocation();
  const { canEdit, user, isAdmin } = useSession();
  const uncertain = useSiteMode().mode === 'uncertain';
  const canEditRule = (rule: RuleCardType) => canUserEditRule(rule, user, isAdmin);
  const { showToast } = useToast();
  const { game, setGame, loading, error: gameError, reload: load } = useGameDetail(identifier, (location.state as { justAdded?: number } | null)?.justAdded);
  const [classificationTags, setClassificationTags] = useState<TagSummary[]>([]);
  const [editing, setEditing] = useState<RuleCardType>();
  const [editingGame, setEditingGame] = useState(false);
  const [externalResourcesOpen, setExternalResourcesOpen] = useState(false);
  const [favorite, setFavorite] = useState<boolean>();
  const [favoriteSaving, setFavoriteSaving] = useState(false);
  const [favoriteLimitGames, setFavoriteLimitGames] = useState<PersonalHomeGame[]>();
  const [removingFavoriteId, setRemovingFavoriteId] = useState<string>();
  const [importantRuleIds, setImportantRuleIds] = useState<string[]>([]);
  const [importanceReady, setImportanceReady] = useState(false);
  const [importanceSaving, setImportanceSaving] = useState<Set<string>>(new Set());
  const [expandedRuleId, setExpandedRuleId] = useState<string | null>(null);
  const handledRuleHash = useRef<string | undefined>(undefined);
  const autoExpandedRuleId = useRef<string | undefined>(undefined);
  const skipExpandScroll = useRef(false);

  const beginRuleEdit = async (rule: RuleCardType) => {
    const ordinary = Boolean(user && !user.roles.some((role) => role === 'editor' || role === 'admin'));
    const openLatestRule = async () => {
      try {
        const latestResponse = await api.ruleFresh(rule.id);
        const [latestRule] = await hydrateRuleTags([latestResponse]);
        setGame((current) => current ? {
          ...current,
          rules: current.rules.map((candidate) => candidate.id === latestRule.id ? latestRule : candidate),
        } : current);
        setEditing(latestRule);
      } catch {
        // Keep the cached page usable when the refresh is unavailable. The
        // server-side optimistic concurrency check still protects the save.
        setEditing(rule);
      }
    };
    if (!ordinary || rule.reviewStatus === 'pending') {
      await openLatestRule();
      return;
    }
    try {
      const { quota } = await api.contributions();
      if (quota.remainingRules < 1) {
        showToast('待審核額度已用完，無法修改這條規則。', 'info');
        return;
      }
      await openLatestRule();
    } catch {
      showToast('暫時無法確認待審核額度，請稍後再試。', 'error');
    }
  };

  useGamePageMeta(game, gameError === 'not-found');
  const navigate = useNavigate();
  useEffect(() => {
    // An expansion's address shows its base game; keep the base game's own address.
    if (game && identifier !== game.id && identifier !== game.slug) {
      navigate(`/games/${encodeURIComponent(game.slug)}${location.hash}`, { replace: true, state: location.state });
    }
  }, [game, identifier, location.hash, location.state, navigate]);
  useEffect(() => {
    setExpandedRuleId(null);
    setEditing(undefined);
    setEditingGame(false);
    setExternalResourcesOpen(false);
    setFavoriteLimitGames(undefined);
    setRemovingFavoriteId(undefined);
  }, [identifier]);
  useEffect(() => {
    let active = true;
    const applyTags = (data: { tags: TagSummary[] }) => { if (active) setClassificationTags(data.tags); };
    void api.tags(undefined, applyTags).then(applyTags).catch(() => undefined);
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!location.hash) {
      handledRuleHash.current = undefined;
      return;
    }
    if (!game || !location.hash.startsWith('#rule-')) return;
    const hashKey = `${game.id}:${location.hash}`;
    if (handledRuleHash.current === hashKey) return;
    try {
      const ruleId = decodeURIComponent(location.hash.slice('#rule-'.length));
      // A cached game can arrive before the newly posted rule it links to.
      if (!game.rules.some((rule) => rule.id === ruleId)) return;
      handledRuleHash.current = hashKey;
      setExpandedRuleId(ruleId);
    } catch {
      // Ignore malformed external hashes instead of crashing the page.
    }
  }, [game, location.hash]);
  useEffect(() => {
    if (!expandedRuleId) return;
    // A rule opened because it is the only filter result is already beside the filters;
    // scrolling there would move the page while the reader is still typing or tapping filters.
    if (skipExpandScroll.current) { skipExpandScroll.current = false; return; }
    const timer = window.setTimeout(() => {
      const element = document.getElementById(`rule-${expandedRuleId}`);
      if (!element) return;
      const isMobile = window.matchMedia('(max-width: 800px)').matches;
      element.scrollIntoView({ behavior: 'smooth', block: isMobile ? 'center' : 'start' });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [expandedRuleId]);
  useEffect(() => {
    if (!game || !user) return;
    const today = new Date().toISOString().slice(0, 10);
    const storageKey = `viewed:game:${game.id}`;
    if (localStorage.getItem(storageKey) !== today) {
      void api.recordView(game.id)
        .then(() => localStorage.setItem(storageKey, today))
        .catch(() => undefined);
    }
  }, [game?.id, user?.id]);
  useEffect(() => {
    if (!game || !user) { setFavorite(undefined); return; }
    let active = true;
    setFavorite(undefined);
    void api.favoriteStatus(game.id).then((result) => {
      if (active) setFavorite(result.favorite);
    }).catch(() => { if (active) setFavorite(false); });
    return () => { active = false; };
  }, [game?.id, user?.id]);
  useEffect(() => {
    if (!game || !user || !favorite) return;
    void api.markFavoriteSeen(game.id).catch(() => undefined);
  }, [game?.id, user?.id, favorite]);
  useEffect(() => {
    if (!game || !user) {
      setImportantRuleIds([]);
      setImportanceReady(false);
      return;
    }
    let active = true;
    setImportanceReady(false);
    const apply = (data: { ruleIds: string[] }) => {
      if (!active) return;
      setImportantRuleIds(data.ruleIds);
      setImportanceReady(true);
    };
    void api.ruleImportance(game.id, user.id, apply).then(apply).catch(() => {
      if (active) setImportanceReady(false);
    });
    return () => { active = false; };
  }, [game?.id, user?.id]);

  const filters = useRuleFilters(game?.rules ?? NO_RULES, classificationTags);
  const { togglePlayerCounts, toggleEdition, toggleTag, visibleRules } = filters;
  useEffect(() => {
    if (expandedRuleId && !visibleRules.some((rule) => rule.id === expandedRuleId)) {
      setExpandedRuleId(null);
    }
  }, [expandedRuleId, visibleRules]);
  // When filters narrow the list to one rule, open it. Collapsing it keeps it closed until the result changes.
  const onlyResultId = visibleRules.length === 1 && (game?.rules.length ?? 0) > 1 ? visibleRules[0].id : undefined;
  useEffect(() => {
    if (!onlyResultId) { autoExpandedRuleId.current = undefined; return; }
    if (autoExpandedRuleId.current === onlyResultId) return;
    autoExpandedRuleId.current = onlyResultId;
    setExpandedRuleId((current) => {
      if (current !== onlyResultId) skipExpandScroll.current = true;
      return onlyResultId;
    });
  }, [onlyResultId]);
  const toggleExpandedRule = (ruleId: string) => {
    setExpandedRuleId((current) => current === ruleId ? null : ruleId);
  };
  const justAdded = (location.state as { justAdded?: number } | null)?.justAdded;
  useEffect(() => {
    if (justAdded) showToast(`已經記下 ${justAdded} 條規則。下次開桌前，它們會在這裡等你。`);
  }, []); // 只在 mount 時執行一次
  const toggleFavorite = async () => {
    if (!game || !user || favoriteSaving) return;
    setFavoriteSaving(true);
    try {
      if (favorite) {
        await api.removeFavorite(game.id);
        setFavorite(false);
        showToast('已從我的收藏移除。');
      } else {
        const result = await api.addFavorite(game.id);
        setFavorite(true);
        if (result.wasFirst) writeHomeMode('personal');
        showToast(result.wasFirst ? '已加入收藏，下次回首頁會顯示在我的收藏。' : '已加入我的收藏。');
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'favorite_limit_reached') {
        try {
          const home = await api.personalHome();
          setFavoriteLimitGames(home.favorites);
        } catch { showToast('收藏暫時無法載入，請稍後再試。'); }
      } else showToast('收藏狀態暫時無法更新，請稍後再試。');
    } finally { setFavoriteSaving(false); }
  };
  const removeFavoriteForSpace = async (favoriteGame: PersonalHomeGame) => {
    if (removingFavoriteId) return;
    setRemovingFavoriteId(favoriteGame.id);
    try {
      await api.removeFavorite(favoriteGame.id);
      setFavoriteLimitGames(undefined);
      showToast(`已移除「${favoriteGame.displayName}」，現在可以收藏這款遊戲。`);
    } catch { showToast('暫時無法移除收藏，請稍後再試。'); }
    finally { setRemovingFavoriteId(undefined); }
  };
  const toggleRuleImportance = async (rule: RuleCardType) => {
    if (!game || !user || !importanceReady || importanceSaving.has(rule.id)) return;
    const wasImportant = importantRuleIds.includes(rule.id);
    const important = !wasImportant;
    const previousCount = rule.importanceCount ?? 0;
    const optimisticCount = Math.max(0, previousCount + (important ? 1 : -1));
    const nextRuleIds = applyRuleImportance(importantRuleIds, rule.id, important);
    setImportantRuleIds(nextRuleIds);
    setGame((current) => current ? { ...current, rules: updateRuleImportanceCount(current.rules, rule.id, optimisticCount) } : current);
    setImportanceSaving((current) => new Set(current).add(rule.id));
    try {
      const result = await api.setRuleImportance(rule.id, important);
      const confirmedRuleIds = applyRuleImportance(nextRuleIds, rule.id, result.important);
      setImportantRuleIds(confirmedRuleIds);
      setGame((current) => current ? { ...current, rules: updateRuleImportanceCount(current.rules, rule.id, result.count) } : current);
      await Promise.all([
        localDb.updateCachedRuleImportance(user.id, game.id, confirmedRuleIds),
        localDb.updateRuleImportanceCount(rule.id, result.count),
      ]);
    } catch {
      setImportantRuleIds((current) => applyRuleImportance(current, rule.id, wasImportant));
      setGame((current) => current ? { ...current, rules: updateRuleImportanceCount(current.rules, rule.id, previousCount) } : current);
      showToast('投票狀態暫時無法更新，請稍後再試。');
    } finally {
      setImportanceSaving((current) => { const next = new Set(current); next.delete(rule.id); return next; });
    }
  };
  if (!game && loading) return <section className="game-page"><header className="game-hero"><div><div className="skeleton-line title" style={{ width: '50%' }} /><div className="skeleton-line medium" /></div></header><div className="game-rules">{Array.from({ length: 4 }, (_, index) => (<div className="skeleton-card" key={index}><div className="skeleton-line title" /><div className="skeleton-line" /><div className="skeleton-line medium" /><div className="skeleton-line short" /></div>))}</div></section>;
  if (!game) return <section className="narrow-page">
    <h1>{gameError === 'not-found' ? '找不到這款遊戲' : '暫時無法載入遊戲'}</h1>
    {gameError !== 'not-found' && <p role="alert">請確認網路連線，或稍後再試。</p>}
    <div className="inline-actions">
      {gameError !== 'not-found' && <button type="button" className="button primary" onClick={() => void load()}>重新載入</button>}
      <Link to="/">回首頁搜尋</Link>
    </div>
  </section>;
  const addRuleHref = `/add?game=${encodeURIComponent(game.slug)}`;
  const titleWidthUnits = estimateTitleWidthUnits(game.displayName);
  const canRenameGame = canEdit
    ? isAdmin || game.reviewStatus !== 'not_required' || (!game.renameLocked && game.renameOwnerId === user?.id)
    : Boolean(user && game.reviewStatus === 'pending' && game.renameOwnerId === user.id);
  const titleActionWidth = (Number(Boolean(user)) + Number(canRenameGame)) * 48;
  return <section className="game-page">
    <header className="game-hero">
      <div className="game-hero-info">
        <div className="game-title-row" style={{ '--game-title-units': titleWidthUnits, '--game-title-actions': `${titleActionWidth}px` } as CSSProperties}>
          <h1>{game.displayName}</h1>
          {user && <button type="button" className={favorite ? 'game-favorite active' : 'game-favorite'} disabled={favoriteSaving} aria-pressed={Boolean(favorite)} aria-label={favoriteSaving ? '正在處理收藏' : favorite ? '取消收藏' : '收藏遊戲'} title={favorite ? '取消收藏' : '收藏遊戲'} onClick={() => void toggleFavorite()}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m12 3 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3-5.6-3-5.6 3 1.1-6.3L2.9 9.6l6.3-.9Z" /></svg>
          </button>}
          {canRenameGame && <button type="button" className="game-name-edit" aria-label="編輯遊戲名稱" title="編輯遊戲名稱" onClick={() => setEditingGame(true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m15 5 4 4M5 19l4-1 11-11a2.8 2.8 0 0 0-4-4L5 14Z" /></svg>
          </button>}
        </div>
        <div className="game-hero-meta">
          {game.englishName && <p className="english-name">{game.englishName}</p>}
          {canEdit && !canRenameGame && <span className="muted game-name-locked" title="已有其他作者參與，只有管理員可以修改遊戲名稱。" aria-label="遊戲名稱已鎖定">名稱已鎖定</span>}
          {canEdit && game.reviewStatus === 'pending' && <button type="button" className="game-review-action" onClick={() => void api.reviewGame(game.id).then(async (result) => {
            // Show the reviewed game now; a cached copy read during a reload would still be pending.
            setGame((current) => current ? { ...current, reviewStatus: result.reviewStatus, reviewedByNickname: result.reviewedByNickname, reviewedAt: result.reviewedAt } : current);
            supersedeGameRefreshes();
            await localDb.invalidateGame(game.id);
          }).catch((caught) => showToast(caught instanceof ApiError && caught.code === 'reviewer_nickname_required' ? '請先在帳號頁設定並公開顯示暱稱，才能完成審核。' : '審核失敗，請稍後再試。'))}>審核遊戲</button>}
        </div>
      </div>
      <div className="inline-actions game-hero-actions">
        <button type="button" className="button secondary game-resources-button" aria-label={`外部資源${(game.externalResources?.length ?? 0) > 0 ? `，共 ${game.externalResources?.length} 項` : ''}`} onClick={() => setExternalResourcesOpen(true)}>資源</button>
        {user && <Link className="button primary game-add-rule-button" to={addRuleHref}>＋記錄</Link>}
      </div>
    </header>
    {gameError && <div className="game-load-error" role="alert"><p>暫時無法更新，已保留目前內容。</p><button type="button" className="button secondary" onClick={() => void load()}>重新載入</button></div>}
    {uncertain ? <UncertainRulesPanel game={game} /> : <>
    <RuleFilters filters={filters} />
    <div className="game-rules compact-rules">
      {visibleRules.map((rule) => {
        const toggleExpanded = () => toggleExpandedRule(rule.id);
        if (expandedRuleId !== rule.id) {
          return <CompactRuleCard
            key={rule.id}
            rule={rule}
            searchPattern={filters.matches?.get(rule)}
            onToggleExpanded={toggleExpanded}
          />;
        }
        return <RuleCard
          key={rule.id}
          rule={rule}
          searchPattern={filters.matches?.get(rule)}
          gameName={game.displayName}
          showGameContext={false}
          ruleLinkHref={(targetRuleId) => game.rules.some(target => target.id === targetRuleId && target.status === 'published')
            ? `/games/${encodeURIComponent(game.slug)}#rule-${encodeURIComponent(targetRuleId)}` : undefined}
          onToggleExpanded={toggleExpanded}
          onTagClick={toggleTag}
          onPlayerCountsClick={togglePlayerCounts}
          onEditionClick={toggleEdition}
          onEdit={canEditRule(rule) ? () => void beginRuleEdit(rule) : undefined}
          importanceVoted={importantRuleIds.includes(rule.id)}
          importanceSaving={importanceSaving.has(rule.id)}
          onToggleImportance={user && importanceReady ? () => void toggleRuleImportance(rule) : undefined}
        />;
      })}
      {visibleRules.length === 0 && <div className="empty-state"><p>找不到符合目前條件的規則。</p>
        {filters.activePlayerCounts.length > 0 && <button type="button" className="text-action" onClick={filters.clearPlayerCounts}>移除人數篩選</button>}
      </div>}
    </div>
    </>}
    {game.aliases.length > 0 && <aside className="alias-box"><strong>也可以用這些名稱找到</strong><p>{game.aliases.join('・')}</p></aside>}
    {editing && <RuleEditor game={game} rule={editing} onClose={() => setEditing(undefined)} onSaved={async () => { setEditing(undefined); await load(); }} />}
    {editingGame && <GameEditor game={game} onClose={() => setEditingGame(false)} onSaved={async () => { setEditingGame(false); await load(); }} />}
    {externalResourcesOpen && <ExternalResourcesDialog game={game} canEdit={canEdit} userId={user?.id} isAdmin={isAdmin} onClose={() => setExternalResourcesOpen(false)} onChanged={() => load()} />}
    {favoriteLimitGames && <FavoriteLimitDialog games={favoriteLimitGames} busyId={removingFavoriteId}
      onRemove={(favoriteGame) => void removeFavoriteForSpace(favoriteGame)} onClose={() => setFavoriteLimitGames(undefined)} />}
  </section>;
};

export { RuleEditor } from './GamePageDialogs';
