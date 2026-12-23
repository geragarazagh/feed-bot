import assert from 'node:assert'
import { names } from './src/names.js'
import { T } from './src/texts.js'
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
assert(T.about.length <= 120 && T.description.length <= 512)
console.log('ok')
