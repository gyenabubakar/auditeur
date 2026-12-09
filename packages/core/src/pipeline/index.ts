// The write pipeline: prepare (merge context, validate), then build (resolve, mask,
// encrypt, encode). See CONTRIBUTING.md for the rules it keeps.
export { build, indexColumnsOf } from './build.ts';
export { prepare } from './prepare.ts';
export type { ResolvedTarget, ResolvedUser, Resolvers } from './types.ts';
