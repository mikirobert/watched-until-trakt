// Pure logic: reads one line of notes and turns it into Trakt import entries.
// Loaded as a classic script so index.html also works when opened from disk.

const UNTIL = '(?:until|till|up to|through|to)';
const SPEC_START = new RegExp(
  `\\s(?=(?:${UNTIL}\\s+)?(?:s|seasons?|e|eps?\\.?|episodes?)\\s*\\d)`, 'i');

const FORMAT_HINT = 'Write it like "S1, S2 until E6".';

/** "Mr. Robot (2015) S1, S2 until E6" -> { title, year, ranges } or { error }. ranges === null means the whole show or a movie. */
function parseLine(line) {
  const text = line.trim();
  const cut = text.search(SPEC_START);
  let title = (cut === -1 ? text : text.slice(0, cut)).replace(/[\s:,–—-]+$/, '');
  const spec = cut === -1 ? '' : text.slice(cut).trim();

  if (!title || /^(?:s|seasons?|e|eps?|episodes?)\s*\d+/i.test(title)) {
    return { error: 'Start the line with the name of the show.' };
  }
  const yearMatch = title.match(/^(.+?)\s*\((\d{4})\)$/);
  if (yearMatch) title = yearMatch[1];
  const result = { title, year: yearMatch ? yearMatch[2] : null };
  if (!spec) return { ...result, ranges: null };

  const ranges = parseSpec(spec);
  return ranges ? { ...result, ranges } : { error: `Can't read "${spec}". ${FORMAT_HINT}` };
}

/** Returns [{ from: [season, episode], to: [season, episode] }], or null when any part is unclear. Episode 0 / Infinity mean "start / end of season". */
function parseSpec(spec) {
  const parts = spec.toLowerCase()
    .replace(/seasons?\s*(?=\d)/g, 's')
    .replace(/(?:episodes?|eps?)\.?\s*(?=\d)/g, 'e')
    .replace(/\b([se])\s+(?=\d)/g, '$1')
    .replace(new RegExp(`\\b${UNTIL}\\b|[–—]`, 'g'), '-')
    .replace(/\band\b|[&+;]/g, ',')
    .replace(/\s*([-,])\s*/g, '$1')
    .replace(/(s\d+)\s+(?=e\d)/g, '$1')
    .replace(/\s+/g, ',')
    .split(',').filter(Boolean);

  const ranges = [];
  let season = null; // lets "S1E1, E3" reuse season 1
  for (const part of parts) {
    let m;
    let range;
    if ((m = part.match(/^-s(\d+)(?:e(\d+))?$/))) {
      range = { from: [1, 0], to: [+m[1], m[2] ? +m[2] : Infinity] };
    } else if ((m = part.match(/^s(\d+)$/))) {
      range = { from: [+m[1], 0], to: [+m[1], Infinity] };
    } else if ((m = part.match(/^s(\d+)-s?(\d+)$/))) {
      range = { from: [+m[1], 0], to: [+m[2], Infinity] };
    } else if ((m = part.match(/^s(\d+)-e(\d+)$/))) {
      range = { from: [+m[1], 0], to: [+m[1], +m[2]] };
    } else if ((m = part.match(/^s(\d+)e(\d+)-s(\d+)e(\d+)$/))) {
      range = { from: [+m[1], +m[2]], to: [+m[3], +m[4]] };
    } else if ((m = part.match(/^(?:s(\d+))?e(\d+)(?:-e?(\d+))?$/))) {
      const s = m[1] ? +m[1] : season;
      if (s === null) return null;
      range = { from: [s, +m[2]], to: [s, +(m[3] ?? m[2])] };
    } else {
      return null;
    }
    if (compare(range.from, range.to) > 0) return null;
    season = range.from[0] === range.to[0] ? range.to[0] : null;
    ranges.push(range);
  }
  return ranges.length ? ranges : null;
}

function compare(a, b) {
  return a[0] - b[0] || a[1] - b[1];
}

/**
 * Picks the aired episodes covered by the ranges.
 * episodes: [{ season, episode, released }]. Returns { picked } or { error }.
 */
function pickEpisodes(ranges, episodes, now = new Date()) {
  const aired = episodes
    .filter((e) => e.released && new Date(e.released) <= now)
    .sort((a, b) => compare([a.season, a.episode], [b.season, b.episode]));
  const regular = aired.filter((e) => e.season > 0);
  if (!regular.length) return { error: 'No aired episodes are listed for this show.' };
  if (!ranges) return { picked: regular };

  for (const { from, to } of ranges) {
    for (const [season, episode] of [from, to]) {
      const inSeason = aired.filter((e) => e.season === season);
      if (!inSeason.length) return { error: `Season ${season} isn't listed or hasn't aired yet.` };
      const isNumber = episode !== 0 && episode !== Infinity;
      if (isNumber && !inSeason.some((e) => e.episode === episode)) {
        const last = inSeason[inSeason.length - 1].episode;
        return { error: `S${season} E${episode} isn't listed. The last aired episode of that season is E${last}.` };
      }
    }
  }
  return {
    picked: aired.filter((e) => ranges.some(({ from, to }) =>
      compare([e.season, e.episode], from) >= 0 && compare([e.season, e.episode], to) <= 0)),
  };
}

function normalizeTitle(title) {
  return title.toLowerCase().normalize('NFD').replace(/&/g, 'and').replace(/[^\p{L}\p{N}]/gu, '');
}

/** Candidates with exactly this name. mixed is true when both a show and a movie have it, so the user has to choose. */
function matchTitle({ title, year }, candidates) {
  const exact = candidates.filter((c) =>
    normalizeTitle(c.name) === normalizeTitle(title) && (!year || String(c.releaseInfo).startsWith(year)));
  return { exact, mixed: new Set(exact.map((c) => c.type)).size > 1 };
}

/** True for titles such as "Lost season one", where picking a similar name would add the wrong episodes. */
function hasStrayWords(title) {
  return /\b(?:seasons?|episodes?|until|till|half|\d+x\d+)\b/i.test(title);
}

/** items: [{ imdbId, isMovie, picked }]. Anything written on two lines is added once. */
function buildImport(items) {
  const entries = new Map();
  for (const { imdbId, isMovie, picked } of items) {
    if (isMovie) entries.set(imdbId, { type: 'movie', imdb_id: imdbId, watched_at: 'unknown' });
    for (const { season, episode } of picked) {
      entries.set(`${imdbId}:${season}:${episode}`,
        { type: 'episode', imdb_id: imdbId, season, episode, watched_at: 'unknown' });
    }
  }
  return [...entries.values()];
}

if (typeof module !== 'undefined') {
  module.exports = { parseLine, pickEpisodes, matchTitle, hasStrayWords, buildImport };
}
