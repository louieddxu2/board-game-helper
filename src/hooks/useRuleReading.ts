import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import type { GameDetail, RuleCard } from '../shared/types';

interface ReadingPosition { url: string; ruleId: string; x: number; y: number }

/** Keep the outgoing entry's reading position even when it has no rule hash. */
export const useRuleReading = (game: GameDetail | undefined, visibleRules: RuleCard[], identifier: string) => {
  const location = useLocation();
  const navigationType = useNavigationType();
  const [expandedRuleId, setExpandedRuleId] = useState<string | null>(null);
  const handledRuleHash = useRef<string | undefined>(undefined);
  const restoredKey = useRef<string | undefined>(undefined);
  const pendingRestore = useRef<ReadingPosition | undefined>(undefined);
  const autoExpandedRuleId = useRef<string | undefined>(undefined);
  const skipExpandScroll = useRef(false);
  const url = location.pathname + location.search + location.hash;

  useLayoutEffect(() => { setExpandedRuleId(null); }, [identifier]);

  useLayoutEffect(() => {
    if (restoredKey.current !== location.key) restoredKey.current = undefined;
    const saved = (location.state as { ruleReading?: ReadingPosition } | null)?.ruleReading;
    if (navigationType !== 'POP' || restoredKey.current === location.key || !saved || saved.url !== url
      || !game?.rules.some(rule => rule.id === saved.ruleId)
      || !visibleRules.some(rule => rule.id === saved.ruleId)
      || !Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return;
    restoredKey.current = location.key;
    pendingRestore.current = saved;
    handledRuleHash.current = `${game.id}:${location.hash}`;
    setExpandedRuleId(saved.ruleId);
  }, [game, visibleRules, location.key, location.state, location.hash, navigationType, url]);

  useLayoutEffect(() => {
    const saved = pendingRestore.current;
    if (!saved || expandedRuleId !== saved.ruleId) return;
    // Wait for the expanded card's layout and the browser's native POP restoration.
    const frame = window.requestAnimationFrame(() => {
      window.scrollTo({ left: saved.x, top: saved.y, behavior: 'instant' });
      pendingRestore.current = undefined;
      skipExpandScroll.current = false;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [expandedRuleId, location.key]);

  useEffect(() => {
    if (!location.hash) { handledRuleHash.current = undefined; return; }
    if (!game || !location.hash.startsWith('#rule-')) return;
    const hashKey = `${game.id}:${location.hash}`;
    if (handledRuleHash.current === hashKey) return;
    try {
      const ruleId = decodeURIComponent(location.hash.slice('#rule-'.length));
      // Cached data and the URL's search text can settle in separate renders.
      // Do not consume the hash until its card can actually be displayed.
      if (!visibleRules.some(rule => rule.id === ruleId)) return;
      handledRuleHash.current = hashKey;
      setExpandedRuleId(ruleId);
    } catch { /* Ignore malformed external hashes. */ }
  }, [game, visibleRules, location.hash]);

  useEffect(() => {
    if (!expandedRuleId || pendingRestore.current) return;
    if (skipExpandScroll.current) { skipExpandScroll.current = false; return; }
    const timer = window.setTimeout(() => {
      const isMobile = window.matchMedia('(max-width: 800px)').matches;
      document.getElementById(`rule-${expandedRuleId}`)?.scrollIntoView({ behavior: 'smooth', block: isMobile ? 'center' : 'start' });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [expandedRuleId]);

  useEffect(() => {
    setExpandedRuleId(current => current && !visibleRules.some(rule => rule.id === current) ? null : current);
  }, [expandedRuleId, visibleRules]);
  const onlyResultId = visibleRules.length === 1 && (game?.rules.length ?? 0) > 1 ? visibleRules[0].id : undefined;
  useEffect(() => {
    if (!onlyResultId) { autoExpandedRuleId.current = undefined; return; }
    if (autoExpandedRuleId.current === onlyResultId) return;
    autoExpandedRuleId.current = onlyResultId;
    setExpandedRuleId(current => {
      if (current !== onlyResultId) skipExpandScroll.current = true;
      return onlyResultId;
    });
  }, [onlyResultId]);

  const rememberReading = () => {
    if (!expandedRuleId) return;
    const ruleReading: ReadingPosition = { url, ruleId: expandedRuleId, x: window.scrollX, y: window.scrollY };
    // Preserve React Router's key/index and any existing entry state. Replacing through
    // navigate here would create a new key immediately before the Link pushes its target.
    window.history.replaceState({ ...window.history.state, usr: { ...window.history.state?.usr, ruleReading } }, '');
  };
  return { expandedRuleId, rememberReading, toggleExpandedRule: (id: string) => setExpandedRuleId(current => current === id ? null : id) };
};
