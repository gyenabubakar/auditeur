export { auditeur } from './auditeur.ts';
export type {
  AuditWriter,
  Auditeur,
  AuditeurOptions,
  BatchInput,
  Health,
  KekOptions,
  LinkedInput,
  SealRun,
  SealRunOptions,
  Sealer,
  SealerOptions,
  SealingMode,
  TenantOptions,
} from './auditeur.ts';
export { defineEvent, pii, secret, sensitive } from './events/index.ts';
export type {
  ActorInput,
  AffectedUserMode,
  ApiKeyRef,
  AuditContext,
  AuditEvent,
  ChangesInput,
  EventOptionsRuntime,
  RegisteredTx,
  TxField,
  DenyInput,
  EventDef,
  EventHandle,
  EventOptions,
  LogInput,
  OriginInput,
  Register,
  StageInput,
  StagedEntry,
  TargetRef,
  UserRef,
  PiiSubject,
  PrivacyMarker,
  SecretMask,
  SecretOptions,
  SubjectSource,
} from './events/index.ts';
export { diff } from './diff.ts';
export type { DiffOptions, DiffResult, Jsonify } from './diff.ts';
export { createDataKey, generateKek, importKek, unwrapDataKey } from './crypto.ts';
export type { DataKeyKind } from './crypto.ts';
export type { EncryptedValue, MaskedSecret } from './crypto.ts';
export {
  AuditAdapterError,
  AuditConfigError,
  AuditError,
  AuditTenantError,
  AuditValidationError,
} from './errors.ts';
export type { ResolvedTarget, ResolvedUser, Resolvers } from './pipeline/index.ts';
export type {
  AdapterCapabilities,
  AdapterHealth,
  DataKey,
  DatabaseAdapter,
  DirectoryEntry,
  IndexColumns,
  InsertOptions,
  InsertResult,
  KeyEncryptionKey,
  KeyRequest,
  KeySet,
  KeyStore,
  NewEntry,
  ScanOptions,
  SealOptions,
  SealResult,
  StoredEntry,
  SubjectRef,
  SubjectRole,
  TenantKeyScope,
} from './adapter.ts';
export type {
  Actor,
  ActorType,
  ApiKeySnapshot,
  AuditEntry,
  Changes,
  EventSource,
  Origin,
  Outcome,
  Seal,
  TargetSnapshot,
  UserSnapshot,
} from './types.ts';
export { canonicalize } from './canonicalize.ts';
export type { Json, JsonObject } from './canonicalize.ts';
export { FORMAT_VERSION, sealHash, sha256Hex } from './seal-hash.ts';
export type { SealInput } from './seal-hash.ts';
