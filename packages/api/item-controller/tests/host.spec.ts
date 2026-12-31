import { Context } from '@deepseek-ai/cordis'
import { ItemService } from '@matter/item'
import { describe, expect, it } from 'vitest'
import { ItemRemoteService } from '../src/remote.ts'
import { apply, inject, name } from '../src/host.ts'

describe('matter-item-controller host plugin', () => {
  it('publishes the item kernel service and mounts the matterItems Remote service', async () => {
    const ctx = new Context()
    expect(name).toBe('matter-item-controller')
    expect(inject).toEqual([])

    apply(ctx)

    const kernel = ctx.get('item')
    expect(kernel).toBeInstanceOf(ItemService)
    const remote = ctx.reflect.get('matterItems') as ItemRemoteService | undefined
    expect(remote).toBeInstanceOf(ItemRemoteService)

    const capabilities = await remote?.capabilities()
    expect(capabilities?.map(descriptor => descriptor.id)).toEqual([
      'children',
      'cycle',
      'phase',
      'milestone',
      'acceptance',
      'progress',
    ])

    const created = await remote?.create({ title: 'Host Item' })
    expect(created).toMatchObject({ id: 'ITM-1', title: 'Host Item', status: 'open' })
    expect(kernel?.get('ITM-1')).toMatchObject({ title: 'Host Item' })
  })
})
