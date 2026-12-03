import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { GameSummary } from '../shared/types';
import { UncertainAddPage } from './UncertainAddPage';

const mocks = vi.hoisted(() => ({
  session: vi.fn(), game: vi.fn(), searchGames: vi.fn(), suggestions: vi.fn<() => GameSummary[]>(), create: vi.fn(), confirm: vi.fn(), showToast: vi.fn(),
  getQuestionDraft: vi.fn(), saveQuestionDraft: vi.fn(), clearQuestionDraft: vi.fn(), getPending: vi.fn(), addPendingQuestion: vi.fn(), removePending: vi.fn(),
}));
vi.mock('../lib/api', () => ({ api: { game: mocks.game, searchGames: mocks.searchGames } }));
vi.mock('../lib/uncertainRulesApi', () => ({ uncertainRulesApi: { create: mocks.create } }));
vi.mock('../context/SessionContext', () => ({ useSession: mocks.session }));
vi.mock('../lib/localDb', () => ({ localDb: mocks }));
vi.mock('../context/ConfirmContext', () => ({ useConfirm: () => ({ confirm: mocks.confirm }) }));
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
// The real search reads the catalog; provide the search results that each form test needs.
vi.mock('../components/GameSearch', () => ({
  GameSearch: ({ value, onChange, onSelect }: { value: string; onChange(value: string): void; onSelect(game: GameSummary): void }) => <>
    <input aria-label="搜尋遊戲" value={value} onChange={(event) => onChange(event.target.value)} />
    {mocks.suggestions().map((game) => <button type="button" key={game.id} onClick={() => onSelect(game)}>{game.matchedVariantName ?? game.displayName}</button>)}
  </>,
}));

const bean = { id: 'g1', slug: 'seize-the-bean', displayName: '柏林咖啡館', englishName: 'Seize the Bean', aliases: [], ruleCount: 0, updatedAt: 1, rules: [], variants: [] };
const submissionAccount = { expectedAuthorId: 'admin' };
let path = '';
const Probe = () => { path = useLocation().pathname; return null; };
const renderPage = async (entry: string) => {
  render(<MemoryRouter initialEntries={[entry]}>
    <Routes><Route path="/add" element={<UncertainAddPage />} /><Route path="*" element={<Probe />} /></Routes>
  </MemoryRouter>);
  await screen.findByLabelText(/不確定的問題/);
};

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.game.mockResolvedValue({ game: bean });
  mocks.searchGames.mockResolvedValue({ games: [] });
  mocks.suggestions.mockReturnValue([]);
  mocks.confirm.mockResolvedValue(true);
  mocks.session.mockReturnValue({ user: { id: 'admin' }, canEdit: true });
  mocks.getQuestionDraft.mockResolvedValue(undefined);
  mocks.saveQuestionDraft.mockResolvedValue('draft');
  mocks.clearQuestionDraft.mockResolvedValue(undefined);
  mocks.getPending.mockResolvedValue([]);
});
afterEach(cleanup);

test('from a game page it records the question under that game with its settings', async () => {
  const user = userEvent.setup();
  mocks.create.mockResolvedValue({ uncertainRules: [{}], gameSlug: 'seize-the-bean', gameCreated: false });
  await renderPage('/add?game=seize-the-bean');
  expect(await screen.findByDisplayValue('柏林咖啡館')).toBeInTheDocument();
  await user.type(screen.getByLabelText(/不確定的問題/), '平手怎麼算？');
  await user.type(screen.getByLabelText('我傾向這樣玩'), '平分');
  await user.click(screen.getByRole('checkbox', { name: '已查過BGG無答案' }));
  await user.click(screen.getByRole('button', { name: '儲存 1 題' }));
  expect(mocks.create).toHaveBeenCalledWith({ gameId: 'g1' }, [{
    question: '平手怎麼算？', tableRuling: '平分', details: '', categories: [], playerCounts: [], editionNotes: [], checked: true,
  }], expect.any(String), submissionAccount);
  await waitFor(() => expect(path).toBe('/games/seize-the-bean'));
});

test('a name the catalog lacks becomes a new game after confirmation', async () => {
  const user = userEvent.setup();
  mocks.create.mockResolvedValue({ uncertainRules: [{}], gameSlug: 'new-game', gameCreated: true });
  await renderPage('/add');
  await user.type(screen.getByLabelText('搜尋遊戲'), '新遊戲');
  await user.type(screen.getByLabelText(/英文名稱/), 'New Game');
  await user.type(screen.getByLabelText(/不確定的問題/), '可以嗎？');
  await user.click(screen.getByRole('button', { name: '儲存 1 題' }));
  expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: '建立新遊戲？' }));
  expect(mocks.create).toHaveBeenCalledWith({ newGame: { displayName: '新遊戲', englishName: 'New Game' } }, [expect.objectContaining({ question: '可以嗎？', checked: false })], expect.any(String), submissionAccount);
  await waitFor(() => expect(path).toBe('/games/new-game'));
});

test('a typed name the catalog has selects that game instead of creating one', async () => {
  const user = userEvent.setup();
  mocks.searchGames.mockResolvedValue({ games: [bean] });
  await renderPage('/add');
  await user.type(screen.getByLabelText('搜尋遊戲'), '柏林咖啡館');
  await user.type(screen.getByLabelText(/不確定的問題/), '可以嗎？');
  await user.click(screen.getByRole('button', { name: '儲存 1 題' }));
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(await screen.findByDisplayValue('柏林咖啡館')).toHaveAttribute('readonly');
});

