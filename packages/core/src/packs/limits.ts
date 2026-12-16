/** Where the log stops, in words more than one pack uses. */

export const ONLY_LOGGED =
  'It shows only what the app logs: a change made by a path that writes no entry (a script, a database console) is not in it. Run `coverage()` to find events that are never written.';

export const COALESCED =
  'A flood of the same failure may be coalesced: past a limit, one `audit_log.coalesced` entry holds the exact count instead of one entry each, so these counts are lower than the attempts during a flood.';

export const READS_GROUPED =
  'Reads are logged once per reader and filter every 10 minutes, so the count is of reading sessions, not of every page read.';
