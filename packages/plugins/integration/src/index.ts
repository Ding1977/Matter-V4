/**
 * Integration plugin public entry: domain types, IntegrationStore,
 * provider registry and built-in example provider, IntegrationService, error
 * mapping, caller derivation, Remote service, and host plugin.
 *
 * @module @matter/plugin-integration
 */

export {
  INTEGRATION_ERROR_CODES,
  IntegrationError,
  integrationFailureOf,
  integrationRemoteErrorOf,
  isIntegrationError,
  type IntegrationErrorCode,
  type IntegrationErrorDetailMap,
  type IntegrationErrorShape,
} from './errors.ts'
export {
  EXAMPLE_PROVIDER_ID,
  IntegrationProviderRegistry,
  checkProviderResult,
  createExampleProvider,
  type ExampleProviderOptions,
  type IntegrationFetch,
  type IntegrationFetchInit,
  type IntegrationFetchResponse,
  type ProviderResultCheck,
} from './providers.ts'
export {
  OWNER_ACTOR,
  IntegrationRemoteService,
  UnknownPrincipalError,
  resolveCaller,
  type IntegrationCallerResolver,
  type IntegrationRemoteDeps,
  type InvocationView,
  type PrincipalView,
} from './remote.ts'
export {
  IntegrationService,
  type IntegrationItemSource,
  type IntegrationServiceOptions,
} from './service.ts'
export { MemoryIntegrationStore, type IntegrationStore } from './store.ts'
export {
  INTEGRATION_ID_PATTERN,
  INTEGRATION_LIMITS,
  INTEGRATION_PROVIDER_ID_PATTERN,
  type IntegrationLink,
  type IntegrationLinkPage,
  type IntegrationLinkQuery,
  type IntegrationProvider,
  type IntegrationProviderResult,
  type LinkItemRequest,
} from './types.ts'
