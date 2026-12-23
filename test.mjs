import assert from 'node:assert'
import { names } from './src/names.js'
import { T, lang } from './src/texts.js'
const n = (text, more) => names({ text, ...more })
assert.deepEqual(n('@durov').names, ['durov'])
assert.deepEqual(n('durov').names, ['durov'])
assert.deepEqual(n('https://t.me/durov/123?single t.me/s/telegram, @Durov').names, ['Durov', 'telegram'])
assert.deepEqual(n('https://t.me/+AbCdEf').names, []); assert.equal(n('https://t.me/+AbCdEf').closed.length, 1)
assert.deepEqual(n('t.me/joinchat/AAAA t.me/addlist/xyz').names, [])
assert.deepEqual(n('mail a@gmail.com, hello there').names, [])
assert.deepEqual(n('привет').names, [])
assert.deepEqual(n('list', { entities: [{ type: 'text_link', url: 'https://t.me/premium' }] }).names, ['premium'])
assert.deepEqual(n('see @other', { forward_origin: { type: 'channel', chat: { username: 'telegram', title: 'x' } } }).names, ['telegram'])
assert.deepEqual(n('x', { forward_origin: { type: 'channel', chat: { title: 'Closed' } } }), { names: [], closed: ['Closed'] })
for (const [l, t] of Object.entries(T)) {
  assert(t.name.length <= 64 && t.about.length <= 120 && t.description.length <= 512)
  assert.deepEqual(Object.entries(t).map(([k, v]) => [k, typeof v]), Object.entries(T.en).map(([k, v]) => [k, typeof v]), l)
  assert.deepEqual(Object.keys(t.commands), Object.keys(T.en.commands))
}
assert.deepEqual(['uk', 'ru', 'en', 'en-US', 'uk-UA', 'de', undefined, 'constructor'].map(lang), ['uk', 'ru', 'en', 'en', 'uk', 'en', 'en', 'en'])
console.log('ok')
