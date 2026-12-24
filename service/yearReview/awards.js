// Premios APA del año (D8, D9, D10). Cada premio es
// `{ key, label, winner | players, value, detail }`, o `null` sin candidato.
const {
    HIGHLIGHT_CLOSE_BONUS,
    HIGHLIGHT_OVERALL_SCALE,
    HIGHLIGHT_ROUND_WEIGHT,
    HIGHLIGHT_STAGE_WEIGHT,
} = require("../../config/tournamentRecap")
const {
    AWARD_KEYS,
    AWARD_LABELS,
    AWARDS_WON_BY_FIRST_PLAYER,
    HEAD_TO_HEAD_MIN_MATCHES,
    MATCH_OF_THE_YEAR,
    TOP_MATCHES_LIMIT,
    TOP_SURPRISES_LIMIT,
} = require("../../config/yearReview")
const { displayName, round } = require("../playerRatings/presentation")
const { findBiggestUpset } = require("../playerRatings/upsets")
const { isKnockoutMatch } = require("../../utils/matchPhase")
const { compareNames, toEntry } = require("./player")

const isCount = (value) => Number.isInteger(value) && value >= 0

const isNumber = (value) => typeof value === "number" && Number.isFinite(value)

const clamp01 = (value) => Math.max(0, Math.min(1, value))

// Equipo de un lado del evento (`{ id, name }`) o `null`.
const teamRef = (side) => {
    const name =
        typeof side?.team === "string" && side.team !== "" ? side.team : null
    const id = side?.teamId ?? null
    return name === null && id === null ? null : { id, name }
}
const withWinner = (key, winner, value, detail) => ({
    key,
    label: AWARD_LABELS[key],
    winner,
    value,
    detail,
})

const withPlayers = (key, players, value, detail) => ({
    key,
    label: AWARD_LABELS[key],
    players,
    value,
    detail,
})

// D10: Jugador del Año. Títulos, después rating al cierre, después porcentaje
// de puntos y por último el nombre.
const playerOfTheYear = (players) => {
    const [best] = [...players].sort(
        (a, b) =>
            b.tournaments.titles - a.tournaments.titles ||
            b.rating.end - a.rating.end ||
            b.totals.pointsPercentage - a.totals.pointsPercentage ||
            compareNames(a.player.name, b.player.name)
    )
    return best
        ? withWinner("playerOfTheYear", best.player, best.tournaments.titles, {
              titles: best.tournaments.titles,
              ratingEnd: best.rating.end,
              pointsPercentage: best.totals.pointsPercentage,
          })
        : null
}

// D10: Máquina de ELO del Año (`biggestRatingGain`): el mayor rating neto
// ganado en el año. Solo si alguien subió; ante empate, mayor rating al cierre.
const biggestRatingGain = (players) => {
    const [best] = players
        .filter((player) => player.rating.change > 0)
        .sort(
            (a, b) =>
                b.rating.change - a.rating.change ||
                b.rating.end - a.rating.end ||
                compareNames(a.player.name, b.player.name)
        )
    return best
        ? withWinner("biggestRatingGain", best.player, best.rating.change, {
              start: best.rating.start,
              end: best.rating.end,
          })
        : null
}

// Jugador Más Mejorado del Año (MIP): el que más mejoró su rating neto contra el
// año anterior (variación de este año menos la del anterior). Necesita partidos
// en el año anterior y una mejora positiva; ante empate, mayor rating al cierre.
const mostImprovedPlayer = (players) => {
    const [best] = players
        .filter(
            (player) =>
                player.previousYear &&
                isNumber(player.comparison?.ratingChange) &&
                player.comparison.ratingChange > 0
        )
        .sort(
            (a, b) =>
                b.comparison.ratingChange - a.comparison.ratingChange ||
                b.rating.end - a.rating.end ||
                compareNames(a.player.name, b.player.name)
        )
    return best
        ? withWinner(
              "mostImprovedPlayer",
              best.player,
              best.comparison.ratingChange,
              {
                  previousYear: best.previousYear.year,
                  previousChange: best.previousYear.ratingChange,
                  change: best.rating.change,
              }
          )
        : null
}
// D10: Batacazo del Año. La misma función que `highlights.biggestUpset` de
// `/api/ratings/period`, sobre los eventos del año.
const upsetOfTheYear = (yearEvents, names) => {
    const upset = findBiggestUpset(yearEvents, names)
    if (!upset) return null
    // Equipos de cada lado (para mostrar los escudos).
    const event = yearEvents.find((entry) => entry.matchId === upset.matchId)
    const winnerIsP1 = event?.p1.id === upset.winner.id
    const teams = event
        ? {
              winner: teamRef(winnerIsP1 ? event.p1 : event.p2),
              loser: teamRef(winnerIsP1 ? event.p2 : event.p1),
          }
        : null
    return withPlayers(
        "upsetOfTheYear",
        [upset.winner, upset.loser],
        upset.winnerExpectedScore,
        { ...upset, teams }
    )
}