test('one record holds several questions, like recording several wrong rules', async () => {
  const user = userEvent.setup();
  mocks.create.mockResolvedValue({ uncertainRules: [{}, {}], gameSlug: 'seize-the-bean', gameCreated: false });
  await renderPage('/add?game=seize-the-bean');
  await screen.findByDisplayValue('柏林咖啡館');
  expect(screen.getByLabelText(/不確定的問題/)).not.toHaveFocus();
  await user.type(screen.getByLabelText(/不確定的問題/), '第一題');
  await user.click(screen.getByRole('button', { name: '＋新增一題' }));
  // The first question folds into its summary and the new one is ready to type.
  expect(screen.getByRole('button', { name: '第一題' })).toBeInTheDocument();
  expect(screen.getByLabelText(/不確定的問題/)).toHaveFocus();
  await user.keyboard('第二題');
  await user.click(screen.getByRole('checkbox', { name: '已查過BGG無答案' }));
  await user.click(screen.getByRole('button', { name: '＋新增一題' }));
  await user.click(screen.getByRole('button', { name: '移除第 3 題' }));
  expect(screen.getByText('2 題')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '儲存 2 題' }));
  expect(mocks.create).toHaveBeenCalledWith({ gameId: 'g1' }, [
    expect.objectContaining({ question: '第一題', checked: false }),
    expect.objectContaining({ question: '第二題', checked: true }),
  ], expect.any(String), submissionAccount);
});

test('reopening a folded question shows its fields again', async () => {
  const user = userEvent.setup();
  await renderPage('/add?game=seize-the-bean');
  await screen.findByDisplayValue('柏林咖啡館');
  await user.type(screen.getByLabelText(/不確定的問題/), '第一題');
  await user.click(screen.getByRole('button', { name: '＋新增一題' }));
  await user.click(screen.getByRole('button', { name: '第一題' }));
  expect(screen.getByLabelText(/不確定的問題/)).toHaveValue('第一題');
  expect(screen.getByLabelText(/不確定的問題/)).toHaveFocus();
  expect(screen.getByRole('button', { name: '新增不確定的問題' })).toBeInTheDocument();
});

test('a checked row requires a question, while a search-prefilled expansion alone can be skipped', async () => {
  const user = userEvent.setup();
  const expansion = { ...bean, matchedVariantName: '柏林咖啡館擴充' };
  mocks.suggestions.mockReturnValue([expansion]);
  mocks.create.mockResolvedValue({ uncertainRules: [{}], gameSlug: bean.slug, gameCreated: false });
  await renderPage('/add');
  await user.click(screen.getByRole('button', { name: expansion.matchedVariantName }));
  const checked = screen.getByRole('checkbox', { name: '已查過BGG無答案' });
  await user.click(checked);
  await user.click(screen.getByRole('button', { name: /^儲存$/u }));
  expect(screen.getByRole('alert')).toHaveTextContent('第 1 題還沒填問題');
  expect(screen.getByLabelText(/不確定的問題/)).toHaveFocus();
  expect(mocks.create).not.toHaveBeenCalled();
  await user.click(checked);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: '＋新增一題' }));
  await user.keyboard('第二題');
  await user.click(screen.getByRole('button', { name: '儲存 1 題' }));
  expect(mocks.create).toHaveBeenCalledWith({ gameId: bean.id }, [expect.objectContaining({ question: '第二題' })], expect.any(String), submissionAccount);
});

test('the add button disappears at 20 questions and returns when a row is removed', async () => {
  await renderPage('/add?game=seize-the-bean');
  await screen.findByDisplayValue('柏林咖啡館');
  for (let count = 1; count < 20; count += 1) {
    fireEvent.click(screen.getByRole('button', { name: '＋新增一題' }));
  }
  expect(screen.getByRole('button', { name: '移除第 20 題' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '＋新增一題' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '移除第 20 題' }));
  expect(screen.getByRole('button', { name: '＋新增一題' })).toBeEnabled();
});

test('changing games drops the automatic expansion and keeps a manually added edition', async () => {
  const user = userEvent.setup();
  const expansion = { ...bean, matchedVariantName: '柏林咖啡館擴充' };
  const otherGame = { ...bean, id: 'g2', slug: 'other-game', displayName: '另一款遊戲' };
  mocks.game.mockImplementation(async (id: string) => ({ game: id === otherGame.id ? otherGame : bean }));
  mocks.suggestions.mockReturnValue([expansion, otherGame]);
  mocks.create.mockResolvedValue({ uncertainRules: [{}], gameSlug: otherGame.slug, gameCreated: false });
  await renderPage('/add');

  await user.click(screen.getByRole('button', { name: expansion.matchedVariantName }));
  expect(screen.getByRole('button', { name: expansion.matchedVariantName })).toHaveAttribute('aria-pressed', 'true');
  await user.type(screen.getByLabelText(/不確定的問題/), '平手怎麼算？');
  await user.click(screen.getByRole('button', { name: '＋新增版本／擴充' }));
  await user.type(screen.getByLabelText('版本／擴充名稱'), '繁中版');
  await user.click(screen.getByRole('button', { name: '新增' }));

  await user.click(screen.getByRole('button', { name: '重新選擇' }));
  await user.click(screen.getByRole('button', { name: otherGame.displayName }));
  expect(screen.getByDisplayValue(otherGame.displayName)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: expansion.matchedVariantName })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '繁中版' })).toHaveAttribute('aria-pressed', 'true');
  await user.click(screen.getByRole('button', { name: '儲存 1 題' }));
  expect(mocks.create).toHaveBeenCalledWith({ gameId: otherGame.id }, [
    expect.objectContaining({ question: '平手怎麼算？', editionNotes: ['繁中版'] }),
  ], expect.any(String), submissionAccount);
});
