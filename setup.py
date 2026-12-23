#!/usr/bin/env python3
"""Tells Telegram where the bot lives and what it is called. Run after a change of texts.js or of the address."""
import json, os, subprocess, urllib.error, urllib.request
D = os.path.dirname(os.path.abspath(__file__)); s = json.load(open(D + '/secrets.json'))
T = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', f"import {{T}} from '{D}/src/texts.js'; console.log(JSON.stringify(T))"]))
def api(m, **k):
    # nosemgrep: dynamic-urllib-use-detected (the address is always https://api.telegram.org)
    r = urllib.request.Request(f"https://api.telegram.org/bot{s['BOT_TOKEN']}/{m}", json.dumps(k).encode(), {'content-type': 'application/json'})
    try: r = json.load(urllib.request.urlopen(r, timeout=30))
    except urllib.error.HTTPError as e: r = json.load(e)
    if not r['ok']: print(m, r['description'])
    return r.get('result')
# English is also given without a language: Telegram shows it to everyone whose language has no text of its own. Only
# what differs is sent: Telegram limits how often these are set, the name most of all.
def put(what, code, **new):
    k = {'language_code': code} if code else {}
    if any((api('getMy' + what, **k) or {}).get(f) != v for f, v in new.items()): api('setMy' + what, **k, **new)
for code, t in [('', T['en']), ('uk', T['uk']), ('ru', T['ru'])]:
    put('Name', code, name=t['name'])
    put('ShortDescription', code, short_description=t['about']); put('Description', code, description=t['description'])
    api('setMyCommands', commands=[{'command': k, 'description': v} for k, v in t['commands'].items()], **({'language_code': code} if code else {}))
api('setWebhook', url=open(D + '/.url').read().strip() + '/', secret_token=s['HOOK'], allowed_updates=['message', 'callback_query', 'my_chat_member'], max_connections=20)
print(api('getWebhookInfo'))
