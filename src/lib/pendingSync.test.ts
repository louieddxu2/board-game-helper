import { afterEach, describe, expect, test, vi } from 'vitest';
import { api } from './api';
import { localDb } from './localDb';
import { flushPendingSubmissions, stopPendingSubmissions } from './pendingSync';
import { uncertainRulesApi } from './uncertainRulesApi';

const payload = (id: string, statement: string) => ({ gameId: 'game-1', idempotencyKey: id, rules: [{ statement }] });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('offline submission synchronization', () => {
  test('only flushes the active account records and keeps failed records', async () => {
    vi.spyOn(localDb, 'getPending').mockResolvedValue([
      { id: 'ok-key-1', userId: 'user-1', payload: payload('ok-key-1', 'ok'), createdAt: 1 },
      { id: 'fail-key', userId: 'user-1', payload: payload('fail-key', 'fail'), createdAt: 2 },
    ]);
    vi.spyOn(api, 'submit')
      .mockResolvedValueOnce({ submissionId: 'submission-1', gameId: 'game-1', gameSlug: 'game-1', gameCreated: false, reused: false })
      .mockRejectedValueOnce(new Error('offline'));
    const remove = vi.spyOn(localDb, 'removePending').mockResolvedValue(undefined);
    vi.spyOn(localDb, 'getDraft').mockResolvedValue(undefined);
    const invalidateGame = vi.spyOn(localDb, 'invalidateGame').mockResolvedValue(undefined);
    const invalidateHome = vi.spyOn(localDb, 'invalidateHome').mockResolvedValue(undefined);

    await expect(flushPendingSubmissions('user-1')).resolves.toBe(1);

    expect(localDb.getPending).toHaveBeenCalledWith('user-1');
    expect(api.submit).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledWith('ok-key-1');
    expect(invalidateGame).toHaveBeenCalledWith('game-1');
    expect(invalidateHome).toHaveBeenCalledOnce();
  });

  test('deduplicates simultaneous flushes for one account', async () => {
    let release!: () => void;
    vi.spyOn(localDb, 'getPending').mockImplementation(() => new Promise((resolve) => { release = () => resolve([]); }));
    const first = flushPendingSubmissions('user-1');
    const second = flushPendingSubmissions('user-1');
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([0, 0]);
    expect(localDb.getPending).toHaveBeenCalledOnce();
  });

  test('retries a question with its original key and cleans up only its matching draft', async () => {
    const question = { gameId: 'game-1', idempotencyKey: 'question-key', rules: [{ question: 'What happens on a tie?' }] };
    vi.spyOn(localDb, 'getPending').mockResolvedValue([
      { id: question.idempotencyKey, kind: 'question', userId: 'user-1', payload: question, createdAt: 1 },
    ]);
    const create = vi.spyOn(uncertainRulesApi, 'create')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ uncertainRules: [], gameSlug: 'game-1', gameCreated: false, reused: true });
    const clear = vi.spyOn(localDb, 'clearQuestionDraft').mockResolvedValue(undefined);
    const clearOrdinary = vi.spyOn(localDb, 'clearDraft');
    const remove = vi.spyOn(localDb, 'removePending').mockResolvedValue(undefined);

    await expect(flushPendingSubmissions('user-1')).resolves.toBe(0);
    expect(clear).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    await expect(flushPendingSubmissions('user-1')).resolves.toBe(1);
    expect(create.mock.calls).toEqual([
      [{ gameId: 'game-1' }, question.rules, question.idempotencyKey, { expectedAuthorId: 'user-1', signal: expect.any(AbortSignal) }],
      [{ gameId: 'game-1' }, question.rules, question.idempotencyKey, { expectedAuthorId: 'user-1', signal: expect.any(AbortSignal) }],
    ]);
    expect(clear).toHaveBeenCalledWith('user-1', question);
    expect(remove).toHaveBeenCalledWith(question.idempotencyKey);
    expect(clearOrdinary).not.toHaveBeenCalled();
  });

  test('cancels the old account request and leaves the rest of its queue untouched', async () => {
    vi.spyOn(localDb, 'getPending').mockResolvedValue([
      { id: 'first-key', userId: 'user-1', payload: payload('first-key', 'a'), createdAt: 1 },
      { id: 'second-key', userId: 'user-1', payload: payload('second-key', 'b'), createdAt: 2 },
    ]);
    const remove = vi.spyOn(localDb, 'removePending');
    const submit = vi.spyOn(api, 'submit').mockImplementation((_, options) => new Promise((_, reject) => {
      options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
    }));
    const run = flushPendingSubmissions('user-1');
    await Promise.resolve();
    stopPendingSubmissions('user-1');
    await expect(run).resolves.toBe(0);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][1]?.expectedAuthorId).toBe('user-1');
    expect(remove).not.toHaveBeenCalled();
  });
});
