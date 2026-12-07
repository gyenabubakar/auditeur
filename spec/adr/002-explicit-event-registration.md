# ADR 002: Events are registered explicitly

Status: accepted

## Context

An instance needs the full list of events it can write. Registering events as a side effect of
importing their module breaks under tree-shaking, and the result depends on import order.
The compliance startup check also needs the complete list.

## Decision

Events are passed to the instance: `auditeur({ events })`. `Event.log()` stays as the call
style. It is bound lazily to the instance that registered the event.

## Consequences

- What an instance can write is visible in one place.
- Registering the same event in two instances makes `Event.log()` throw. Code with more than
  one instance uses the explicit form, `audit.log(Event, input)`.
