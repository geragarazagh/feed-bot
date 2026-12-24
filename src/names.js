// The channels named in a message: @names, t.me links (also hidden under words), a forwarded post, or one bare name.
const NAME = /(?:^|[^\w@/.])@([a-z]\w{3,31})\b|(?:https?:\/\/)?(?:www\.)?(?:t|telegram)\.me\/(?:s\/)?([a-z]\w{3,31})(?![\w+])|tg:\/\/resolve\?(?:[^\s#]*&)?domain=([a-z]\w{3,31})\b|(?:^|[\s/(])([a-z]\w{3,31})\.t\.me\b/gi
const NOT = new Set(['joinchat', 'addlist', 'share', 'proxy', 'socks', 'addstickers', 'addemoji', 'boost', 'login', 'invoice'])
// Said to a bot, not the name of a channel; with @ or as a link such a name is taken.
const WORDS = /^(hello|help|start|stop|menu|list|channels?|done|cancel|thanks?|test|feed|delete|remove|settings)$/i

export function names(m) {
  const out = new Map()
  const add = n => { if (!NOT.has(n.toLowerCase())) out.set(n.toLowerCase(), n) }
  const origin = m.forward_origin
  if (origin?.type === 'channel') {
    // Links inside somebody's post are the post's own, not a request.
    return origin.chat.username ? { names: [origin.chat.username], closed: [] } : { names: [], closed: [origin.chat.title] }
  }
  const text = m.text ?? m.caption ?? ''
  const hidden = (m.entities ?? m.caption_entities ?? []).filter(e => e.type === 'text_link').map(e => e.url)
  for (const s of [text, ...hidden]) for (const x of s.matchAll(NAME)) add(x[1] ?? x[2] ?? x[3] ?? x[4])
  if (!out.size && /^[a-z]\w{3,31}$/i.test(text.trim()) && !WORDS.test(text.trim())) add(text.trim())
  const closed = [text, ...hidden].flatMap(s => [...s.matchAll(/(?:t|telegram)\.me\/(?:\+|joinchat\/|addlist\/|c\/)[\w-]+/gi)].map(x => x[0]))
  return { names: [...out.values()], closed }
}
