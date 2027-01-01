/**
 * Notifications plugin public entry: domain types, NotificationStore,
 * NotificationService, adapter registry and memory adapter, decision watcher,
 * error mapping, caller derivation, Remote service, and host plugin.
 *
 * @module @matter/plugin-notifications
 */

export {
  MEMORY_CHANNEL,
  NotificationAdapterRegistry,
  deliverViaAdapter,
  memoryAdapter,
  type AdapterOutcome,
} from './adapters.ts'
export {
  NOTIFICATION_ERROR_CODES,
  NotificationError,
  isNotificationError,
  notificationFailureOf,
  notificationRemoteErrorOf,
  type NotificationErrorCode,
  type NotificationErrorDetailMap,
  type NotificationErrorShape,
} from './errors.ts'
export {
  OWNER_ACTOR,
  NotificationRemoteService,
  UnknownPrincipalError,
  resolveCaller,
  type InvocationView,
  type NotificationCallerResolver,
  type NotificationRemoteDeps,
  type PrincipalView,
} from './remote.ts'
export {
  NotificationService,
  type DecisionNotice,
  type NotificationServiceOptions,
} from './service.ts'
export { MemoryNotificationStore, type NotificationStore } from './store.ts'
export {
  DEFAULT_POLL_INTERVAL_MS,
  DecisionWatcher,
  OPEN_DECISION_WHERE,
  WATCHED_EVENT_KINDS,
  isOpenDecision,
  isWatchedEventKind,
  type DecisionItemSource,
  type DecisionWatcherOptions,
  type WatcherEvent,
  type WatcherEventPage,
  type WatcherItemQuery,
  type WatcherItemSnapshot,
  type WatcherListPage,
} from './watcher.ts'
export {
  NOTIFICATION_ID_PATTERN,
  NOTIFICATION_KINDS,
  NOTIFICATION_LIMITS,
  NOTIFICATION_STATUSES,
  type AdapterSendInput,
  type Notification,
  type NotificationAdapter,
  type NotificationKind,
  type NotificationPage,
  type NotificationQuery,
  type NotificationStatus,
} from './types.ts'