// Escala del Elo previo del año (mínimo y máximo), o `null` sin diferencia.
const ratingScaleOf = (events) => {
    const values = events
        .flatMap((event) => [event.p1.before, event.p2.before])
        .filter(isNumber)
    if (values.length === 0) return null
    const min = Math.min(...values)
    const max = Math.max(...values)
    return max > min ? { min, max } : null
}

const average = (a, b) => (isNumber(a) && isNumber(b) ? (a + b) / 2 : null)

const qualityOf = (event, ratingScale) => {
    const parts = []
    const rating = average(event.p1.before, event.p2.before)
    if (rating !== null && ratingScale) {
        parts.push(
            clamp01(
                (rating - ratingScale.min) / (ratingScale.max - ratingScale.min)
            )
        )
    }
    const overall = average(event.p1.teamOverall, event.p2.teamOverall)
    if (overall !== null) {
        const { min, max } = HIGHLIGHT_OVERALL_SCALE
        parts.push(clamp01((overall - min) / (max - min)))
    }
    return parts.length
        ? parts.reduce((sum, part) => sum + part, 0) / parts.length
        : 0
}

// Lado ganador: por goles o, con empate en goles, por la tanda de penales.
const winnerSideOf = (event) => {
    if (event.scoreP1 > event.scoreP2) return "p1"
    if (event.scoreP2 > event.scoreP1) return "p2"
    if (event.shootoutWinner === "p1" || event.shootoutWinner === "p2") {
        return event.shootoutWinner
    }
    return null
}

// D8: puntaje del Partido del Año y sus partes.
// Cuánto pesa una vuelta según la diferencia global con la que terminó la serie:
// 1 si la serie quedó cerrada (hasta `freeGap` goles) y menos si se definió
// con comodidad, porque ese partido no movió la aguja de la eliminatoria.
const seriesRelevanceOf = (seriesGap) => {
    if (!isNumber(seriesGap)) return 1
    const { freeGap, step, floor } = MATCH_OF_THE_YEAR.seriesRelevance
    return Math.max(floor, 1 - step * Math.max(0, seriesGap - freeGap))
}
const scoreMatch = (
    event,
    { ratingScale, provisionalMatches, roundOf, seriesGapOf = () => null }
) => {
    const margin = Math.abs(event.scoreP1 - event.scoreP2)
    const hasShootout = isCount(event.shootoutP1) && isCount(event.shootoutP2)
    const winner = winnerSideOf(event)
    const provisional =
        event.p1.games < provisionalMatches ||
        event.p2.games < provisionalMatches
    const winnerExpected =
        winner === "p1"
            ? event.expectedP1
            : winner === "p2"
            ? 1 - event.expectedP1
            : null
    const surprise = winner !== null && !provisional ? 1 - winnerExpected : 0
    // Si ganó el que no era favorito (el rival era al menos "favorito"), el
    // margen no le resta: una goleada así es un batacazo más contundente.
    const underdogWin = surprise >= MATCH_OF_THE_YEAR.underdogMinRivalExpected
    const closeness =
        hasShootout || underdogWin
            ? 1
            : MATCH_OF_THE_YEAR.closenessByMargin[margin] ?? 0
    const quality = qualityOf(event, ratingScale)
    const matchRound = roundOf(event)
    const stageWeight =
        (event.type === "playoff" &&
            matchRound &&
            HIGHLIGHT_ROUND_WEIGHT[matchRound]) ||
        HIGHLIGHT_STAGE_WEIGHT[event.type] ||
        1
    let closeBonus = 0
    if (event.kind === "advance") {
        if (hasShootout) closeBonus = HIGHLIGHT_CLOSE_BONUS.penalties
        else if (margin === 1) closeBonus = HIGHLIGHT_CLOSE_BONUS.oneGoal
    }
    const { weights } = MATCH_OF_THE_YEAR
    const weighted =
        weights.surprise * surprise +
        weights.closeness * closeness +
        weights.quality * quality

    const seriesGap = seriesGapOf(event)
    const seriesRelevance = seriesRelevanceOf(seriesGap)
    return {
        winner,
        score: Math.round(
            (100 * stageWeight * weighted + closeBonus) * seriesRelevance
        ),
        parts: {
            stageWeight,
            surprise: round(surprise, 3),
            closeness: round(closeness, 3),
            quality: round(quality, 3),
            closeBonus,
            seriesGap: isNumber(seriesGap) ? seriesGap : null,
            seriesRelevance: round(seriesRelevance, 2),
        },
    }
}

