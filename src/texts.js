// Every word the bot says. Address no one, explain nothing twice. The terms (Done, post, public) are those of Telegram's
// own apps in each language (translations.telegram.org). Numbers stand after a colon, so no plural forms are needed.
// No Latin @word in a text: Telegram turns it into a link to whoever holds that name.
const en = {
  name: 'Feed',
  about: 'Posts of chosen channels in one chat, by time: oldest at the top, newest at the bottom.',
  description: 'Posts of chosen channels in one chat, by time: oldest at the top, newest at the bottom.\n\nA channel is added by its link, username or a forwarded post. Several at once too.',
  commands: { channels: 'list of channels', stop: 'stop and delete the data' },
  start: 'A channel is added by its link, username or a forwarded post. Several at once too.\n\nList: /channels',
  count: n => `Channels: ${n}`, none: 'No channels yet.', checking: n => `Checking: ${n}`,
  missing: s => `Not found: ${s}`, notChannel: s => `Not a public channel: ${s}`, closed: s => `No longer public: ${s}`, full: n => `Channel limit: ${n}`,
  busy: 'The bot is full, new channels are not accepted yet.',
  stopAsk: 'Stop the feed and delete the list of channels?', stopped: 'The feed is stopped, the data is deleted.',
  done: 'Done', stop: 'Stop', cancel: 'Cancel', removed: s => `Removed: ${s}`,
}
const uk = {
  name: 'Стрічка',
  about: 'Дописи вибраних каналів в одному чаті за часом виходу: старі зверху, нові знизу.',
  description: 'Дописи вибраних каналів в одному чаті за часом виходу: старі зверху, нові знизу.\n\nКанал додається посиланням, @іменем або пересланим дописом. Можна кілька одразу.',
  commands: { channels: 'список каналів', stop: 'зупинити й видалити дані' },
  start: 'Канал додається посиланням, @іменем або пересланим дописом. Можна кілька одразу.\n\nСписок: /channels',
  count: n => `Каналів: ${n}`, none: 'Каналів поки немає.', checking: n => `Перевіряється: ${n}`,
  missing: s => `Не знайдено: ${s}`, notChannel: s => `Не публічний канал: ${s}`, closed: s => `Більше не публічні: ${s}`, full: n => `Ліміт каналів: ${n}`,
  busy: 'Бот заповнений, нові канали поки не приймаються.',
  stopAsk: 'Зупинити стрічку й видалити список каналів?', stopped: 'Стрічку зупинено, дані видалено.',
  done: 'Готово', stop: 'Зупинити', cancel: 'Скасувати', removed: s => `Видалено: ${s}`,
}
const ru = {
  name: 'Лента',
  about: 'Посты выбранных каналов в одном чате по времени выхода: старые сверху, новые снизу.',
  description: 'Посты выбранных каналов в одном чате по времени выхода: старые сверху, новые снизу.\n\nКанал добавляется ссылкой, @именем или пересланным постом. Можно несколько сразу.',
  commands: { channels: 'список каналов', stop: 'остановить и удалить данные' },
  start: 'Канал добавляется ссылкой, @именем или пересланным постом. Можно несколько сразу.\n\nСписок: /channels',
  count: n => `Каналов: ${n}`, none: 'Каналов пока нет.', checking: n => `Проверяется: ${n}`,
  missing: s => `Не найдено: ${s}`, notChannel: s => `Не публичный канал: ${s}`, closed: s => `Больше не публичные: ${s}`, full: n => `Лимит каналов: ${n}`,
  busy: 'Бот заполнен, новые каналы пока не принимаются.',
  stopAsk: 'Остановить ленту и удалить список каналов?', stopped: 'Лента остановлена, данные удалены.',
  done: 'Готово', stop: 'Остановить', cancel: 'Отмена', removed: s => `Удалено: ${s}`,
}
export const T = { en, uk, ru }

// The language of the person's Telegram («uk», «en-US», or nothing at all) to one of ours; English for the rest.
export const lang = code => { const l = String(code ?? '').toLowerCase().split(/[-_]/)[0]; return Object.hasOwn(T, l) ? l : 'en' }
