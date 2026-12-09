import { createClient } from 'npm:@supabase/supabase-js@2';

/** 로그인한 사용자 요청인지 확인한다. 공개(anon) 키만 붙은 요청은 false — 유료·한도 있는 외부 API 보호용. */
export async function isLoggedIn(req: Request): Promise<boolean> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return false;
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data, error } = await client.auth.getUser();
  return !error && !!data?.user;
}
