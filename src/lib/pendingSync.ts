import { api, ApiError } from './api';
import { localDb } from './localDb';
import { uncertainRulesApi } from './uncertainRulesApi';

const activeFlushes = new Map<string, { controller: AbortController; request: Promise<number> }>();

export const stopPendingSubmissions = (userId: string) => activeFlushes.get(userId)?.controller.abort();

export const pendingSubmissionError = (error: unknown) =>
  error instanceof ApiError && [400, 403, 404, 409, 413].includes(error.status) && error.code !== 'submission_account_changed'
    ? error.code : undefined;

const sameDraftAsSubmission = (
  draft: Awaited<ReturnType<typeof localDb.getDraft>>,
  gameId: string,
  statements: string[],
) => draft?.game?.id === gameId
  && draft.rules.filter((rule) => rule.statement.trim()).map((rule) => rule.statement.trim()).join('\n')
    === statements.map((statement) => statement.trim()).join('\n');

export const flushPendingSubmissions = (userId: string, retryId?: string): Promise<number> => {
  const current = activeFlushes.get(userId);
  if (current && !current.controller.signal.aborted) return retryId
    ? current.request.then(() => current.controller.signal.aborted ? 0 : flushPendingSubmissions(userId, retryId))
    : current.request;
  const controller = new AbortController();
  const options = { expectedAuthorId: userId, signal: controller.signal };
  const request = (async () => {
    const pendingItems = await localDb.getPending(userId);
    let synchronized = 0;
    for (const item of pendingItems) {
      if (controller.signal.aborted) break;
      if (retryId ? item.id !== retryId : Boolean(item.errorCode)) continue;
      try {
        if (item.kind === 'question') {
          const { rules, idempotencyKey, ...target } = item.payload;
          await uncertainRulesApi.create(target, rules, idempotencyKey, options);
          if (controller.signal.aborted) break;
          await localDb.clearQuestionDraft(userId, item.payload);
          await localDb.removePending(item.id);
          synchronized += 1;
          continue;
        }
        await api.submit(item.payload, options);
        if (controller.signal.aborted) break;
        await localDb.removePending(item.id);
        const draft = await localDb.getDraft();
        if (!controller.signal.aborted && sameDraftAsSubmission(
          draft,
          item.payload.gameId ?? '',
          item.payload.rules.map((rule) => rule.statement),
        )) await localDb.clearDraft();
        await Promise.all([
          item.payload.gameId ? localDb.invalidateGame(item.payload.gameId) : Promise.resolve(),
          item.payload.newGame ? localDb.invalidateGameCatalogSync() : Promise.resolve(),
          localDb.invalidateHome(),
        ]);
        synchronized += 1;
      } catch (error) {
        if (controller.signal.aborted || (error instanceof ApiError && (error.status === 401 || error.code === 'submission_account_changed'))) break;
        const blocked = pendingSubmissionError(error);
        if (blocked) await localDb.setPendingError(item.id, blocked);
      }
    }
    return synchronized;
  })().finally(() => { if (activeFlushes.get(userId)?.controller === controller) activeFlushes.delete(userId); });
  activeFlushes.set(userId, { controller, request });
  return request;
};
