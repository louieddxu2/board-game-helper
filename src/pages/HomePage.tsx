import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { AdSlot } from '../components/AdSlot';
import { GameSearch } from '../components/GameSearch';
import { RuleCard } from '../components/RuleCard';
import { HOME_MORE_ROW, HomeRuleStack } from '../components/HomeRuleStack';
import { HomeGameTabs } from '../components/HomeGameTabs';
import { HomeRailArrows } from '../components/HomeRailArrows';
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
import { RecentUncertainQuestions } from './RecentUncertainQuestions';
import type { SiteMode } from '../lib/siteMode';
import type { HomePayload, HomeRecentGame, PersonalHomePayload, RuleCard as RuleCardModel } from '../shared/types';

// Lines of rule text a featured card shows; the rail window is sized to hold exactly that.
const RULE_WINDOW_LINES = 6;

// The count is the game's rules published on its newest rule's day, so the date says which day.
const recentAddedLabel = ({ addedOn, addedCount }: HomeRecentGame) =>
  `${Number(addedOn.slice(5, 7))}/${Number(addedOn.slice(8, 10))} 新增 ${addedCount} 條`;

// One swipe step of the featured rail: one game's card plus the gap after it.
const railStep = (rail: HTMLElement) => {
  const width = (rail.firstElementChild as HTMLElement | null)?.offsetWidth ?? 0;
  return width > 0 ? width + parseFloat(getComputedStyle(rail).columnGap || '0') : 0;
};

