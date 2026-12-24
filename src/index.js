// Feed: a Telegram bot that forwards the new posts of chosen public channels into one chat, all channels in one order of
// time. A webhook brings what people write to it, a cron starts the rounds; both reach one Durable Object, which holds
// the data (SQLite) and the connection. The object and not the Worker does the work: 30 s of CPU against 10 ms.
import { DurableObject } from 'cloudflare:workers'
import { Mt, errorText, refusal } from './mt.js'
import { names } from './names.js'
import { T, lang } from './texts.js'

const PER_USER = 1000, CHANNELS = 3000, CHECKS_A_DAY = 1000
const SHARE = 50                  // with so many channels anybody may bring a new one; with more, only while they have fewer than half of the free places
const REFUSALS = 3                // refusals in a row before a channel is called closed; from then on it is asked once an hour
const SETTLE = 60                 // seconds a post must be old: the parts of an album arrive one by one
const DAY = 86400, KEEP = 3 * DAY // a first feed opens with the last day; posts nobody could be given are dropped after three
const PATIENCE = 600              // seconds a first feed waits for the rest of a long list
const PAGE = 40                   // rows of a list; Telegram takes 100 buttons under a message
const CHECKING = 60_000           // ms of looking names up before the posts get their turn; the rest goes on in the next round
const ROUND = 240_000             // ms of one round of deliveries; the rest waits for the next cron
const GONE = /USER_IS_BLOCKED|INPUT_USER_DEACTIVATED|USER_DEACTIVATED/
const NOW = 'now'
const now = () => Math.floor(Date.now() / 1000)
const has = (names, name) => names.some(n => n.toLowerCase() === name.toLowerCase())
const sleep = ms => new Promise(r => setTimeout(r, ms))

