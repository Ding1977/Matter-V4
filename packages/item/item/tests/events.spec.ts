import { describe, expect, it } from 'vitest'
import {
  EventBus,
  type CapabilityEventPayload,
  type ItemCreatedPayload,
  type ItemUpdatedPayload,
} from '../src/events.ts'
import { CapabilityRegistry } from '../src/registry.ts'
import { ItemService } from '../src/service.ts'
import { MemoryItemStore } from '../src/store.ts'

function capabilityPayload(capabilityId = 'progress'): CapabilityEventPayload {
  return { itemId: 'ITM-1', capabilityId, actor: 'user:1', at: 100 }
}

describe('EventBus.on / emit', () => {
  it('delivers a payload to a registered handler', () => {
    const bus = new EventBus()
    const received: CapabilityEventPayload[] = []
    bus.on('capability/attached', payload => {
      received.push(payload)
    })
    const payload = capabilityPayload()
    bus.emit('capability/attached', payload)
    expect(received).toEqual([payload])
  })

  it('does nothing when no handler is registered', () => {
    const bus = new EventBus()
    expect(() => bus.emit('item/created', {} as ItemCreatedPayload)).not.toThrow()
  })

  it('delivers to handlers in registration order', () => {
    const bus = new EventBus()
    const order: string[] = []
    bus.on('capability/attached', () => order.push('first'))
    bus.on('capability/attached', () => order.push('second'))
    bus.on('capability/attached', () => order.push('third'))
    bus.emit('capability/attached', capabilityPayload())
    expect(order).toEqual(['first', 'second', 'third'])
  })

  it('stops delivering after unsubscribe and tolerates unsubscribing twice', () => {
    const bus = new EventBus()
    const received: string[] = []
    const unsubscribe = bus.on('capability/attached', payload => received.push(payload.capabilityId))
    bus.emit('capability/attached', capabilityPayload('one'))
    unsubscribe()
    unsubscribe()
    bus.emit('capability/attached', capabilityPayload('two'))
    expect(received).toEqual(['one'])
  })
})

describe('EventBus failure isolation', () => {
  it('keeps delivering to later handlers when one throws without onError', () => {
    const bus = new EventBus()
    const received: string[] = []
    bus.on('capability/attached', () => {
      throw new Error('boom')
    })
    bus.on('capability/attached', payload => {
      received.push(payload.capabilityId)
    })
    expect(() => bus.emit('capability/attached', capabilityPayload('two'))).not.toThrow()
    expect(received).toEqual(['two'])
  })

  it('reports the thrown error to the handler own onError', () => {
    const bus = new EventBus()
    const failure = new Error('boom')
    const reported: unknown[] = []
    const received: string[] = []
    bus.on(
      'capability/attached',
      () => {
        throw failure
      },
      error => reported.push(error),
    )
    bus.on('capability/attached', payload => received.push(payload.capabilityId))
    bus.emit('capability/attached', capabilityPayload('two'))
    expect(reported).toEqual([failure])
    expect(received).toEqual(['two'])
  })

  it('drops an error handler failure and keeps delivering', () => {
    const bus = new EventBus()
    const received: string[] = []
    bus.on(
      'capability/attached',
      () => {
        throw new Error('handler failure')
      },
      () => {
        throw new Error('error handler failure')
      },
    )
    bus.on('capability/attached', payload => received.push(payload.capabilityId))
    expect(() => bus.emit('capability/attached', capabilityPayload('two'))).not.toThrow()
    expect(received).toEqual(['two'])
  })

  it('does not skip later handlers when a handler unsubscribes another one', () => {
    const bus = new EventBus()
    const order: string[] = []
    let cancelSecond: () => void = () => {}
    bus.on('capability/attached', () => {
      order.push('first')
      cancelSecond()
    })
    cancelSecond = bus.on('capability/attached', payload => order.push(`second:${payload.capabilityId}`))
    bus.on('capability/attached', payload => order.push(`third:${payload.capabilityId}`))

    // The emit iterates a snapshot: the cancelled handler still runs in flight,
    // and every later handler is reached.
    bus.emit('capability/attached', capabilityPayload('one'))
    expect(order).toEqual(['first', 'second:one', 'third:one'])

    order.length = 0
    bus.emit('capability/attached', capabilityPayload('two'))
    expect(order).toEqual(['first', 'third:two'])
  })
})

describe('EventBus with ItemService', () => {
  it('receives item/created and item/updated events end to end', () => {
    const store = new MemoryItemStore()
    const registry = new CapabilityRegistry({ attachedItemIds: id => store.attachedItemIds(id) })
    const bus = new EventBus()
    const service = new ItemService({ store, registry, events: bus, now: () => 100 })
    const created: ItemCreatedPayload[] = []
    const updated: ItemUpdatedPayload[] = []
    bus.on('item/created', payload => created.push(payload))
    bus.on('item/updated', payload => updated.push(payload))

    const item = service.create({ title: 'Task', actor: 'user:1' })
    expect(created).toHaveLength(1)
    expect(created[0]).toEqual({ item, actor: 'user:1', at: 100 })

    const newItem = service.update(item.id, { title: 'Renamed', actor: 'user:2', expectedRev: 1 })
    expect(updated).toHaveLength(1)
    expect(updated[0]).toEqual({
      item: newItem,
      changed: ['title'],
      actor: 'user:2',
      at: 100,
    })
  })
})
