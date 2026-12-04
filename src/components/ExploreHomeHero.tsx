import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSession } from '../context/SessionContext';
import { localDb } from '../lib/localDb';
import type { SiteMode } from '../lib/siteMode';
import { GameSearch } from './GameSearch';
import { PwaInstallButton } from './PwaInstallButton';
import { RecentGamesRail } from './RecentGamesRail';

export const ExploreHomeHero = ({ browseMode, onShowPersonal }: { browseMode: SiteMode; onShowPersonal?: () => void }) => {
  const navigate = useNavigate();
  const { user } = useSession();
  const [query, setQuery] = useState('');
  const [recentGames, setRecentGames] = useState<Awaited<ReturnType<typeof localDb.recentGames>>>([]);
  const questionsOnly = browseMode === 'uncertain';

  useEffect(() => {
    let active = true;
    void localDb.recentGames().then(games => { if (active) setRecentGames(games); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  return <section className="hero">
    <div className="hero-bg" aria-hidden="true" />
    <h1>這次玩對，或是下次玩對。</h1>
    {onShowPersonal && <button type="button" className="home-mode-button explore-mode-button" onClick={onShowPersonal}>我的收藏</button>}
    <PwaInstallButton />
    <div className="hero-inner"><div className="hero-main">
      <div className="hero-search" id="home-search">
        <GameSearch value={query} onChange={setQuery} browseMode={browseMode}
          allowCreate createLabel={questionsOnly ? name => `＋ 記錄「${name}」` : undefined}
          onCreate={user ? name => navigate(`/add?name=${encodeURIComponent(name)}`) : undefined}
          onSelect={game => navigate(`/games/${encodeURIComponent(game.slug)}`)} />
      </div>
      {recentGames.length > 0 && <div className="hero-recents"><span>最近：</span><RecentGamesRail games={recentGames} className="hero-recents-list" /></div>}
    </div></div>
  </section>;
};
