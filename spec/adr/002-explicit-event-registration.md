# ADR 002: Events are registered explicitly, by name

Status: accepted

## Context

An instance needs the full list of events it can write. Registering events as a side effect of
importing their module breaks under tree-shaking, and the result depends on import order.
The compliance startup check also needs the complete list.

The first design passed a list, `auditeur({ events: [MemberRoleUpdated] })`, and logged with
`MemberRoleUpdated.log()`, bound lazily to the instance that registered the event. That binding
was global state: an event registered in two instances could not tell which one to use, a test
instance had to "take over" events, and logging an event that no instance registered failed
only at run time.

## Decision

Events are passed to the instance as an object, by the name they are logged with:
`auditeur({ events: { MemberRoleUpdated } })`. The instance has one method per event:
`audit.log.MemberRoleUpdated()`, `audit.deny.MemberRoleUpdated()`,
`audit.stage.MemberRoleUpdated()` and `audit.read.MemberRoleUpdated()`. Event handles have no
write methods. The integrations take the instance as an argument.

## Consequences

- What an instance can write is visible in one place, and its type follows from it: logging an
  event that is not registered, or a mistyped name, is a compile error.
- The app imports one object, `audit`, to write and read; call sites do not import events.
- `tx` is typed by the instance's adapter, with no module augmentation.
- Two instances can register the same event; each writes through its own methods.
- Tests of app code that imports `audit` mock that module to use a test instance.
