/** `1 entry`, `2 entries`: a count with its noun, for the CLI and evidence files. */
export function counted(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
