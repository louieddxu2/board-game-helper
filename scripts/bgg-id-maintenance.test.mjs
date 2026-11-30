// @vitest-environment node
import { afterEach, beforeEach, expect, test } from 'vitest';
import { fillSql, initialState, resolve, scan, scanSql } from './bgg-id-maintenance.mjs';
import { buildMigratedSchema } from './check-d1-trigger-fanout.mjs';

const now = 2_000_000_000_000;
let db;
let state;
let sqlLog;
const query = (sql) => {
  sqlLog.push(sql);
  return db.prepare(sql).all();
};

beforeEach(() => {
  db = buildMigratedSchema();
  state = initialState(now);
  sqlLog = [];
}, 20_000);
afterEach(() => db?.close());

const add = (id, { title = id, kind = 'base', visibility = 'public', bggId = null, created = now - 10, updated = created } = {}) => {
  db.prepare(`INSERT INTO games (id, slug, display_name, normalized_name, entity_kind, visibility, bgg_id, created_at, updated_at, review_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`).run(id, id, title, id, kind, visibility, bggId, created, updated);
};
const external = (id, bggId) => db.prepare(`
  INSERT INTO game_external_ids (id, game_id, source, external_id, relation, created_at)
  VALUES (?, ?, 'bgg', ?, 'edition', ?)
`).run(id, id, String(bggId), now);
const title = (id, name) => db.prepare('UPDATE games SET display_name = ?, updated_at = ? WHERE id = ?').run(name, now + 5, id);
const decision = ({ id, check }, bggId) => ({
  gameId: id, check, status: 'match', bggId, source: `https://boardgamegeek.com/boardgame/${bggId}`, evidence: 'Verified title and publisher',
});
const idOf = id => db.prepare('SELECT bgg_id FROM games WHERE id = ?').get(id).bgg_id;

test('uses an index range, preserves the checkpoint and pages through games sharing a timestamp', () => {
  add('old', { created: state.since - 1, updated: now - 1 });
  add('variant', { kind: 'expansion' });
  add('hidden', { visibility: 'hidden' });
  add('already', { bggId: 9_900_011 });
  add('external');
  external('external', 9_900_012);
  for (let i = 0; i < 103; i += 1) add(`test-bgg-${i}`);
  expect(scan(state, now, query)).toMatchObject({ found: 103, waiting: 103 });
  expect(Object.keys(state.queue)).toHaveLength(103);
  expect(sqlLog).toHaveLength(2);
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${scanSql({ since: state.since, from: now - 1, until: now })}`).all();
  expect(plan.some(({ detail }) => detail.includes('SEARCH g USING INDEX idx_games_updated_at'))).toBe(true);
  expect(plan.some(({ detail }) => detail.includes('SEARCH e USING COVERING INDEX idx_game_external_ids_game_source'))).toBe(true);
  add('arrived-late', { updated: now - 1 });
  expect(scan(state, now + 1, query)).toMatchObject({ found: 1, waiting: 104 });
});

test('updates only the ID and leaves normal publication to the existing outbox', () => {
  const bggId = 9_900_021;
  add('claimed-a', { title: "Alice's edition" });
  const result = scan(state, now, query);
  const game = result.games[0];
  const before = db.prepare('SELECT * FROM games WHERE id = ?').get(game.id);
  const change = resolve(state, [decision(game, bggId)], query);
  expect(change).toMatchObject([{ status: 'filled', bggId }]);
  expect(db.prepare('SELECT * FROM games WHERE id = ?').get(game.id)).toEqual({ ...before, bgg_id: bggId });
  expect(db.prepare("SELECT 1 FROM catalog_change_outbox WHERE catalog = 'game' AND entity_key = ?").get(game.id)).toBeTruthy();
  expect(query(fillSql(state.queue[game.id].game, bggId))).toEqual([]);
  expect(scan(state, now + 1, query)).toMatchObject({ found: 0, waiting: 0 });
});

test('fills a verified English title alongside the ID without replacing existing or equivalent names', () => {
  add('localized', { title: '羊駝山谷' });
  add('english', { title: 'Night at the zoo' });
  add('translated', { title: '復土誓約' });
  db.prepare('UPDATE games SET english_name = ? WHERE id = ?').run('Covenant', 'translated');
  const { games } = scan(state, now, query);
  const titles = { localized: 'Llamaland', english: 'Night at the Zoo', translated: 'Another title' };
  const changes = resolve(state, games.map((game, index) => ({
    ...decision(game, 9_900_040 + index), englishName: titles[game.id],
  })), query);
  expect(changes.find(({ gameId }) => gameId === 'localized')).toMatchObject({ status: 'filled', englishName: 'Llamaland' });
  const names = db.prepare("SELECT id, display_name, english_name FROM games WHERE id IN ('localized', 'english', 'translated') ORDER BY id").all();
  expect(names).toEqual([
    { id: 'english', display_name: 'Night at the zoo', english_name: null },
    { id: 'localized', display_name: '羊駝山谷', english_name: 'Llamaland' },
    { id: 'translated', display_name: '復土誓約', english_name: 'Covenant' },
  ]);
  expect(sqlLog.filter(sql => /UPDATE games AS g/u.test(sql))).toHaveLength(3);
});

test('reports external ownership conflicts and keeps renamed games from using stale decisions', () => {
  const bggId = 9_900_031;
  add('conflicted');
  add('renamed');
  add('owner', { created: state.since - 1 });
  external('owner', bggId);
  const { games: [conflicted, renamed] } = scan(state, now, query);
  title('renamed', 'New title');
  expect(resolve(state, [decision(conflicted, bggId), decision(renamed, bggId + 1)], query)).toMatchObject([
    { status: 'conflict', currentOwner: 'owner' }, { status: 'stale' },
  ]);
  expect(idOf('conflicted')).toBeNull();
  expect(idOf('renamed')).toBeNull();
  const next = scan(state, now + 10, query);
  expect(next).toMatchObject({ found: 1, waiting: 1, games: [{ id: 'renamed', display_name: 'New title' }] });
  expect(() => resolve(state, [decision(renamed, bggId + 1)], query)).toThrow();
  const [current] = next.games;
  const calls = sqlLog.length;
  expect(resolve(state, [{ gameId: current.id, check: current.check, status: 'review', evidence: 'Two editions' }], query))
    .toMatchObject([{ status: 'review' }]);
  expect(sqlLog).toHaveLength(calls);
  expect(scan(state, now + 15, query)).toMatchObject({ found: 0, waiting: 0 });
});
