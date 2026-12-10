<div align="center">

<img src="public/icon.svg" width="88" alt="Lichtwerk icon" />

# Lichtwerk

**Projection mapping for kids.** Trace real things on the wall, make them glow, and let sensor data change the light.

Next.js · TypeScript · Blockly · runs in the browser · German & English

[Modes](#four-modes) · [Workshop](#a-workshop-in-four-steps) · [Getting started](#getting-started) · [Setups](#setups) · [senseBox](#sensors-sensebox) · [Status](#status)

<br />

<img src="docs/screenshots/show.png" alt="Show mode: a traced house, a face and a pumpkin glowing on a black wall" width="100%" />

<sub><i>Show mode, projected on a wall: house, face and pumpkin traced by hand, each with its own light effect.</i></sub>

</div>

<br />

| ✏️ Trace | ✨ Light | 🧩 Program | 📡 Sense |
| :-- | :-- | :-- | :-- |
| Kids trace edges they see on the wall with a finger. Each pen colour is a group they name themselves. | More than 30 light effects, from neon and confetti to scrolling text and glitch, with speed, size, colour and direction. | Blockly blocks decide what happens and when: conditions, loops, variables, buttons. | A senseBox sends temperature, distance and more over Bluetooth. Closer = faster, warmer = redder. |

## Four modes

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/draw.png" alt="Draw mode with traced shapes and numbered strokes" />
      <h3>✏️ Zeichnen · Draw</h3>
      Pick a pen colour and trace what you see on the wall. Strokes are smoothed and close automatically. Every stroke gets a number, so a single window can be addressed later.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/effects.png" alt="Effects mode with timeline and clip inspector" />
      <h3>✨ Effekte · Effects</h3>
      The no-code path: one looping show on a timeline. Tap a row to add an effect, drag to move it, and set colour, speed, size and direction in the inspector.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/code.png" alt="Code mode with Blockly blocks" />
      <h3>🧩 Code</h3>
      The show is the baseline; code adds what the data does to it. <code>Verbinde ⟨Abstand⟩ → Füllstand</code> lets a sensor steer a setting, <code>Solange ⟨Temperatur &gt; 20⟩</code> switches an effect on while it's warm.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/picker.png" alt="Visual effect picker on a block" />
      <h3>🎨 Visual pickers</h3>
      Effects, colours and settings are picked from animated grids instead of long text lists, so kids who can't read every word still find their way.
    </td>
  </tr>
</table>

**Show** turns the whole screen into light: no interface, only the projection (and the on-screen buttons a program uses).

**🎮 Spiel · Game** turns the traced lines into a jump-and-run arena. Every line is solid: flat lines are floors, steep lines are walls, nobody passes through. Each pen colour gets a role in the lobby: solid, dangerous (red spikes: touching it hurts and throws you away) or breakable (three hits or five jumps onto it and it's gone from the wall until the next round). Up to eight players fight on the real objects: knock the others off the stage, the more damage (%) they have the further they fly. Phones on the same Wi-Fi are the controllers (scan the QR code on the wall), and kids pick one of eight pixel figures, each with its own special move (lightning, sprint, spook wave, sword whirl, tongue, seeker, fireball, stomp), or draw their own on a 12 × 12 grid and choose its special. The left and right edge of the picture can be closed in the lobby, so nobody flies out sideways. Item boxes fall from the top (off / normal / lots): touch one and ✦ becomes a rocket, ice beam, hammer, bomb or star rain for 12 seconds. Keyboard (two players) and gamepads work too.

## A workshop in four steps

Designed for 2–4 hours with grades 5–7. Younger kids can stay in the Effects mode.

1. **Program the senseBox** so it sends its readings (temperature, distance, humidity …).
2. **Trace the scene** on the wall: a house, a face, a shelf, whatever is there.
3. **Design a show** in Effects: what should it look like without any data?
4. **Connect the data** in Code: what changes when it gets warmer, more humid or someone comes closer?

No senseBox at hand? The sensor dialog has sliders to try everything out.

## Getting started

```bash
npm install
npm run dev                      # http://localhost:3000
```

For a workshop, build once and serve it on the local network:

```bash
npm run build
npm run start -- -H 0.0.0.0      # open http://<laptop-ip>:3000 on the iPads
```

> [!NOTE]
> Web Bluetooth and "Add to Home Screen" need HTTPS or `localhost`. On the local network, put the app behind HTTPS (e.g. `caddy`, `mkcert` or a deployed URL).

The game's phone controllers need this server too: they connect through a small relay in the Next server (`/api/game/*`), so it works with `npm run dev` and `npm run start`, but not on the static GitHub Pages build (there, only keyboard and gamepads work, or enter a server's address in the game menu).

**Game server on the internet, controllers in the room.** The server build can also run on a hosted server (one long-running Node instance, HTTPS, no serverless platform; behind nginx turn off `proxy_buffering` and raise `proxy_read_timeout` for `/api/game/`). Phones then only use the server to find the editor: right after joining they open a direct WebRTC link to it inside the local Wi-Fi, and their input goes over that link. The lobby and the phone show "direkt" or "über Server". If the network blocks devices from talking to each other (client isolation), the phones keep playing through the server with some more delay. Networks that need it can get STUN servers at build time: `NEXT_PUBLIC_GAME_STUN=stun:stun.example.org:3478`.

### Docker

Every push to `main` builds a server image (web app + game relay, `linux/amd64` and `linux/arm64`) and publishes it to the GitHub Container Registry (`.github/workflows/docker.yml`). Tags `v1.2.3` also get version tags.

```bash
docker run -d --restart unless-stopped -p 3000:3000 \
  -e LICHTWERK_PUBLIC_URL=https://lichtwerk.example.org \
  ghcr.io/<owner>/creative-visuals:latest
```

`LICHTWERK_PUBLIC_URL` is the address phones use to reach the server (it goes into the QR code). Inside a container the server only knows its internal address, so set it whenever the editor is opened via `localhost` (on a workshop laptop e.g. `http://192.168.1.20:3000`). Opened via a domain, the editor's own address is used anyway. Run one container only: game rooms live in its memory. Build it yourself with `docker build -t lichtwerk .`. The first published image is private on GitHub; make the package public under the repository's *Packages* if others should pull it without logging in.

Projects are saved in the browser automatically and can be exported or imported as JSON from the menu.

### iPad app

The same web app also ships as an iOS app (Capacitor), so the senseBox works over Bluetooth on the iPad and a projector can show the output on its own. Building it needs a Mac with Xcode.

```bash
npm run build:ios                # static export into out/ + cap sync ios
npm run ios                      # open the Xcode project, then run it on an iPad
CAP_SERVER_URL=http://<laptop-ip>:3000 npx cap run ios   # live reload from npm run dev
```

## Setups

| Setup | How |
| :-- | :-- |
| **iPad + projector** | Mirror the iPad. Works on every iPad; the dark interface keeps the wall dark, and Show mode gives the clean result. |
| **iPad app + projector** | Connect the projector by cable or AirPlay. The output appears there on its own while the iPad keeps the editor. |
| **Laptop + projector** | Menu → *Open output window*. Chrome and Edge place it on the second screen; editor and output stay in sync. |
| **iPad + laptop output** | Planned. Needs a small network relay. |
| **Game with phones** | Laptop runs `npm run start -- -H 0.0.0.0` and the projector output; players scan the QR code with phones on the same Wi-Fi. |
| **Game with a hosted server** | The app runs on a server on the internet; editor and phones are in the same Wi-Fi, so the controllers connect directly to the editor (WebRTC) and fall back to the server where the network doesn't allow that. |

## Sensors (senseBox)

The Bluetooth profile follows **senseBox:bike**: one characteristic per phenomenon, float32 values. Temperature, humidity, fine dust, distance and acceleration are mapped in [`src/lib/sensors.ts`](src/lib/sensors.ts); unknown characteristics still show up as "Sensor XXXX".

> [!IMPORTANT]
> Safari on iPadOS has no Web Bluetooth. On the iPad use the app; in the browser connect the senseBox from Chrome or Edge on a laptop (or Android/ChromeOS).

## Status

Lichtwerk is an early prototype. It has been tested in desktop browsers at iPad size, **not yet on a real iPad, projector or senseBox**. The senseBox profile is the one from senseBox:bike, and there is no sync between devices.

Ideas for later: sync from an iPad to a laptop output, corner-pin warping when the projector moves, state blocks (traffic light), a step mode for debugging, sharing projects.

Architecture notes for contributors are in [`CLAUDE.md`](CLAUDE.md).
