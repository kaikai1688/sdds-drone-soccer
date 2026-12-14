# SDDS Drone Soccer 5v5

A party game for one station. Players scan a QR code, type their name and get a joystick and a BOOST button on their phone. The match shows on a big screen (laptop + projector or TV) and on every phone. Two groups of 5 play a 3-minute match. If a group is short, bots fill the empty spots.

- Left thumb: drag to fly. Right thumb: BOOST to dash.
- BOOST into the ball to shoot. BOOST into a rival drone to spin it out for a moment.
- If it's a draw when time runs out, there's a golden goal (up to 1 minute). If nobody scores, it stays a draw.
- Nothing to install for players. Any phone browser works (iPhone or Android).

## Does it cost anything?

No. The code is yours. Hosting is free on Render's free plan, or free from your own laptop (Option B). Players only use a few MB of mobile data.

## Option A: put it online for free (fixed link, recommended)

1. **GitHub.** Sign in at github.com. Click **New repository** and name it `sdds-drone-soccer` (Private is fine). Click **uploading an existing file**, drag in everything from this folder except `node_modules`, then click **Commit changes**.
2. **Render.** Go to render.com and sign up with your GitHub account (free plan). Click **New +**, then **Blueprint**, pick the `sdds-drone-soccer` repo and click **Apply**. The `render.yaml` file already sets up the free plan in the Singapore region.
3. **Wait until it says Live** (about 3 minutes). Render shows your link, something like `https://sdds-drone-soccer.onrender.com`.
4. **Big screen.** On the station laptop, open your link with `/host` at the end. Enter the host PIN `1812`. The QR codes appear on the screen.

Things to know about the free plan:
- The game goes to sleep after 15 minutes with nobody on it. The first visit after that takes about a minute to wake it up. **Open the /host page 5 minutes before the games start** and keep it open; that keeps it awake.
- Render sometimes asks for a card to verify the account. The free plan still costs nothing. If you'd rather not add a card, use Option B.

## Option B: run it from a laptop (no account at all)

1. Install Node.js (LTS) from nodejs.org.
2. Open a terminal in this folder and run `npm install`, then `npm start`.
3. Get a public link for the phones: install cloudflared (Windows: `winget install --id Cloudflare.cloudflared`, Mac: `brew install cloudflared`). Then, in a second terminal, run:
   `cloudflared tunnel --url http://localhost:8080`
4. It prints a link ending in `trycloudflare.com`. Open that link with `/host` at the end on the laptop. The QR codes use that link automatically.

The link changes every time you restart cloudflared, so do this on the day. If both the laptop and the phones are on the same Wi-Fi, phones can also use `http://<laptop-ip>:8080`, but many campus networks block that.

## Running the station

1. Laptop on the projector or TV: open `/host` and press **F** for full screen. Turn the sound on.
2. Tap the **Round** number (1–6). Team names become the two groups for that round.
3. Each group scans its own QR code (left = green, right = red), types names and joins. They can fly around to warm up while others join.
4. Press **START MATCH** (or Space). It lasts 3 minutes (2 and 4 are options).
5. After the final whistle, press **NEXT GROUP**. That clears the phones for the next two groups.

During a match the big screen shows host buttons in the top-right corner (after you enter the PIN):
- **PAUSE / RESUME** freezes and restarts the clock.
- **END MATCH** stops now and counts the current score in the table.
- **CANCEL MATCH** stops now and goes back to the lobby without counting it (players stay joined).
- **SHOW QR** shows the join codes for late players.

END and CANCEL need a second tap within 3 seconds, so a stray touch can't stop a match.

Keys on the big screen: **Space** start / pause, **Q** show the QR codes during a match, **E** end the match now, **C** cancel the match, **F** full screen, **N** next group.

- The table on the big screen keeps points across the rounds: 3 for a win, 1 for a draw.
- If a phone goes to sleep, reopening the page brings the player back to the same drone (within 20 seconds; after that a bot takes over).
- `/demo` on your link is solo practice against bots. It needs no other phones and still works if the internet is down.

## Station plan (6 groups of 5, 5 stations, 5:30 to 6:30)

Six rounds of 10 minutes: 8 minutes of play, 2 to move. Every group visits each of the other four stations once and plays drone soccer twice, against two different groups.

| Round | Time | Drone Soccer | Ski Hill | Ornament Swap | Blow the Snow Down | Bow Scoop |
|---|---|---|---|---|---|---|
| 1 | 5:30 | G1 v G2 | G3 | G4 | G5 | G6 |
| 2 | 5:40 | G3 v G4 | G1 | G2 | G6 | G5 |
| 3 | 5:50 | G5 v G6 | G2 | G1 | G3 | G4 |
| 4 | 6:00 | G1 v G3 | G6 | G5 | G4 | G2 |
| 5 | 6:10 | G2 v G5 | G4 | G6 | G1 | G3 |
| 6 | 6:20 | G4 v G6 | G5 | G3 | G2 | G1 |

The Round buttons on the big screen follow this table.

## Changing things

- Host PIN: set `HOST_PIN` in Render (Environment tab) or before `npm start`.
- Game feel (speed, boost, goal size): `TUNE` at the top of `shared/sim.js` and `FIELD` in `shared/field.js`.
- `npm test` plays a bots-only match in about 0.2 seconds to check nothing is broken.

## Files

- `server.js`: runs the match and connects the phones to the big screen.
- `shared/sim.js`: the game itself (physics, bots, scoring, golden goal).
- `public/host.html`, `public/js/host.js`: the big screen.
- `public/index.html`, `public/js/player.js`: the phone controller.
- `public/demo.html`, `public/js/demo.js`: solo practice.
- Fonts: Anton and Poppins (SIL Open Font License, see `public/fonts`). QR codes: qrcode-generator by Kazuhiko Arase (MIT).
