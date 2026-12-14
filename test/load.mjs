import WebSocket from 'ws';
const URL = 'ws://localhost:8080/ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function client(onMsg) {
  return new Promise((res) => { const ws = new WebSocket(URL); ws.on('open', () => res(ws)); ws.on('message', (d) => onMsg && onMsg(JSON.parse(d))); });
}
const stats = [];
const host = await client((m) => { if (m.t === 'admin') console.log('host admin ok:', m.ok); });
host.send(JSON.stringify({ t: 'hello', role: 'host', pin: '1812' }));
await sleep(200);
host.send(JSON.stringify({ t: 'a', cmd: 'next' }));
await sleep(200);
const players = [];
for (let i = 0; i < 11; i++) {
  const st = { snaps: 0, gaps: [], last: 0, joined: null, deny: null };
  stats.push(st);
  const ws = await client((m) => {
    if (m.t === 's') { const t = performance.now(); if (st.last) st.gaps.push(t - st.last); st.last = t; st.snaps++; }
    if (m.t === 'joined') st.joined = m; if (m.t === 'deny') st.deny = m.why;
  });
  ws.send(JSON.stringify({ t: 'hello', role: 'player', pid: 'loadtest' + i }));
  ws.send(JSON.stringify({ t: 'join', n: 'P' + i, tm: i < 6 ? 0 : 1 }));   // 6 try GREEN: the 6th should be refused
  players.push(ws);
}
await sleep(500);
console.log('joined:', stats.filter((s) => s.joined).length, '| refused:', stats.map((s, i) => s.deny ? `P${i}:${s.deny}` : '').filter(Boolean).join(' '));
host.send(JSON.stringify({ t: 'a', cmd: 'start' }));
const cpu0 = process.cpuUsage();
const t0 = performance.now();
let seq = 0;
const timer = setInterval(() => {   // every phone sends input 30 times a second
  for (const ws of players) {
    const a = Math.random() * 6.28;
    ws.send(JSON.stringify({ t: 'in', x: Math.cos(a), y: Math.sin(a), z: Math.random() * 2 - 1, h: a, b: Math.random() < 0.05 ? ++seq : seq }));
  }
}, 33);
await sleep(8000);
// drop one player and bring it back within the grace period
players[2].terminate();
await sleep(1500);
const st2 = { joined: null };
const back = await client((m) => { if (m.t === 'joined') st2.joined = m; });
back.send(JSON.stringify({ t: 'hello', role: 'player', pid: 'loadtest2' }));
await sleep(500);
console.log('reconnected to same drone:', st2.joined && st2.joined.id === stats[2].joined.id, st2.joined);
await sleep(6000);
clearInterval(timer);
const secs = (performance.now() - t0) / 1000;
for (const [i, s] of stats.entries()) {
  if (i === 2 || !s.gaps.length) continue;
  s.gaps.sort((a, b) => a - b);
  s.rate = (s.snaps / secs).toFixed(1); s.p50 = s.gaps[Math.floor(s.gaps.length * 0.5)].toFixed(0); s.p99 = s.gaps[Math.floor(s.gaps.length * 0.99)].toFixed(0);
}
const ok = stats.filter((s, i) => i !== 2 && s.rate);
console.log('snapshots/s per phone:', ok.map((s) => s.rate).join(' '));
console.log('gap between snapshots ms p50/p99:', ok.map((s) => `${s.p50}/${s.p99}`).join(' '));
process.exit(0);