export class Feed extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, panel INTEGER, page INTEGER NOT NULL DEFAULT 0, fed INTEGER NOT NULL DEFAULT 0, day INTEGER NOT NULL DEFAULT 0, checks INTEGER NOT NULL DEFAULT 0, first INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS channels (id INTEGER PRIMARY KEY, hash TEXT NOT NULL, username TEXT NOT NULL COLLATE NOCASE, title TEXT NOT NULL, cursor INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS channels_name ON channels (username);
      CREATE TABLE IF NOT EXISTS subs (user INTEGER NOT NULL, channel INTEGER NOT NULL, since INTEGER NOT NULL, PRIMARY KEY (user, channel)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS posts (channel INTEGER NOT NULL, id INTEGER NOT NULL, ids TEXT NOT NULL, date INTEGER NOT NULL, PRIMARY KEY (channel, id)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS pending (user INTEGER NOT NULL, name TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY (user, name)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS names (username TEXT PRIMARY KEY COLLATE NOCASE, id INTEGER NOT NULL, hash TEXT NOT NULL, title TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS notes (user INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);`)
    // Kept, because the list is also redrawn by the rounds, where no message tells the language.
    if (!this.one("SELECT 1 x FROM pragma_table_info('users') WHERE name = 'lang'")) this.sql.exec("ALTER TABLE users ADD COLUMN lang TEXT NOT NULL DEFAULT 'en'")
    // How many times in a row Telegram refused to read a channel, and when it was last asked.
    if (!this.one("SELECT 1 x FROM pragma_table_info('channels') WHERE name = 'refused'")) for (const f of ['refused', 'asked']) this.sql.exec(`ALTER TABLE channels ADD COLUMN ${f} INTEGER NOT NULL DEFAULT 0`)
    // When a note was first sent in a list. A list sent a minute later or more no longer says it; two in a row both do,
    // since the second takes the first one's place at once.
    if (!this.one("SELECT 1 x FROM pragma_table_info('notes') WHERE name = 'seen'")) this.sql.exec('ALTER TABLE notes ADD COLUMN seen INTEGER')
    this.lines = new Map(); this.queued = new Set()
  }
  all(q, ...a) { return this.sql.exec(q, ...a).toArray() }
  one(q, ...a) { return this.all(q, ...a)[0] }

  // ---- what people write

  async api(method, body) {
    const r = await fetch(`https://api.telegram.org/bot${this.env.BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return r.json()
  }

  async update(u) {
    if (u.my_chat_member) {
      if (u.my_chat_member.chat.type === 'private' && u.my_chat_member.new_chat_member.status === 'kicked') this.forget(u.my_chat_member.chat.id)
      return
    }
    const m = u.message, q = u.callback_query, from = (m ?? q)?.from
    if (!from || (m && m.chat.type !== 'private')) return
    // Read anew each time: a language changed in Telegram changes here with the next message or button.
    const l = lang(from.language_code), t = T[l]
    this.sql.exec('UPDATE users SET lang = ? WHERE id = ? AND lang <> ?', l, from.id, l)
    if (q) return this.press(q, t)
    const text = m.text ?? ''
    if (/^\/stop\b/.test(text)) {
      await this.api('sendMessage', { chat_id: from.id, text: t.stopAsk, reply_markup: { inline_keyboard: [[{ text: t.stop, callback_data: 'stop', style: 'danger' }, { text: t.cancel, callback_data: 'done' }]] } })
      return this.wipe(from.id, m.message_id)
    }
    this.sql.exec('INSERT OR IGNORE INTO users (id, lang) VALUES (?, ?)', from.id, l)
    if (/^\/channels\b/.test(text)) {
      await this.panel(from.id, 0)
      return this.wipe(from.id, m.message_id)
    }
    const found = text.startsWith('/') ? { names: [], closed: [] } : names(m)
    if (!found.names.length && !found.closed.length) return this.api('sendMessage', { chat_id: from.id, text: t.start })
    this.order(from.id, found)
    await this.panel(from.id, 0)
    await this.wipe(from.id, m.message_id)
  }

  // Takes the names in; the checking itself is done by the alarm, since a long list outlives a webhook.
  order(user, { names, closed }) {
    const u = this.one('SELECT day, checks FROM users WHERE id = ?', user), day = Math.floor(now() / DAY)
    let checks = u.day === day ? u.checks : 0
    for (const s of closed.slice(0, 20)) this.note(user, 'notChannel', s)
    for (const name of names) {
      this.sql.exec("DELETE FROM notes WHERE user = ? AND kind IN ('missing', 'notChannel') AND text = ? COLLATE NOCASE", user, '@' + name)   // asked anew
      const known = this.known(name)
      if (known) { this.subscribe(user, known); this.behind = true; continue }
      if (this.count(user) + this.waiting(user) >= PER_USER || checks >= CHECKS_A_DAY) { this.note(user, 'full', ''); break }
      this.sql.exec('INSERT OR IGNORE INTO pending VALUES (?, ?)', user, name); checks++
    }
    this.sql.exec('UPDATE users SET day = ?, checks = ?, first = iif(first, first, ?) WHERE id = ?', day, checks, now(), user)
    this.ctx.storage.setAlarm(Date.now())
  }
  // A closed channel does not hold its name: somebody else may have it by now.
  known(name) { return this.one('SELECT id, cursor FROM channels WHERE username = ? AND refused < ?', name, REFUSALS) }
  note(user, kind, text) { this.sql.exec('INSERT INTO notes (user, kind, text) VALUES (?, ?, ?)', user, kind, text) }
  count(user) { return this.one('SELECT count(*) n FROM subs WHERE user = ?', user).n }
  waiting(user) { return this.one('SELECT count(*) n FROM pending WHERE user = ?', user).n }

  subscribe(user, c) {
    if (this.one('SELECT 1 x FROM subs WHERE user = ? AND channel = ?', user, c.id)) return
    if (this.count(user) >= PER_USER) return this.note(user, 'full', '')
    // A feed that has shown nothing yet opens with the last day; a running one takes a new channel from now on, or old
    // posts would land under newer ones.
    const fed = this.one('SELECT fed FROM users WHERE id = ?', user)?.fed
    const old = fed ? null : this.one('SELECT min(id) id FROM posts WHERE channel = ? AND date > ?', c.id, now() - DAY).id
    this.sql.exec('INSERT INTO subs VALUES (?, ?, ?)', user, c.id, old ? old - 1 : c.cursor)
  }

  async press(q, t) {
    const user = q.from.id, [what, arg] = q.data.split(':'), msg = q.message?.message_id
    if (what === 'stop') {
      await this.lines.get(user)?.catch(() => {})     // a list on its way would arrive after the data is gone
      const list = this.one('SELECT panel FROM users WHERE id = ?', user)?.panel
      this.forget(user)
      if (list) await this.wipe(user, list)
      await this.api('editMessageText', { chat_id: user, message_id: msg, text: t.stopped })
    } else if (what === 'done') {
      if (this.one('SELECT 1 x FROM users WHERE id = ? AND panel = ?', user, msg)) {
        this.sql.exec('UPDATE users SET panel = NULL WHERE id = ?', user); this.sql.exec('DELETE FROM notes WHERE user = ?', user)
      }
      await this.wipe(user, msg)
    } else if (what === 'page') await this.panel(user, Number(arg), msg)
    else if (what === 'x') {
      const c = this.one('SELECT title FROM channels WHERE id = ?', Number(arg))
      this.sql.exec('DELETE FROM subs WHERE user = ? AND channel = ?', user, Number(arg))
      this.sql.exec("DELETE FROM notes WHERE user = ? AND kind = 'full'", user)
      await this.panel(user, null, msg)
      return this.api('answerCallbackQuery', { callback_query_id: q.id, text: c && t.removed(c.title) })
    }
    await this.api('answerCallbackQuery', { callback_query_id: q.id })
  }

  // Telegram deletes nothing older than two days: such a message loses its buttons instead.
  async wipe(user, id) {
    const r = await this.api('deleteMessage', { chat_id: user, message_id: id })
    if (!r.ok) await this.api('editMessageReplyMarkup', { chat_id: user, message_id: id })
  }

  // One list at a time for each person: ten posts forwarded at once are ten calls side by side, and each would leave a
  // list of its own. A new list still waiting its turn will show what the later calls brought, so they add none.
  // EDIT: the id of the list to redraw; NOW: whichever is open when the turn comes.
  panel(user, page, edit) {
    if (!edit && this.queued.has(user)) return
    if (!edit) this.queued.add(user)
    const run = (this.lines.get(user) ?? Promise.resolve()).catch(() => {}).then(() => { if (!edit) this.queued.delete(user); return this.draw(user, page, edit) })
    this.lines.set(user, run)
    return run.finally(() => { if (this.lines.get(user) === run) this.lines.delete(user) })
  }

  // The one message that is not a post: the list, with what could not be added above it. A new one replaces the old.
  async draw(user, page, edit) {
    const u = this.one('SELECT * FROM users WHERE id = ?', user)
    if (!u) return
    if (edit === NOW) {
      edit = u.panel
      // A list the person has closed comes back only to say what could not be added. What an edit adds stands in a list
      // that may lie far up under the posts, so it counts as unsaid until a new list has been sent with it.
      if (!edit && !this.one('SELECT 1 x FROM notes WHERE user = ?', user)) return
    }
    const t = T[u.lang], rows = this.all('SELECT c.id, c.title, c.username, c.refused FROM subs s JOIN channels c ON c.id = s.channel WHERE s.user = ?', user)
    // SQLite knows the alphabet and the case of Latin letters only.
    const abc = new Intl.Collator(u.lang, { numeric: true }); rows.sort((a, b) => abc.compare(a.title, b.title) || a.id - b.id)
    const pages = Math.max(1, Math.ceil(rows.length / PAGE)), p = Math.min(Math.max(0, page ?? u.page), pages - 1)
    const lines = [rows.length ? t.count(rows.length) : t.none], wait = this.waiting(user)
    if (wait) lines.push(t.checking(wait))
    if (!edit) this.sql.exec('DELETE FROM notes WHERE user = ? AND seen < ?', user, now() - 60)
    const last = this.one('SELECT max(rowid) id FROM notes').id ?? 0
    const notes = this.all('SELECT kind, text FROM notes WHERE user = ?', user), of = k => [...new Set(notes.filter(n => n.kind === k).map(n => n.text))]
    // The short lines first: a long list of names may be cut at the end.
    if (of('full').length) lines.push(t.full(PER_USER))
    if (of('busy').length) lines.push(t.busy)
    for (const k of ['missing', 'notChannel']) if (of(k).length) lines.push(t[k](of(k).join(', ')))
    const closed = rows.filter(c => c.refused >= REFUSALS).map(c => c.title)
    if (closed.length) lines.push(t.closed(closed.join(', ')))
    const keyboard = rows.slice(p * PAGE, (p + 1) * PAGE).map(c => [{ text: c.title, url: `https://t.me/${c.username}` }, { text: '✕', callback_data: `x:${c.id}` }])
    if (pages > 1) keyboard.push([{ text: '‹', callback_data: `page:${p - 1}` }, { text: `${p + 1} / ${pages}`, callback_data: `page:${p}` }, { text: '›', callback_data: `page:${p + 1}` }])
    keyboard.push([{ text: t.done, callback_data: 'done', style: 'primary' }])
    const body = { chat_id: user, text: lines.join('\n\n').slice(0, 4000), link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: keyboard } }
    this.sql.exec('UPDATE users SET page = ? WHERE id = ?', p, user)
    if (edit) {
      const r = await this.api('editMessageText', { ...body, message_id: edit })
      // The person deleted the list by hand: what it was to say goes into a new one.
      if (r.ok || !/not found/.test(r.description) || this.one('SELECT panel FROM users WHERE id = ?', user)?.panel !== edit) return
      this.sql.exec('UPDATE users SET panel = NULL WHERE id = ?', user); u.panel = null
      if (!notes.length) return
    }
    if (u.panel) { this.sql.exec('UPDATE users SET panel = NULL WHERE id = ?', user); await this.wipe(user, u.panel) }
    const r = await this.api('sendMessage', { ...body, disable_notification: true })
    if (!r.ok) return
    this.sql.exec('UPDATE users SET panel = ? WHERE id = ?', r.result.message_id, user)
    this.sql.exec('UPDATE notes SET seen = ? WHERE user = ? AND rowid <= ? AND seen IS NULL', now(), user, last)
  }

  forget(user) { for (const t of ['subs', 'pending', 'notes']) this.sql.exec(`DELETE FROM ${t} WHERE user = ?`, user); this.sql.exec('DELETE FROM users WHERE id = ?', user) }

  // ---- the rounds

  async alarm() { await this.round() }

  // One at a time: whoever comes while a round runs asks for one more after it.
  async round() {
    if (this.running) { this.again = true; return }
    this.running = true
    try { do { this.again = false; await this.work() } while (this.again) } finally { this.running = false }
  }

  async work() {
    const t0 = Date.now(), rep = { at: new Date().toISOString(), posts: 0, delivered: 0, errors: [] }
    let mt
    try {
      if (!this.one('SELECT 1 x FROM subs LIMIT 1') && !this.one('SELECT 1 x FROM pending LIMIT 1')) return
      mt = await Mt.open(this.env, this.ctx.storage)
      await this.check(mt, rep)
      await this.read(mt, rep)
      // Rows read and written are counted by the free plan, so quiet rounds touch the big tables as little as they can.
      if (rep.posts || this.behind || this.behind === undefined) await this.deliver(mt, rep, t0 + ROUND)
      if (Date.now() - (this.tidied ?? 0) > 3600_000) { this.tidy(); this.tidied = Date.now() }
    } catch (e) { rep.errors.push(String(e?.stack ?? e).slice(0, 500)) }
    finally { await mt?.close() }
    rep.ms = Date.now() - t0
    await this.ctx.storage.put('report', rep)
    if (rep.errors.length) { await this.ctx.storage.put('lastError', rep); console.error(JSON.stringify(rep.errors)) }
  }

  // Telegram lets a rested bot look up about 35 names in a row, then some 8 a minute, asking to wait up to half a minute
  // (measured 2026-12-23). So a name once looked up is remembered for good.
  async check(mt, rep) {
    const users = new Set(), until = Date.now() + CHECKING
    let broken = 0, stopped = false, looking = false
    // One name of each person in turn: a list of a thousand must not keep the others waiting for hours. Which name and
    // who comes first is left to chance: a round may get through a few only, and a name that always fails must not
    // stand before the others for ever.
    const queue = this.all('SELECT user, name FROM (SELECT user, name, row_number() OVER (PARTITION BY user ORDER BY random()) n FROM pending) ORDER BY n, random() LIMIT 200')
    for (const p of queue) {
      if (Date.now() > until) { this.again = true; break }
      let c = this.known(p.name), kept = c ? undefined : this.one('SELECT * FROM names WHERE username = ?', p.name)
      // Telegram said how long new names must wait; names it need not be asked for go on meanwhile.
      if (!c && !kept && Date.now() < (this.lookFrom ?? 0)) { stopped = true; continue }
      users.add(p.user); looking = false
      try {
        if (!c) {
          let top
          if (kept) {
            // Known from before; the name may have gone to another channel since.
            top = await mt.top(kept).catch(e => { if (refusal(e)) return null; throw e })
            if (!top || (top.names && !has(top.names, p.name))) { this.sql.exec('DELETE FROM names WHERE username = ?', p.name); kept = top = undefined }
          }
          if (!kept && Date.now() < (this.lookFrom ?? 0)) { stopped = true; continue }
          looking = !kept
          const r = kept ?? await mt.resolve(p.name)
          looking = false
          if (r?.id && !kept) this.sql.exec('INSERT INTO names VALUES (?, ?, ?, ?)', r.username, r.id, r.hash, r.title)
          if (!r) this.note(p.user, 'missing', '@' + p.name)
          else if (r.closed) this.note(p.user, 'notChannel', '@' + p.name)
          else if (this.one('SELECT 1 x FROM channels WHERE id = ?', r.id)) {
            this.sql.exec('UPDATE channels SET username = ?, title = ? WHERE id = ?', r.username, top?.title ?? r.title, r.id)
            c = this.one('SELECT id, cursor, refused FROM channels WHERE id = ?', r.id)
            // It was closed and is open again: this person begins with today, not with what came out meanwhile.
            // -1: open, but its next reading still passes by what is too old (read).
            if (c.refused > 0) { c.cursor = (top ?? await mt.top(r)).id; this.sql.exec('UPDATE channels SET refused = -1 WHERE id = ?', r.id) }
          } else if (!this.room(p.user)) this.note(p.user, 'busy', '')
          else {
            const { id: last, title } = top ?? await mt.top(r), units = last ? await mt.posts(r, Math.max(1, last - 99), last) : []
            const fresh = units.filter(u => u.date > now() - DAY)
            // The last day is taken in at once; an album still arriving is left to the next reading.
            const ready = fresh.filter(u => u.last <= now() - SETTLE), late = fresh.filter(u => u.last > now() - SETTLE)
            c = { id: r.id, cursor: late.length ? Math.min(...late.flatMap(u => u.ids)) - 1 : last }
            this.sql.exec('INSERT INTO channels (id, hash, username, title, cursor) VALUES (?, ?, ?, ?, ?)', r.id, r.hash, r.username, title ?? r.title, c.cursor)
            for (const u of ready) this.keep(r.id, u)
          }
          if (!kept) await sleep(1000)
        }
      } catch (e) {
        rep.errors.push(`check ${p.name}: ${errorText(e)}`)
        // Asked to slow down: the names stay. A short wait is waited out here, a long one is left to the cron.
        if (/FLOOD/.test(errorText(e))) {
          stopped = true
          if (e.seconds <= 60) { await sleep(e.seconds * 1000 + 500); this.again = true; break }
          if (!looking) break
          this.lookFrom = Date.now() + (e.seconds || 300) * 1000; continue
        }
        // Only Telegram's own refusal says anything about the channel. A broken line or a fault of Telegram's keeps the
        // name for the next round; three in a row mean the line, not the names.
        if (!refusal(e)) { stopped = true; if (++broken >= 3) break; continue }
        this.note(p.user, 'missing', '@' + p.name)
      }
      broken = 0
      this.sql.exec('DELETE FROM pending WHERE user = ? AND name = ?', p.user, p.name)
      if (c && this.one('SELECT 1 x FROM users WHERE id = ?', p.user)) { this.subscribe(p.user, c); this.behind = true }
    }
    if (queue.length === 200 && !stopped) this.again = true
    for (const u of users) {
      try { await this.panel(u, null, NOW) } catch (e) { rep.errors.push(`list: ${errorText(e)}`) }
    }
  }
  // Whether a channel nobody has yet may be taken in for this person: three people could fill the bot otherwise.
  room(user) {
    const free = CHANNELS - this.one('SELECT count(*) n FROM channels').n
    return free > 0 && this.count(user) < Math.max(SHARE, free / 2)
  }

  keep(channel, u) { u.ids.sort((a, b) => a - b); this.sql.exec('INSERT OR IGNORE INTO posts VALUES (?, ?, ?, ?)', channel, u.ids[0], JSON.stringify(u.ids), u.date) }

  async read(mt, rep) {
    const list = this.all('SELECT * FROM channels WHERE refused < ? OR asked < ? ORDER BY random()', REFUSALS, now() - 3600)
    const next = async () => {
      for (let c; (c = list.pop());) {
        try {
          const { id: top, title, names } = await mt.top(c)
          // Title and names come with the newest post. A name given up may go to somebody else, so it is forgotten.
          const username = names?.length && !has(names, c.username) ? names[0] : c.username
          if ((title && title !== c.title) || username !== c.username) {
            if (username !== c.username) this.sql.exec('DELETE FROM names WHERE id = ?', c.id)
            this.sql.exec('UPDATE channels SET title = ?, username = ? WHERE id = ?', title || c.title, username, c.id)
          }
          while (c.cursor < top) {
            const to = Math.min(top, c.cursor + 100), units = await mt.posts(c, c.cursor + 1, to)
            const late = units.filter(u => u.last > now() - SETTLE || (to < top && u.ids.includes(to)))
            const stop = late.length ? Math.min(...late.flatMap(u => u.ids)) - 1 : to
            // A channel that was closed for a month and is open again brings the last three days, not the month.
            for (const u of units) if (!late.includes(u) && Math.max(...u.ids) <= stop && (!c.refused || u.date > now() - KEEP)) { this.keep(c.id, u); rep.posts++ }
            if (stop <= c.cursor) break
            c.cursor = stop
            this.sql.exec('UPDATE channels SET cursor = ? WHERE id = ?', stop, c.id)
            if (late.length) break
          }
          if (c.refused) this.sql.exec('UPDATE channels SET refused = 0 WHERE id = ?', c.id)
        } catch (e) {
          // A channel closed for good is named in the list, not reported every round: it would hide the other errors.
          if (refusal(e)) this.sql.exec('UPDATE channels SET refused = refused + 1, asked = ? WHERE id = ?', now(), c.id)
          if (!refusal(e) || c.refused < REFUSALS) rep.errors.push(`read ${c.username}: ${errorText(e)}`)
          if (/FLOOD/.test(errorText(e))) list.length = 0     // asked to slow down: the rest waits for the next round
        }
      }
    }
    await Promise.all(Array.from({ length: 6 }, next))
  }

  async deliver(mt, rep, until) {
    // A first feed waits until its whole list is looked up: what is found later would land under what has been shown.
    this.behind = false
    const users = this.all('SELECT DISTINCT s.user, u.first FROM subs s JOIN posts p ON p.channel = s.channel AND p.id > s.since JOIN users u ON u.id = s.user WHERE u.fed = 1 OR u.first < ? OR NOT EXISTS (SELECT 1 FROM pending w WHERE w.user = s.user)', now() - PATIENCE)
    // Who waits when a round is too short is left to chance, or it would always be the same people.
    for (let i = users.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [users[i], users[j]] = [users[j], users[i]] }
    let floods = 0
    const next = async () => {
      while (users.length && Date.now() < until) {
        const { user, first } = users.pop()
        const queue = this.all('SELECT p.channel, p.id, p.ids, c.hash, c.username, c.title FROM subs s JOIN posts p ON p.channel = s.channel AND p.id > s.since JOIN channels c ON c.id = p.channel WHERE s.user = ? ORDER BY p.date, p.channel, p.id', user)
        const refused = new Set(); let held = []       // refused since the last post given: their channels, and the posts
        // The channel's name as a link to the post; '' when it has gone out, else what Telegram answered.
        const link = async p => {
          try {
            const r = await this.api('sendMessage', { chat_id: user, text: p.title, entities: [{ type: 'text_link', offset: 0, length: p.title.length, url: `https://t.me/${p.username}/${JSON.parse(p.ids)[0]}` }], disable_notification: true, link_preview_options: { is_disabled: true } })
            return r.ok ? '' : r.error_code === 403 ? 'USER_IS_BLOCKED' : r.error_code === 400 && !/chat not found/.test(r.description) ? r.description : `! ${r.description}`
          } catch (e) { return `! ${errorText(e)}` }
        }
        const past = p => this.sql.exec('UPDATE subs SET since = ? WHERE user = ? AND channel = ? AND since < ?', p.id, user, p.channel, p.id)
        for (const p of queue) {
          if (Date.now() > until) { this.behind = true; break }
          if (!this.one('SELECT 1 x FROM subs WHERE user = ? AND channel = ?', user, p.channel)) continue
          const ids = JSON.parse(p.ids)
          let t = ''
          try { await mt.forward({ id: p.channel, hash: p.hash }, ids, user, first) } catch (e) { t = errorText(e); if (!refusal(e) && t !== 'RANDOM_ID_DUPLICATE') t = `! ${t}` }     // the repeat comes as a 500
          // Telegram makes no preview for a post of a protected channel, so the channel's name is the link: a bare address
          // says nothing. The same for a voice message to a person who takes none.
          const linked = /^CHAT_FORWARDS_RESTRICTED$|_FORBIDDEN$/.test(t)
          if (linked) t = await link(p)
          if (GONE.test(t)) { this.forget(user); break }
          // Already given before a crash or a cut round: given all the same, so the refused ones before it get their links now.
          // Deleted meanwhile: past it without a word.
          const given = !t || t === 'RANDOM_ID_DUPLICATE', silent = t === 'MESSAGE_ID_INVALID'
          if (!given && !silent) rep.errors.push(`forward ${p.username}/${ids[0]}: ${t}`)
          // A flood, a broken line or a person who cannot be reached would refuse the next post too: the queue waits.
          // Any other refusal must not hold the feed, and may be the post's or the person's: the next ones are tried, and
          // the refused go out as links only once one of them is given. A post of a closed channel (CHANNEL_…) is gone.
          const gone = given || silent || t.startsWith('CHANNEL_')
          if (!gone) { refused.add(p.channel); held.push(p) }
          if (t.startsWith('!') || /^(PEER_ID|USER_ID|INPUT_USER)/.test(t) || (refused.size >= 3 && held.length >= 10)) {
            this.behind = true
            if (/FLOOD|Too Many/.test(t) && ++floods >= 3) users.length = 0     // three people: the bot itself is slowed down
            break
          }
          let stop = false
          if (given) {
            for (const h of [...held]) {
              if (Date.now() > until) { stop = true; break }
              if (this.one('SELECT 1 x FROM subs WHERE user = ? AND channel = ?', user, h.channel)) {
                await sleep(1050)
                const e = await link(h)
                if (e.startsWith('!') || GONE.test(e)) { stop = true; if (/FLOOD|Too Many/.test(e) && ++floods >= 3) users.length = 0; break }
                if (e) rep.errors.push(`link ${h.username}/${h.id}: ${e}`)
                past(h)
              }
              held = held.filter(x => x !== h)
            }
            if (!stop) refused.clear()
          }
          // A place is one number a channel: past a later post is past a refused one that still waits. Links cut off (stop)
          // go on with this very post, which Telegram then calls a repeat; a link has no such id and would come twice.
          if (gone && (!stop || linked) && !held.some(h => h.channel === p.channel)) past(p)
          if (stop) { this.behind = true; this.sql.exec('UPDATE users SET fed = 1 WHERE id = ? AND fed = 0', user); rep.delivered++; break }
          if (given) { this.sql.exec('UPDATE users SET fed = 1 WHERE id = ? AND fed = 0', user); rep.delivered++ }
          await sleep(1050)                 // one chat takes about a message a second
        }
        if (held.length) this.behind = true  // tried again next round, for three days at most (KEEP)
      }
    }
    await Promise.all(Array.from({ length: 20 }, next))   // with the pause: at most 20 a second of the 30 a bot may send
    if (users.length) this.behind = true
  }

  tidy() {
    this.sql.exec('DELETE FROM notes WHERE user NOT IN (SELECT id FROM users)')
    this.sql.exec('DELETE FROM posts WHERE date < ?', now() - KEEP)
    this.sql.exec('DELETE FROM channels WHERE id NOT IN (SELECT channel FROM subs)')
    this.sql.exec('DELETE FROM posts WHERE channel NOT IN (SELECT id FROM channels)')
  }

  async status() {
    const n = t => this.one(`SELECT count(*) n FROM ${t}`).n
    return { users: n('users'), channels: n('channels'), subs: n('subs'), pending: n('pending'), posts: n('posts'), report: await this.ctx.storage.get('report'), lastError: await this.ctx.storage.get('lastError') }
  }
}

const feed = env => env.FEED.get(env.FEED.idFromName('main'))

export default {
  async fetch(req, env) {
    // Telegram signs each call with the secret given to setWebhook; to everyone else there is nothing here.
    if (req.headers.get('x-telegram-bot-api-secret-token') !== env.HOOK) return new Response(null, { status: 404 })
    if (req.method !== 'POST') return Response.json(await feed(env).status())
    // Always 200: an update that broke something would otherwise come back for a day.
    try { await feed(env).update(await req.json()) } catch (e) { console.error(e?.stack ?? e) }
    return new Response(null)
  },
  async scheduled(_, env) { await feed(env).round() },
}
