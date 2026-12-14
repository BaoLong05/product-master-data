import { createContext, use, useCallback, useMemo, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, apiJson, apiVoid, resetCsrfToken } from '../api/client'
import { queryKeys } from '../api/queries'
import type { CurrentUser, Permission } from '../api/types'

type AuthState = {
  user: CurrentUser | null
  loading: boolean
  isAdmin: boolean
  can: (permission: Permission) => boolean
  signIn: (userName: string, password: string) => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

async function fetchMe(signal: AbortSignal): Promise<CurrentUser | null> {
  try {
    return await apiJson<CurrentUser>('/api/auth/me', { signal })
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null
    throw error
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  // Re-read now and then so permissions the admin changes show up without signing in again.
  const me = useQuery({
    queryKey: queryKeys.me,
    queryFn: ({ signal }) => fetchMe(signal),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  })

  const signIn = useCallback(
    async (userName: string, password: string) => {
      await apiVoid('/api/auth/login', { method: 'POST', body: { userName, password } })
      // The antiforgery token belongs to the signed-in user; drop data cached for anyone else.
      resetCsrfToken()
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== queryKeys.me[0] })
      client.setQueryData(queryKeys.me, await fetchMe(new AbortController().signal))
    },
    [client],
  )

  const signOut = useCallback(async () => {
    try {
      await apiVoid('/api/auth/logout', { method: 'POST' })
    } finally {
      resetCsrfToken()
      client.setQueryData(queryKeys.me, null)
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== queryKeys.me[0] })
    }
  }, [client])

  const value = useMemo<AuthState>(
    () => ({
      user: me.data ?? null,
      loading: me.isPending,
      isAdmin: me.data?.role === 'admin',
      can: (permission: Permission) => me.data?.permissions.includes(permission) ?? false,
      signIn,
      signOut,
    }),
    [me.data, me.isPending, signIn, signOut],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}

export function useAuth(): AuthState {
  const value = use(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}
