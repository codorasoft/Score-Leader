/**
 * Below half of one 16-bit step. A live microphone always has more noise than this, so a peak
 * under it means the system handed over zeros (Android silences an app this way).
 */
export const DIGITAL_SILENCE_PEAK = 1 / 65_536

export interface Level {
  rms: number
  peak: number
}

export function measureLevel(samples: ArrayLike<number>): Level {
  let sumOfSquares = 0
  let peak = 0
  for (let i = 0; i < samples.length; i += 1) {
    const value = samples[i] ?? 0
    const size = Math.abs(value)
    sumOfSquares += value * value
    if (size > peak) peak = size
  }
  return { rms: samples.length > 0 ? Math.sqrt(sumOfSquares / samples.length) : 0, peak }
}

export function toDbfs(value: number): string {
  return value < DIGITAL_SILENCE_PEAK ? 'silence' : `${(20 * Math.log10(value)).toFixed(1)} dBFS`
}
