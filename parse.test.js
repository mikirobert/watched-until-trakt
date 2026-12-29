const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLine, pickEpisodes, matchTitle, hasStrayWords, buildImport } = require('./parse.js');

const NOW = new Date('2020-01-01');
const season = (s, count, released = '2010-01-01') =>
  Array.from({ length: count }, (_, i) => ({ season: s, episode: i + 1, released }));
const SHOW = [...season(0, 2), ...season(1, 10), ...season(2, 12), ...season(3, 8, '2030-01-01')];

const codes = (line) => {
  const parsed = parseLine(line);
  if (parsed.error) return parsed.error;
  const { picked, error } = pickEpisodes(parsed.ranges, SHOW, NOW);
  return error ?? picked.map((e) => `${e.season}x${e.episode}`);
};
const run = (s, from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${s}x${from + i}`);

test('reads the ways people write where they stopped', () => {
  const s1AndHalf = [...run(1, 1, 10), ...run(2, 1, 6)];
  for (const spec of ['S1, S2 until E6', 'until S2E6', 'till season 2 episode 6', 'S1 S2 till ep 6',
    's1 and s2 to e6', 'S1 & S2 E1-6', 'S1, S2E1–E6', 'S1E1 - S2E6', 'up to s2 e6', 'season 1, season 2 up to ep. 6']) {
    assert.deepEqual(codes(`Show ${spec}`), s1AndHalf, spec);
  }
  assert.deepEqual(codes('Show S1-2'), [...run(1, 1, 10), ...run(2, 1, 12)]);
  assert.deepEqual(codes('Show S1E1-3, E5'), [...run(1, 1, 3), '1x5']);
  assert.deepEqual(codes('Show S2E4'), ['2x4']);
});

test('a bare title means every aired episode, without specials', () => {
  assert.deepEqual(codes('Show'), [...run(1, 1, 10), ...run(2, 1, 12)]);
  assert.deepEqual(codes('Show S0'), run(0, 1, 2));
});

test('refuses to guess', () => {
  for (const spec of ['S2 until E6 i think', 'until E4', 'S2, until E6', 'S1-S2, E4', 'S2 half', 'S2E6-E3', 'S3-S1']) {
    assert.match(String(codes(`Show ${spec}`)), /Can't read/, spec);
  }
  assert.match(codes('S1, S2'), /name of the show/);
  assert.match(codes('Show S2 until E13'), /last aired episode of that season is E12/);
  assert.match(codes('Show S3'), /hasn't aired/);
  assert.match(codes('Show until S9E1'), /Season 9/);
});

test('keeps titles that look like instructions intact', () => {
  assert.deepEqual(parseLine('Till Death S1').title, 'Till Death');
  assert.deepEqual(parseLine('The 100: S1').title, 'The 100');
  assert.deepEqual(parseLine('S.W.A.T. (2017) S1'), { title: 'S.W.A.T.', year: '2017', ranges: [{ from: [1, 0], to: [1, Infinity] }] });
  assert.equal(parseLine('How to Get Away with Murder').ranges, null);
});

test('only an exact name is matched without asking', () => {
  const us = { name: 'The Office', releaseInfo: '2005–2013', type: 'series' };
  const uk = { name: 'The Office', releaseInfo: '2001–2003', type: 'series' };
  const film = { name: 'Titanic', releaseInfo: '1997', type: 'movie' };
  const show = { name: 'Titanic', releaseInfo: '1996', type: 'series' };
  const list = [us, uk, film, show, { name: 'Pokémon', releaseInfo: '1997', type: 'series' }];
  assert.deepEqual(matchTitle({ title: 'the office' }, list), { exact: [us, uk], mixed: false });
  assert.deepEqual(matchTitle({ title: 'The Office', year: '2001' }, list), { exact: [uk], mixed: false });
  assert.equal(matchTitle({ title: 'pokemon' }, list).exact.length, 1);
  assert.equal(matchTitle({ title: 'office' }, list).exact.length, 0);
  assert.equal(matchTitle({ title: 'Titanic' }, list).mixed, true);
  assert.deepEqual(matchTitle({ title: 'Titanic', year: '1997' }, list), { exact: [film], mixed: false });
});

test('notices instructions left inside the title', () => {
  for (const line of ['Lost season one', 'Lost half of season 2', 'Dexter 4x05', 'Mr. Robot first season']) {
    assert.equal(hasStrayWords(parseLine(line).title), true, line);
  }
  assert.equal(hasStrayWords('Breking Bad'), false);
});

test('writes everything once in the format Trakt imports', () => {
  const picked = [{ season: 1, episode: 1 }];
  assert.deepEqual(buildImport([{ imdbId: 'tt1', picked }, { imdbId: 'tt1', picked }]),
    [{ type: 'episode', imdb_id: 'tt1', season: 1, episode: 1, watched_at: 'unknown' }]);
  const movie = { imdbId: 'tt2', isMovie: true, picked: [] };
  assert.deepEqual(buildImport([movie, movie]), [{ type: 'movie', imdb_id: 'tt2', watched_at: 'unknown' }]);
});
