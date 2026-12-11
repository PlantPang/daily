// Cloudflare Worker: /api/* 만 처리하고 나머지는 정적 파일(astro build 결과)을 그대로 돌려준다.
//
// 필요한 비밀값 (Cloudflare 대시보드 > daily > Settings > Variables and Secrets, 또는 wrangler secret put):
//   GITHUB_TOKEN  - PlantPang/daily 저장소에 Actions 쓰기 권한만 있는 fine-grained 토큰
// 일반 변수 (wrangler.jsonc vars): GITHUB_REPO, WORKFLOW_FILE, COOLDOWN_MINUTES, MONTHLY_LIMIT
//
// 비밀번호 대신 두 가지로 남용을 막는다.
//   1) 마지막 수집(자동·수동 모두) 후 COOLDOWN_MINUTES 동안은 새로 수집 불가
//   2) 이번 달(한국시간) 수동 수집(workflow_dispatch)이 MONTHLY_LIMIT 회를 넘으면 불가
// 횟수는 별도 저장소 없이 GitHub Actions 실행 기록에서 센다.

const STATUS_CACHE_MS = 10_000; // 같은 Worker 인스턴스 안에서 GitHub API 호출을 줄이기 위한 짧은 캐시
let statusCache = { at: 0, value: null };

// 수집을 요청한 직후에는 GitHub 실행 목록에 새 실행이 몇 초 늦게 나타난다.
// 그 사이 들어온 요청이 중복 실행을 만들지 않도록, 요청 후 잠시 동안은 무조건 막는다.
const DISPATCH_GUARD_MS = 120_000;
let lastDispatchAt = 0;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

async function github(env, path, init = {}) {
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'daily-refresh-worker',
      ...(init.headers || {}),
    },
  });
  return res;
}

/** 이번 달 1일 0시(한국시간)를 UTC ISO 문자열로 */
function kstMonthStartIso(now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 3600_000);
  const startUtcMs = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), 1) - 9 * 3600_000;
  return new Date(startUtcMs).toISOString().replace('.000', '');
}

async function computeStatus(env) {
  const wf = `/actions/workflows/${env.WORKFLOW_FILE}/runs`;
  const since = kstMonthStartIso();
  const [latestRes, monthRes] = await Promise.all([
    github(env, `${wf}?per_page=1`),
    github(env, `${wf}?event=workflow_dispatch&per_page=1&created=${encodeURIComponent('>=' + since)}`),
  ]);
  if (!latestRes.ok) throw new Error(`GitHub API ${latestRes.status}`);
  if (!monthRes.ok) throw new Error(`GitHub API ${monthRes.status}`);

  const run = (await latestRes.json()).workflow_runs?.[0] ?? null;
  const used = (await monthRes.json()).total_count ?? 0;
  const limit = Number(env.MONTHLY_LIMIT);
  const cooldownMs = Number(env.COOLDOWN_MINUTES) * 60_000;
  const nextAt = run ? Date.parse(run.created_at) + cooldownMs : 0;

  return {
    run: run && {
      id: run.id,
      status: run.status,
      conclusion: run.conclusion,
      created_at: run.created_at,
      event: run.event,
    },
    usage: { used, limit, month_start: since },
    cooldown_minutes: Number(env.COOLDOWN_MINUTES),
    next_available_at: nextAt > Date.now() ? new Date(nextAt).toISOString() : null,
  };
}

async function getStatus(env, { fresh = false } = {}) {
  if (!fresh && statusCache.value && Date.now() - statusCache.at < STATUS_CACHE_MS) {
    return statusCache.value;
  }
  const value = await computeStatus(env);
  statusCache = { at: Date.now(), value };
  return value;
}

