// 빌드에 들어간 최신 수집 시각. 새로고침 버튼이 이 값이 바뀌었는지 보고 반영 여부를 판단한다.
import { naverIt } from '../lib/data';

export function GET() {
  return new Response(JSON.stringify({ naver_it: naverIt[0]?.collected_at ?? null }), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}
