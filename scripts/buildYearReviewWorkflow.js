/*
 * Arma `n8n/year-review.json`, el workflow del resumen anual ("Resumen APA
 * <año>" de cada jugador y "Premios APA <año>"). Como `assistant.json`, el JSON
 * se genera y se commitea, y un test verifica que no se desincronice de este
 * script (D14 de `.agents/tasks/year-review-2026/plan.md`).
 *
 *   npm run build:year-review-workflow
 *
 * El workflow NO contiene secretos: la URL del webhook de Discord vive solo en
 * una credencial de n8n que se elige al importarlo (ver `n8n/README.md`).
 */

const fs = require("node:fs")
const path = require("node:path")
const {
    AWARD_KEYS,
    AWARDS_WON_BY_FIRST_PLAYER,
    FIRST_YEAR,
    HEAD_TO_HEAD_MIN_MATCHES,
    LAST_YEAR,
    PLAYER_CAPTION_KEYS,
    TEXT_LIMITS,
} = require("../config/yearReview")

const ROOT = path.join(__dirname, "..")
const OUTPUT_PATH = path.join(ROOT, "n8n", "year-review.json")

const API = "https://apa-website-be.vercel.app/api"
const SITE_URL = "https://sitioapa.com.ar"
const TIMEZONE = "America/Argentina/Buenos_Aires"
// D14: el 1 de enero a las 10:00 (hora del workflow, ART) reporta el año que
// terminó.
const YEARLY_CRON = "0 10 1 1 *"
const MODEL_ID = "claude-sonnet-5-5"
// Subirla cada vez que cambien los prompts: se guarda en `generation`.
const PROMPT_VERSION = "year-review-v12"
const DISCORD_MAX_LENGTH = 2000

// Las mismas credenciales que usa `tournament-recap.json`.
const RECAP_SECRET_CREDENTIAL = {
    id: "eEEa5jdwBTKCqsnj",
    name: "APA BE Recap Secret",
}
const ANTHROPIC_CREDENTIAL = {
    id: "DKph8trx1jxMnZO8",
    name: "Anthropic account",
}

// D7, tal cual se acordó. Va literal en el prompt del jugador.
const HIJO_PAPA_RULE = [
    "Use the year's head-to-head against each rival. balance = wins - losses, with penalty shootouts counted as draws.",
    `Only rivals with at least ${HEAD_TO_HEAD_MIN_MATCHES} matches in the year qualify.`,
    '"Tu hijo" is the qualifying rival with the highest balance, and only if that balance is greater than 0. Ties go to more matches, then higher pointsPercentage, then the rival name.',
    '"Tu papá" is the qualifying rival with the lowest balance, and only if it is lower than 0. Ties go to more matches, then lower pointsPercentage, then the rival name.',
    "When neither exists the field is null and the section is omitted.",
].join(" ")

const SHARED_RULES = `# GOLDEN RULES (apply to every text)
- Use ONLY names, numbers, dates, teams, scores and facts that are written in the JSON. NEVER calculate: no sums, differences, averages, percentages of your own, counts you made yourself or rankings you worked out. If a number is not literally written in the JSON, do not write it. You may round a decimal to a whole number.
- Every sentence must be backed by a field. If you cannot point to the field, delete the sentence. Never invent results, goals, causes, rivalries, quotes, revenge or consequences.
- Never show internal fields, ids or codes (matchId, playerId, ids, key, evidence, seq, comparable, provisional, English labels). Translate everything into natural Spanish. Never mention the JSON, the data, the backend or the context.
- Return exactly the fields of the schema: captions has only its own keys, and the closing goes outside captions, at the top level. Aim for about 250 characters per caption and never go over the limits.
- Write every tournament name exactly as in the JSON (it is "Copa del Mundo 2026", never "Mundial 2026"). Say "máximo" and "mínimo" for the year's best and worst rating, never "pico" or "piso".
- Plain text only: no Markdown, no lists, no line breaks, no emojis. Keep every limit: headline at most ${TEXT_LIMITS.headline} characters, intro at most ${TEXT_LIMITS.intro}, every caption at most ${TEXT_LIMITS.caption}, closing at most ${TEXT_LIMITS.closing}.
- Scoring many goals is normal in this game: never present a high goal total as unusual. Praise good defences and clean sheets instead.
- Write player and team names exactly as in the JSON (English team names stay in English). Never "Maxi": it is "Max".
- When isPreview is true the year is not over: say "en lo que va del año" or "hasta ahora" and never talk as if it finished.
- If a section has no data (null or an empty list), say so briefly and neutrally, or skip that detail. Never fill it with invented facts.
# GALLARTIE (inside joke of the group)
"Gallartie" is the nickname of Santi, a player of the group. The word itself has nothing to do with draws. The "Gallartie del Año" award (mostDraws) is named after him because, as a player, Santi likes to draw, talks about it, and is usually the one with the most draws every year. If Santi wins it, celebrate that he won the award that carries his own name and that drawing is his thing. If someone else wins it, joke that they beat Santi at his own game and took his award for a year. Never say that the nickname "fits" the draws or that he "honored" or "lived up to" his nickname. Use the nickname only for Santi or for that award, and never write numbers about Santi that are not in the JSON.
# MERIENDA (inside joke of the group)
Years ago the group used to meet in person to play, and what they were going to eat ("la merienda") was as important as the matches. The "Merienda del Año" award (worstEffectiveness) goes to the player with the fewest sporting achievements of the year: say it with affection and humor, as if that player came more for the merienda than for the points. Never be cruel or mocking, and never invent food, places or meetings.`

