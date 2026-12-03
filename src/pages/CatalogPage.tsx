import { usePageTitle } from '../hooks/usePageTitle';
import { sitePageTitle } from '../lib/gameSeo';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigationType, useSearchParams } from 'react-router-dom';
import { useSession } from '../context/SessionContext';
import { useSiteMode } from '../hooks/useSiteMode';
import { api } from '../lib/api';
import { CATALOG_SORT_KEYS, CATALOG_SORT_LABELS, catalogSortOptionLabel, FIRST_DIRECTION, nextCatalogSort, parseCatalogSort, sortCatalogRows, type CatalogRow, type CatalogSort, type CatalogSortKey } from '../lib/catalogSort';
import { uncertainRulesApi } from '../lib/uncertainRulesApi';
import type { GameDetail, GameSummary, RuleCard, UncertainGameSummary } from '../shared/types';
import { CatalogUncertainSheet } from './CatalogUncertainSheet';

const formatDate = (timestamp: number) => new Date(timestamp).toLocaleDateString('zh-TW', {
  year: 'numeric', month: 'numeric', day: 'numeric',
});

// Only rules that are not public carry a mark; published rules need none.
const statusMark = (rule: RuleCard) => rule.reviewStatus === 'pending' ? '未審核'
  : rule.status === 'hidden' ? '已隱藏' : rule.status === 'draft' ? '草稿' : undefined;

const ScrollableGameName = ({ name, emphasized = false }: { name: string; emphasized?: boolean }) => {
  const scrollerRef = useRef<HTMLSpanElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const update = () => setOverflowing(scroller.scrollWidth > scroller.clientWidth + 1);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [name]);
  return <span className="catalog-name-viewport" title={name}>
    <span ref={scrollerRef} className="catalog-name-scroller" tabIndex={overflowing ? 0 : undefined}>{emphasized ? <strong>{name}</strong> : name}</span>
    {overflowing && <span className="catalog-name-ellipsis" aria-hidden="true">…</span>}
  </span>;
};

// The same compact rows as the homepage's recent rules: the rule text only, and a tap opens it on the game page.
const RulesSheet = ({ game }: { game: GameDetail }) => <div className="catalog-detail-wrap">
  {game.rules.length === 0 ? <p className="catalog-rules-empty">這款遊戲還沒有規則。</p> : <ul className="catalog-rule-list">
    {game.rules.map((rule) => {
      const mark = statusMark(rule);
      return <li key={rule.id}><Link to={`/games/${game.slug}#rule-${encodeURIComponent(rule.id)}`}>
        <span className="catalog-rule-text">{rule.statement}</span>
        {mark && <span className={`catalog-status catalog-status-${rule.reviewStatus === 'pending' ? 'draft' : rule.status}`}>{mark}</span>}
      </Link></li>;
    })}
  </ul>}
</div>;

