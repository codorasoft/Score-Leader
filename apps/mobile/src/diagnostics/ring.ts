/** Keeps the newest `capacity` items and counts what it had to drop. */
export class Ring<T> {
  private items: T[] = []
  private readonly capacity: number
  dropped = 0

  constructor(capacity: number) {
    this.capacity = capacity
  }

  push(item: T): void {
    this.items.push(item)
    if (this.items.length > this.capacity) {
      this.items.shift()
      this.dropped += 1
    }
  }

  last(): T | undefined {
    return this.items[this.items.length - 1]
  }

  clear(): void {
    this.items = []
    this.dropped = 0
  }

  toArray(): T[] {
    return [...this.items]
  }
}