const PLAYER_SYSTEM_PROMPT = `You write the "Resumen APA" of ONE player: their personal review of the year, for a group of friends who play PlayStation FIFA tournaments against each other. Write in Spanish from Argentina (Rioplatense: voseo, informal and funny, no insults), talking directly TO the player ("vos"). The texts are short captions for the slides of the player's review page on the website. You receive ONE JSON with the player's year. The backend already computed every number, rank, record, streak, archetype and award. You only write.

${SHARED_RULES}

# HIJO / PAPÁ RULE (already applied by the backend)
${HIJO_PAPA_RULE}
player.headToHead.hijo and player.headToHead.papa already hold the result: never re-decide them and never pick another rival. When hijo exists, captions.headToHead says "tu hijo" and names that rival; the same for papa with "tu papá". When one of them is null, omit it: never call anyone "tu hijo" or "tu papá" if the field is null.

# ARCHETYPE
player.archetype was decided by the backend. captions.archetype must contain player.archetype.label literally and narrate player.archetype.reason with its numbers. The archetype is shown to the player as "Tu personaje": its label is the name of a famous person or character (for example a footballer, a chess player or a movie hero) that the player "es" this year. Say it playfully, with the reason's numbers, and never explain who that person is. Never re-decide, rename or question the archetype. The archetype is a SURPRISE revealed on the last slide: write player.archetype.label ONLY in captions.archetype. Never mention it, hint at it or talk about "tu personaje" in the headline, the intro, the closing or any other caption.

# HOW TO READ THE JSON
- year, isPreview, config (minMatches to get a review, headToHeadMinMatches), community (totals of the whole group in the year).
- player.player: who the review is for. player.totals: matches, wins, draws, losses, goals, pointsPercentage, winPercentage, cleanSheets, per-match averages, activeDays.
- player.previousYear and player.comparison (current minus previous year): only when not null.
- player.rankings: for each metric (matches, pointsPercentage, goalsForPerMatch, goalsAgainstPerMatch, ratingChange), the value and the position among the players with a review ("#rank de of"). Mention a position only when it is worth it (the #1 or the last one); never talk about percentiles.
- player.rating: start, end, change, peak, low, positions in the ranking, daysAsLeader (days as #1), reigns, leaderAtStart, leaderAtEnd. player.performanceVsExpected: actual vs expected results (all, knockouts, as favorite, even, as underdog).
- player.upsets: biggestUpsetWon and worstUpsetLost. player.moments: biggestWin and biggestLoss. Each match is told from the player's point of view (score.for is the player's goals).
- player.tournaments: list (phaseReached, champion, finalist, record, ratingChange), titles, finals, best and worst (vs expected).
- player.headToHead: rivals, hijo, papa, mostPlayed, ratingTransfer (who the player took most rating points from, and lost most to).
- player.streaks (wins, unbeaten, losses, winless), player.teams (mostUsed, best, underdogWins, byOverall: record as higher / equal / lower overall than the rival, with actual vs expected percentage), player.curiosities (mostActiveMonth, busiestDay, regular vs knockout stages).
- awardsWon: the year awards this player won (label, value, detail). Mention them in the intro or the closing when there are any.

# OUTPUT
Return ONE JSON object that matches the schema:
- headline: a title for the player's year that includes the player's name.
- intro: 2 or 3 sentences that sum up the year.
- captions.numbers: totals, positions in the group (rankings) and the comparison with the previous year (only when it exists).
- captions.rating: the rating story of the year.
- captions.tournaments: the tournaments, titles and finals.
- captions.headToHead: hijo and papa (see the rule), and the most played rival.
- captions.moments: biggest win, biggest loss, biggest upset won and worst upset lost.
- captions.form: the streaks.
- captions.teams: the teams and, if interesting, how the player did with a higher, equal or lower overall than the rival (byOverall).
- captions.curiosities: the curiosities.
- captions.archetype: see ARCHETYPE.
- closing: a short goodbye looking forward to next year.`

