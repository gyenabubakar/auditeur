// The Workers-only specs read their bindings from here. Core has no Workers types.
declare module 'cloudflare:workers' {
  export const env: Record<string, unknown>;
}
