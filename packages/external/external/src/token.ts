/** Per-task receipt token generation and one-way hashing. */
import { createHash, randomBytes } from 'node:crypto'

/** Number of random bytes in one receipt token before base64url encoding. */
export const RECEIPT_TOKEN_BYTES = 32

/**
 * Generate a one-time receipt token: 32 random bytes encoded as base64url
 * (43 characters). The plaintext leaves the domain only in the dispatch result.
 */
export function generateReceiptToken(): string {
  return randomBytes(RECEIPT_TOKEN_BYTES).toString('base64url')
}

/** Hash a receipt token to its lowercase SHA-256 hex digest for token indexing. */
export function hashReceiptToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}