const AWARDS_SYSTEM_PROMPT = `You write the "Premios APA": the awards of the year, for a group of friends who play PlayStation FIFA tournaments against each other. Write in Spanish from Argentina (Rioplatense: voseo, informal and funny, no insults). The texts are short captions for the awards page of the website. You receive ONE JSON with the year's awards. The backend already decided every winner and computed every number. You only write.

${SHARED_RULES}

# HOW TO READ THE JSON
- year, isPreview, community (totals of the whole group in the year).
- awards: only the awards that have a winner. Each one has key, label, winner (one player) or players (two players), value and detail.
- playerOfTheYear (MVP): titles, final rating and pointsPercentage. biggestRatingGain: the biggest net rating gained in the year (start and end rating in the detail of the player). mostImprovedPlayer (MIP): the player whose net rating improved the most compared with the previous year (value, previousChange and change). mostDraws: the most draws in the year (draws, matches and drawPercentage). It is the "Gallartie del Año" (see GALLARTIE). upsetOfTheYear: players[0] beat players[1] as the underdog. matchOfTheYear: the most dramatic match of the year, between players[0] and players[1]. rivalryOfTheYear: the most even and tight rivalry, with each player's record. biggestWin: the match with the biggest goal difference of the year (players[0] won, value is the margin). topAttack: the most goals per match (the label is "Atacante del Año"). topDefense: the fewest goals conceded per match ("Defensor del Año"). worstEffectiveness ("Merienda del Año"): the worst pointsPercentage of the year (see MERIENDA). mostActive: the most matches played (the label is "Manija del Año").
- players: everyone with a review, with their matches, pointsPercentage, rating and awardsWon.
- topMatches: the best matches of the year, already ranked by the backend (rank 1 is the matchOfTheYear). Each one has rank, the winner first in players (or both players if it was a draw), their teams, the score, the penalties when there was a shootout, the tournament, the phase and the date. The ranking rewards drama: close results, surprises, knockout rounds and good players and teams.
- topSurprises: the biggest surprises of the year, already ranked by the backend (rank 1 is the upsetOfTheYear). Each one has rank, the winner and the loser, their teams, the score, the tournament, the phase, the date and chancePercent: the chances the winner had before the match (of winning, or of advancing when chanceKind is "advance").
- The lists are not awards. Never invent a reason for the order or a score of your own.
# OUTPUT
Return ONE JSON object that matches the schema:
- headline: a title for the awards of the year.
- intro: 2 or 3 sentences that open the awards.
- captions: one caption for EACH award in awards, under the same key, and no other keys. Each caption names the winner (or both players), using the award's label, value and detail.
- topMatchesIntro: 2 or 3 sentences, at most ${TEXT_LIMITS.listIntro} characters, that open the list of the best matches. Talk about rank 1 and, if you want, one or two other matches of the list, with their players, teams, score, tournament or phase. Name at least one player of the list. Never count how many times a player or a tournament appears. If topMatches is empty, return an empty string.
- topSurprisesIntro: the same for the list of the biggest surprises, at most ${TEXT_LIMITS.listIntro} characters. You may quote the chancePercent of rank 1. If topSurprises is empty, return an empty string.`

const NORMALIZE_CODE = `const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/\\s+/g, ' ').trim();
const has = (text, fragment) => norm(text).includes(norm(fragment));`

const RESOLVE_YEAR_CODE = `// Año a reportar. La corrida manual trae \`year\` y \`postToDiscord\`. El disparo del
// 1/1 reporta el año que terminó: el año del día de recap (corte de las 06:00
// ART, D2) menos uno, y publica en Discord.
const manual = $json.year !== undefined && $json.year !== null && $json.year !== '';
const year = manual
  ? Number($json.year)
  : $now.setZone('${TIMEZONE}').minus({ hours: 6 }).year - 1;
if (!Number.isInteger(year) || year < ${FIRST_YEAR} || year > ${LAST_YEAR}) {
  throw new Error('Resolve Year: el año tiene que ser un entero entre ${FIRST_YEAR} y ${LAST_YEAR}.');
}
const postToDiscord = manual ? $json.postToDiscord === true || $json.postToDiscord === 'true' : true;
return { json: { year, postToDiscord } };`

const PREPARE_PLAYER_INPUTS_CODE = `// Valida la respuesta de /api/year-reviews/context y arma un ítem por jugador
// con resumen (los elegibles, D4), con lo que necesita el modelo.
const res = $input.first().json;
if (!res || res.success !== true || !res.data || !Array.isArray(res.data.players)) {
  throw new Error('Prepare Player Inputs: la respuesta de /api/year-reviews/context no trae data.players.');
}
const data = res.data;
return data.players.map((player) => ({
  json: {
    year: data.year,
    isPreview: data.isPreview,
    playerId: String(player.player.id),
    playerName: player.player.name,
    contextVersion: res.contextVersion,
    meta: res.meta,
    agentData: {
      year: data.year,
      isPreview: data.isPreview,
      config: data.config,
      player,
      community: data.community,
      awardsWon: (player.awardsWon || []).map((key) => data.awards[key]).filter(Boolean),
    },
  },
}));`

