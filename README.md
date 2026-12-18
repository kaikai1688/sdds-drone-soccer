# SDDS Drone Soccer 5v5

A 3D drone party game for one station. Players scan a QR code, type their name and fly a caged drone from their phone. The arena shows in 3D on a big screen (laptop + projector or TV) and on every phone, from each pilot's own camera. Two groups of 5 play a 3-minute match. If a group is short, bots fill the empty spots.

Nothing to install for players. Any phone browser works (iPhone or Android). A phone that can't draw 3D gets a flat map instead and can still play.

## How to play

It works like real drone soccer. Each team has a hoop at its end of the arena, and you score by flying through the other team's hoop. Here, the drone that scores is the one carrying the golden **★ Star**.

- **Grab the Star** by flying into it, then fly it through the rival hoop. Green attacks the red hoop; red attacks the green hoop.
- **Height is automatic.** Your drone climbs or drops to the Star's height by itself (or to the rival carrying it, or to the hoop when you have it), so you only steer left, right, forward and back. Get close to a loose Star and it pulls in to you.
- **Bots on your team pass to you.** Fly up close to a bot teammate carrying the Star and it hands the Star over.
- **No BOOST while you carry the Star.** It's heavy, so you also fly a little slower.
- **The Star slips away after 12 seconds** if you haven't scored, so go for the hoop.
- **BOOST into a rival to cut its motors.** It drops for about a second, then reboots. Ram the Star carrier hard enough and the Star comes loose.
- **Downwash:** hover right above a rival and your propeller wind pushes it down.
- **Goal zone:** you may stay only 3 seconds in the bubble around your own hoop, then you get pushed out. No parking in front of the hoop.
- A draw at full time goes to golden goal (up to 1 minute). If nobody scores, it stays a draw.

## Phone controls

- **Left thumb: fly and turn.** Drag up to fly forward, down to fly back, left or right to turn. The stick appears wherever you put your thumb, and a small push is enough.
- **Right thumb: up and down, only if you want.** With your thumb off the slider it says AUTO and turns gold: the drone sets its own height, and the ★ on the ALT bar shows where it's heading. Put your thumb on the slider to fly the height yourself (to hover above a rival, for example). Let go and auto height takes over again after a second.
- **BOOST:** a short dash. It takes a moment to recharge.
- **Camera button** (top right): CHASE (behind your drone), FPV (the drone's own camera) or TOP (from above, your attack direction up). In TOP view the drone flies the way you drag.
- Turn the phone sideways for a full-screen view.
- The ALT bar on the left shows your height and lights up when you're level with the hoop. The radar shows everyone, and arrows point to the Star and the hoop when they're off screen.

On a computer, `/demo` also works with the keyboard: W/S or ↑/↓ forward and back, A/D or ←/→ turn, Space BOOST, V camera. Height is automatic; hold E (up) or Q (down) to take over.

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
- If Render restarts the game (a redeploy, or waking up after a quiet spell), phones that were joined rejoin by themselves within a few seconds. The match itself starts again from the lobby.
- If a phone's controls ever act up, closing and reopening the page fixes it. A script error on a phone also shows in Render's **Logs** tab as a line starting `[player error]` (big screen: `[host error]`), with the phone model, so it can be tracked down.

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
- Game feel: `TUNE` at the top of `shared/sim.js` (speed, BOOST, how long the Star can be held, goal-zone time, and the help for people: `catchXY`/`catchZ` catch zone, `magnet` pull, `passR` bot passes). Auto height is `autoLiftTarget` and `autoLever` in the same file. Arena and hoop sizes: `ARENA` and `RING` in `shared/field.js`.
- `npm test` plays bots-only matches in under a second to check nothing is broken. `node test/beginner.mjs` shows how often a beginner-style test pilot gets the Star (a check that the game stays easy). With the server running locally, `node test/load.mjs` connects 10 test phones.
- Every push to `main` on GitHub goes live on Render by itself in about 3 minutes.

## Going back to the old 2D game

The earlier 2D version is kept on the `classic-2d` branch on GitHub.

- Quickest: in Render, open the service, go to **Events**, find a deploy from before the 3D update and press **Rollback**.
- Or: in Render, go to **Settings**, set **Branch** to `classic-2d` and save. Set it back to `main` to return to 3D.

## Files

- `server.js`: runs the match 60 times a second and sends it to the phones and the big screen.
- `shared/sim.js`: the game itself (drone flight, bots, the Star, scoring, golden goal). Each phone runs the same flight code for its own drone, so the controls react at once even on a slow connection.
- `shared/field.js`: arena, hoop and team settings.
- `public/js/world3d.js`: the 3D arena, drones and cameras.
- `public/js/pilot.js`: the pilot's screen (camera views, ALT bar, arrows, messages).
- `public/js/controls.js`: the thumb stick, the up/down slider, BOOST and the keyboard.
- `public/js/radar.js`: the radar, and the flat map for devices without 3D.
- `public/host.html`, `public/js/host.js`: the big screen.
- `public/index.html`, `public/js/player.js`: the phone controller.
- `public/demo.html`, `public/js/demo.js`: solo practice.
- `public/js/net.js`, `public/js/audio.js`: the connection and the sound.
- `public/js/vendor/three.min.js`: the parts of three.js the game uses. Rebuild it with `npm i --no-save three@0.187.0 esbuild && node scripts/build-three.mjs`.
- Fonts: Anton and Poppins (SIL Open Font License, see `public/fonts`). QR codes: qrcode-generator by Kazuhiko Arase (MIT). 3D: three.js (MIT).
