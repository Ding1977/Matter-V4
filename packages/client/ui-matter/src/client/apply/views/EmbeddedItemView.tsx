/**
 * Read-only embedded Item view rendered by the `matterItemView` document
 * block. The block carries only a query reference (view, capability, parentId,
 * groupBy, sort, limit); Items are fetched live through the current Item client
 * and projected through the shared list, table, board, progress, calendar,
 * card, or map views without copying or writing back source Items.
 *
 * @module @matter/ui-matter/client/apply/views/EmbeddedItemView
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {
  CapabilityDescriptor,
  Item,
  ItemClient,
  MatterItemViewBlock,
  MatterViewKind,
  MatterViewState,
} from '../../contract/index.ts'
import { DEFAULT_VIEW_PROPERTIES, toMatterItemViewQuery } from '../../domain/index.ts'
import { createTranslator, type Translate } from '../locale.ts'
import { BoardView } from './BoardView.tsx'
import { CalendarView } from './CalendarView.tsx'
import { CardView } from './CardView.tsx'
import { ListView } from './ListView.tsx'
import { MapView } from './MapView.tsx'
import { ProgressView } from './ProgressView.tsx'
import { TableView } from './TableView.tsx'
import { EMBEDDED_VIEW_KINDS, describeEmbeddedQuery } from './document-editor-blocks.ts'
import { viewKindLabel } from './view-helpers.tsx'
import css from './embedded-item-view.module.css'

const defaultTranslator = createTranslator()

/** Props of the read-only embedded view block. */
export interface EmbeddedItemViewProps {
  /** Translator bound to the `matter` namespace. */
  readonly t?: Translate
  /** Live Item client used for the read-only query; omitted renders an empty projection. */
  readonly client?: ItemClient
  /** Validated embedded view block carrying the query reference. */
  readonly block: MatterItemViewBlock
  /** Whether the view switcher is enabled; defaults to true. */
  readonly editable?: boolean
  /** Change the stored view projection; omitted hides interactive switching. */
  readonly onViewChange?: (view: MatterViewKind) => void
}

type EmbeddedLoad =
  | { readonly status: 'loading' }
  | { readonly status: 'error' }
  | { readonly status: 'ready'; readonly items: readonly Item[]; readonly descriptors: readonly CapabilityDescriptor[] }

/**
 * Render one embedded Item view block with its title bar and view switcher.
 * @param props - translator, client, embedded block, and view-change callback.
 * @returns the embedded view element.
 */
export function EmbeddedItemView({
  t = defaultTranslator,
  client,
  block,
  editable = true,
  onViewChange,
}: EmbeddedItemViewProps): ReactNode {
  const [load, setLoad] = useState<EmbeddedLoad>({ status: 'loading' })
  const [reloadToken, setReloadToken] = useState(0)
  const props = block.props
  const queryKey = JSON.stringify({
    capability: props.capability ?? null,
    parentId: props.parentId ?? null,
    sort: props.sort,
    limit: props.limit,
  })

  useEffect(() => {
    if (client === undefined) {
      setLoad({ status: 'ready', items: [], descriptors: [] })
      return
    }
    let cancelled = false
    setLoad({ status: 'loading' })
    const run = async (): Promise<void> => {
      try {
        const [result, descriptors] = await Promise.all([
          client.list(toMatterItemViewQuery(block)),
          client.capabilities(),
        ])
        if (cancelled) return
        setLoad({ status: 'ready', items: result.items, descriptors })
      } catch (_error) {
        if (cancelled) return
        setLoad({ status: 'error' })
      }
    }
    void run()
    return () => { cancelled = true }
    // The query key captures every block prop that affects the list call; the
    // view kind only changes the projection and never refetches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, queryKey, reloadToken])

  const viewState = useMemo<MatterViewState>(() => ({
    view: props.view,
    groupBy: props.groupBy,
    sort: props.sort,
    filter: { logic: 'and', conditions: [] },
    query: '',
    properties: [...DEFAULT_VIEW_PROPERTIES],
    compact: false,
  }), [props.view, props.groupBy, props.sort])

  const noopOpen = (): void => {}
  const noopSort = (): void => {}
  const switchable = editable && onViewChange !== undefined

  const renderProjection = (): ReactNode => {
    if (load.status === 'loading') {
      return <p className={css.status} role="status">{t('embed.loading')}</p>
    }
    if (load.status === 'error') {
      return (
        <div className={css.errorRow} role="alert">
          <span>{t('embed.error')}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => { setReloadToken(value => value + 1) }}>
            {t('state.retry')}
          </Button>
        </div>
      )
    }
    if (load.items.length === 0) return <p className={css.empty}>{t('embed.empty')}</p>
    if (props.view === 'table') {
      return (
        <TableView
          items={load.items}
          descriptors={load.descriptors}
          viewState={viewState}
          onSortChange={noopSort}
          onOpenItem={noopOpen}
          t={t}
        />
      )
    }
    if (props.view === 'board') {
      return (
        <BoardView
          items={load.items}
          descriptors={load.descriptors}
          viewState={viewState}
          onOpenItem={noopOpen}
          t={t}
        />
      )
    }
    if (props.view === 'progress') {
      return (
        <ProgressView
          items={load.items}
          descriptors={load.descriptors}
          viewState={viewState}
          onOpenItem={noopOpen}
          t={t}
        />
      )
    }
    if (props.view === 'calendar') {
      return (
        <CalendarView
          items={load.items}
          descriptors={load.descriptors}
          viewState={viewState}
          onOpenItem={noopOpen}
          t={t}
        />
      )
    }
    if (props.view === 'card') {
      return (
        <CardView
          items={load.items}
          descriptors={load.descriptors}
          viewState={viewState}
          onOpenItem={noopOpen}
          t={t}
        />
      )
    }
    if (props.view === 'map') {
      return (
        <MapView
          items={load.items}
          descriptors={load.descriptors}
          viewState={viewState}
          onOpenItem={noopOpen}
          t={t}
        />
      )
    }
    return (
      <ListView
        items={load.items}
        viewState={viewState}
        descriptors={load.descriptors}
        onOpenItem={noopOpen}
        t={t}
      />
    )
  }

  return (
    <div className={css.root} data-matter-embed={props.view} contentEditable={false}>
      <div className={css.head}>
        <span className={css.title}>{t('embed.title')}</span>
        <Tag tone="outline">{t('embed.readonly')}</Tag>
        <span className={css.source} title={describeEmbeddedQuery(block)}>
          {t('embed.source', { source: describeEmbeddedQuery(block) })}
        </span>
        <span className={css.views} role="group" aria-label={t('document.view_switch_label')}>
          {EMBEDDED_VIEW_KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              className={css.viewBtn}
              aria-pressed={kind === props.view}
              disabled={!switchable}
              onClick={() => { onViewChange?.(kind) }}
            >
              {viewKindLabel(t, kind)}
            </button>
          ))}
        </span>
      </div>
      <div className={css.body} data-matter-embed-body="">
        {renderProjection()}
      </div>
    </div>
  )
}