const VERIFY_PLAYER_REVIEW_CODE = `// Verifica los textos de UN jugador antes de guardar: las mismas reglas que
// checkYearReviewCoherence del BE (D7) más los largos. Junta todos los
// problemas y lanza un solo error.
const ctx = $('Prepare Player Inputs').item.json;
const player = ctx.agentData.player;
const name = player.player.name;
let out = $json.output !== undefined ? $json.output : ($json.text !== undefined ? $json.text : $json.response);
if (typeof out === 'string') {
  try { out = JSON.parse(out); } catch (e) { throw new Error('Verify Player Review [' + name + ']: la salida del modelo no es un objeto JSON.'); }
}
out = out || {};

const LIMITS = ${JSON.stringify(TEXT_LIMITS)};
const CAPTION_KEYS = ${JSON.stringify(PLAYER_CAPTION_KEYS)};
${NORMALIZE_CODE}
const errors = [];
// Un texto que se pasa del máximo se recorta en el último fin de oración que
// entra, si así conserva al menos el 60 % del máximo. Si no, es un error.
const asText = (value, path, limit) => {
  if (typeof value !== 'string' || !value.trim()) { errors.push(path + ' está vacío o no es texto'); return ''; }
  const text = value.trim();
  if (text.length <= limit) return text;
  const head = text.slice(0, limit);
  const cut = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '), /[.!?]$/.test(head) ? head.length - 1 : -1);
  if (cut + 1 >= limit * 0.6) return head.slice(0, cut + 1).trim();
  errors.push(path + ' tiene ' + text.length + ' caracteres (máximo ' + limit + ')');
  return text;
};

const headline = asText(out.headline, 'headline', LIMITS.headline);
const intro = asText(out.intro, 'intro', LIMITS.intro);
const closing = asText(out.closing, 'closing', LIMITS.closing);
const rawCaptions = out.captions && typeof out.captions === 'object' ? out.captions : {};
const captions = {};
for (const key of CAPTION_KEYS) captions[key] = asText(rawCaptions[key], 'captions.' + key, LIMITS.caption);
for (const key of Object.keys(rawCaptions)) {
  // Una clave de más (por ejemplo "closing" dentro de captions) se ignora.
  if (!CAPTION_KEYS.includes(key)) continue;
}

if (!has(headline, name) && !has(intro, name)) errors.push('el titular o la introducción no nombran a ' + name);
const label = player.archetype && player.archetype.label;
if (label && !has(captions.archetype, label)) errors.push('captions.archetype no dice "' + label + '"');
// El personaje es una sorpresa del final: solo puede aparecer en su texto.
if (label) {
  const others = [['headline', headline], ['intro', intro], ['closing', closing]].concat(CAPTION_KEYS.filter((key) => key !== 'archetype').map((key) => ['captions.' + key, captions[key]]));
  for (const [field, text] of others) {
    if (has(text, label)) errors.push(field + ' adelanta el personaje (' + label + ')');
  }
}

const headToHead = player.headToHead || {};
for (const [word, relation] of [['hijo', headToHead.hijo], ['papá', headToHead.papa]]) {
  if (relation) {
    if (!has(captions.headToHead, word) || !has(captions.headToHead, relation.rival.name)) {
      errors.push('captions.headToHead tiene que decir "' + word + '" y nombrar a ' + relation.rival.name);
    }
  } else if (has(captions.headToHead, 'tu ' + word)) {
    errors.push('captions.headToHead dice "tu ' + word + '", pero no hay');
  }
}

if (errors.length) throw new Error('Verify Player Review [' + name + ']: ' + errors.join(' | '));
return { json: { playerId: ctx.playerId, headline, intro, captions, closing } };`

const COLLECT_PLAYER_REVIEWS_CODE = `// Junta los textos de todos los jugadores en un ítem y arma lo que necesita el
// modelo para los premios (solo los que tienen ganador).
const data = $('Fetch Year Review Context').first().json.data;
const players = $input.all().map((item) => item.json);
const awards = Object.fromEntries(Object.entries(data.awards).filter(([, award]) => award));
const PHASES = { round_of_32: '16avos de final', round_of_16: 'octavos de final', quarterfinal: 'cuartos de final', semifinal: 'semifinal', final: 'final' };
// Partido de una lista, contado desde el ganador, sin ids ni partes internas.
const listMatch = (entry) => {
  const match = entry.detail.match;
  return {
    rank: entry.rank,
    players: entry.players.map((player) => player.name),
    teams: [match.teams && match.teams.for ? match.teams.for.name : null, match.teams && match.teams.against ? match.teams.against.name : null],
    score: match.score.for + '-' + match.score.against,
    penalties: match.penalties ? match.penalties.for + '-' + match.penalties.against : null,
    tournament: match.tournament ? match.tournament.name : null,
    phase: match.round ? PHASES[match.round] || match.round : match.type === 'playin' ? 'play-in' : 'fase regular',
    date: match.t ? match.t.slice(0, 10) : null,
  };
};
return [{
  json: {
    players,
    awardsData: {
      year: data.year,
      isPreview: data.isPreview,
      community: data.community,
      awards,
      players: data.players.map((player) => ({
        player: player.player,
        matches: player.totals.matches,
        pointsPercentage: player.totals.pointsPercentage,
        rating: { start: player.rating.start, end: player.rating.end, change: player.rating.change },
        awardsWon: player.awardsWon,
      })),
      topMatches: (data.topMatches || []).map(listMatch),
      topSurprises: (data.topSurprises || []).map((entry) => ({
        ...listMatch(entry),
        chancePercent: entry.detail.match.probability ? Math.round(entry.detail.match.probability.for * 100) : null,
        chanceKind: entry.detail.match.probability ? entry.detail.match.probability.kind : null,
      })),
    },
  },
}];`

