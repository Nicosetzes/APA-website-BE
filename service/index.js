const calculateGroupStagePlayoff = require("./calculateGroupStagePlayoff")
const generatePlayinUpdate = require("./generatePlayinUpdate")
const generatePlayoffUpdate = require("./generatePlayoffUpdate")
const modifyMatchResult = require("./modifyMatchResult")
const modifyMatchResultToRemoveIt = require("./modifyMatchResultToRemoveIt")
const modifyTournamentOutcome = require("./modifyTournamentOutcome")
const modifyTournamentStartedAt = require("./modifyTournamentStartedAt")
const modifyTournamentStartedAtAfterRemoval = require("./modifyTournamentStartedAtAfterRemoval")
const orderMatchesFromTournamentById = require("./orderMatchesFromTournamentById")
const originateChampionsLeaguePlayoffByTournamentId = require("./originateChampionsLeaguePlayoffByTournamentId")
const originateFixtureByTournamentId = require("./originateFixtureByTournamentId")
const originatePlayinByTournamentId = require("./originatePlayinByTournamentId")
const originatePlayoffByTournamentId = require("./originatePlayoffByTournamentId")
const originatePlayoffWithPlayinByTournamentId = require("./originatePlayoffWithPlayinByTournamentId")
const originateTournament = require("./originateTournament")
const originateWorldCupPlayoffByTournamentId = require("./originateWorldCupPlayoffByTournamentId")
const retrieveAssistantChampions = require("./retrieveAssistantChampions")
const retrieveAssistantHeadToHead = require("./retrieveAssistantHeadToHead")
const retrieveAssistantPendingMatches = require("./retrieveAssistantPendingMatches")
const retrieveAssistantRecentMatches = require("./retrieveAssistantRecentMatches")
const retrieveAssistantStandings = require("./retrieveAssistantStandings")
const retrieveAllUsers = require("./retrieveAllUsers")
const retrieveAllMatches = require("./retrieveAllMatches")
const retrieveAllPlayedMatchesByTournamentId = require("./retrieveAllPlayedMatchesByTournamentId")
const retrieveAllNotPlayedMatchesByTournamentId = require("./retrieveAllNotPlayedMatchesByTournamentId")
const retrieveMatches = require("./retrieveMatches")
const retrieveMatchesPlayedOnDate = require("./retrieveMatchesPlayedOnDate")
const retrieveStoredPeriod = require("./retrieveStoredPeriod")
const retrieveStoredRanking = require("./retrieveStoredRanking")
const retrieveRatingChanges = require("./retrieveRatingChanges")
const retrieveRatingMatches = require("./retrieveRatingMatches")
const retrieveRatingsTimeline = require("./retrieveRatingsTimeline")
const retrieveMatchTeams = require("./retrieveMatchTeams")
const retrieveFixtureByTournamentId = require("./retrieveFixtureByTournamentId")
const retrievePlayerMatchesByTournamentId = require("./retrievePlayerMatchesByTournamentId")
const retrievePlayinMatchesByTournamentId = require("./retrievePlayinMatchesByTournamentId")
const retrievePlayoffMatchesByTournamentId = require("./retrievePlayoffMatchesByTournamentId")
const retrieveStandingsForCalculatorByTournamentId = require("./retrieveStandingsForCalculatorByTournamentId")
const retrieveStoredPredictionIndex = require("./retrieveStoredPredictionIndex")
const retrieveTeamRemainingMatchesByTournamentId = require("./retrieveTeamRemainingMatchesByTournamentId")
const retrieveTournamentById = require("./retrieveTournamentById")
const retrieveTournamentIdsPlayedOnDate = require("./retrieveTournamentIdsPlayedOnDate")
const retrieveTournamentPlayersByTournamentId = require("./retrieveTournamentPlayersByTournamentId")
const retrieveTournaments = require("./retrieveTournaments")
const retrieveTournamentMatchesForRecap = require("./retrieveTournamentMatchesForRecap")
const retrieveTournamentsForStatistics = require("./retrieveTournamentsForStatistics")
const retrieveTournamentsPendingRecap = require("./retrieveTournamentsPendingRecap")
const retrieveUserByUserName = require("./retrieveUserByUserName")
const retrieveYearReviewContext = require("./retrieveYearReviewContext")
const processPlayoffSeriesResult = require("./processPlayoffSeriesResult")
const removePlayoffSeriesResult = require("./removePlayoffSeriesResult")
const playoffSeries = require("./playoffSeries")

module.exports = {
    calculateGroupStagePlayoff,
    generatePlayinUpdate,
    generatePlayoffUpdate,
    modifyMatchResult,
    modifyMatchResultToRemoveIt,
    modifyTournamentOutcome,
    modifyTournamentStartedAt,
    modifyTournamentStartedAtAfterRemoval,
    orderMatchesFromTournamentById,
    originateChampionsLeaguePlayoffByTournamentId,
    originateFixtureByTournamentId,
    originatePlayinByTournamentId,
    originatePlayoffByTournamentId,
    originatePlayoffWithPlayinByTournamentId,
    originateTournament,
    originateWorldCupPlayoffByTournamentId,
    retrieveAssistantChampions,
    retrieveAssistantHeadToHead,
    retrieveAssistantPendingMatches,
    retrieveAssistantRecentMatches,
    retrieveAssistantStandings,
    retrieveAllUsers,
    retrieveAllMatches,
    retrieveAllPlayedMatchesByTournamentId,
    retrieveAllNotPlayedMatchesByTournamentId,
    retrieveMatches,
    retrieveMatchesPlayedOnDate,
    retrieveRatingChanges,
    retrieveRatingMatches,
    retrieveStoredPeriod,
    retrieveStoredRanking,
    retrieveRatingsTimeline,
    retrieveMatchTeams,
    retrieveFixtureByTournamentId,
    retrievePlayerMatchesByTournamentId,
    retrievePlayinMatchesByTournamentId,
    retrievePlayoffMatchesByTournamentId,
    retrieveStandingsForCalculatorByTournamentId,
    retrieveStoredPredictionIndex,
    retrieveTeamRemainingMatchesByTournamentId,
    retrieveTournamentById,
    retrieveTournamentIdsPlayedOnDate,
    retrieveTournamentPlayersByTournamentId,
    retrieveTournaments,
    retrieveTournamentMatchesForRecap,
    retrieveTournamentsForStatistics,
    retrieveTournamentsPendingRecap,
    retrieveUserByUserName,
    retrieveYearReviewContext,
    processPlayoffSeriesResult,
    removePlayoffSeriesResult,
    playoffSeries,
    ...playoffSeries,
}
