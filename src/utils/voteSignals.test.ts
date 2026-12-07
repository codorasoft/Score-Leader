import { BURST_BALLOTS, BURST_SECONDS, voteSignals } from './voteSignals'

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 7, 20, 0, 0) + seconds * 1000).toISOString()
const spaced = (n: number, every: number) => Array.from({ length: n }, (_, i) => at(i * every))

it('shows nothing for a few ballots over several minutes', () => {
  expect(voteSignals(spaced(8, 30), 12)).toEqual([])
})

it('shows nothing when there are no ballots', () => {
  expect(voteSignals([], 12)).toEqual([])
})

it('warns when there are more ballots than players present, but not when they are equal', () => {
  expect(voteSignals(spaced(12, 30), 12)).toEqual([])
  expect(voteSignals(spaced(13, 30), 12)).toEqual(['over'])
})

it('does not claim too many ballots when the number of players present is unknown', () => {
  expect(voteSignals(spaced(40, 30), 0)).toEqual([])
})

it('warns about a burst: ten ballots within ten seconds', () => {
  expect(BURST_BALLOTS).toBe(10)
  expect(BURST_SECONDS).toBe(10)
  expect(voteSignals(spaced(10, 1), 30)).toEqual(['burst'])
  // exactly ten seconds from the first to the tenth still counts
  expect(voteSignals([...spaced(9, 1), at(10)].slice(0, 10), 30)).toEqual(['burst'])
})

it('does not warn when the same ballots are spread a little wider', () => {
  expect(voteSignals(spaced(10, 2), 30)).toEqual([])
  expect(voteSignals(spaced(9, 0), 30)).toEqual([]) // nine at once is under the limit
})

it('finds a burst in the middle of a longer, slower stream', () => {
  const slow = spaced(5, 60)
  const fast = Array.from({ length: 10 }, (_, i) => at(1000 + i))
  expect(voteSignals([...slow, ...fast, at(5000)], 30)).toEqual(['burst'])
})

it('reports both signs together, over first', () => {
  expect(voteSignals(spaced(15, 0), 12)).toEqual(['over', 'burst'])
})

it('ignores a ballot whose time cannot be read, and does not need the times in order', () => {
  expect(voteSignals(['not a time', ...spaced(3, 60)], 12)).toEqual([])
  expect(voteSignals([...spaced(10, 1)].reverse(), 30)).toEqual(['burst'])
})
