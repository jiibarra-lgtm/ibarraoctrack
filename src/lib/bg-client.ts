import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Cliente para las tareas automáticas (sin usuario logueado): solo sirve para .rpc(), y cada llamada pasa por
 * bg_call en la base, que valida la clave del cron y solo deja ejecutar una lista cerrada de funciones.
 */
export function bgClient(key: string): SupabaseClient {
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const rpc = async (fn: string, args: Record<string, unknown> = {}) => {
    const { data, error } = await anon.rpc("bg_call", { p_key: key, p_fn: fn, p_args: args });
    return { data, error };
  };
  return {
    rpc,
    from: () => { throw new Error("bgClient: solo rpc"); },
  } as unknown as SupabaseClient;
}

export async function bgOrgs(key: string): Promise<string[] | null> {
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await anon.rpc("bg_orgs", { p_key: key });
  if (error) return null;
  return (data ?? []) as string[];
}
