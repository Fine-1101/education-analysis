import {defineConfig} from 'vite';
import vue from '@vitejs/plugin-vue';
// tests/ 目录存放 Node 测试文件，不参与前端构建；开发时也不监听它（避免测试临时文件触发监听错误）。
export default defineConfig({
  plugins:[vue()],
  server:{watch:{ignored:['**/tests/**','**/dist/**']}},
});
