/**
 * Test-only lightweight stand-in for the BlockNote editor surface. jsdom
 * cannot mount BlockNote/ProseMirror reliably, so component specs replace
 * `BlockNoteSurface` with this mock and exercise the autosave and conflict
 * logic through its append button. The real editor is covered by the build
 * and typecheck plus manual browser verification.
 */
import type { ReactNode } from 'react'
import type { BlockNoteSurfaceProps } from '../src/client/apply/views/BlockNoteSurface.tsx'

/** Mocked editor surface exposing editability and an append-block action. */
export function MockBlockNoteSurface({ blocks, editable, onChange }: BlockNoteSurfaceProps): ReactNode {
  return (
    <div
      data-mock-blocknote=""
      data-editable={editable ? 'true' : 'false'}
      data-block-count={String(blocks.length)}
    >
      <button
        type="button"
        data-mock-append=""
        disabled={!editable}
        onClick={() => {
          onChange([
            ...blocks,
            { type: 'paragraph', content: [{ type: 'text', text: 'edited', styles: {} }] },
          ])
        }}
      >
        edit
      </button>
      <span data-mock-blocks="">{JSON.stringify(blocks)}</span>
    </div>
  )
}
