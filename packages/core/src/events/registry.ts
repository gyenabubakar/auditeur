import type { EventHandle } from './types.ts';

/** From an extended event to the event it extends: always the original, never another extension. */
const bases = new WeakMap<EventHandle, EventHandle>();

export function setBase(extension: EventHandle, base: EventHandle): void {
  bases.set(extension, bases.get(base) ?? base);
}

/** The event that `event` extends, or `event` itself. */
export function baseOf(event: EventHandle): EventHandle {
  return bases.get(event) ?? event;
}
