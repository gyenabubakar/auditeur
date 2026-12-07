# ADR 013: No charts or analytics

Status: accepted

## Context

Volume charts and trend dashboards are a common request for log screens. None of the audit log
products auditeur replaces offers them: an audit log is a paper trail, not a monitoring tool.

## Decision

The UI has no charts or analytics.

## Consequences

- Questions about volume and trends are answered by streaming entries to the team's own
  observability tools.
- The UI stays focused on finding and reading entries.
