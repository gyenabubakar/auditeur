// Vite inlines `?raw` imports as strings at build time.
declare module '*.sql?raw' {
  const text: string;

  export default text;
}
