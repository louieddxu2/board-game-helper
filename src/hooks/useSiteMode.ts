import { useSession } from '../context/SessionContext';
import { useStoredSiteMode, writeSiteMode, type SiteMode } from '../lib/siteMode';

export const useSiteMode = () => {
  const { isAdmin, uncertainSubmissions, user } = useSession();
  const stored = useStoredSiteMode();
  const canSwitch = isAdmin || Boolean(uncertainSubmissions && user);
  const mode: SiteMode = canSwitch ? stored : 'wrong';
  return { mode, canSwitch, setMode: writeSiteMode };
};
