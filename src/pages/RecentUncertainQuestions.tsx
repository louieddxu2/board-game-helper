import { useEffect, useState } from 'react';
import { HomeFeaturedRail } from '../components/HomeFeaturedRail';
import { HomeRecentLink } from '../components/HomeRecentLink';
import { uncertainRulesApi } from '../lib/uncertainRulesApi';
import type { RecentUncertainQuestion } from '../shared/contentTypes';

const heading = '近期新增的不確定規則';
const addedDate = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric' });
const gameHref = ({ gameSlug }: RecentUncertainQuestion) => `/games/${encodeURIComponent(gameSlug)}`;

const questionLink = (question: RecentUncertainQuestion, className?: string) => {
  const { id, gameName, question: statement, createdAt } = question;
  const date = Number.isFinite(createdAt) ? new Date(createdAt) : undefined;
  return <HomeRecentLink href={`${gameHref(question)}#question-${encodeURIComponent(id)}`} gameName={gameName} statement={statement} className={className}
    date={date && <time dateTime={date.toISOString()}>{addedDate.format(date)} 新增</time>} />;
};

export const RecentUncertainQuestions = ({ swipeable = false }: { swipeable?: boolean }) => {
  const [questions, setQuestions] = useState<RecentUncertainQuestion[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    void uncertainRulesApi.recent().then(data => { if (active) setQuestions(data.questions); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt]);
  return <section className={`content-section home-rule-section${swipeable ? ' home-discover-section' : ''}`}>
    <div className="section-heading"><div><h2>{heading}</h2></div></div>
    {failed ? <p className="form-error" role="alert">暫時無法讀取近期問題。
      <button type="button" className="text-action" onClick={() => setAttempt(value => value + 1)}>重試</button></p>
      : !questions ? <p className="muted">讀取中…</p> : questions.length === 0 ? <p className="muted">目前沒有近期問題。</p>
        : swipeable ? <HomeFeaturedRail label={heading} games={questions.map(question => ({
          id: question.id,
          name: question.gameName,
          href: gameHref(question),
          content: questionLink(question, 'home-question-card'),
        }))} /> : <ul className="home-recent-list">{questions.map(question => <li key={question.id}>{questionLink(question)}</li>)}</ul>}
  </section>;
};