const VERIFY_AWARDS_CODE = `// Verifica los textos de los premios antes de guardar: un texto por premio con
// ganador, que nombre al ganador (o a los dos) y esté dentro de los largos.
// Lanza un solo error con todos los problemas.
const awards = $('Collect Player Reviews').first().json.awardsData.awards;
let out = $json.output !== undefined ? $json.output : ($json.text !== undefined ? $json.text : $json.response);
if (typeof out === 'string') {
  try { out = JSON.parse(out); } catch (e) { throw new Error('Verify Awards: la salida del modelo no es un objeto JSON.'); }
}
out = out || {};

const LIMITS = ${JSON.stringify(TEXT_LIMITS)};
const AWARD_KEYS = ${JSON.stringify(AWARD_KEYS)};
const AWARDS_WON_BY_FIRST_PLAYER = ${JSON.stringify(
    AWARDS_WON_BY_FIRST_PLAYER
)};
${NORMALIZE_CODE}
const errors = [];
// Un texto que se pasa del máximo se recorta en el último fin de oración que
// entra, si así conserva al menos el 60 % del máximo. Si no, es un error.
const asText = (value, path, limit) => {
  if (typeof value !== 'string' || !value.trim()) { errors.push(path + ' está vacío o no es texto'); return ''; }
  const text = value.trim();
  if (text.length <= limit) return text;
  const head = text.slice(0, limit);
  const cut = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '), /[.!?]$/.test(head) ? head.length - 1 : -1);
  if (cut + 1 >= limit * 0.6) return head.slice(0, cut + 1).trim();
  errors.push(path + ' tiene ' + text.length + ' caracteres (máximo ' + limit + ')');
  return text;
};

const headline = asText(out.headline, 'headline', LIMITS.headline);
const intro = asText(out.intro, 'intro', LIMITS.intro);
const rawCaptions = out.captions && typeof out.captions === 'object' ? out.captions : {};
const expected = AWARD_KEYS.filter((key) => awards[key]);
const captions = {};
for (const key of expected) {
  const text = asText(rawCaptions[key], 'captions.' + key, LIMITS.caption);
  captions[key] = text;
  const award = awards[key];
  // En el Batacazo se nombra al que ganó el partido; en el Partido y la
  // Rivalidad del Año, a los dos.
  const winners = award.winner ? [award.winner] : AWARDS_WON_BY_FIRST_PLAYER.includes(key) ? award.players.slice(0, 1) : award.players;
  for (const winner of winners) {
    if (text && !has(text, winner.name)) errors.push('captions.' + key + ' no nombra a ' + winner.name);
  }
}
for (const key of Object.keys(rawCaptions)) {
  // Un texto de un premio sin ganador se ignora: no viaja al backend.
  if (!expected.includes(key)) continue;
}

// Intros de las listas: solo si la lista tiene partidos, y nombrando a alguien
// de la lista.
const lists = $('Collect Player Reviews').first().json.awardsData;
const listIntro = (key, listKey) => {
  const list = lists[listKey] || [];
  if (!list.length) return undefined;
  const text = asText(out[key], key, LIMITS.listIntro);
  const names = [...new Set(list.flatMap((entry) => entry.players))];
  if (text && !names.some((name) => has(text, name))) errors.push(key + ' no nombra a ningún jugador de la lista');
  return text;
};
const topMatchesIntro = listIntro('topMatchesIntro', 'topMatches');
const topSurprisesIntro = listIntro('topSurprisesIntro', 'topSurprises');
if (errors.length) throw new Error('Verify Awards: ' + errors.join(' | '));
const result = { headline, intro, captions };
if (topMatchesIntro !== undefined) result.topMatchesIntro = topMatchesIntro;
if (topSurprisesIntro !== undefined) result.topSurprisesIntro = topSurprisesIntro;
return { json: { awards: result } };`

const ASSEMBLE_YEAR_REVIEW_CODE = `// Arma el body de POST /api/year-reviews. Los números no viajan: el BE recalcula
// el contexto y rechaza el guardado si cambió desde que se leyó (D13).
const res = $('Fetch Year Review Context').first().json;
const players = $('Collect Player Reviews').first().json.players;
return [{
  json: {
    year: res.data.year,
    awards: $input.first().json.awards,
    players,
    generation: {
      model: '${MODEL_ID}',
      promptVersion: '${PROMPT_VERSION}',
      contextVersion: res.contextVersion,
      ratingVersion: res.meta.ratingVersion,
      drawModelVersion: res.meta.drawModelVersion,
      contextHash: res.meta.contextHash,
    },
    createdAt: $now.toISO(),
  },
}];`

const BUILD_DISCORD_MESSAGE_CODE = `// Mensaje de Discord: los premios y el enlace al resumen de cada jugador. Sin
// menciones: cada "@" se neutraliza (también @everyone y @here) y el texto no
// pasa de ${DISCORD_MAX_LENGTH} caracteres (D14).
const data = $('Fetch Year Review Context').first().json.data;
const narrative = $('Verify Awards').first().json.awards;
const AWARD_KEYS = ${JSON.stringify(AWARD_KEYS)};
const AWARDS_WON_BY_FIRST_PLAYER = ${JSON.stringify(
    AWARDS_WON_BY_FIRST_PLAYER
)};
const MAX_LENGTH = ${DISCORD_MAX_LENGTH};
const SITE = '${SITE_URL}';
const ICONS = { playerOfTheYear: '🥇', biggestRatingGain: '📈', upsetOfTheYear: '💥', matchOfTheYear: '🎬', rivalryOfTheYear: '⚔️', biggestWin: '🥅', topAttack: '⚽', topDefense: '🧤', worstEffectiveness: '🥪', mostActive: '🏃', mostImprovedPlayer: '🚀', mostDraws: '🤝' };
const safe = (text) => String(text == null ? '' : text).replace(/@/g, '@\\u200b');

const who = (key, award) => {
  if (award.winner) return safe(award.winner.name);
  const [first, second] = award.players.map((player) => safe(player.name));
  return AWARDS_WON_BY_FIRST_PLAYER.includes(key) ? first + ' (le ganó a ' + second + ')' : first + ' vs ' + second;
};

const overview = SITE + '/year-review/' + data.year;
const header = ['🏆 **Premios APA ' + data.year + '**', safe(narrative.headline), ''];
for (const key of AWARD_KEYS) {
  const award = data.awards[key];
  if (award) header.push((ICONS[key] || '🏅') + ' **' + award.label + '**: ' + who(key, award));
}
header.push('', '🎭 A cada uno le tocó un personaje. Entrá a tu resumen y descubrí cuál es:');
const footer = ['', '🔎 Los mejores partidos del año, las mayores sorpresas y todos los premios: <' + overview + '>'];

const playerLines = [];
const join = (lines) => lines.join('\\n');
let omitted = 0;
for (const player of data.players) {
  const line = '• ' + safe(player.player.name) + ': <' + overview + '/' + encodeURIComponent(player.player.id) + '>';
  const extra = '• …y más en la página de premios';
  if (join(header.concat(playerLines, [line, extra], footer)).length <= MAX_LENGTH) playerLines.push(line);
  else omitted += 1;
}
if (omitted) playerLines.push('• …y ' + omitted + ' más en la página de premios');

const content = join(header.concat(playerLines, footer)).slice(0, MAX_LENGTH);
return [{ json: { content } }];`

