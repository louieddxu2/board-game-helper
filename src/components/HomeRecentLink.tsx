import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export const HomeRecentLink = ({ href, gameName, statement, date, className }: {
  href: string;
  gameName: string;
  statement: string;
  date?: ReactNode;
  className?: string;
}) => <Link to={href} className={className}>
  <span className="home-recent-heading">
    <span className="home-recent-game">{gameName}</span>
    {date && <span className="home-recent-added">{date}</span>}
  </span>
  <span className="home-recent-statement">{statement}</span>
</Link>;
