import { createClient } from '@supabase/supabase-js'
import { localSupabase, resetLocalDemoDB } from './localBackend'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const isLocalMode = import.meta.env.VITE_LOCAL_MODE === 'true' || !supabaseUrl || !supabaseAnonKey

export const supabase = isLocalMode
  ? (localSupabase as unknown as ReturnType<typeof createClient>)
  : createClient(supabaseUrl, supabaseAnonKey)

export { resetLocalDemoDB }

export type Role = 'salesman' | 'admin' | 'production' | 'auditor' | 'owner'

export interface AppUser {
  id: string
  username: string
  full_name: string
  role: Role
  email?: string | null
  active?: boolean
  must_change_password?: boolean
  created_at?: string
}

const ROLE_PORTAL_NAME: Record<Role, string> = {
  salesman: 'Field Sales',
  admin: 'Billing & Dispatch',
  production: 'Kitchen & Production',
  auditor: 'Accounts & Audit',
  owner: 'Owner Desk',
}

export async function getCurrentUser(): Promise<AppUser | null> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data, error } = await supabase
    .from('app_users')
    .select('id, username, full_name, role, email, active, must_change_password, created_at')
    .eq('id', user.id)
    .maybeSingle()
  if (error || !data) return null
  if ((data as AppUser).active === false) {
    await supabase.auth.signOut()
    return null
  }
  return data as AppUser
}

export async function signIn(identifier: string, password: string, expectedRole?: Role): Promise<AppUser> {
  const cleanId = identifier.trim().toLowerCase()
  if (!cleanId || !password) {
    throw new Error('Enter both your Staff ID / Email and password')
  }
  const email = cleanId.includes('@') ? cleanId : `${cleanId}@sarvamsnacks.in`

  const { data: authData, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })
  if (error || !authData.user) {
    if (error && 'status' in error && error.status === 0) {
      throw new Error('Cannot reach Supabase server. Check VITE_SUPABASE_URL or enable VITE_LOCAL_MODE=true.')
    }
    throw new Error('Invalid Staff ID, email, or password')
  }

  const { data: profile, error: profErr } = await supabase
    .from('app_users')
    .select('id, username, full_name, role, email, active, must_change_password, created_at')
    .eq('id', authData.user.id)
    .maybeSingle()

  if (profErr || !profile) {
    await supabase.auth.signOut()
    throw new Error('No staff profile found for this account')
  }

  const appProfile = profile as AppUser
  if (appProfile.active === false) {
    await supabase.auth.signOut()
    throw new Error('This staff account is disabled. Contact Sri Sarvam Snacks Owner or Admin.')
  }

  if (expectedRole && appProfile.role !== expectedRole) {
    await supabase.auth.signOut()
    throw new Error(
      `Account "${appProfile.username}" is assigned to ${ROLE_PORTAL_NAME[appProfile.role]}. Select that portal tab above to sign in.`,
    )
  }

  return appProfile
}

export async function changeMyPassword(newPassword: string): Promise<void> {
  if (newPassword.length < 8) {
    throw new Error('Password must be at least 8 characters')
  }
  const { error } = await supabase.auth.updateUser({ password: newPassword })
  if (error) throw new Error(error.message)
  await rpc('fn_clear_must_change_password', {})
}

export async function signOut() {
  await supabase.auth.signOut()
}

/** Call a SECURITY DEFINER function; surfaces the Postgres error message. */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as T
}