const ExploreHome = ({ onShowPersonal, browseMode }: { onShowPersonal?: () => void; browseMode: SiteMode }) => {
  const navigate = useNavigate();
  const { user, canEdit } = useSession();
  const toastState = useContext(ToastContext);
  const showToast = toastState?.showToast;
  const [home, setHome] = useState<HomePayload>();
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<{ game?: { displayName: string }; rules: Array<unknown> }>();
  const [recentGames, setRecentGames] = useState<Array<{ id: string; slug: string; displayName: string }>>([]);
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
  const [railIndex, setRailIndex] = useState(0);
  // How many games the rail shows at once: one on a phone, two or three on wider screens.
  const [railVisible, setRailVisible] = useState(1);
  const railRef = useRef<HTMLDivElement>(null);
  // While a tapped game tab scrolls the rail there, the games it passes must not take the selection.
  const pendingRailIndex = useRef<number | null>(null);
  const railSettleTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(railSettleTimer.current), []);
  // Once the rail rests, a tapped game still wins: a tap during a swipe's momentum can be overridden by it.
  const settleRail = (rail: HTMLElement) => {
    const pending = pendingRailIndex.current;
    pendingRailIndex.current = null;
    const step = railStep(rail);
    if (pending === null || step <= 0) return;
    if (Math.abs(rail.scrollLeft - pending * step) >= 2) rail.scrollTo({ left: pending * step, behavior: 'auto' });
  };

  useEffect(() => {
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
  }, [homeAttempt]);

  useEffect(() => {
    let active = true;
    void localDb.getDraft().then((value) => { if (active && value && value.rules.some((rule) => rule.statement)) setDraft(value); }).catch(() => undefined);
    void localDb.recentGames().then((games) => { if (active) setRecentGames(games); }).catch(() => undefined);
    // Aliases come only from a game list this device already keeps; the home page never downloads it for them.
    void localDb.getLatestGameCatalog().then((catalog) => {
      if (active && catalog) setCatalogNames(new Map(catalog.data.games.map(game => [game.slug, game])));
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!home) return;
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
      await Promise.all([...featuredRules, ...recentRules].map((rule) => localDb.cacheRuleEntity(rule).catch(() => undefined)));
      if (featuredComplete && recentComplete) await localDb.cacheHomeView({ ...home, featuredRules, recentRules }).catch(() => undefined);
    }).catch(() => { if (active) setRulesError(true); }).finally(() => { if (active) setResolvingHome(false); });
    return () => { active = false; };
  }, [home, homeAttempt]);

  useEffect(() => {
    if (!home) return;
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
      await Promise.all(rules.map((rule) => localDb.cacheRuleEntity(rule).catch(() => undefined)));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [home]);

  const displayedFeaturedRules = resolvedCards.length > 0 ? resolvedCards : (home?.featuredRules ?? []);
  const hasHomeError = homeError || rulesError;
  const hasVisibleHome = displayedFeaturedRules.length > 0 || resolvedRecentCards.length > 0;

  // Only the featured cards carry the importance button; recent rules are plain links.
  const gameIdsKey = Array.from(new Set(displayedFeaturedRules.map((r) => r.gameId).filter(Boolean))).sort().join(',');
  const hideFeatured = Boolean(home) && !hasHomeError && !resolvingHome && displayedFeaturedRules.length === 0;

  // Every width shows one window per game, as on a phone; wider screens show two or three side by side.
  const featuredGames = displayedFeaturedRules.filter((rule, index, rules) =>
    rules.findIndex(candidate => candidate.gameId === rule.gameId) === index);
  const featuredKey = featuredGames.map(rule => rule.id).join(',');
  const altGameName = (rule: { gameName: string; gameSlug: string }) => {
    const known = catalogNames.get(rule.gameSlug);
    const englishName = home?.featured?.find(ref => ref.gameSlug === rule.gameSlug)?.gameEnglishName ?? known?.englishName;
    return secondaryGameName(rule.gameName, englishName, known?.aliases);
  };

  // The window holds a card with six lines of rule text, whatever the screen height, plus the 看更多 row below it.
  // A first card with fewer lines leaves the rest of that space for the game's next rule.
  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!rail || typeof ResizeObserver === 'undefined') return;
    const firstCards = Array.from(rail.querySelectorAll<HTMLElement>('.home-rule-stack > .home-rule-stack-entry:first-child'));
    const measure = () => {
      let frame = 0;
      let line = 0;
      for (const entry of firstCards) {
        const paragraphs = Array.from(entry.querySelectorAll<HTMLElement>('.rule-card-preview p'));
        const text = paragraphs.reduce((sum, paragraph) => sum + paragraph.getBoundingClientRect().height, 0);
        frame = Math.max(frame, entry.getBoundingClientRect().height - text);
        for (const paragraph of paragraphs) line = Math.max(line, parseFloat(getComputedStyle(paragraph).lineHeight) || 0);
      }
      rail.style.setProperty('--home-rail-height', `${Math.ceil(frame + RULE_WINDOW_LINES * line + HOME_MORE_ROW)}px`);
      // Tablets and desktops name each game just above its card, inside the window.
      const name = rail.querySelector<HTMLElement>('.home-rail-game-name');
      const nameRow = name && name.offsetHeight > 0 ? name.offsetHeight + parseFloat(getComputedStyle(name.parentElement!).rowGap || '0') : 0;
      rail.style.setProperty('--home-rail-height', `${Math.ceil(nameRow + frame + RULE_WINDOW_LINES * line + HOME_MORE_ROW)}px`);
      const step = railStep(rail);
      // A peeking next game does not count as shown.
      if (step > 0) setRailVisible(Math.max(1, Math.floor((rail.clientWidth - parseFloat(getComputedStyle(rail).paddingLeft || '0') + parseFloat(getComputedStyle(rail).columnGap || '0')) / step)));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(rail);
    firstCards.forEach(entry => observer.observe(entry));
    measure();
    return () => observer.disconnect();
  }, [featuredKey]);

  // Brings a featured game into view from its tab or an arrow. The last games cannot reach the left edge;
  // they come into view with the rail scrolled to its end.
  const showRailGame = (wanted: number) => {
    const rail = railRef.current;
    if (!rail) return;
    const index = Math.max(0, Math.min(wanted, featuredGames.length - railVisible));
    pendingRailIndex.current = index;
    setRailIndex(index);
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    rail.scrollTo({ left: index * railStep(rail), behavior: reduceMotion ? 'auto' : 'smooth' });
  };

  useEffect(() => {
    if (!user || !gameIdsKey) {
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
  }, [user?.id, gameIdsKey]);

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
    <section className="hero">
      <div className="hero-bg" aria-hidden="true" />
      <h1>這次玩對，或是下次玩對。</h1>
      {onShowPersonal && <button type="button" className="home-mode-button explore-mode-button" onClick={onShowPersonal}>我的收藏</button>}
      <PwaInstallButton />
      <div className="hero-inner"><div className="hero-main">
        <div className="hero-search" id="home-search">
          <GameSearch value={query} onChange={setQuery} browseMode={browseMode} onSelect={(game) => navigate(`/games/${game.slug}`)} allowCreate onCreate={user ? (name) => { navigate(`/add?name=${encodeURIComponent(name)}`); } : undefined} />
        </div>
        {recentGames.length > 0 && <div className="hero-recents"><span>最近：</span><RecentGamesRail games={recentGames} className="hero-recents-list" /></div>}
      </div>
      </div>
    </section>
    {draft && canEdit && <section className="draft-banner">
      <div><small>未完成草稿</small><strong>{draft.game?.displayName ?? '尚未選擇遊戲'}・{draft.rules.length} 個輸入格</strong></div>
      <Link to="/add">繼續記錄 →</Link>
    </section>}
    {!hideFeatured && <section id="discover" className="content-section home-rule-section home-discover-section">
      <div className="section-heading"><div><h2>近期常被查閱的遊戲</h2></div></div>
      {hasHomeError && <div className="content-load-error" role="alert"><p>{hasVisibleHome ? '首頁暫時無法更新，已保留目前內容。' : '首頁內容暫時無法載入，請再試一次。'}</p><button type="button" className="button secondary" disabled={homeLoading || resolvingHome} onClick={() => { setHomeLoading(true); setHomeError(false); setHomeAttempt(value => value + 1); }}>重新載入首頁內容</button></div>}
      {/* A phone, one game at a time, names the games in a tab row; wider screens name each game above its own card. */}
      {featuredGames.length > 1 && <HomeGameTabs
        games={featuredGames.map(rule => ({ id: rule.gameId, name: rule.gameName, altName: altGameName(rule) }))}
        active={railIndex}
        onSelect={showRailGame}
      />}
      <div className="home-rail-frame">
      <div ref={railRef} className={`rule-grid home-featured-rail${featuredGames.length ? ' has-cards' : ''}`} data-drag-scroll
        onTouchStart={() => { pendingRailIndex.current = null; }}
        onPointerDown={() => { pendingRailIndex.current = null; }}
        onWheel={() => { pendingRailIndex.current = null; }}
        onScroll={(event) => {
          const rail = event.currentTarget;
          const step = railStep(rail);
          if (step <= 0) return;
          const index = Math.round(rail.scrollLeft / step);
          window.clearTimeout(railSettleTimer.current);
          railSettleTimer.current = window.setTimeout(() => settleRail(rail), 150);
          const pending = pendingRailIndex.current;
          if (pending !== null) {
            if (index === pending && Math.abs(rail.scrollLeft - pending * step) < 2) pendingRailIndex.current = null;
            return;
          }
          setRailIndex(index);
        }}>
        {featuredGames.map(primary => {
          const gameHref = `/games/${primary.gameSlug}`;
          const candidates = [...resolvedMoreCards, ...displayedFeaturedRules, ...resolvedRecentCards];
          const rules = [primary, ...candidates.filter((rule, index) =>
            rule.gameId === primary.gameId && rule.id !== primary.id && rule.status === 'published'
            && candidates.findIndex(candidate => candidate.id === rule.id) === index)];
          const publishedRuleCount = home?.featured?.find(ref => ref.gameSlug === primary.gameSlug)?.publishedRuleCount;
          const altName = altGameName(primary);
          return <div className="home-rail-game" key={primary.id}>
            <Link className="home-rail-game-name" to={gameHref}>
              <span className="home-rail-game-title">{primary.gameName}</span>
              {altName && <span className="home-rail-game-alt">{altName}</span>}
              {publishedRuleCount !== undefined && <span className="home-rail-game-count">{publishedRuleCount} 條規則</span>}
              <span className="home-rail-game-arrow" aria-hidden="true">›</span>
            </Link>
            <HomeRuleStack gameHref={gameHref} publishedRuleCount={publishedRuleCount} cards={rules.map(rule => ({
            id: rule.id,
            href: `${gameHref}#rule-${encodeURIComponent(rule.id)}`,
            label: `查看完整規則：${rule.statement}`,
            content: <RuleCard rule={rule} previewLines={RULE_WINDOW_LINES} hideTitle gameName={primary.gameName} gameHref={gameHref} onTagClick={(tag) => navigate(`${gameHref}?tag=${encodeURIComponent(tag)}`)} importanceVoted={votedRuleIds.has(rule.id)} importanceSaving={savingRuleIds.has(rule.id)} onToggleImportance={user ? () => void toggleRuleImportance(rule) : undefined} />,
          }))} />
          </div>;
        })}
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
      </div>
      <HomeRailArrows canPrev={railIndex > 0} canNext={railIndex < featuredGames.length - railVisible}
        onPrev={() => showRailGame(railIndex - 1)} onNext={() => showRailGame(railIndex + 1)} />
      </div>
    </section>}
    <AdSlot placement="home-after-game-exploration" />
    {resolvedRecentCards.length > 0 && <section className="content-section home-rule-section">
      <div className="section-heading"><div><h2>近期新增的規則</h2></div></div>
      <ul className="home-recent-list">{resolvedRecentCards.map((rule) => {
        const added = home?.recentGames?.find((game) => game.ruleId === rule.id);
        return <li key={rule.id}><Link to={`/games/${rule.gameSlug}#rule-${encodeURIComponent(rule.id)}`}>
          <span className="home-recent-heading">
            <span className="home-recent-game">{rule.gameName}</span>
            {added && <span className="home-recent-added">{recentAddedLabel(added)}</span>}
          </span>
          <span className="home-recent-statement">{rule.statement}</span>
        </Link></li>;
      })}</ul>
    </section>}
    {browseMode === 'all' && <RecentUncertainQuestions />}
  </>;
};