// D8: todos los partidos del año con su puntaje, del más alto al más bajo. Ante
// igual puntaje, el que se jugó después.
const rankScoredMatches = ({ yearEvents, config, roundOf, seriesGapOf }) => {
    const ratingScale = ratingScaleOf(yearEvents)
    return yearEvents
        .map((event) => ({
            event,
            ...scoreMatch(event, {
                ratingScale,
                provisionalMatches: config.provisionalMatches,
                roundOf,
                seriesGapOf,
            }),
        }))
        .sort((a, b) => b.score - a.score || b.event.seq - a.event.seq)
}
// Un partido puntuado, contado desde el ganador (o desde P1 en un empate).
const describeScoredMatch = ({ scored, matchRef, names }) => {
    const { event } = scored
    const first = scored.winner === "p2" ? event.p2 : event.p1
    const second = first === event.p1 ? event.p2 : event.p1
    const player = (side) => ({ id: side.id, name: displayName(names, side) })
    return {
        players: [player(first), player(second)],
        detail: {
            match: matchRef(toEntry(event, first.id)),
            decided: scored.winner !== null,
            parts: scored.parts,
        },
    }
}
// D8: Partido del Año.
const matchOfTheYear = ({
    yearEvents,
    config,
    roundOf,
    matchRef,
    names,
    seriesGapOf,
}) => {
    const [best] = rankScoredMatches({
        yearEvents,
        config,
        roundOf,
        seriesGapOf,
    })
    if (!best) return null
    const { players, detail } = describeScoredMatch({
        scored: best,
        matchRef,
        names,
    })
    return withPlayers("matchOfTheYear", players, best.score, detail)
}
// Los mejores partidos del año con el mismo puntaje del Partido del Año (el
// primero es el premio). No es un premio: es una lista de la comunidad.
const topMatchesOfTheYear = ({
    yearEvents,
    config,
    roundOf,
    matchRef,
    names,
    seriesGapOf,
    limit = TOP_MATCHES_LIMIT,
}) =>
    rankScoredMatches({ yearEvents, config, roundOf, seriesGapOf })
        .slice(0, limit)
        .map((scored, index) => ({
            rank: index + 1,
            score: scored.score,
            ...describeScoredMatch({ scored, matchRef, names }),
        }))
// Las mayores sorpresas del año con el criterio del Batacazo del Año
// (`findBiggestUpset`): partidos con ganador (sin empates ni penales) en los que
// el ganador tenía menos de 0,5 de puntaje esperado, del menos esperado al más.
// Ante igual puntaje esperado, el primero en el orden del motor. El primero es
// el Batacazo. No es un premio: es una lista de la comunidad.
const topSurprisesOfTheYear = ({
    yearEvents,
    matchRef,
    names,
    limit = TOP_SURPRISES_LIMIT,
}) =>
    yearEvents
        .filter((event) => event.resultP1 === 1 || event.resultP1 === 0)
        .map((event) => {
            const p1Won = event.resultP1 === 1
            return {
                event,
                p1Won,
                expected: p1Won ? event.expectedP1 : 1 - event.expectedP1,
            }
        })
        .filter((item) => isNumber(item.expected) && item.expected < 0.5)
        .sort((a, b) => a.expected - b.expected || a.event.seq - b.event.seq)
        .slice(0, limit)
        .map(({ event, p1Won, expected }, index) => {
            const winner = p1Won ? event.p1 : event.p2
            const loser = p1Won ? event.p2 : event.p1
            const player = (side) => ({
                id: side.id,
                name: displayName(names, side),
            })
            return {
                rank: index + 1,
                winnerExpectedScore: round(expected, 3),
                players: [player(winner), player(loser)],
                detail: { match: matchRef(toEntry(event, winner.id)) },
            }
        })
