import { ApiError } from '../api/client'

/** Keeps a page standing when one of its reads fails, unless the session ended. */
export async function optional<T>(read: Promise<T>): Promise<T | undefined> {
  const value = await read.catch((error: unknown) => {
    if (!(error instanceof ApiError) || error.code === 'unauthorized') {
      throw error
    }
  })
  return value ?? undefined
}
