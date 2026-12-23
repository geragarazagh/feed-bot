// Every word the bot says, in English for everyone. Address no one, explain nothing twice.
export const T = {
  name: 'Feed',
  about: 'New posts of chosen channels in one chat, in order.',
  description: 'New posts of chosen channels in one chat, in order.\n\nA channel is added by its link, @name or a forwarded post. Several at once too.',
  commands: { channels: 'list of channels', stop: 'stop and delete the data' },
  start: 'A channel is added by its link, @name or a forwarded post. Several at once too.\n\nList: /channels',
  count: n => `Channels: ${n}`, none: 'No channels yet.', checking: n => `Checking: ${n}`,
  missing: s => `Not found: ${s}`, notChannel: s => `Not a public channel: ${s}`, full: n => `The limit is ${n} channels.`,
  busy: 'The bot is full, new channels are not accepted yet.',
  stopAsk: 'Stop the feed and delete the list of channels?', stopped: 'The feed is stopped, the data is deleted.',
  done: 'Done', stop: 'Stop', cancel: 'Cancel', removed: s => `Removed: ${s}`,
}
