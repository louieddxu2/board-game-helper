import { useSiteMode } from '../hooks/useSiteMode';
import { useSearchParams } from 'react-router-dom';
import { ContributionKindNav } from '../components/ContributionKindNav';
import { useSession } from '../context/SessionContext';
import { AddPage } from './AddPage';
import { UncertainAddPage } from './UncertainAddPage';

export const AddRoute = () => {
  const { canSwitch } = useSiteMode();
  const { loading } = useSession();
  const [params] = useSearchParams();
  const kind = canSwitch && params.get('kind') === 'question' ? 'question' : 'rule';
  if (loading && params.get('kind') === 'question') return <section className="narrow-page" aria-busy="true"><p>正在確認權限…</p></section>;
  return <>
    {canSwitch && <ContributionKindNav kind={kind} label="記錄類型" className="add-kind-nav" />}
    {kind === 'question' ? <UncertainAddPage /> : <AddPage />}
  </>;
};