// Sin `maxLength` ni `additionalProperties: false`: si el modelo se pasa por poco
// o agrega una clave, el parser no corta la ejecución. Los largos y las claves
// los controla después el nodo de verificación, que dice qué campo falló.
const textField = (description) => ({
    type: "string",
    minLength: 1,
    description,
})

const PLAYER_CAPTION_DESCRIPTIONS = {
    numbers:
        "Los números del año: totales, puestos en el grupo y la comparación con el año anterior si existe.",
    rating: "La historia del rating del año.",
    tournaments: "Los torneos, títulos y finales del año.",
    headToHead:
        "Tu hijo y tu papá según headToHead.hijo y headToHead.papa (se omiten si son null) y el rival más jugado.",
    moments:
        "Mayor victoria, peor derrota, mayor batacazo a favor y peor batacazo en contra.",
    form: "Las rachas del año.",
    teams: "Los equipos del año y el rendimiento según el overall (teams.byOverall).",
    curiosities: "Las curiosidades del año.",
    archetype:
        "El personaje: incluye archetype.label literal y narra archetype.reason.",
}

const PLAYER_OUTPUT_SCHEMA = {
    type: "object",
    properties: {
        headline: textField(
            `Titular del año del jugador, con su nombre, hasta ${TEXT_LIMITS.headline} caracteres.`,
            TEXT_LIMITS.headline
        ),
        intro: textField(
            `Introducción de 2 o 3 oraciones, hasta ${TEXT_LIMITS.intro} caracteres.`,
            TEXT_LIMITS.intro
        ),
        captions: {
            type: "object",
            properties: Object.fromEntries(
                PLAYER_CAPTION_KEYS.map((key) => [
                    key,
                    textField(
                        `${PLAYER_CAPTION_DESCRIPTIONS[key]} Hasta ${TEXT_LIMITS.caption} caracteres.`,
                        TEXT_LIMITS.caption
                    ),
                ])
            ),
            required: PLAYER_CAPTION_KEYS,
        },
        closing: textField(
            `Cierre mirando al año que viene, hasta ${TEXT_LIMITS.closing} caracteres.`,
            TEXT_LIMITS.closing
        ),
    },
    required: ["headline", "intro", "captions", "closing"],
}

const AWARDS_OUTPUT_SCHEMA = {
    type: "object",
    properties: {
        headline: textField(
            `Titular de los premios del año, hasta ${TEXT_LIMITS.headline} caracteres.`,
            TEXT_LIMITS.headline
        ),
        intro: textField(
            `Introducción de 2 o 3 oraciones, hasta ${TEXT_LIMITS.intro} caracteres.`,
            TEXT_LIMITS.intro
        ),
        captions: {
            type: "object",
            description:
                "Un texto por cada premio que viene en awards, con la misma clave y sin otras claves.",
            properties: Object.fromEntries(
                AWARD_KEYS.map((key) => [
                    key,
                    textField(
                        `Texto del premio que nombra al ganador (o a los dos jugadores), hasta ${TEXT_LIMITS.caption} caracteres.`,
                        TEXT_LIMITS.caption
                    ),
                ])
            ),
        },
        topMatchesIntro: {
            type: "string",
            description: `Intro de la lista de los mejores partidos del año, 2 o 3 oraciones, hasta ${TEXT_LIMITS.listIntro} caracteres. Vacío si la lista está vacía.`,
        },
        topSurprisesIntro: {
            type: "string",
            description: `Intro de la lista de las mayores sorpresas del año, 2 o 3 oraciones, hasta ${TEXT_LIMITS.listIntro} caracteres. Vacío si la lista está vacía.`,
        },
    },
    required: [
        "headline",
        "intro",
        "captions",
        "topMatchesIntro",
        "topSurprisesIntro",
    ],
}

const connection = (node, type = "main", index = 0) => ({
    node,
    type,
    index,
})

const nodeId = (index) =>
    `7e1a2026-0000-4000-8000-${String(index).padStart(12, "0")}`

const codeNode = ({ name, position, mode, code }) => ({
    parameters: {
        ...(mode ? { mode } : {}),
        jsCode: code,
    },
    name,
    type: "n8n-nodes-base.code",
    typeVersion: 2,
    position,
})

