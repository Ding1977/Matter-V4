/**
 * Copy for the Matter client views. The registered namespace is `matter`;
 * English is the baseline dictionary and every visible string passes through
 * `t()`. Interpolation uses `{name}` placeholders.
 *
 * @module @matter/ui-matter/client/apply/locale
 */

/** Baseline English dictionary; its keys define the namespace vocabulary. */
export const en = {
  'panel.title': 'Matter',
  'panel.description': 'Items, documents, and decisions',
  'detail.title': 'Item detail',
  'detail.tab_evidence': 'Evidence',
  'detail.tab_decision': 'Decision',
  'evidence.empty': 'No evidence yet',
  'decision.empty': 'No open decisions',
  'view.list': 'List',
  'view.table': 'Table',
  'view.board': 'Board',
  'view.switch_label': 'Item views',
  'toolbar.search_label': 'Search items',
  'toolbar.search_placeholder': 'Search title or ID',
  'toolbar.search_clear': 'Clear search',
  'toolbar.filter': 'Filter',
  'toolbar.filter_count': 'Filter · {count}',
  'toolbar.display': 'Display',
  'toolbar.create': 'New item',
  'toolbar.create_title': 'New item',
  'toolbar.count': '{count} items',
  'filter.title': 'Filter',
  'filter.logic_label': 'Logic',
  'filter.logic_and': 'AND',
  'filter.logic_or': 'OR',
  'filter.condition_count': 'Conditions {count}',
  'filter.empty': 'No conditions yet',
  'filter.field': 'Field',
  'filter.operator': 'Operator',
  'filter.value': 'Value',
  'filter.value_placeholder': 'Enter a value',
  'filter.choose_value': 'Choose an option',
  'filter.add': 'Add condition',
  'filter.clear': 'Clear',
  'filter.remove': 'Remove condition',
  'filter.op.eq': 'equals',
  'filter.op.ne': 'not equals',
  'filter.op.gt': 'greater than',
  'filter.op.gte': 'at least',
  'filter.op.lt': 'less than',
  'filter.op.lte': 'at most',
  'filter.op.in': 'in list',
  'filter.op.contains': 'contains',
  'display.title': 'Display',
  'display.group_by': 'Group by',
  'display.group_none': 'No grouping',
  'display.sort_by': 'Sort by',
  'display.sort_direction': 'Sort direction',
  'display.sort_asc': 'Ascending',
  'display.sort_desc': 'Descending',
  'display.properties': 'Properties',
  'display.compact': 'Compact mode',
  'display.reset': 'Reset',
  'field.title': 'Title',
  'field.status': 'Status',
  'field.id': 'ID',
  'field.createdAt': 'Created',
  'field.updatedAt': 'Updated',
  'field.rev': 'Revision',
  'field.empty': '—',
  'status.open': 'Open',
  'status.in_progress': 'In progress',
  'status.done': 'Done',
  'status.canceled': 'Canceled',
  'state.loading': 'Loading items…',
  'state.empty_title': 'No items yet',
  'state.empty_description': 'Create an item to start tracking work.',
  'state.empty_filtered_title': 'No matching items',
  'state.empty_filtered_description': 'Try changing the search or clearing the filters.',
  'state.clear_filter': 'Clear filters',
  'state.error_title': 'Could not load items',
  'state.error_description': 'Something went wrong while loading items.',
  'state.retry': 'Retry',
  'list.updated_at': 'Updated {date}',
  'table.sort_by': 'Sort by {column}',
  'board.empty_column': 'No items',
} as const

/** Key union of the `matter` locale namespace. */
export type MatterLocaleKey = keyof typeof en

/** Translate one dictionary key, interpolating `{name}` placeholders. */
export type Translate = (key: MatterLocaleKey, vars?: Readonly<Record<string, unknown>>) => string

/** Chinese dictionary; every key and placeholder matches {@link en}. */
export const zh: Readonly<Record<MatterLocaleKey, string>> = {
  'panel.title': 'Matter',
  'panel.description': '条目、文档与决策',
  'detail.title': '条目详情',
  'detail.tab_evidence': '证据',
  'detail.tab_decision': '决策',
  'evidence.empty': '暂无证据',
  'decision.empty': '暂无待回答决策',
  'view.list': '列表',
  'view.table': '表格',
  'view.board': '看板',
  'view.switch_label': '条目视图',
  'toolbar.search_label': '搜索条目',
  'toolbar.search_placeholder': '搜索标题或编号',
  'toolbar.search_clear': '清除搜索',
  'toolbar.filter': '筛选',
  'toolbar.filter_count': '筛选 · {count}',
  'toolbar.display': '显示',
  'toolbar.create': '新建条目',
  'toolbar.create_title': '新建条目',
  'toolbar.count': '{count} 项',
  'filter.title': '筛选',
  'filter.logic_label': '逻辑',
  'filter.logic_and': '且',
  'filter.logic_or': '或',
  'filter.condition_count': '条件 {count}',
  'filter.empty': '暂无筛选条件',
  'filter.field': '字段',
  'filter.operator': '操作',
  'filter.value': '值',
  'filter.value_placeholder': '输入值',
  'filter.choose_value': '选择选项',
  'filter.add': '添加条件',
  'filter.clear': '清除',
  'filter.remove': '删除条件',
  'filter.op.eq': '等于',
  'filter.op.ne': '不等于',
  'filter.op.gt': '大于',
  'filter.op.gte': '不小于',
  'filter.op.lt': '小于',
  'filter.op.lte': '不大于',
  'filter.op.in': '属于',
  'filter.op.contains': '包含',
  'display.title': '显示',
  'display.group_by': '分组',
  'display.group_none': '不分组',
  'display.sort_by': '排序',
  'display.sort_direction': '排序方向',
  'display.sort_asc': '升序',
  'display.sort_desc': '降序',
  'display.properties': '显示属性',
  'display.compact': '紧凑模式',
  'display.reset': '重置',
  'field.title': '标题',
  'field.status': '状态',
  'field.id': '编号',
  'field.createdAt': '创建时间',
  'field.updatedAt': '更新时间',
  'field.rev': '版本',
  'field.empty': '—',
  'status.open': '待办',
  'status.in_progress': '进行中',
  'status.done': '已完成',
  'status.canceled': '已取消',
  'state.loading': '正在加载条目…',
  'state.empty_title': '暂无条目',
  'state.empty_description': '新建条目后即可在此查看。',
  'state.empty_filtered_title': '没有匹配的条目',
  'state.empty_filtered_description': '请调整搜索或清除筛选条件。',
  'state.clear_filter': '清除筛选',
  'state.error_title': '加载失败',
  'state.error_description': '加载条目时出现问题。',
  'state.retry': '重试',
  'list.updated_at': '更新于 {date}',
  'table.sort_by': '按 {column} 排序',
  'board.empty_column': '暂无条目',
}

/**
 * Replace `{name}` placeholders in one template.
 * @param template - dictionary value.
 * @param vars - interpolation values.
 * @returns the rendered string.
 */
function interpolate(template: string, vars?: Readonly<Record<string, unknown>>): string {
  if (vars === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match)
}

/**
 * Build a translator over the English baseline plus optional overrides.
 * @param overrides - dictionary from the active language.
 * @returns the translator.
 */
export function createTranslator(overrides?: Readonly<Partial<Record<MatterLocaleKey, string>>>): Translate {
  const dictionary: Readonly<Record<MatterLocaleKey, string>> = { ...en, ...overrides }
  return (key, vars) => interpolate(dictionary[key], vars)
}