export const CatalogPage = () => {
  usePageTitle(sitePageTitle('遊戲列表'));
  const { canEdit, isAdmin, loading, user, uncertainSubmissions } = useSession();
  const { canSwitch, showRules: prefersRules, showQuestions: prefersQuestions } = useSiteMode();
  const [uncertainGames, setUncertainGames] = useState<UncertainGameSummary[]>();
  const [memberGames, setMemberGames] = useState<UncertainGameSummary[]>([]);
  const [memberPage, setMemberPage] = useState<{ next?: string; cursor?: string; failed?: boolean }>({});
  const [memberAttempt, setMemberAttempt] = useState(0);
  const [questionMatches, setQuestionMatches] = useState<{ query: string; games: UncertainGameSummary[] }>();
  const [games, setGames] = useState<GameSummary[]>([]);
  const [viewParams, setViewParams] = useSearchParams();
  const navigationType = useNavigationType();
  const [gameQuery, setGameQuery] = useState(() => viewParams.get('q') ?? '');
  useEffect(() => {
    if (navigationType !== 'REPLACE') setGameQuery(viewParams.get('q') ?? '');
  }, [viewParams, navigationType]);
  const expandedGameId = viewParams.get('game') ?? undefined;
  const [expandedGame, setExpandedGame] = useState<GameDetail>();
  const [loadingGameId, setLoadingGameId] = useState<string>();
  const [error, setError] = useState('');
  const [pendingRuleCounts, setPendingRuleCounts] = useState<Record<string, number>>({});
  const [pendingQuestionCounts, setPendingQuestionCounts] = useState<Record<string, number>>({});
  const [pendingGameIds, setPendingGameIds] = useState<string[]>([]);
  const onlyPending = canEdit && viewParams.get('pending') === '1';
  const showRules = prefersRules || onlyPending;
  const showQuestions = prefersQuestions || Boolean(onlyPending && canSwitch);
  const memberCatalog = Boolean(showQuestions && uncertainSubmissions && user && !canEdit);
  const staffSummary = Boolean(showQuestions && canSwitch && (canEdit || isAdmin));
  const seesUncertain = memberCatalog || staffSummary;
  const detailRequestId = useRef(0);
  const sort = parseCatalogSort(viewParams.get('sort'), viewParams.get('dir'));
  const updateView = (patch: { q?: string; game?: string; pending?: boolean; sort?: string; dir?: string }) => setViewParams(current => {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(patch)) {
      next.delete(key);
      if (value) next.set(key, value === true ? '1' : value);
    }
    return next;
  }, { replace: true });

  const questionGames = useMemo(() => {
    const entries = memberCatalog ? memberGames : staffSummary ? uncertainGames ?? [] : [];
    const matches = memberCatalog && questionMatches?.query === gameQuery.trim() ? questionMatches.games : [];
    return new Map([...matches, ...entries].map(entry => [entry.gameId, entry]));
  }, [memberCatalog, memberGames, staffSummary, uncertainGames, questionMatches, gameQuery]);
  const rows = useMemo<CatalogRow[]>(() => {
    const listedGames = showRules ? games : [];
    const listedRows = listedGames.map((game): CatalogRow => {
      const entry = questionGames.get(game.id);
      const ruleUpdatedAt = game.latestRuleUpdatedAt ?? game.updatedAt;
      return {
        game, ruleCount: game.ruleCount, uncertainCount: entry?.uncertainCount ?? 0, uncheckedCount: entry?.uncheckedCount ?? 0,
        updatedAt: entry ? Math.max(ruleUpdatedAt, entry.latestUpdatedAt) : ruleUpdatedAt,
      };
    });
    if (!showQuestions) return listedRows;
    const listedIds = new Set(listedGames.map((game) => game.id));
    const uncertainOnly = [...questionGames.values()].filter((entry) => !listedIds.has(entry.gameId)).map((entry): CatalogRow => ({
      game: { id: entry.gameId, slug: entry.slug, displayName: entry.displayName, englishName: entry.englishName ?? undefined, aliases: [], ruleCount: 0, updatedAt: entry.latestUpdatedAt },
      ruleCount: 0, uncertainCount: entry.uncertainCount, uncheckedCount: entry.uncheckedCount, updatedAt: entry.latestUpdatedAt,
    }));
    return [...listedRows, ...uncertainOnly];
  }, [games, questionGames, showRules, showQuestions]);

  const filteredRows = useMemo(() => {
    const query = gameQuery.trim().toLocaleLowerCase();
    const matchedIds = new Set(memberCatalog && questionMatches?.query === gameQuery.trim() ? questionMatches.games.map(game => game.gameId) : []);
    return sortCatalogRows(rows.filter(({ game }) => {
      if (onlyPending && !(pendingRuleCounts[game.id] || pendingQuestionCounts[game.id] || pendingGameIds.includes(game.id))) return false;
      if (!query || matchedIds.has(game.id)) return true;
      return [game.displayName, game.englishName, ...(game.aliases ?? [])]
        .some((name) => name?.toLocaleLowerCase().includes(query));
    }), sort);
  }, [gameQuery, rows, onlyPending, pendingRuleCounts, pendingQuestionCounts, pendingGameIds, questionMatches, memberCatalog, sort]);
  const sortKeys = CATALOG_SORT_KEYS.filter(key => (key !== 'uncertain' || seesUncertain) && (key !== 'rules' || showRules));
  const applySort = (next: CatalogSort | undefined) => updateView({ sort: next?.key, dir: next?.direction });
  const sortHeader = (key: CatalogSortKey) => {
    const active = sort?.key === key;
    return <th aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={active ? 'catalog-sort-header active' : 'catalog-sort-header'} onClick={() => applySort(nextCatalogSort(sort, key))}>
        {CATALOG_SORT_LABELS[key]}<span aria-hidden="true">{active ? (sort.direction === 'asc' ? ' ↑' : ' ↓') : ' ↕'}</span>
      </button>
    </th>;
  };

  const updateGameSummary = (detail: GameDetail) => {
    const { rules: _rules, ...gameSummary } = detail;
    setGames((current) => current.map((summary) => summary.id === detail.id
      ? { ...summary, ...gameSummary, ruleCount: detail.totalRuleCount ?? detail.ruleCount }
      : summary));
  };

  const loadGames = async () => {
    setError('');
    try {
      const data = await api.catalogGames(canEdit, (updated) => setGames(updated.games));
      setGames(data.games);
    } catch {
      setError('列表載入失敗，請重新整理後再試。');
    }
  };

  const syncGames = async () => {
    setError('');
    try {
      const data = await api.syncCatalogGames(canEdit);
      setGames(data.games);
    } catch {
      setError('列表載入失敗，請重新整理後再試。');
    }
  };

  useEffect(() => { if (!loading && showRules) void loadGames(); }, [loading, user?.id, canEdit, showRules]);
  useEffect(() => {
    if (!staffSummary) { setUncertainGames(undefined); return; }
    let active = true;
    void uncertainRulesApi.summary().then((response) => { if (active) setUncertainGames(response.games); }).catch(() => { if (active) setUncertainGames([]); });
    return () => { active = false; };
  }, [staffSummary, user?.id, isAdmin]);
  useEffect(() => {
    setMemberGames([]);
    setMemberPage({});
  }, [memberCatalog, user?.id]);
  useEffect(() => {
    if (!memberCatalog) return;
    let active = true;
    const cursor = memberPage.cursor;
    void uncertainRulesApi.catalog(cursor).then(({ games, next }) => {
      if (!active) return;
      setMemberGames(current => cursor ? [...current, ...games] : games);
      setMemberPage({ cursor, next });
    }).catch(() => { if (active) setMemberPage({ cursor, failed: true }); });
    return () => { active = false; };
  }, [memberCatalog, memberPage.cursor, memberAttempt, user?.id]);
  useEffect(() => {
    if (!memberCatalog || !gameQuery.trim()) { setQuestionMatches(undefined); return; }
    let active = true;
    const query = gameQuery.trim();
    const timer = setTimeout(() => {
      void api.browseGames(query, 'uncertain').then(({ games }) => {
        if (!active) return;
        setQuestionMatches({ query, games: games.map(game => ({
          gameId: game.id, slug: game.slug, displayName: game.displayName, englishName: game.englishName ?? null,
          uncertainCount: game.uncertainCount ?? 0, uncheckedCount: 0, latestUpdatedAt: game.updatedAt,
        })) });
      }).catch(() => undefined);
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [memberCatalog, gameQuery]);
  useEffect(() => {
    setPendingRuleCounts({});
    setPendingQuestionCounts({});
    setPendingGameIds([]);
    if (!canEdit) return;
    let active = true;
    void Promise.all([
      showRules ? api.editorContributions() : undefined,
      showQuestions ? api.editorContributions('question') : undefined,
    ]).then(([rules, questions]) => {
      if (!active) return;
      setPendingRuleCounts(Object.fromEntries((rules?.games ?? []).map(row => [row.gameId, row.pendingRuleCount])));
      setPendingQuestionCounts(Object.fromEntries((questions?.games ?? []).map(row => [row.gameId, row.pendingRuleCount])));
      setPendingGameIds(rules?.pendingGameIds ?? questions?.pendingGameIds ?? []);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [canEdit, showRules, showQuestions, user?.id]);

  const toggleGame = (game: GameSummary) => updateView({ game: expandedGameId === game.id ? undefined : game.id });
  const availableExpandedGameId = rows.some(({ game }) => game.id === expandedGameId) ? expandedGameId : undefined;
  const ruleSheetGameId = showRules ? availableExpandedGameId : undefined;
  useEffect(() => {
    const requestId = ++detailRequestId.current;
    setExpandedGame(undefined);
    if (!ruleSheetGameId) { setLoadingGameId(undefined); return; }
    setLoadingGameId(ruleSheetGameId);
    setError('');
    void (async () => {
      try {
        // The rows show only rule text, so the game's tags need not be resolved here.
        const show = ({ game: detail }: { game: GameDetail }) => {
          if (requestId !== detailRequestId.current) return;
          setExpandedGame(detail);
          updateGameSummary(detail);
        };
        show(await api.game(ruleSheetGameId, canEdit, show));
      } catch {
        if (requestId !== detailRequestId.current) return;
        setError('這個遊戲的規則載入失敗，請再試一次。');
      } finally {
        if (requestId === detailRequestId.current) setLoadingGameId(undefined);
      }
    })();
    return () => { detailRequestId.current++; };
  }, [ruleSheetGameId, canEdit]);

  if (loading) return <section className="catalog-page"><h1>正在確認權限…</h1></section>;
  const columnCount = 4 + Number(showRules) + Number(seesUncertain);

  return <section className="catalog-page">
    <header className="catalog-header">
      <div className="catalog-heading">
        <h1>遊戲列表</h1>
        <span className="catalog-count" role="status">{gameQuery.trim() || onlyPending ? `${filteredRows.length} / ${rows.length}` : rows.length} 款</span>
      </div>
      {canEdit && showRules && <button type="button" className="button secondary catalog-sync-button" onClick={() => void syncGames()}>同步目錄</button>}
    </header>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="catalog-toolbar">
      <label className="catalog-game-filter"><span className="sr-only">篩選遊戲名稱</span><input type="search" value={gameQuery} onChange={(event) => { setGameQuery(event.target.value); updateView({ q: event.target.value }); }} placeholder="篩選遊戲名稱（中／英文）" /></label>
      {canEdit && <label className="checkbox-row"><input type="checkbox" checked={onlyPending} onChange={(event) => updateView({ pending: event.target.checked })} />只看待審核</label>}
      {/* Phones have no column headers, so the sort lives here; desktop sorts from the headers. */}
      <label className="catalog-sort"><span>排序</span><select value={sort ? `${sort.key}:${sort.direction}` : ''} onChange={(event) => {
        const [key, direction] = event.target.value.split(':');
        applySort(parseCatalogSort(key || null, direction || null));
      }}>
        <option value="">預設順序</option>
        {sortKeys.flatMap((key) => [FIRST_DIRECTION[key], FIRST_DIRECTION[key] === 'asc' ? 'desc' as const : 'asc' as const]
          .map((direction) => <option key={`${key}:${direction}`} value={`${key}:${direction}`}>{catalogSortOptionLabel({ key, direction })}</option>))}
      </select></label>
    </div>
    <div className="catalog-sheet-scroll">
      <table className={`catalog-table${seesUncertain ? ' has-uncertain' : ''}${showRules ? '' : ' questions-only'}`}>
        <colgroup><col className="catalog-col-expand" /><col className="catalog-col-game" /><col className="catalog-col-english" />{showRules && <col className="catalog-col-count" />}{seesUncertain && <col className="catalog-col-uncertain" />}<col className="catalog-col-date" /></colgroup>
        <thead><tr><th aria-label="展開"></th>{sortHeader('name')}{sortHeader('english')}{showRules && sortHeader('rules')}{seesUncertain && sortHeader('uncertain')}{sortHeader('updated')}</tr></thead>
        <tbody>
          {filteredRows.length === 0 && !error && <tr><td colSpan={columnCount} className="catalog-empty-cell">找不到符合名稱的遊戲。</td></tr>}
          {filteredRows.map(({ game, ruleCount, uncertainCount, uncheckedCount, updatedAt }) => <Fragment key={game.id}>
            <tr
              className={expandedGameId === game.id ? 'catalog-game-row expanded' : 'catalog-game-row'}
              role="button"
              tabIndex={0}
              aria-expanded={expandedGameId === game.id}
              onClick={() => void toggleGame(game)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  void toggleGame(game);
                }
              }}
            >
              <td className="catalog-expand-cell"><span className="catalog-expand-icon" aria-hidden="true">{expandedGameId === game.id ? '−' : '+'}</span></td>
              <td className="catalog-game-name"><ScrollableGameName name={game.displayName} emphasized /></td>
              <td data-label="英文名稱" className="catalog-game-english">{game.englishName ? <ScrollableGameName name={game.englishName} /> : '—'}</td>
              {showRules && <td data-label="規則數" data-mobile-label="規則" className="catalog-game-count">{ruleCount}{canEdit && Boolean(pendingRuleCounts[game.id]) && <small>・待審核 {pendingRuleCounts[game.id]}</small>}{canEdit && pendingGameIds.includes(game.id) && <small>・新遊戲待審核</small>}</td>}
              {seesUncertain && <td data-label="不確定" data-mobile-label="不確定" className="catalog-game-uncertain">{uncertainCount}{uncheckedCount > 0 && <small>・未查 {uncheckedCount}</small>}{Boolean(pendingQuestionCounts[game.id]) && <small>・待審核 {pendingQuestionCounts[game.id]}</small>}</td>}
              <td data-label="最後更新" data-mobile-label="更新" className="catalog-game-updated">{formatDate(updatedAt)}</td>
            </tr>
            {expandedGameId === game.id && <tr className="catalog-detail-row"><td colSpan={columnCount} className="catalog-detail-cell">
              {showRules && showQuestions && <h3 className="catalog-content-heading">玩錯的規則</h3>}
              {showRules && (loadingGameId === game.id ? <p className="catalog-loading">正在載入規則…</p> : expandedGame?.id === game.id ? <RulesSheet game={expandedGame} /> : null)}
              {showRules && showQuestions && <h3 className="catalog-content-heading">不確定的規則</h3>}
              {showQuestions && <CatalogUncertainSheet gameId={game.id} slug={game.slug} />}
            </td></tr>}
          </Fragment>)}
        </tbody>
      </table>
    </div>
    {memberCatalog && memberPage.failed && <p className="form-error" role="alert">不確定規則列表載入失敗。
      <button type="button" className="text-action" onClick={() => setMemberAttempt(value => value + 1)}>重試</button></p>}
    {memberCatalog && memberPage.next && <button type="button" className="button secondary"
      onClick={() => setMemberPage({ cursor: memberPage.next })}>載入更多有問題的遊戲</button>}
  </section>;
};
