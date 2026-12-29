// demo/src → release/Cracktern-demo.html (파일 하나). 실행: npm ci && npm run build
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url)), out = process.argv[2] || path.join(here, '../release/Cracktern-demo.html');
const js = await build({ entryPoints: [path.join(here, 'src/main.js')], bundle: true, minify: true, format: 'esm', target: 'es2022', write: false, charset: 'utf8', legalComments: 'none' });
const css = await build({ entryPoints: [path.join(here, 'src/styles.css')], bundle: true, minify: true, write: false, charset: 'utf8' });
const licenses = fs.readFileSync(path.join(here, 'LICENSES.md'), 'utf8').trim(); // 파일 하나만 옮겨도 라이선스가 따라가게 한다
if (licenses.includes('-->')) throw new Error('LICENSES.md에 주석을 닫는 글자가 있음');
const page = fs.readFileSync(path.join(here, 'index.html'), 'utf8')
  .replace('</html>', () => `</html>\n<!--\n${licenses}\n-->`)
  .replace('/*STYLE*/', () => css.outputFiles[0].text)
  .replace('/*SCRIPT*/', () => js.outputFiles[0].text.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--'));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, page);
console.log(`${path.relative(process.cwd(), out)}  ${(page.length / 1e6).toFixed(2)} MB`);