function dispatch(env) {
  return github(env, `/actions/workflows/${env.WORKFLOW_FILE}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({ ref: 'main' }),
  });
}

// naver.me 짧은 링크가 가리키는 주소만 알려준다 (네이버 페이지 내용은 읽지 않음).
// 브라우저는 다른 사이트의 이동 주소를 볼 수 없어서 서버가 대신 확인한다.
async function resolveShortLink(url) {
  let target;
  try {
    target = new URL(url.searchParams.get('url') ?? '');
  } catch {
    return json({ error: 'bad_url' }, 400);
  }
  if (target.protocol !== 'https:' || target.hostname !== 'naver.me') return json({ error: 'bad_url' }, 400);
  const res = await fetch(target, { method: 'HEAD', redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0' } });
  const location = res.headers.get('location');
  if (!location || !/^https:\/\/([a-z0-9-]+\.)*land\.naver\.com\//.test(location)) return json({ error: 'not_found' }, 404);
  return json({ location }, 200);
}

// ---------- 부동산 > 공유 탭: 모두가 같이 보는 매물 링크 목록 (KV 키 하나에 JSON 배열) ----------
const SHARES_KEY = 'shares';
const SHARES_MAX = 300;
const loadShares = async (env) => (await env.SHARES.get(SHARES_KEY, 'json')) ?? [];
const saveShares = (env, list) => env.SHARES.put(SHARES_KEY, JSON.stringify(list));
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** 화면이 보낸 공유 항목을 검사해서 저장할 모양으로 */
function cleanShare(body) {
  let u;
  try {
    u = new URL(body.url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !/(^|\.)(naver\.me|naver\.com)$/.test(u.hostname)) return null;
  const name = text(body.name, 60);
  if (!name) return null;
  const c = body.center;
  return {
    name,
    cond: text(body.cond, 60),
    ...cleanDeal(body),
    complexId: Number.isInteger(body.complexId) ? body.complexId : undefined,
    articleId: /^\d{1,20}$/.test(String(body.articleId ?? '')) ? String(body.articleId) : undefined,
    center: c && Number.isFinite(c.lat) && Number.isFinite(c.lng) ? { lat: c.lat, lng: c.lng } : undefined,
    url: u.toString(),
  };
}

/** 거래 유형(전세/매매/월세), 가격, 메모 */
const TRADES = ['전세', '매매', '월세'];
function cleanDeal(body) {
  return {
    trade: TRADES.includes(body.trade) ? body.trade : undefined,
    price: text(body.price, 20) || undefined,
    memo: text(body.memo, 100) || undefined,
  };
}

async function sharesApi(request, env, url) {
  if (!env.SHARES) return json({ error: 'not_configured' }, 500);
  const id = url.pathname.split('/')[3]; // /api/shares/<id>
  let list = await loadShares(env);

  if (request.method === 'GET' && !id) return json(list);

  if (request.method === 'POST' && !id) {
    const item = cleanShare(await request.json().catch(() => ({})));
    if (!item) return json({ error: 'bad_request' }, 400);
    // 같은 매물(매물번호, 없으면 링크)은 새로 쌓지 않고 맨 뒤(최신)로
    list = list.filter((x) => (item.articleId ? x.articleId !== item.articleId : x.url !== item.url));
    list.push({ id: crypto.randomUUID(), ...item, createdAt: Date.now() });
    list = list.slice(-SHARES_MAX);
    await saveShares(env, list);
    return json(list, 201);
  }

  const target = list.find((x) => x.id === id);
  if (!target) return json({ error: 'not_found' }, 404);

  if (request.method === 'PATCH') {
    const body = await request.json().catch(() => ({}));
    const name = text(body.name, 60);
    if (!name) return json({ error: 'bad_request' }, 400);
    // 같은 단지의 다른 공유 항목 이름도 같이 바꾼다
    for (const x of list) if (x === target || (target.complexId && x.complexId === target.complexId)) x.name = name;
    Object.assign(target, cleanDeal(body));
    await saveShares(env, list);
    return json(list);
  }

  if (request.method === 'DELETE') {
    list = list.filter((x) => x.id !== id);
    await saveShares(env, list);
    return json(list);
  }

  return json({ error: 'not_found' }, 404);
}

async function handleApi(request, env, url) {
  if (url.pathname === '/api/resolve' && request.method === 'GET') return resolveShortLink(url);
  if (url.pathname === '/api/shares' || url.pathname.startsWith('/api/shares/')) return sharesApi(request, env, url);

  if (!env.GITHUB_TOKEN) {
    return json({ error: 'not_configured', message: '서버 비밀값(GITHUB_TOKEN)이 설정되지 않았어요.' }, 500);
  }

  // 최근 수집 상태와 이번 달 사용량
  if (url.pathname === '/api/status' && request.method === 'GET') {
    return json(await getStatus(env));
  }

  // 수집 실행 요청
  if (url.pathname === '/api/refresh' && request.method === 'POST') {
    if (Date.now() - lastDispatchAt < DISPATCH_GUARD_MS) {
      return json({ error: 'busy', message: '방금 수집을 요청했어요. 잠시 후 다시 확인해 주세요.', ...(await getStatus(env)) }, 409);
    }
    lastDispatchAt = Date.now(); // GitHub 조회 중에 들어온 요청도 막기 위해 먼저 표시
    let status;
    try {
      status = await getStatus(env, { fresh: true });
    } catch (err) {
      lastDispatchAt = 0;
      throw err;
    }
    const release = () => {
      lastDispatchAt = 0;
    };
    // 아래 거절 사유에서는 실제로 실행을 요청하지 않았으므로 표시를 풀어준다.
    if (status.run && status.run.status !== 'completed') {
      release();
      return json({ error: 'busy', message: '이미 수집이 진행 중이에요.', ...status }, 409);
    }
    if (status.next_available_at) {
      release();
      return json({ error: 'cooldown', message: `수집은 ${status.cooldown_minutes}분에 한 번만 할 수 있어요.`, ...status }, 429);
    }
    if (status.usage.used >= status.usage.limit) {
      release();
      return json({ error: 'monthly_limit', message: '이번 달 수동 수집 횟수를 다 썼어요.', ...status }, 429);
    }

    const res = await dispatch(env);
    if (res.status !== 204) {
      release();
      return json({ error: 'github', message: `GitHub 요청 실패 (${res.status})` }, 502);
    }
    statusCache = { at: 0, value: null };
    return json({ ok: true, requested_at: new Date().toISOString(), usage: { ...status.usage, used: status.usage.used + 1 } }, 202);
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

  // 매일 아침 자동 수집 (wrangler.jsonc triggers.crons).
  // GitHub Actions 예약 실행은 늦거나 아예 빠지는 일이 있어서, 정시에 도는 Cloudflare 예약으로 실행을 요청한다.
  async scheduled(event, env, ctx) {
    const res = await dispatch(env);
    if (res.status !== 204) throw new Error(`자동 수집 요청 실패 (${res.status}): ${await res.text()}`);
  },
};
