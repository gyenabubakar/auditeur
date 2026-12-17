---
'auditeur': patch
---

Remove the top-level `await` that loaded `AsyncLocalStorage`. It made every module that imports `auditeur` load asynchronously, so apps whose bundles have import cycles could see `undefined` values and fail to start. Core now gets `node:async_hooks` with `process.getBuiltinModule()`, which Node 20.16 and 22.3 or later, Bun, Deno and Workers with `nodejs_compat` have. On Workers, `nodejs_als` alone with a compatibility date before 2026-08-04 no longer provides it: use `nodejs_compat`. On an older Node, or there, `audit.context.run()` throws as it does without `AsyncLocalStorage`; `audit.bind()` still works.
