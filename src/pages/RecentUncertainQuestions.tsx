import { useEffect, useState } from 'react';
import { HomeFeaturedRail } from '../components/HomeFeaturedRail';
import { HomeRecentLink } from '../components/HomeRecentLink';
import { useSession } from '../context/SessionContext';
import { secondaryGameName } from '../lib/gameSecondaryName';
import { uncertainRulesApi } from '../lib/uncertainRulesApi';
import type { FeaturedUncertainQuestion, RecentUncertainQuestion, UncertainHomeQuestions } from '../shared/contentTypes';

const heading = '近期新增的不確定規則';
const addedDate = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric' });
const gameHref = ({ gameSlug }: RecentUncertainQuestion) => `/games/${encodeURIComponent(gameSlug)}`;

const questionLink = (question: RecentUncertainQuestion, featured = false) => {
  const { id, gameName, question: statement, createdAt } = question;
  const date = Number.isFinite(createdAt) ? new Date(createdAt) : undefined;
  const count = question.addedCount === undefined ? '' : ` ${question.addedCount} 題`;
  return <HomeRecentLink href={`${gameHref(question)}#question-${encodeURIComponent(id)}`} gameName={gameName} statement={statement}
    className={featured ? 'home-question-card' : undefined}
    date={!featured && date ? <time dateTime={date.toISOString()}>{addedDate.format(date)} 新增{count}</time> : undefined} />;
};

export const useHomeQuestions = (enabled: boolean, includeFeatured = false) => {
  const { user, isAdmin } = useSession();
  const scope = enabled && user ? `${user.id}:${isAdmin}:${includeFeatured}` : undefined;
  const [result, setResult] = useState<{ scope: string; data?: UncertainHomeQuestions; failed?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!scope) return;
    let active = true;
    void uncertainRulesApi.recent(includeFeatured).then(data => { if (active) setResult({ scope, data }); })
      .catch(() => { if (active) setResult({ scope, failed: true }); });
    return () => { active = false; };
  }, [scope, includeFeatured, attempt]);
  const current = result?.scope === scope ? result : undefined;
  return { data: current?.data, failed: current?.failed, retry: () => { setResult(undefined); setAttempt(value => value + 1); } };
};

export const HomeQuestionRail = ({ questions, label }: { questions: FeaturedUncertainQuestion[]; label: string }) =>
  <HomeFeaturedRail label={label} games={questions.map(question => ({
    id: question.id,
    name: question.gameName,
    altName: secondaryGameName(question.gameName, question.gameEnglishName),
    href: gameHref(question),
    content: questionLink(question, true),
  }))} />;

export const RecentUncertainQuestions = ({ data, failed, retry }: ReturnType<typeof useHomeQuestions>) => {
  const questions = data?.questions;
  return <section className="content-section home-rule-section" aria-label={heading}>
    <div className="section-heading"><div><h2>{heading}</h2></div></div>
    {failed ? <p className="form-error" role="alert">暫時無法讀取近期問題。
      <button type="button" className="text-action" onClick={retry}>重試</button></p>
      : !questions ? <p className="muted">讀取中…</p> : questions.length === 0 ? <p className="muted">目前沒有近期問題。</p>
        : <ul className="home-recent-list">{questions.map(question => <li key={question.id}>{questionLink(question)}</li>)}</ul>}
  </section>;
};