// D9: Rivalidad del Año entre dos elegibles con al menos
// `HEAD_TO_HEAD_MIN_MATCHES` partidos en el año:
//   round(partidos * (1 - |victoriasA - victoriasB| / partidos) *
//         (0,5 + 0,5 * parejos), 2)
// donde `parejos` es la proporción de empates y partidos por un gol.
const rivalryOfTheYear = ({ yearEvents, eligibleIds, names }) => {
    const eligible = new Set(eligibleIds)
    const pairs = new Map()
    for (const event of yearEvents) {
        if (!eligible.has(event.p1.id) || !eligible.has(event.p2.id)) continue
        const [a, b] = [event.p1, event.p2].sort((x, y) =>
            compareNames(displayName(names, x), displayName(names, y))
        )
        const key = `${a.id}\u0000${b.id}`
        if (!pairs.has(key)) {
            const side = (player) => ({
                player: { id: player.id, name: displayName(names, player) },
                wins: 0,
                draws: 0,
                losses: 0,
                goalsFor: 0,
                goalsAgainst: 0,
            })
            pairs.set(key, {
                records: [side(a), side(b)],
                matches: 0,
                closeMatches: 0,
                knockoutMatches: 0,
            })
        }
        const pair = pairs.get(key)
        pair.matches += 1
        if (Math.abs(event.scoreP1 - event.scoreP2) <= 1) pair.closeMatches += 1
        if (isKnockoutMatch(event)) pair.knockoutMatches += 1
        for (const record of pair.records) {
            const entry = toEntry(event, record.player.id)
            if (entry.result === 1) record.wins += 1
            else if (entry.result === 0) record.losses += 1
            else record.draws += 1
            record.goalsFor += entry.goalsFor
            record.goalsAgainst += entry.goalsAgainst
        }
    }

    const candidates = [...pairs.values()]
        .filter((pair) => pair.matches >= HEAD_TO_HEAD_MIN_MATCHES)
        .map((pair) => {
            const gap = Math.abs(pair.records[0].wins - pair.records[1].wins)
            const closeShare = pair.closeMatches / pair.matches
            return {
                ...pair,
                gap,
                score: round(
                    pair.matches *
                        (1 - gap / pair.matches) *
                        (0.5 + 0.5 * closeShare),
                    2
                ),
            }
        })
        .sort(
            (a, b) =>
                b.score - a.score ||
                b.matches - a.matches ||
                a.gap - b.gap ||
                compareNames(
                    `${a.records[0].player.name} ${a.records[1].player.name}`,
                    `${b.records[0].player.name} ${b.records[1].player.name}`
                )
        )
    const [best] = candidates
    if (!best) return null

    return withPlayers(
        "rivalryOfTheYear",
        best.records.map((record) => record.player),
        best.score,
        {
            matches: best.matches,
            draws: best.records[0].draws,
            closeMatches: best.closeMatches,
            knockoutMatches: best.knockoutMatches,
            records: best.records,
        }
    )
}