const booleanIf = ({ name, position, id, expression }) => ({
    parameters: {
        conditions: {
            options: {
                caseSensitive: true,
                leftValue: "",
                typeValidation: "strict",
                version: 2,
            },
            conditions: [
                {
                    id,
                    leftValue: expression,
                    rightValue: "",
                    operator: {
                        type: "boolean",
                        operation: "true",
                        singleValue: true,
                    },
                },
            ],
            combinator: "and",
        },
        options: {},
    },
    name,
    type: "n8n-nodes-base.if",
    typeVersion: 2.2,
    position,
})

const secretRequest = ({ name, position, parameters, retry }) => ({
    parameters: {
        ...parameters,
        authentication: "genericCredentialType",
        genericAuthType: "httpTemplatedCustomAuth",
    },
    name,
    type: "n8n-nodes-base.httpRequest",
    typeVersion: 4.5,
    position,
    ...(retry
        ? { retryOnFail: true, maxTries: 2, waitBetweenTries: 5000 }
        : {}),
    credentials: { httpTemplatedCustomAuth: RECAP_SECRET_CREDENTIAL },
})

const writer = ({ name, position, text, systemMessage }) => ({
    parameters: {
        promptType: "define",
        text,
        hasOutputParser: true,
        messages: {
            messageValues: [
                {
                    type: "=SystemMessagePromptTemplate",
                    message: systemMessage,
                },
            ],
        },
    },
    name,
    type: "@n8n/n8n-nodes-langchain.chainLlm",
    typeVersion: 1.9,
    position,
    retryOnFail: true,
    maxTries: 2,
    waitBetweenTries: 5000,
})

const claude = ({ name, position }) => ({
    parameters: {
        model: {
            __rl: true,
            mode: "list",
            value: MODEL_ID,
            cachedResultName: "Claude Sonnet 5.5",
        },
        options: { maxTokensToSample: 8000 },
    },
    name,
    type: "@n8n/n8n-nodes-langchain.lmChatAnthropic",
    typeVersion: 1.6,
    position,
    credentials: { anthropicApi: ANTHROPIC_CREDENTIAL },
})

const outputParser = ({ name, position, schema }) => ({
    parameters: {
        schemaType: "manual",
        inputSchema: JSON.stringify(schema, null, 2),
    },
    name,
    type: "@n8n/n8n-nodes-langchain.outputParserStructured",
    typeVersion: 1.3,
    position,
})

