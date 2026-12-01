import { Link, useLocation, useParams } from 'react-router-dom';
import { UncertainRulePollPanel } from '../components/UncertainRulePollPanel';
import { useSession } from '../context/SessionContext';
import { usePageTitle } from '../hooks/usePageTitle';
import { loginHref } from '../lib/loginNavigation';

export const UncertainRulePollPage = () => {
  usePageTitle('玩法投票');
  const { ruleId } = useParams();
  const location = useLocation();
  const { user, loading } = useSession();
  return <section className="narrow-page" aria-label="玩法投票">
    {loading ? <p role="status">載入中…</p> : user && ruleId
      ? <UncertainRulePollPanel key={`${user.id}:${ruleId}`} ruleId={ruleId} standalone />
      : <Link className="button primary" to={loginHref(location)}>登入參與玩法投票</Link>}
  </section>;
};