const PersonalHome = ({ data, onShowExplore, browseMode }: { data?: PersonalHomePayload; onShowExplore(): void; browseMode: SiteMode }) => {
  const navigate = useNavigate();
  const { user } = useSession();
  const [query, setQuery] = useState('');
  const [recentGames, setRecentGames] = useState<Array<{ id: string; slug: string; displayName: string }>>([]);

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
    {browseMode === 'all' && <div className="personal-home-content"><RecentUncertainQuestions /></div>}
  </div>;
};

const QuestionHome = () => {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  return <>
    <section className="hero"><div className="hero-bg" aria-hidden="true" />
      <div className="hero-inner"><div className="hero-main"><div className="hero-search" id="home-search">
        <GameSearch value={query} onChange={setQuery} browseMode="uncertain" allowCreate
          createLabel={name => `＋ 記錄「${name}」`}
          onCreate={name => navigate(`/add?name=${encodeURIComponent(name)}`)}
          onSelect={game => navigate(`/games/${encodeURIComponent(game.slug)}`)} />
      </div></div></div>
    </section>
    <RecentUncertainQuestions />
  </>;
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
  if (!showRules) return <QuestionHome />;
  if (!loading && user && mode === 'personal') {
    return <PersonalHome data={personalHome} onShowExplore={() => selectMode('explore')} browseMode={siteMode} />;
  }
  return <ExploreHome onShowPersonal={user ? () => selectMode('personal') : undefined} browseMode={siteMode} />;
};
