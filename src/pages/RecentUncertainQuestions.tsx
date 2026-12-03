import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { uncertainRulesApi } from '../lib/uncertainRulesApi';
import type { RecentUncertainQuestion } from '../shared/contentTypes';

export const RecentUncertainQuestions = () => {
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
  return <section className="content-section home-rule-section">
    <div className="section-heading"><div><h2>近期新增的不確定規則</h2></div></div>
    {failed ? <p className="form-error" role="alert">暫時無法讀取近期問題。
      <button type="button" className="text-action" onClick={() => setAttempt(value => value + 1)}>重試</button></p>
      : !questions ? <p className="muted">讀取中…</p> : questions.length === 0 ? <p className="muted">目前還沒有已審核的問題。</p>
        : <ul className="home-recent-list">{questions.map(({ id, gameSlug, gameName, question }) => <li key={id}>
          <Link to={`/games/${encodeURIComponent(gameSlug)}#question-${id}`}>
            <span className="home-recent-heading"><span className="home-recent-game">{gameName}</span></span>
            <span className="home-recent-statement">{question}</span>
          </Link>
        </li>)}</ul>}
  </section>;
};