const buildWorkflow = () => {
    const nodes = [
        {
            parameters: {},
            name: "Manual Run",
            type: "n8n-nodes-base.manualTrigger",
            typeVersion: 1,
            position: [0, 0],
            notes: "Corrida a mano: elegí el año y si publica en Discord en Manual Parameters.",
        },
        {
            parameters: {
                assignments: {
                    assignments: [
                        {
                            id: "year",
                            name: "year",
                            type: "number",
                            value: 2026,
                        },
                        {
                            id: "postToDiscord",
                            name: "postToDiscord",
                            type: "boolean",
                            value: false,
                        },
                    ],
                },
                options: {},
            },
            name: "Manual Parameters",
            type: "n8n-nodes-base.set",
            typeVersion: 3.4,
            position: [224, 0],
            notes: "El año en curso se guarda como vista previa y nunca se publica en Discord (D3).",
        },
        {
            parameters: {
                rule: {
                    interval: [
                        { field: "cronExpression", expression: YEARLY_CRON },
                    ],
                },
            },
            name: "Yearly Check",
            type: "n8n-nodes-base.scheduleTrigger",
            typeVersion: 1.4,
            position: [224, 224],
            notes: "1 de enero a las 10:00 ART: resume el año que terminó y lo publica en Discord.",
        },
        codeNode({
            name: "Resolve Year",
            position: [448, 112],
            mode: "runOnceForEachItem",
            code: RESOLVE_YEAR_CODE,
        }),
        secretRequest({
            name: "Fetch Year Review Context",
            position: [672, 112],
            retry: true,
            parameters: {
                url: `=${API}/year-reviews/context?year={{ $json.year }}`,
                options: { timeout: 60000 },
            },
        }),
        {
            parameters: {
                conditions: {
                    options: {
                        caseSensitive: true,
                        leftValue: "",
                        typeValidation: "strict",
                        version: 2,
                    },
                    conditions: [
                        {
                            id: "has-players",
                            leftValue: "={{ $json.data.players.length }}",
                            rightValue: 0,
                            operator: { type: "number", operation: "gt" },
                        },
                    ],
                    combinator: "and",
                },
                options: {},
            },
            name: "Has Players?",
            type: "n8n-nodes-base.if",
            typeVersion: 2.2,
            position: [896, 112],
        },
        codeNode({
            name: "Prepare Player Inputs",
            position: [1120, 112],
            code: PREPARE_PLAYER_INPUTS_CODE,
        }),
        writer({
            name: "Write Player Review",
            position: [1344, 112],
            text: "=Here is the year of one player (JSON). Write their review following your instructions.\n{{ JSON.stringify($json.agentData) }}",
            systemMessage: PLAYER_SYSTEM_PROMPT,
        }),
        claude({ name: "Claude Sonnet", position: [1344, 336] }),
        outputParser({
            name: "Player Output Parser",
            position: [1504, 336],
            schema: PLAYER_OUTPUT_SCHEMA,
        }),
        codeNode({
            name: "Verify Player Review",
            position: [1696, 112],
            mode: "runOnceForEachItem",
            code: VERIFY_PLAYER_REVIEW_CODE,
        }),
        codeNode({
            name: "Collect Player Reviews",
            position: [1920, 112],
            code: COLLECT_PLAYER_REVIEWS_CODE,
        }),
        writer({
            name: "Write Awards",
            position: [2144, 112],
            text: "=Here are the awards of the year (JSON). Write the awards texts following your instructions.\n{{ JSON.stringify($json.awardsData) }}",
            systemMessage: AWARDS_SYSTEM_PROMPT,
        }),
        claude({ name: "Claude Sonnet Awards", position: [2144, 336] }),
        outputParser({
            name: "Awards Output Parser",
            position: [2304, 336],
            schema: AWARDS_OUTPUT_SCHEMA,
        }),
        codeNode({
            name: "Verify Awards",
            position: [2496, 112],
            mode: "runOnceForEachItem",
            code: VERIFY_AWARDS_CODE,
        }),
        codeNode({
            name: "Assemble Year Review",
            position: [2720, 112],
            code: ASSEMBLE_YEAR_REVIEW_CODE,
        }),
        {
            ...secretRequest({
                name: "Save Year Review",
                position: [2944, 112],
                parameters: {
                    method: "POST",
                    url: `${API}/year-reviews`,
                    sendBody: true,
                    specifyBody: "json",
                    jsonBody: "={{ JSON.stringify($json) }}",
                    options: { timeout: 60000 },
                },
            }),
            notes: "Una vista previa (año en curso) se guarda igual; el 1/1 la reemplaza con la versión final (D3).",
        },
        booleanIf({
            name: "Should Announce?",
            position: [3168, 112],
            id: "should-announce",
            expression:
                "={{ $('Resolve Year').first().json.postToDiscord === true && $json.data.isPreview === false }}",
        }),
        codeNode({
            name: "Build Discord Message",
            position: [3392, 32],
            code: BUILD_DISCORD_MESSAGE_CODE,
        }),
        {
            parameters: {
                authentication: "webhook",
                content: "={{ $json.content }}",
                options: {},
            },
            name: "Post to Discord",
            type: "n8n-nodes-base.discord",
            typeVersion: 2,
            position: [3616, 32],
            notes: "Elegí acá la credencial Discord Webhook (APA Discord Year Review). La URL del webhook vive solo en la credencial.",
        },
    ]

    return {
        name: "APA Year Review",
        nodes: nodes.map((node, index) => ({ id: nodeId(index), ...node })),
        pinData: {},
        connections: {
            "Manual Run": { main: [[connection("Manual Parameters")]] },
            "Manual Parameters": { main: [[connection("Resolve Year")]] },
            "Yearly Check": { main: [[connection("Resolve Year")]] },
            "Resolve Year": {
                main: [[connection("Fetch Year Review Context")]],
            },
            "Fetch Year Review Context": {
                main: [[connection("Has Players?")]],
            },
            "Has Players?": { main: [[connection("Prepare Player Inputs")]] },
            "Prepare Player Inputs": {
                main: [[connection("Write Player Review")]],
            },
            "Write Player Review": {
                main: [[connection("Verify Player Review")]],
            },
            "Claude Sonnet": {
                ai_languageModel: [
                    [connection("Write Player Review", "ai_languageModel")],
                ],
            },
            "Player Output Parser": {
                ai_outputParser: [
                    [connection("Write Player Review", "ai_outputParser")],
                ],
            },
            "Verify Player Review": {
                main: [[connection("Collect Player Reviews")]],
            },
            "Collect Player Reviews": { main: [[connection("Write Awards")]] },
            "Write Awards": { main: [[connection("Verify Awards")]] },
            "Claude Sonnet Awards": {
                ai_languageModel: [
                    [connection("Write Awards", "ai_languageModel")],
                ],
            },
            "Awards Output Parser": {
                ai_outputParser: [
                    [connection("Write Awards", "ai_outputParser")],
                ],
            },
            "Verify Awards": { main: [[connection("Assemble Year Review")]] },
            "Assemble Year Review": {
                main: [[connection("Save Year Review")]],
            },
            "Save Year Review": { main: [[connection("Should Announce?")]] },
            "Should Announce?": {
                main: [[connection("Build Discord Message")], []],
            },
            "Build Discord Message": {
                main: [[connection("Post to Discord")]],
            },
        },
        active: false,
        settings: {
            executionOrder: "v1",
            timezone: TIMEZONE,
        },
    }
}

const run = async () => {
    // Prettier es dependencia de desarrollo: se usa para que el export quede
    // con el mismo formato que verifica `npm run format:check`.
    const prettier = require("prettier")
    const options = (await prettier.resolveConfig(OUTPUT_PATH)) || {}
    const text = prettier.format(JSON.stringify(buildWorkflow()), {
        ...options,
        parser: "json",
    })

    fs.writeFileSync(OUTPUT_PATH, text)
    console.log(`Workflow escrito en ${path.relative(ROOT, OUTPUT_PATH)}`)
}

if (require.main === module) {
    run().catch((error) => {
        console.error("No se pudo armar el workflow:", error.message)
        process.exitCode = 1
    })
}

module.exports = {
    API,
    AWARDS_SYSTEM_PROMPT,
    DISCORD_MAX_LENGTH,
    HIJO_PAPA_RULE,
    MODEL_ID,
    OUTPUT_PATH,
    PLAYER_SYSTEM_PROMPT,
    PROMPT_VERSION,
    SITE_URL,
    YEARLY_CRON,
    buildWorkflow,
}
