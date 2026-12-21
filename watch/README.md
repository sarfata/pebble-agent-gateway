# Sarf Now + Sarf Reply • Time 2 (emery), v0.6

Install /watch/sarf-now.pbw and /watch/sarf-reply.pbw from https://pebble-agent-gateway.fly.dev. Set Reply as a Quick Launch shortcut. On the private Mac run `node watch/publish.mjs invite` from the repo root. Paste the same 24-hour code once per app into each Pebble Settings → Pair page; reopen the apps. A new invite, revocation or gateway restart invalidates the pending code. Issuing an invite does not change existing pairings. The Now credential can only read. Reply reads and submits a choice or dictated text (hold Select; dictation uses Pebble). Pairing again replaces that scope. Credentials last 90 days in phone localStorage; use a trusted phone. Run `node watch/publish.mjs revoke` to invalidate both and clear the card.

## Message Sarf

Already paired? Update both apps in place; same UUIDs, storage keys and scopes. Open Reply without a question and press Select to dictate. With a question, hold Up to start an independent message instead. Short Up/Down and Select still choose an answer; hold Select for a voice answer. In review, Up/Down page, Select advances to the next page or sends on the last page. Back discards the draft before submission. The system microphone requires a working Pebble phone connection and dictation service. Drafts are RAM-only: a failure leaves the text for retry, but closing loses it. An unconfirmed response may have reached the relay; retry the same draft rather than starting over. Queued does not mean read or acted upon.

POST /api/watch/message accepts only the Reply bearer, a 16–32 character URL-safe nonce and one line of voice text (relay: 240 UTF-16 units, no controls or formatting; watch: 240 UTF-8 bytes). No card ID, choice or action. Up to five new messages per rolling minute; 40 pending inbox entries stop new standalone submissions. A 24-hour keyed receipt permits safe resubmission after lost confirmation, even after publisher acknowledgement. A new dictation is a new message. Payloads are untrusted voice in the same encrypted inbox as replies, never authorization. Sending does not answer, dismiss or replace any card.

## Single-owner Fly pilot

No account or ring integration. The publisher is a dedicated random 256-bit bearer stored in ~/.config/pebble-agent-gateway/sarf-publisher (0600), verified against WATCH_PUBLISHER_SHA256 in Fly config. No credential in the bundles. Use only non-sensitive previews. Cards are held in memory for one machine, cleared by restart; Now fetches on launch, after six seconds and every two minutes thereafter. Now stores only a style bit on the watch, never prompt text, choices, context or scene. A live illustrated card selects the style. Without a verified live card it shows the last illustration (Headlands by default), date, time and watch battery; the footer reports pairing and connection problems. Reply fetches on launch and closes 1.3 seconds after confirmed queueing only. Queued means accepted by the relay, not read. Not a time-critical alert system. No background calendar or weather collection.

From the repo root run `node watch/publish.mjs publish card.json`, then `node watch/publish.mjs inbox` for **untrusted input only**. Replies are encrypted at rest with the gateway app key for one hour, independent of the agent execution queue. No command execution or automatic permissions. Acknowledge after reading with `node watch/publish.mjs ack ID`. The existing ring listener does not read this inbox.

Build: SDK 4.44 and Node on PATH, `bash watch/build.sh`, copy dist/sarf-face.pbw to apps/gateway/watch/sarf-now.pbw and dist/sarf-reply.pbw to apps/gateway/watch/sarf-reply.pbw (dist relative to watch). Examples are test fixtures only. Deploy through Test and deploy; rollback by running the previous known-good ref (additive watch tables are unused there).

## Scene contract

POST /api/watch/publish with publisher auth: title (38), choices (1–3 short labels), ttl (60–7200 seconds), scene (up to 18 layers). Each layer is [kind,x,y,width,height,hexRGB,fontOrRadius,text] on a 200x228 canvas. Kinds: box, text, clock, minutes remaining until expiry. Fonts 0–3 Gothic bold 14/18/24/28, 4 Bitham 42, 5/6 numeric LECO 60/36. Center aligned ASCII labels; choose sizes that fit. Use one legible clock and non-color cues. Never render a sensitive preview. GET /api/watch/now and POST /api/watch/reply require device bearer. One in-memory card per device; no persistent content. Latest publish replaces, not a priority engine.

### Native layouts (0.2)

Add an optional top-level `face` alongside `scene`. The layout uses the card title, watch clock and a short ASCII context (1–22 characters). Labels shrink and then truncate, so front-load important words. Keep the clock layer and full scene as a fallback for older builds. Omit `face` to use the original layer renderer.

- **Ink Rush** — `"face":{"style":"comic","context":"Gare de Lyon","countdown":true}`. Hand-built slanted digits with three print plates and a speech balloon.
- **Headlands** — `"face":{"style":"coast","context":"NW 16 kt / G22","weather":"clear"}`. The watch picks day (08–17), low sun (06–08 and 17–20), or night (20–06) by local hour, not astronomical sunrise. Weather is supplied by the publisher: clear (default), cloudy or rain. No forecast service or location access.

Both layouts show the date by default. Set `countdown:true` only when expiry is the event time; the footer counts down whole minutes rounded up. On expiry, disconnect, failed authorization or an empty response, the same illustration shows local information instead. A launch or reconnect asks the phone for fresh state; no offline prompt replay. Changes while continuously connected are visible at the next poll.

## Checks and inspiration

Run gateway vitest from apps/gateway. sim.py wraps Pebble CLI using disposable project-local emulator state; install Reply then run controls.py with SDK Python + pillow/pypng. Verify dictation separately on hardware.
- https://github.com/huntboom/clawdpebble : long Select for speech.
- https://github.com/kjullu/AI-Assistant : Quick Launch to shorten voice interaction; here we require explicit microphone activation.
- https://github.com/xefensor/pebble-watchface-dynamic : reduce density to make room for what's happening.
- https://github.com/Wowfunhappy/Pebble-Assistant : list navigation alongside dictation.
