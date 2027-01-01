/**
 * Verification-only DSH host plugin that creates one open decision Item on
 * mount. The M6 mount-scan profile adds this bundle before the notifications
 * plugin so the notifications mount scan observes an existing open decision;
 * it is never part of a published package.
 */
export const name = 'matter-verification-seed-open-decision'

export const inject = ['item']

/**
 * Create the seeded open decision Item through the public kernel service.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host context.
 */
export function apply(ctx) {
  ctx.item.create({
    title: 'M6 mount-scan seeded open decision',
    capabilities: ['decision'],
    fields: {
      decision: {
        kind: 'decision',
        state: 'open',
        prompt: 'Seeded before the notifications plugin mounts',
        options: ['yes', 'no'],
        recommended: 'yes',
      },
    },
    actor: 'user:owner',
  })
}
