// D5: puestos de la comunidad. La comunidad son los jugadores elegibles del
// año. Por métrica: `rank = 1 + otros estrictamente mejores` (los empates
// comparten puesto) y `of = n`.
const METRICS = {
    matches: { value: (player) => player.totals.matches, higherIsBetter: true },
    pointsPercentage: {
        value: (player) => player.totals.pointsPercentage,
        higherIsBetter: true,
    },
    goalsForPerMatch: {
        value: (player) => player.totals.goalsForPerMatch,
        higherIsBetter: true,
    },
    goalsAgainstPerMatch: {
        value: (player) => player.totals.goalsAgainstPerMatch,
        higherIsBetter: false,
    },
    ratingChange: {
        value: (player) => player.rating.change,
        higherIsBetter: true,
    },
}
// `players`: `[{ player: { id }, totals, rating }]`. Devuelve un Map id ->
// `{ <métrica>: { value, rank, of } }`.
const buildRankings = (players) => {
    const n = players.length
    const byPlayer = new Map(players.map(({ player }) => [player.id, {}]))
    for (const [metric, { value, higherIsBetter }] of Object.entries(METRICS)) {
        const values = players.map((player) => value(player))
        players.forEach(({ player }, index) => {
            const own = values[index]
            const better = values.filter(
                (other, otherIndex) =>
                    otherIndex !== index &&
                    (higherIsBetter ? other > own : other < own)
            ).length
            byPlayer.get(player.id)[metric] = {
                value: own,
                rank: 1 + better,
                of: n,
            }
        })
    }
    return byPlayer
}
module.exports = { buildRankings }
