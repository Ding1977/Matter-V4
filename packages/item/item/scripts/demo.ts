/**
 * M1 验收演示：注册能力、订阅事件、创建父子 Item、挂载/摘除能力、派生进度。
 *
 * 运行：pnpm run demo:item
 */
import {
  CapabilityRegistry,
  EventBus,
  ItemService,
  MemoryItemStore,
  registerBuiltinCapabilities,
  type Item,
} from '../src/index.ts'

const ACTOR = 'system'

function printSection(title: string): void {
  console.log(`\n== ${title} ==`)
}

function formatCapabilities(item: Item): string {
  return item.capabilities.length === 0 ? '(无)' : item.capabilities.join(', ')
}

function formatFields(item: Item): string {
  return JSON.stringify(item.fields)
}

// 1. 注册内置能力，构建 store、EventBus 与 service
const registry = new CapabilityRegistry()
registerBuiltinCapabilities(registry)
const store = new MemoryItemStore()
const events = new EventBus()
const service = new ItemService({ store, registry, events })

printSection('注册与订阅')
console.log(`已注册内置能力: ${registry.list().map(capability => capability.id).join(', ')}`)

// 2. 订阅全部事件并打印关键字段
events.on('item/created', payload => {
  console.log(`[事件] item/created id=${payload.item.id} title=「${payload.item.title}」 status=${payload.item.status} actor=${payload.actor}`)
})
events.on('item/updated', payload => {
  console.log(`[事件] item/updated id=${payload.item.id} changed=${payload.changed.join(',')} actor=${payload.actor}`)
})
events.on('capability/attached', payload => {
  console.log(`[事件] capability/attached item=${payload.itemId} capability=${payload.capabilityId} actor=${payload.actor}`)
})
events.on('capability/detached', payload => {
  console.log(`[事件] capability/detached item=${payload.itemId} capability=${payload.capabilityId} actor=${payload.actor}`)
})

// 3. 创建父 Item（status 默认 open）
printSection('创建后')
const parent = service.create({ title: '开一家店', actor: ACTOR })
console.log(`父 Item: ${parent.id} 「${parent.title}」 status=${parent.status}`)
console.log(`已挂能力: ${formatCapabilities(parent)}`)

// 4. 挂载 children、progress、milestone（progress 依赖 children，故先挂 children）
printSection('挂载能力')
service.attach(parent.id, 'children', { actor: ACTOR })
service.attach(parent.id, 'progress', { actor: ACTOR })
service.attach(parent.id, 'milestone', {
  values: { title: '开业', targetDate: '2027-01-01' },
  actor: ACTOR,
})
const withCapabilities = service.get(parent.id)
if (withCapabilities === undefined) throw new Error(`找不到父 Item ${parent.id}`)
console.log(`父 Item 已挂能力: ${formatCapabilities(withCapabilities)}`)
console.log(`父 Item 字段: ${formatFields(withCapabilities)}`)

// 5. 创建两个子 Item：一个已完成，一个默认 open
printSection('创建子项')
const childDone = service.create({ title: '选址', parentId: parent.id, status: 'done', actor: ACTOR })
const childOpen = service.create({ title: '装修', parentId: parent.id, actor: ACTOR })
console.log(`子项: ${childDone.id} 「${childDone.title}」 status=${childDone.status}`)
console.log(`子项: ${childOpen.id} 「${childOpen.title}」 status=${childOpen.status}`)

// 6. 打印父 Item 的 progress 派生值
printSection('派生进度')
console.log(`derive('progress'): ${JSON.stringify(service.derive(parent.id, 'progress'))}`)
const listed = service.list({ include: ['progress'] })
for (const item of listed.items) {
  if (item.derived?.progress === undefined) continue
  console.log(`list include progress: ${item.id} 「${item.title}」 ${JSON.stringify(item.derived.progress)}`)
}

// 7. 摘掉 milestone 后再次打印已挂能力，展示形状变化
printSection('摘掉 milestone 后')
service.detach(parent.id, 'milestone', { actor: ACTOR })
const afterDetach = service.get(parent.id)
if (afterDetach === undefined) throw new Error(`找不到父 Item ${parent.id}`)
console.log(`父 Item 已挂能力: ${formatCapabilities(afterDetach)}`)
console.log(`父 Item 字段: ${formatFields(afterDetach)}`)
console.log(`progress 派生值不变: ${JSON.stringify(service.derive(parent.id, 'progress'))}`)
