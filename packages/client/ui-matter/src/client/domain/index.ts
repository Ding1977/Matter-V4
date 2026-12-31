/** Domain layer: mock adapter implementing `ItemClient` and pure view projections. */
export { createMockItemClient, type MockItemClientSeed } from './mock-client.ts'
export { toListViewModel, toTableViewModel, toBoardViewModel } from './views.ts'
