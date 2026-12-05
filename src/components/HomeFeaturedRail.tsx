import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { HomeGameTabs } from './HomeGameTabs';
import { HomeRailArrows } from './HomeRailArrows';
import { HOME_MORE_ROW } from './HomeRuleStack';

type RailGame = {
  id: string;
  name: string;
  altName?: string;
  href: string;
  countLabel?: string;
  content: ReactNode;
};

const railStep = (rail: HTMLElement) => {
  const width = (rail.firstElementChild as HTMLElement | null)?.offsetWidth ?? 0;
  return width > 0 ? width + (parseFloat(getComputedStyle(rail).columnGap) || 0) : 0;
};

export const HomeFeaturedRail = ({ games, label, previewLines, children }: {
  games: RailGame[];
  label: string;
  previewLines?: number;
  children?: ReactNode;
}) => {
  const [railIndex, setRailIndex] = useState(0);
  const [railVisible, setRailVisible] = useState(1);
  const railRef = useRef<HTMLDivElement>(null);
  // A tapped tab stays selected while the rail passes other games on its way there.
  const pendingRailIndex = useRef<number | null>(null);
  const railSettleTimer = useRef<number | undefined>(undefined);
  const gamesKey = games.map(game => game.id).join(',');
  useEffect(() => () => window.clearTimeout(railSettleTimer.current), []);

  const settleRail = (rail: HTMLElement) => {
    const pending = pendingRailIndex.current;
    pendingRailIndex.current = null;
    const step = railStep(rail);
    if (pending === null || step <= 0) return;
    if (Math.abs(rail.scrollLeft - pending * step) >= 2) rail.scrollTo({ left: pending * step, behavior: 'auto' });
  };

  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!rail || typeof ResizeObserver === 'undefined') return;
    const firstCards = Array.from(rail.querySelectorAll<HTMLElement>('.home-rule-stack > .home-rule-stack-entry:first-child'));
    const measure = () => {
      if (previewLines !== undefined && firstCards.length > 0) {
        let frame = 0;
        let line = 0;
        for (const entry of firstCards) {
          const paragraphs = Array.from(entry.querySelectorAll<HTMLElement>('.rule-card-preview p'));
          const text = paragraphs.reduce((sum, paragraph) => sum + paragraph.getBoundingClientRect().height, 0);
          frame = Math.max(frame, entry.getBoundingClientRect().height - text);
          for (const paragraph of paragraphs) line = Math.max(line, parseFloat(getComputedStyle(paragraph).lineHeight) || 0);
        }
        const name = rail.querySelector<HTMLElement>('.home-rail-game-name');
        const nameRow = name && name.offsetHeight > 0 ? name.offsetHeight + parseFloat(getComputedStyle(name.parentElement!).rowGap || '0') : 0;
        rail.style.setProperty('--home-rail-height', `${Math.ceil(nameRow + frame + previewLines * line + HOME_MORE_ROW)}px`);
      }
      const step = railStep(rail);
      // A peeking next game does not count as shown.
      if (step > 0) {
        const { paddingLeft, columnGap } = getComputedStyle(rail);
        setRailVisible(Math.max(1, Math.floor((rail.clientWidth - (parseFloat(paddingLeft) || 0) + (parseFloat(columnGap) || 0)) / step)));
      }
    };
    const observer = new ResizeObserver(measure);
    observer.observe(rail);
    firstCards.forEach(entry => observer.observe(entry));
    measure();
    return () => observer.disconnect();
  }, [gamesKey, previewLines]);

  const showRailGame = (wanted: number) => {
    const rail = railRef.current;
    if (!rail) return;
    const index = Math.max(0, Math.min(wanted, games.length - railVisible));
    pendingRailIndex.current = index;
    setRailIndex(index);
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    rail.scrollTo({ left: index * railStep(rail), behavior: reduceMotion ? 'auto' : 'smooth' });
  };
  const cancelPending = () => { pendingRailIndex.current = null; };
  const activeIndex = Math.min(railIndex, Math.max(0, games.length - 1));

  return <>
    {games.length > 0 && <HomeGameTabs games={games} active={activeIndex} onSelect={showRailGame} label={label} />}
    <div className="home-rail-frame">
      <div ref={railRef} className={`rule-grid home-featured-rail${games.length && previewLines !== undefined ? ' has-cards' : ''}`}
        data-drag-scroll onTouchStart={cancelPending} onPointerDown={cancelPending} onWheel={cancelPending}
        onScroll={event => {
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
        {games.map(game => <div className="home-rail-game" key={game.id}>
          <Link className="home-rail-game-name" to={game.href}>
            <span className="home-rail-game-title">{game.name}</span>
            {game.altName && <span className="home-rail-game-alt">{game.altName}</span>}
            {game.countLabel && <span className="home-rail-game-count">{game.countLabel}</span>}
            <span className="home-rail-game-arrow" aria-hidden="true">›</span>
          </Link>
          {game.content}
        </div>)}
        {children}
      </div>
      <HomeRailArrows canPrev={activeIndex > 0} canNext={activeIndex < games.length - railVisible}
        onPrev={() => showRailGame(activeIndex - 1)} onNext={() => showRailGame(activeIndex + 1)} />
    </div>
  </>;
};
