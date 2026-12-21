import { readFile, readdir, access } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { join } from 'node:path'
const html=await readFile('dist/index.html','utf8')
const expected=process.env.EXPECTED_BASE
const refs=[...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(m=>m[1])
assert.ok(refs.length>=2,'Expected script and stylesheet references')
for(const ref of refs){
  if(expected)assert.ok(ref.startsWith(expected),ref+' must use '+expected)
  const relative=ref.replace(/^\.\//,'').replace(/^\/[^]*?(?=assets\/)/,'')
  await access(join('dist',relative))
}
const assets=await readdir('dist/assets')
assert.ok(assets.some(x=>/^import\.worker-.*\.js$/.test(x)),'Import worker missing')
console.log('Static assets and worker verified'+(expected?' for '+expected:''))
