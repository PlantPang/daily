// @ts-check
import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';

// https://astro.build/config
export default defineConfig({
  vite: {
    plugins: [tailwindcss()],
    // 수집 결과(../data)가 web 폴더 밖에 있어서 개발 서버가 읽을 수 있게 허용
    server: {
      fs: { allow: ['..'] },
      // 개발 중 /api 는 로컬 Worker(npx wrangler dev --port 8787)로 넘긴다
      proxy: { '/api': 'http://127.0.0.1:8787' },
    },
  },
});
