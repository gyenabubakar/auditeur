type Depth = [never, 0, 1, 2, 3];

type IsLeaf<T> = T extends readonly unknown[]
  ? true
  : T extends Date
    ? true
    : T extends object
      ? false
      : true;

/**
 * Dot paths into an object type, up to 4 levels deep. Arrays and dates are leaves: a marker
 * on an array covers the whole array.
 */
type Paths<T, D extends number = 4> = [D] extends [never]
  ? never
  : IsLeaf<T> extends true
    ? never
    : {
        [K in keyof T & string]:
          | K
          | (IsLeaf<NonNullable<T[K]>> extends true
              ? never
              : `${K}.${Paths<NonNullable<T[K]>, Depth[D]>}`);
      }[keyof T & string];

/**
 * The places a privacy marker can go: a field of `changes` or of `metadata`. `never` for C or
 * M means the event has no such schema.
 */
export type PrivacyPath<C, M> =
  | ([C] extends [never] ? never : `changes.${Paths<C>}`)
  | ([M] extends [never] ? never : `metadata.${Paths<M>}`);

/** A JSON Pointer (RFC 6901) for a list of object keys. */
export function jsonPointer(keys: readonly string[]): string {
  return keys.map((key) => `/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');
}
