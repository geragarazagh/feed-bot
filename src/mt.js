// The bot's own connection to Telegram over MTProto. The Bot API refuses to read or forward posts of a channel the bot
// is not in; the same bot over MTProto may do both with any public channel.
import { TelegramClient, MemoryStorage, WebCryptoProvider, WebPlatform } from '@mtcute/web'
import Long from 'long'
import wasm from '../node_modules/@mtcute/wasm/mtcute-simd.wasm'

class Platform extends WebPlatform {
  getDeviceModel() { return 'Feed' }
  isOnline() { return true }              // navigator.onLine does not exist in Workers and would read as offline
  onNetworkChanged() { return () => {} }
  beforeExit() { return () => {} }
}
const long = s => Long.fromString(String(s))
const input = c => ({ _: 'inputChannel', channelId: c.id, accessHash: long(c.hash) })
export const errorText = e => e?.text ?? e?.message ?? String(e)

export class Mt {
  static async open(env, storage) {
    const tg = new TelegramClient({
      apiId: Number(env.API_ID), apiHash: env.API_HASH, storage: new MemoryStorage(), disableUpdates: true, logLevel: 1,
      crypto: new WebCryptoProvider({ wasmInput: wasm }), platform: new Platform(),
    })
    const session = await storage.get('session')
    if (session) await tg.importSession(session)
    await tg.start({ botToken: env.BOT_TOKEN })
    if (!session) await storage.put('session', await tg.exportSession())
    return new Mt(tg)
  }
  constructor(tg) { this.tg = tg }
  close() { return this.tg.destroy().catch(() => {}) }

  // null: no such name; { closed: true }: a person, a bot or a group.
  async resolve(name) {
    let r
    try { r = await this.tg.call({ _: 'contacts.resolveUsername', username: name }) }
    catch (e) { if (/USERNAME_(NOT_OCCUPIED|INVALID)/.test(errorText(e))) return null; throw e }
    const c = r.chats.find(x => x._ === 'channel' && x.id === r.peer.channelId)
    return c?.broadcast ? { id: c.id, hash: c.accessHash.toString(), username: name, title: c.title } : { closed: true }
  }

  // The id of the newest post. Asked as the difference from the very beginning: a long one is answered with the top
  // message alone, a short one is walked to its end.
  async top(c) {
    let pts = 1, top = 0
    for (let i = 0; i < 20; i++) {
      const r = await this.tg.call({ _: 'updates.getChannelDifference', force: true, channel: input(c), filter: { _: 'channelMessagesFilterEmpty' }, pts, limit: 100 })
      if (r._ === 'updates.channelDifferenceTooLong') return r.dialog.topMessage
      for (const m of r.newMessages ?? []) top = Math.max(top, m.id)
      if (r.final || r.pts <= pts) break
      pts = r.pts
    }
    return top
  }

  // Posts with ids from..to (at most 100), albums whole: [{ ids, date, last }].
  async posts(c, from, to) {
    const r = await this.tg.call({ _: 'channels.getMessages', channel: input(c), id: Array.from({ length: to - from + 1 }, (_, i) => ({ _: 'inputMessageID', id: from + i })) })
    const units = new Map()
    for (const m of r.messages) {
      if (m._ !== 'message') continue
      const u = units.get(m.groupedId?.toString() ?? m.id) ?? { ids: [], date: m.date, last: m.date }
      u.ids.push(m.id); u.date = Math.min(u.date, m.date); u.last = Math.max(u.last, m.date)
      units.set(m.groupedId?.toString() ?? m.id, u)
    }
    return [...units.values()]
  }

  // A random id made of the reader and the post: Telegram refuses a repeat, so a crash cannot double a post.
  forward(c, ids, user) {
    const rnd = id => long(BigInt.asIntN(64, (BigInt(user) * 0x9E3779B97F4A7C15n) ^ (BigInt(c.id) << 22n) ^ BigInt(id)))
    return this.tg.call({ _: 'messages.forwardMessages', silent: true, id: ids, randomId: ids.map(rnd),
      fromPeer: { _: 'inputPeerChannel', channelId: c.id, accessHash: long(c.hash) },
      toPeer: { _: 'inputPeerUser', userId: user, accessHash: Long.ZERO } })     // a bot may address its users without a hash
  }
}
