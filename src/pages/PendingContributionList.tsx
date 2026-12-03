import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useConfirm } from '../context/ConfirmContext';
import { localDb, type PendingContribution } from '../lib/localDb';
import { pendingContributionDraft } from '../lib/pendingContributionDraft';
import { flushPendingSubmissions, stopPendingSubmissions } from '../lib/pendingSync';
import { writeSiteMode } from '../lib/siteMode';

const failureLabel = (code: string) => {
  switch (code) {
    case 'PENDING_RULE_LIMIT_REACHED': return '此類待審額度已滿。';
    case 'PENDING_GAME_LIMIT_REACHED': return '新遊戲額度已滿。';
    case 'game_not_found': return '需要重新選擇遊戲。';
    case 'forbidden': return '目前無法使用這類投稿。';
    default: return '請確認投稿內容後再送出。';
  }
};

export const PendingContributionList = ({ userId, canOpenQuestions }: { userId: string; canOpenQuestions: boolean }) => {
  const { confirm } = useConfirm();
  const navigate = useNavigate();
  const [items, setItems] = useState<PendingContribution[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    const load = () => { void Promise.resolve().then(() => localDb.getPending(userId))
      .then(pending => { if (active) setItems(pending); }).catch(() => undefined); };
    load();
    window.addEventListener('rules-pending-change', load);
    return () => { active = false; window.removeEventListener('rules-pending-change', load); };
  }, [userId]);
  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    try { await action(); }
    catch { setMessage('無法更新待送紀錄，請稍後再試。'); }
    finally { setBusy(false); }
  };
  const retry = (item: PendingContribution) => act(async () => {
    if (!await flushPendingSubmissions(userId, item.id)) setMessage('目前仍無法送出，紀錄已留在待送清單。');
  });
  const edit = (item: PendingContribution) => act(async () => {
    const original = item.kind === 'question' ? await localDb.getQuestionDraft(userId) : await localDb.getDraft();
    if (original && !await confirm({ title: '編輯這筆待送紀錄？', message: '這會取代目前同類型的本機草稿。', confirmLabel: '開啟待送紀錄' })) return;
    const draft = await pendingContributionDraft(item);
    if (await localDb.restorePendingDraft(item.id, userId, draft)) {
      writeSiteMode(item.kind === 'question' ? 'uncertain' : 'wrong');
      navigate('/add');
    }
  });
  const discard = (item: PendingContribution) => act(async () => {
    if (!await confirm({ title: '移除這筆本機待送紀錄？', message: '若先前已送達，仍可在投稿狀態查看。', confirmLabel: '移除待送紀錄' })) return;
    stopPendingSubmissions(userId);
    await localDb.removePending(item.id);
  });
  const owned = items.filter(item => item.userId === userId);
  if (!owned.length) return null;
  return <section id="pending-submissions" className="account-card">
    <h2>本機待送紀錄</h2>
    <ul className="account-list">{owned.map(item => {
      const label = item.kind === 'question' ? item.payload.rules[0]?.question : item.payload.rules[0]?.statement;
      const mayEdit = item.kind !== 'question' || canOpenQuestions;
      return <li className="contribution-item" key={item.id}>
        <div><strong>{label}</strong><p>{item.errorCode ? failureLabel(item.errorCode) : '等待送出'}</p></div>
        <div>
          <button type="button" className="text-action" disabled={busy || !mayEdit} onClick={() => void retry(item)}>重試</button>
          {item.errorCode && mayEdit && <button type="button" className="text-action" disabled={busy} onClick={() => void edit(item)}>編輯</button>}
          <button type="button" className="danger-link" disabled={busy} onClick={() => void discard(item)}>移除</button>
        </div>
      </li>;
    })}</ul>
    {message && <p role="status">{message}</p>}
  </section>;
};
