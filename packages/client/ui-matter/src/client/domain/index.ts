/** Domain layer: Item client adapters (mock and remote) and pure view projections. */
export { createMockItemClient, type MockItemClientSeed } from './mock-client.ts'
export {
  createRemoteItemClient,
  RemoteClientError,
  type RemoteClientErrorContext,
  type RemoteItemClient,
  type RemoteItemClientOptions,
  type SubscribeEventsOptions,
} from './remote-client.ts'
export { toListViewModel, toTableViewModel, toBoardViewModel } from './views.ts'
export {
  toDecisionQueueViewModel,
  toEvidenceViewModel,
  toTimelineViewModel,
  type DecisionCard,
  type DecisionKind,
  type DecisionState,
  type DshSessionEventLike,
  type EvidenceViewModel,
  type PresentedFile,
  type TimelineEntry,
  type TimelineSource,
  type WorkspaceChangedFile,
} from './decision-views.ts'
