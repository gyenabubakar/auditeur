/** Adds an item to a parent block's list, and returns how to take it out again. */
export type Register<T> = (item: T) => () => void;

/** A list that child blocks add themselves to while they exist, in the order they appear. */
export class Registry<T> {
  items = $state.raw<T[]>([]);

  readonly add: Register<T> = (item) => {
    this.items = [...this.items, item];

    return () => {
      this.items = this.items.filter((other) => other !== item);
    };
  };
}
