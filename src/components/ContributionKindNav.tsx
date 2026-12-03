import { Link, useLocation } from 'react-router-dom';
import type { ContributionKind } from '../shared/submissionTypes';

export const ContributionKindNav = ({ kind, className, label }: { kind: ContributionKind; className?: string; label: string }) => {
  const { pathname, search } = useLocation();
  const href = (next: ContributionKind) => {
    const params = new URLSearchParams(search);
    if (next === 'question') params.set('kind', next);
    else params.delete('kind');
    return params.size ? `${pathname}?${params}` : pathname;
  };
  return <nav className={`contribution-kind-nav ${className ?? ''}`} aria-label={label}>
    <Link to={href('rule')} replace aria-current={kind === 'rule' ? 'page' : undefined}>玩錯的規則</Link>
    <Link to={href('question')} replace aria-current={kind === 'question' ? 'page' : undefined}>不確定的規則</Link>
  </nav>;
};
