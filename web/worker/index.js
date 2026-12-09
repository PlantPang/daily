// Cloudflare Worker: /api/* 만 처리하고 나머지는 정적 파일(astro build 결과)을 그대로 돌려준다.
//
// 필요한 비밀값 (Cloudflare 대시보드 > daily > Settings > Variables and Secrets):
//   GITHUB_TOKEN  - PlantPang/daily 저장소에 Actions 쓰기 권한만 있는 fine-grained 토큰
//   REFRESH_KEY   - 새로고침 버튼 비밀번호
// 일반 변수 (wrangler.jsonc vars): GITHUB_REPO, WORKFLOW_FILE

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

async function github(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.GITHUB_REPO}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'daily-refresh-worker',
      ...(init.headers || {}),
    },
  });
}

async function latestRun(env) {
  const res = await github(env, `/actions/workflows/${env.WORKFLOW_FILE}/runs?per_page=1`);
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  const run = (await res.json()).workflow_runs?.[0];
  return run
    ? { id: run.id, status: run.status, conclusion: run.conclusion, created_at: run.created_at, event: run.event }
    : null;
}

async function handleApi(request, env, url) {
  if (!env.GITHUB_TOKEN || !env.REFRESH_KEY) {
    return json({ error: 'not_configured', message: '서버 비밀값(GITHUB_TOKEN, REFRESH_KEY)이 설정되지 않았어요.' }, 500);
  }

  // 최근 수집 실행 상태 (진행 표시용, 비밀번호 불필요)
  if (url.pathname === '/api/status' && request.method === 'GET') {
    return json({ run: await latestRun(env) });
  }

  // 수집 실행 요청
  if (url.pathname === '/api/refresh' && request.method === 'POST') {
    if (request.headers.get('x-refresh-key') !== env.REFRESH_KEY) {
      return json({ error: 'unauthorized', message: '비밀번호가 맞지 않아요.' }, 401);
    }
    const run = await latestRun(env);
    if (run && run.status !== 'completed') {
      return json({ error: 'busy', message: '이미 수집이 진행 중이에요.', run }, 409);
    }
    const res = await github(env, `/actions/workflows/${env.WORKFLOW_FILE}/dispatches`, {
      method: 'POST',
      body: JSON.stringify({ ref: 'main' }),
    });
    if (res.status !== 204) {
      return json({ error: 'github', message: `GitHub 요청 실패 (${res.status})` }, 502);
    }
    return json({ ok: true, requested_at: new Date().toISOString() }, 202);
  }

  return json({ error: 'not_found' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env, url);
      } catch (err) {
        return json({ error: 'internal', message: String(err) }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  },
};
