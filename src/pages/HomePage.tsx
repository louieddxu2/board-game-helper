import { useContext, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { AdSlot } from '../components/AdSlot';
import { GameSearch } from '../components/GameSearch';
import { RuleCard } from '../components/RuleCard';
import { HomeRuleStack } from '../components/HomeRuleStack';
import { HomeFeaturedRail } from '../components/HomeFeaturedRail';
import { ExploreHomeHero } from '../components/ExploreHomeHero';
import { HomeRecentLink } from '../components/HomeRecentLink';
import { useSession } from '../context/SessionContext';
import { ToastContext } from '../context/ToastContext';
import { api } from '../lib/api';
import { homeContentKey } from '../lib/homeCache';
import { localDb } from '../lib/localDb';
import { hydrateRuleTags } from '../lib/tagHydration';
import { secondaryGameName } from '../lib/gameSecondaryName';
import { PersonalHomeCard } from '../components/PersonalHomeCard';
import { PwaInstallButton } from '../components/PwaInstallButton';
import { RecentGamesRail } from '../components/RecentGamesRail';
import { readHomeMode, resolveHomeMode, writeHomeMode, type HomeMode } from '../lib/homeMode';
import { useSiteMode } from '../hooks/useSiteMode';
import { HomeQuestionRail, RecentUncertainQuestions, useHomeQuestions } from './RecentUncertainQuestions';
import type { SiteMode } from '../lib/siteMode';
import type { HomePayload, HomeRecentGame, PersonalHomePayload, RuleCard as RuleCardModel } from '../shared/types';

// Lines of rule text a featured card shows; the rail window is sized to hold exactly that.
const RULE_WINDOW_LINES = 6;

// The count is the game's rules published on its newest rule's day, so the date says which day.
const recentAddedLabel = ({ addedOn, addedCount }: HomeRecentGame) =>
  `${Number(addedOn.slice(5, 7))}/${Number(addedOn.slice(8, 10))} 新增 ${addedCount} 條`;

const ExploreHome = ({ onShowPersonal, browseMode }: { onShowPersonal?: () => void; browseMode: SiteMode }) => {
  const navigate = useNavigate();
  const { user, canEdit } = useSession();
  const showRules = browseMode !== 'uncertain';
  const showQuestions = browseMode !== 'wrong';
  const questions = useHomeQuestions(showQuestions, true);
  const toastState = useContext(ToastContext);
  const showToast = toastState?.showToast;
  const [home, setHome] = useState<HomePayload>();
  const [draft, setDraft] = useState<{ game?: { displayName: string }; rules: Array<unknown> }>();
  const [catalogNames, setCatalogNames] = useState<Map<string, { englishName?: string; aliases?: string[] }>>(new Map());
  const [resolvedCards, setResolvedCards] = useState<(RuleCardModel & { gameName: string; gameSlug: string })[]>([]);
  const [resolvedRecentCards, setResolvedRecentCards] = useState<(RuleCardModel & { gameName: string; gameSlug: string })[]>([]);
  // Each featured game's next rules, stacked under its card in the rule window.
  const [resolvedMoreCards, setResolvedMoreCards] = useState<(RuleCardModel & { gameName: string; gameSlug: string })[]>([]);
  const [resolvingHome, setResolvingHome] = useState(false);
  const [homeError, setHomeError] = useState(false);
  const [rulesError, setRulesError] = useState(false);
  const [homeLoading, setHomeLoading] = useState(false);
  const [homeAttempt, setHomeAttempt] = useState(0);
  const [votedRuleIds, setVotedRuleIds] = useState<Set<string>>(new Set());
  const [savingRuleIds, setSavingRuleIds] = useState<Set<string>>(new Set());
  const homeGeneratedAt = useRef(0);
  const homeKey = useRef('');

  useEffect(() => {
    if (!showRules) return;
    let active = true;
    setHomeLoading(true);
    setHomeError(false);
    const adoptHome = (data: HomePayload, rendered = false) => {
      if (!active || data.generatedAt < homeGeneratedAt.current) return;
      const nextKey = homeContentKey(data);
      homeGeneratedAt.current = data.generatedAt;
      if (nextKey === homeKey.current) return;
      homeKey.current = nextKey;
      setHome(data);
      if (rendered) {
        setResolvedCards(data.featuredRules ?? []);
        setResolvedRecentCards(data.recentRules ?? []);
      }
    };
    void (async () => {
      const rendered = await localDb.getLatestHomeView().catch(() => undefined);
      if (rendered) adoptHome(rendered.data, true);
      const current = await api.home((updated) => adoptHome(updated));
      adoptHome(current);
    })().catch(() => { if (active) setHomeError(true); }).finally(() => { if (active) setHomeLoading(false); });
    return () => { active = false; };
  }, [showRules, homeAttempt]);

  useEffect(() => {
    if (!showRules) return;
    let active = true;
    void localDb.getDraft().then((value) => { if (active && value && value.rules.some((rule) => rule.statement)) setDraft(value); }).catch(() => undefined);
    // Aliases come only from a game list this device already keeps; the home page never downloads it for them.
    void localDb.getLatestGameCatalog().then((catalog) => {
      if (active && catalog) setCatalogNames(new Map(catalog.data.games.map(game => [game.slug, game])));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [showRules]);

  useEffect(() => {
    if (!showRules || !home) return;
    let active = true;
    setResolvingHome(true);
    const resolveFeatured = async () => {
      if (home.featuredRules?.length) return hydrateRuleTags(home.featuredRules);
      const rules: (RuleCardModel & { gameName: string; gameSlug: string })[] = [];
      for (const ref of home.featured ?? []) {
        if (ref?.ruleId) {
          try {
            const rule = (await api.rule(ref.ruleId, (updated) => {
              void hydrateRuleTags([{ ...updated.rule, gameName: ref.gameName, gameSlug: ref.gameSlug }]).then(([hydrated]) => {
                if (active) setResolvedCards((current) => current.map((item) => item.id === hydrated.id ? hydrated : item));
              });
            }))?.rule;
            if (rule) rules.push({ ...rule, gameName: ref.gameName, gameSlug: ref.gameSlug });
          } catch { /* retain the previous rendered snapshot while unavailable */ }
        }
      }
      return hydrateRuleTags(rules);
    };
    const resolveRecent = async () => {
      if (home.recentRules?.length) return hydrateRuleTags(home.recentRules);
      const rules: (RuleCardModel & { gameName: string; gameSlug: string })[] = [];
      for (const ruleId of home.recentRuleIds ?? []) {
        if (ruleId) {
          try {
            const rule = (await api.rule(ruleId, (updated) => {
              void hydrateRuleTags([{ ...updated.rule, gameName: updated.rule.gameName ?? '', gameSlug: updated.rule.gameSlug ?? '' }]).then(([hydrated]) => {
                if (active) setResolvedRecentCards((current) => current.map((item) => item.id === hydrated.id ? hydrated : item));
              });
            }))?.rule;
            if (rule) {
              let gName = rule.gameName;
              let gSlug = rule.gameSlug;
              if (!gName || !gSlug) {
                const cachedGame = await localDb.getCachedGame(rule.gameId).catch(() => undefined);
                if (cachedGame?.data) {
                  gName = gName || cachedGame.data.displayName;
                  gSlug = gSlug || cachedGame.data.slug;
                }
              }
              rules.push({ ...rule, gameName: gName ?? '', gameSlug: gSlug ?? '' });
            }
          } catch { /* retain the previous rendered snapshot while unavailable */ }
        }
      }
      return hydrateRuleTags(rules);
    };
    void Promise.all([resolveFeatured(), resolveRecent()]).then(async ([featuredRules, recentRules]) => {
      if (!active) return;
      const expectedFeatured = (home.featured ?? []).filter((ref) => ref.ruleId).length || home.featuredRules?.length || 0;
      const expectedRecent = home.recentRules?.length || (home.recentRuleIds ?? []).filter(Boolean).length;
      const featuredComplete = featuredRules.length === expectedFeatured;
      const recentComplete = recentRules.length === expectedRecent;
      setRulesError(!featuredComplete || !recentComplete);
      if (featuredComplete) setResolvedCards(featuredRules);
      if (recentComplete) setResolvedRecentCards(recentRules);
      // api.rule already caches what it reads from the server. These rules may come from the last
      // rendered snapshot, so writing them back would overwrite newer rule states, such as a review.
      if (featuredComplete && recentComplete) await localDb.cacheHomeView({ ...home, featuredRules, recentRules }).catch(() => undefined);
    }).catch(() => { if (active) setRulesError(true); }).finally(() => { if (active) setResolvingHome(false); });
    return () => { active = false; };
  }, [showRules, home, homeAttempt]);

  useEffect(() => {
    if (!showRules || !home) return;
    let active = true;
    const refs = (home.featured ?? []).flatMap((ref) => (ref.moreRuleIds ?? []).map((ruleId) => ({ ref, ruleId })));
    void Promise.all(refs.map(async ({ ref, ruleId }) => {
      try {
        const rule = (await api.rule(ruleId))?.rule;
        return rule ? { ...rule, gameName: ref.gameName, gameSlug: ref.gameSlug } : undefined;
      } catch { return undefined; /* an extra rule that fails to load is simply left out */ }
    })).then(async (loaded) => {
      const rules = await hydrateRuleTags(loaded.filter((rule): rule is NonNullable<typeof rule> => Boolean(rule)));
      if (!active) return;
      setResolvedMoreCards(rules);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [showRules, home]);

  const displayedFeaturedRules = resolvedCards.length > 0 ? resolvedCards : (home?.featuredRules ?? []);
  const hasHomeError = homeError || rulesError;
  const hasVisibleHome = displayedFeaturedRules.length > 0 || resolvedRecentCards.length > 0;

  // Only the featured cards carry the importance button; recent rules are plain links.
  const gameIdsKey = Array.from(new Set(displayedFeaturedRules.map((r) => r.gameId).filter(Boolean))).sort().join(',');
  const hideFeatured = Boolean(home) && !hasHomeError && !resolvingHome && displayedFeaturedRules.length === 0;
  const ruleRail = showRules && !hideFeatured;
  const featuredQuestions = showQuestions ? questions.data?.featured ?? [] : [];
  const showBothRails = ruleRail && featuredQuestions.length > 0;

  // Every width shows one window per game, as on a phone; wider screens show two or three side by side.
  const featuredGames = displayedFeaturedRules.filter((rule, index, rules) =>
    rules.findIndex(candidate => candidate.gameId === rule.gameId) === index);
  const altGameName = (rule: { gameName: string; gameSlug: string }) => {
    const known = catalogNames.get(rule.gameSlug);
    const englishName = home?.featured?.find(ref => ref.gameSlug === rule.gameSlug)?.gameEnglishName ?? known?.englishName;
    return secondaryGameName(rule.gameName, englishName, known?.aliases);
  };

  useEffect(() => {
    if (!showRules || !user || !gameIdsKey) {
      setVotedRuleIds(new Set());
      return;
    }
    let active = true;
    const gameIds = gameIdsKey.split(',').filter(Boolean);
    void Promise.all(gameIds.map((gameId) => api.ruleImportance(gameId, user.id))).then((results) => {
      if (!active) return;
      setVotedRuleIds(new Set(results.flatMap((r) => r.ruleIds)));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [showRules, user?.id, gameIdsKey]);

  const toggleRuleImportance = async (rule: RuleCardModel & { gameName: string; gameSlug: string }) => {
    if (!user) return;
    if (savingRuleIds.has(rule.id)) return;
    const wasVoted = votedRuleIds.has(rule.id);
    const nextVoted = !wasVoted;
    const previousCount = rule.importanceCount ?? 0;
    const optimisticCount = Math.max(0, previousCount + (nextVoted ? 1 : -1));
    const updateCount = (importanceCount: number) => {
      const update = (current: typeof resolvedCards) =>
        current.map(item => item.id === rule.id ? { ...item, importanceCount } : item);
      setResolvedCards(update);
      setResolvedRecentCards(update);
    };

    setVotedRuleIds((current) => {
      const next = new Set(current);
      if (nextVoted) next.add(rule.id); else next.delete(rule.id);
      return next;
    });
    updateCount(optimisticCount);
    setSavingRuleIds((current) => new Set(current).add(rule.id));

    try {
      const result = await api.setRuleImportance(rule.id, nextVoted);
      setVotedRuleIds((current) => {
        const next = new Set(current);
        if (result.important) next.add(rule.id); else next.delete(rule.id);
        return next;
      });
      updateCount(result.count);
      if (rule.gameId) {
        await localDb.updateRuleImportanceCount(rule.id, result.count).catch(() => undefined);
      }
    } catch {
      setVotedRuleIds((current) => {
        const next = new Set(current);
        if (wasVoted) next.add(rule.id); else next.delete(rule.id);
        return next;
      });
      updateCount(previousCount);
      showToast?.('投票狀態暫時無法更新，請稍後再試。');
    } finally {
      setSavingRuleIds((current) => {
        const next = new Set(current);
        next.delete(rule.id);
        return next;
      });
    }
  };

  return <>
    <ExploreHomeHero browseMode={browseMode} onShowPersonal={onShowPersonal} />
    {showRules && draft && canEdit && <section className="draft-banner">
      <div><small>未完成草稿</small><strong>{draft.game?.displayName ?? '尚未選擇遊戲'}・{draft.rules.length} 個輸入格</strong></div>
      <Link to="/add">繼續記錄 →</Link>
    </section>}
    {(ruleRail || featuredQuestions.length > 0) && <section id="discover" className="content-section home-rule-section home-discover-section" aria-label="近期常被查閱的遊戲">
      <div className="section-heading"><div><h2>近期常被查閱的遊戲</h2></div></div>
      {ruleRail && <>
        {showBothRails && <h3 className="home-rail-heading">玩錯的桌遊規則</h3>}
        {hasHomeError && <div className="content-load-error" role="alert"><p>{hasVisibleHome ? '首頁暫時無法更新，已保留目前內容。' : '首頁內容暫時無法載入，請再試一次。'}</p><button type="button" className="button secondary" disabled={homeLoading || resolvingHome} onClick={() => { setHomeLoading(true); setHomeError(false); setHomeAttempt(value => value + 1); }}>重新載入首頁內容</button></div>}
        <HomeFeaturedRail label={showBothRails ? '近期常被查閱的遊戲・玩錯的桌遊規則' : '近期常被查閱的遊戲'} previewLines={RULE_WINDOW_LINES}
          games={featuredGames.map(primary => {
            const gameHref = `/games/${primary.gameSlug}`;
            const candidates = [...resolvedMoreCards, ...displayedFeaturedRules, ...resolvedRecentCards];
            const rules = [primary, ...candidates.filter((rule, index) =>
              rule.gameId === primary.gameId && rule.id !== primary.id && rule.status === 'published'
              && candidates.findIndex(candidate => candidate.id === rule.id) === index)];
            const publishedRuleCount = home?.featured?.find(ref => ref.gameSlug === primary.gameSlug)?.publishedRuleCount;
            return {
              id: primary.id,
              name: primary.gameName,
              altName: altGameName(primary),
              href: gameHref,
              countLabel: publishedRuleCount === undefined ? undefined : `${publishedRuleCount} 條規則`,
              content: <HomeRuleStack gameHref={gameHref} publishedRuleCount={publishedRuleCount} cards={rules.map(rule => ({
                id: rule.id,
                href: `${gameHref}#rule-${encodeURIComponent(rule.id)}`,
                label: `查看完整規則：${rule.statement}`,
                content: <RuleCard rule={rule} previewLines={RULE_WINDOW_LINES} hideTitle gameName={primary.gameName} gameHref={gameHref} onTagClick={(tag) => navigate(`${gameHref}?tag=${encodeURIComponent(tag)}`)} importanceVoted={votedRuleIds.has(rule.id)} importanceSaving={savingRuleIds.has(rule.id)} onToggleImportance={user ? () => void toggleRuleImportance(rule) : undefined} />,
              }))} />,
            };
          })}>
          {!home && !homeError && Array.from({ length: 3 }, (_, index) => (
            <div className="skeleton-card" key={index}>
              <div className="skeleton-line title" />
              <div className="skeleton-line" />
              <div className="skeleton-line medium" />
              <div className="skeleton-line short" />
            </div>
          ))}
          {home && resolvingHome && displayedFeaturedRules.length === 0 && Array.from({ length: 3 }, (_, index) => (
            <div className="skeleton-card" key={`resolving-${index}`}>
              <div className="skeleton-line title" />
              <div className="skeleton-line" />
              <div className="skeleton-line medium" />
            </div>
          ))}
        </HomeFeaturedRail>
      </>}
      {featuredQuestions.length > 0 && <>
        {showBothRails && <h3 className="home-rail-heading">不確定的桌遊規則</h3>}
        <HomeQuestionRail games={featuredQuestions} previewLines={RULE_WINDOW_LINES} label={showBothRails ? '近期常被查閱的遊戲・不確定的桌遊規則' : '近期常被查閱的遊戲'} />
      </>}
    </section>}
    <AdSlot placement="home-after-game-exploration" />
    {showRules && resolvedRecentCards.length > 0 && <section className="content-section home-rule-section" aria-label="近期新增的規則">
      <div className="section-heading"><div><h2>近期新增的規則</h2></div></div>
      <ul className="home-recent-list">{resolvedRecentCards.map((rule) => {
        const added = home?.recentGames?.find((game) => game.ruleId === rule.id);
        return <li key={rule.id}><HomeRecentLink href={`/games/${rule.gameSlug}#rule-${encodeURIComponent(rule.id)}`}
          gameName={rule.gameName} statement={rule.statement} date={added && recentAddedLabel(added)} /></li>;
      })}</ul>
    </section>}
    {showQuestions && <RecentUncertainQuestions {...questions} />}
  </>;
};

const PersonalHome = ({ data, onShowExplore, browseMode }: { data?: PersonalHomePayload; onShowExplore(): void; browseMode: SiteMode }) => {
  const navigate = useNavigate();
  const { user } = useSession();
  const [query, setQuery] = useState('');
  const [recentGames, setRecentGames] = useState<Array<{ id: string; slug: string; displayName: string }>>([]);
  const questions = useHomeQuestions(browseMode === 'all');

  useEffect(() => {
    let active = true;
    void localDb.recentGames().then((games) => { if (active) setRecentGames(games); });
    return () => { active = false; };
  }, []);

  const favorites = data?.favorites ?? [];
  const recentUpdates = data?.recentUpdates ?? [];

  return <div className="personal-home">
    <section className="personal-home-hero">
      <div className="personal-home-hero-bg" aria-hidden="true" />
      <PwaInstallButton />
      <div className="personal-home-search">
      <div className="personal-home-search-row">
        <GameSearch value={query} onChange={setQuery} browseMode={browseMode} allowCreate={Boolean(user)}
          onCreate={user ? (name) => { navigate(`/add?name=${encodeURIComponent(name)}`); } : undefined}
          onSelect={(game) => navigate(`/games/${game.slug}`)} />
        <button type="button" className="home-mode-button personal-explore-btn" onClick={onShowExplore}>探索</button>
      </div>
      {recentGames.length > 0 && <div className="personal-home-recents">
        <RecentGamesRail games={recentGames} />
      </div>}
      </div>
    </section>

    <div className="personal-home-content">
      <section className="personal-home-section" aria-labelledby="favorite-games-heading">
        <div className="personal-home-heading"><h2 id="favorite-games-heading">我的收藏</h2><span>{favorites.length} / 6</span></div>
        {favorites.length > 0
          ? <div className="personal-home-grid">{favorites.map((game) => <PersonalHomeCard key={game.id} game={game} />)}</div>
          : <div className="personal-home-empty">
              <span className="personal-home-empty-icon" aria-hidden="true">☆</span>
              <div><strong>把常玩的遊戲放在這裡</strong><p>前往遊戲頁按下「收藏」，最多可以加入 6 款遊戲。</p></div>
              <button type="button" className="button secondary" onClick={onShowExplore}>探索遊戲</button>
            </div>}
      </section>
    </div>

    <AdSlot placement="personal-home-after-favorites" />

    {recentUpdates.length > 0 && <div className="personal-home-content"><section className="personal-home-section" aria-labelledby="recent-updates-heading">
      <div className="personal-home-heading"><h2 id="recent-updates-heading">近期新增與修改</h2><span>規則動態</span></div>
      <div className="personal-home-grid">{recentUpdates.map((game) => <PersonalHomeCard key={game.id} game={game} />)}</div>
    </section></div>}
    {browseMode === 'all' && <div className="personal-home-content"><RecentUncertainQuestions {...questions} /></div>}
  </div>;
};

export const HomePage = () => {
  const { user, loading } = useSession();
  const { mode: siteMode, showRules, waitingForQuestions } = useSiteMode();
  const outletContext = useOutletContext<{ setHeaderAction?: (action: React.ReactNode) => void }>();
  const setHeaderAction = outletContext?.setHeaderAction;
  const [personalHome, setPersonalHome] = useState<PersonalHomePayload>();
  const [mode, setMode] = useState<HomeMode>('explore');

  useEffect(() => {
    if (loading || !showRules) return;
    if (!user) {
      setPersonalHome(undefined);
      setMode('explore');
      return;
    }
    let active = true;
    void api.personalHome().then((data) => {
      if (!active) return;
      setPersonalHome(data);
      const resolved = resolveHomeMode(data.favorites.length, readHomeMode());
      setMode(resolved);
    }).catch(() => {
      if (active) {
        setPersonalHome(undefined);
        setMode('explore');
      }
    });
    return () => { active = false; };
  }, [user, loading, showRules]);

  const selectMode = (nextMode: HomeMode) => {
    writeHomeMode(nextMode);
    setMode(nextMode);
  };

  useEffect(() => {
    if (!setHeaderAction || !showRules) return;
    if (user && mode === 'personal') {
      setHeaderAction(
        <button type="button" className="home-mode-button header-mode-button" onClick={() => selectMode('explore')}>
          探索
        </button>
      );
    } else if (user) {
      setHeaderAction(
        <button type="button" className="home-mode-button header-mode-button" onClick={() => selectMode('personal')}>
          我的收藏
        </button>
      );
    } else {
      setHeaderAction(null);
    }
    return () => { setHeaderAction(null); };
  }, [user, mode, setHeaderAction, showRules]);

  if (waitingForQuestions) return <section className="content-section" aria-busy="true"><p className="muted">讀取中…</p></section>;
  if (showRules && !loading && user && mode === 'personal') {
    return <PersonalHome data={personalHome} onShowExplore={() => selectMode('explore')} browseMode={siteMode} />;
  }
  return <ExploreHome onShowPersonal={showRules && user ? () => selectMode('personal') : undefined} browseMode={siteMode} />;
};