// Goleada del Año: el partido con mayor diferencia de gol del año. Ante igual
// diferencia, más goles del ganador y después el más reciente. Se cuenta desde
// el ganador, como el Partido del Año.
const biggestWin = ({ yearEvents, matchRef, names }) => {
    let best = null
    for (const event of yearEvents) {
        const margin = Math.abs(event.scoreP1 - event.scoreP2)
        if (margin === 0) continue
        const winnerGoals = Math.max(event.scoreP1, event.scoreP2)
        if (
            !best ||
            margin > best.margin ||
            (margin === best.margin && winnerGoals > best.winnerGoals) ||
            (margin === best.margin &&
                winnerGoals === best.winnerGoals &&
                event.seq > best.event.seq)
        ) {
            best = { event, margin, winnerGoals }
        }
    }
    if (!best) return null
    const { event } = best
    const first = event.scoreP1 > event.scoreP2 ? event.p1 : event.p2
    const second = first === event.p1 ? event.p2 : event.p1
    const player = (side) => ({ id: side.id, name: displayName(names, side) })
    return withPlayers(
        "biggestWin",
        [player(first), player(second)],
        best.margin,
        { match: matchRef(toEntry(event, first.id)), margin: best.margin }
    )
}
// Atacante del Año: más goles por partido. Ante empate, más partidos y después
// el nombre.
const topAttack = (players) => {
    const [best] = players
        .filter((player) => isNumber(player.totals.goalsForPerMatch))
        .sort(
            (a, b) =>
                b.totals.goalsForPerMatch - a.totals.goalsForPerMatch ||
                b.totals.matches - a.totals.matches ||
                compareNames(a.player.name, b.player.name)
        )
    return best
        ? withWinner("topAttack", best.player, best.totals.goalsForPerMatch, {
              goalsFor: best.totals.goalsFor,
              matches: best.totals.matches,
          })
        : null
}
// Defensor del Año: menos goles recibidos por partido. Ante empate, más
// partidos y después el nombre.
const topDefense = (players) => {
    const [best] = players
        .filter((player) => isNumber(player.totals.goalsAgainstPerMatch))
        .sort(
            (a, b) =>
                a.totals.goalsAgainstPerMatch - b.totals.goalsAgainstPerMatch ||
                b.totals.matches - a.totals.matches ||
                compareNames(a.player.name, b.player.name)
        )
    return best
        ? withWinner(
              "topDefense",
              best.player,
              best.totals.goalsAgainstPerMatch,
              {
                  goalsAgainst: best.totals.goalsAgainst,
                  matches: best.totals.matches,
              }
          )
        : null
}
// Merienda del Año: la peor efectividad (porcentaje de puntos) del año. Ante
// empate, más partidos y después el nombre.
const worstEffectiveness = (players) => {
    const [worst] = players
        .filter((player) => isNumber(player.totals.pointsPercentage))
        .sort(
            (a, b) =>
                a.totals.pointsPercentage - b.totals.pointsPercentage ||
                b.totals.matches - a.totals.matches ||
                compareNames(a.player.name, b.player.name)
        )
    return worst
        ? withWinner(
              "worstEffectiveness",
              worst.player,
              worst.totals.pointsPercentage,
              {
                  wins: worst.totals.wins,
                  draws: worst.totals.draws,
                  losses: worst.totals.losses,
                  matches: worst.totals.matches,
              }
          )
        : null
}
// Gallartie del Año: más empates en el año (un partido definido por penales es
// un empate). Ante igual cantidad, mayor proporción de empates y después el
// nombre. Solo si alguien empató.
const mostDraws = (players) => {
    const [best] = players
        .filter((player) => player.totals.draws > 0)
        .sort(
            (a, b) =>
                b.totals.draws - a.totals.draws ||
                b.totals.draws / b.totals.matches -
                    a.totals.draws / a.totals.matches ||
                compareNames(a.player.name, b.player.name)
        )
    return best
        ? withWinner("mostDraws", best.player, best.totals.draws, {
              matches: best.totals.matches,
              drawPercentage: round(
                  (best.totals.draws / best.totals.matches) * 100,
                  1
              ),
          })
        : null
}
// D10: Manija del Año (`mostActive`): más partidos, después más días con
// partidos.
const mostActive = (players) => {
    const [best] = [...players].sort(
        (a, b) =>
            b.totals.matches - a.totals.matches ||
            b.totals.activeDays - a.totals.activeDays ||
            compareNames(a.player.name, b.player.name)
    )
    return best
        ? withWinner("mostActive", best.player, best.totals.matches, {
              activeDays: best.totals.activeDays,
          })
        : null
}

const buildAwards = ({
    players,
    yearEvents,
    eligibleIds,
    config,
    names,
    roundOf,
    matchRef,
    seriesGapOf,
    matchAwardEvents = yearEvents,
}) => {
    const awards = {
        playerOfTheYear: playerOfTheYear(players),
        biggestRatingGain: biggestRatingGain(players),
        mostImprovedPlayer: mostImprovedPlayer(players),
        upsetOfTheYear: upsetOfTheYear(matchAwardEvents, names),
        matchOfTheYear: matchOfTheYear({
            yearEvents: matchAwardEvents,
            config,
            roundOf,
            matchRef,
            names,
            seriesGapOf,
        }),
        rivalryOfTheYear: rivalryOfTheYear({ yearEvents, eligibleIds, names }),
        biggestWin: biggestWin({
            yearEvents: matchAwardEvents,
            matchRef,
            names,
        }),
        topAttack: topAttack(players),
        topDefense: topDefense(players),
        mostActive: mostActive(players),
        mostDraws: mostDraws(players),
        worstEffectiveness: worstEffectiveness(players),
    }
    // Mismo orden de claves que `AWARD_KEYS`.
    return Object.fromEntries(AWARD_KEYS.map((key) => [key, awards[key]]))
}

// Premios que ganó un jugador. En el Batacazo cuenta solo el ganador del
// partido; en el Partido y la Rivalidad del Año, los dos.
const awardsWonBy = (awards, playerId) =>
    AWARD_KEYS.filter((key) => {
        const award = awards[key]
        if (!award) return false
        if (award.winner) return award.winner.id === playerId
        if (AWARDS_WON_BY_FIRST_PLAYER.includes(key)) {
            return award.players[0].id === playerId
        }
        return award.players.some((player) => player.id === playerId)
    })

module.exports = {
    awardsWonBy,
    buildAwards,
    matchOfTheYear,
    rivalryOfTheYear,
    scoreMatch,
    topMatchesOfTheYear,
    topSurprisesOfTheYear,
}
