# Sarf Now + Sarf Reply • Time 2 prototype

Time 2 (emery), SDK 4.44. Run bash build.sh with pebble and Node on PATH.
The default dist/sarf-face.pbw and dist/sarf-reply.pbw are offline demos. Install both, set Sarf Reply as a Quick Launch shortcut. The face rotates examples every ten seconds; Reply snapshots the current example at launch. Select submits a highlighted option (local feedback only in demo); hold Select or choose Voice reply to dictate. Dictation uses Pebble's service, not raw audio through this relay. No microphone until invoked. Test voice on hardware.

## A private pilot, not a production deployment

Use a single isolated gateway process from this branch. The public relay has not been updated. Set WATCH_URL to the HTTPS origin without trailing slash when running bash build.sh. In each package's phone settings enter a dedicated device ingest token from that gateway, never an agent token. These settings use an inline webview; validate on iOS before relying on it. Pair only with a trusted phone; the device token in localStorage can also ingest ordinary messages. Do not reuse a ring token. Restrict the pilot to synthetic data and a test connector without execution privileges. Normal connector policies remain essential; a watch reply is input, not verified consent.

From the publisher machine only, supply WATCH_URL, WATCH_RING (device ID), WATCH_AGENT_TOKEN (publisher connector bearer) through environment; run node publish.mjs departure, wind, decision, showers or a path to JSON. See src/pkjs/examples.js. Publishing is explicit, not a running calendar/weather agent. No live location or calendar data in demo. The face polls every two minutes when active; Reply fetches the newest card at launch. Local clock/countdown tick by minute. Not for time-critical alerts. Queueing a reply consumes the card, not a confirmation of execution. Reopen to refetch. Gateway restarts clear cards.

## Scene contract

POST /api/watch/publish with connector auth: ring, title (38), choices (1–3 short labels), ttl (60–7200 seconds), scene (up to 18 layers). Each layer is [kind,x,y,width,height,hexRGB,fontOrRadius,text] on a 200x228 canvas. Kinds: box, text, clock, minutes remaining until expiry. Fonts 0–3 Gothic bold 14/18/24/28, 4 Bitham 42, 5/6 numeric LECO 60/36. Center aligned ASCII labels; choose sizes that fit. Use one legible clock and non-color cues. Never render a sensitive preview. GET /api/watch/now and POST /api/watch/reply require device bearer. One in-memory card per device; no persistent content. Latest publish replaces, not a priority engine. Before shared deployment: scoped device pairing, bounded retention sweep and request rates, hardware power/voice checks, offline status and transport retry QA.

### Native layouts (0.2)

Add an optional top-level `face` alongside `scene`. The layout uses the card title, watch clock and a short ASCII context (1–22 characters). Labels shrink and then truncate, so front-load important words. Keep the clock layer and full scene as a fallback for older builds. Omit `face` to use the original layer renderer.

- **Ink Rush** — `"face":{"style":"comic","context":"Gare de Lyon","countdown":true}`. Hand-built slanted digits with three print plates and a speech balloon.
- **Headlands** — `"face":{"style":"coast","context":"NW 16 kt / G22","weather":"clear"}`. The watch picks day (08–17), low sun (06–08 and 17–20), or night (20–06) by local hour, not astronomical sunrise. Weather is supplied by the publisher: clear (default), cloudy or rain. No forecast service or location access.

Both layouts show the date by default. Set `countdown:true` only when expiry is the event time; the footer counts down whole minutes rounded up. On expiry the regular idle screen takes over. The demo rotates four synthetic examples.

## Checks and inspiration

Run gateway vitest from apps/gateway. sim.py wraps Pebble CLI using disposable project-local emulator state; install Reply then run controls.py with SDK Python + pillow/pypng. Verify dictation separately on hardware.
- https://github.com/huntboom/clawdpebble : long Select for speech.
- https://github.com/kjullu/AI-Assistant : Quick Launch to shorten voice interaction; here we require explicit microphone activation.
- https://github.com/xefensor/pebble-watchface-dynamic : reduce density to make room for what's happening.
- https://github.com/Wowfunhappy/Pebble-Assistant : list navigation alongside dictation.
