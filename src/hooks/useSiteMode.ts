import { useSession } from '../context/SessionContext';
import { useStoredSiteMode, writeSiteMode, type SiteMode } from '../lib/siteMode';

export const useSiteMode = () => {
  const { isAdmin, uncertainSubmissions, user, loading } = useSession();
  const stored = useStoredSiteMode();
  const canSwitch = isAdmin || Boolean(uncertainSubmissions && user);
  const mode: SiteMode = canSwitch ? stored : 'wrong';
  const waitingForQuestions = Boolean(loading && !user && stored === 'uncertain');
  return { mode, canSwitch, showRules: mode !== 'uncertain', showQuestions: mode !== 'wrong', waitingForQuestions, setMode: writeSiteMode };
};
