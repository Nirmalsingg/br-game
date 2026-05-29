const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "public");
const TICK_RATE = 30;
const MAP_SIZE = 2800;
const BOT_COUNT = 18;
const LOOT_COUNT = 52;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

const rooms = new Map();

const server = http.createServer((req, res) => {
  const safePath = decodeURIComponent(req.url.split("?")[0] === "/" ? "/index.html" : req.url.split("?")[0]);
  const filePath = path.normalize(path.join(PUBLIC_DIR, safePath));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    res.writeHead(200, { "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream" });
    res.end(data);
  });
});

server.on("upgrade", (req, socket) => {
  if (req.headers.upgrade?.toLowerCase() !== "websocket") {
    socket.destroy();
    return;
  }

  const key = req.headers["sec-websocket-key"];
  const accept = crypto
    .createHash("sha1")
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");

  socket.write([
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${accept}`,
    "",
    ""
  ].join("\r\n"));

  const client = {
    id: crypto.randomBytes(8).toString("hex"),
    socket,
    roomId: null,
    playerId: null,
    buffer: Buffer.alloc(0)
  };

  socket.on("data", chunk => {
    client.buffer = Buffer.concat([client.buffer, chunk]);
    readFrames(client);
  });

  socket.on("close", () => leaveRoom(client));
  socket.on("error", () => leaveRoom(client));
});

server.listen(PORT, HOST, () => {
  console.log(`Battle Royale server running at http://${HOST}:${PORT}`);
});

setInterval(updateRooms, 1000 / TICK_RATE);

function createRoom(roomId) {
  const room = {
    id: roomId,
    startedAt: Date.now(),
    clients: new Map(),
    players: new Map(),
    bullets: [],
    loot: [],
    zone: {
      x: MAP_SIZE / 2,
      y: MAP_SIZE / 2,
      radius: 1240,
      targetRadius: 270,
      shrinkStart: Date.now() + 12000,
      shrinkEnd: Date.now() + 210000
    }
  };

  for (let i = 0; i < LOOT_COUNT; i += 1) {
    room.loot.push({
      id: `loot-${i}`,
      x: rand(180, MAP_SIZE - 180),
      y: rand(180, MAP_SIZE - 180),
      kind: pick(["med", "ammo", "boost", "shield"])
    });
  }

  for (let i = 0; i < BOT_COUNT; i += 1) {
    const id = `bot-${i}`;
    room.players.set(id, makePlayer(id, `Bot ${i + 1}`, true));
  }

  rooms.set(roomId, room);
  return room;
}

function makePlayer(id, name, bot = false) {
  return {
    id,
    name: String(name || "Ranger").slice(0, 18),
    bot,
    x: rand(260, MAP_SIZE - 260),
    y: rand(260, MAP_SIZE - 260),
    vx: 0,
    vy: 0,
    angle: rand(0, Math.PI * 2),
    hp: 100,
    shield: 0,
    ammo: 38,
    score: 0,
    alive: true,
    input: { up: false, down: false, left: false, right: false, shooting: false, angle: 0 },
    lastShot: 0,
    nextBotTurn: 0,
    botGoal: { x: rand(0, MAP_SIZE), y: rand(0, MAP_SIZE) }
  };
}

function readFrames(client) {
  while (client.buffer.length >= 2) {
    const first = client.buffer[0];
    const second = client.buffer[1];
    const masked = (second & 0x80) !== 0;
    let length = second & 0x7f;
    let offset = 2;

    if (length === 126) {
      if (client.buffer.length < 4) return;
      length = client.buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      client.socket.destroy();
      return;
    }

    const maskOffset = masked ? 4 : 0;
    if (client.buffer.length < offset + maskOffset + length) return;

    const opcode = first & 0x0f;
    if (opcode === 8) {
      client.socket.end();
      return;
    }

    const mask = masked ? client.buffer.slice(offset, offset + 4) : null;
    offset += maskOffset;
    const payload = client.buffer.slice(offset, offset + length);
    client.buffer = client.buffer.slice(offset + length);

    if (masked) {
      for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
    }

    if (opcode === 1) {
      try {
        handleMessage(client, JSON.parse(payload.toString("utf8")));
      } catch {
        send(client, { type: "error", message: "Bad message" });
      }
    }
  }
}

function handleMessage(client, message) {
  if (message.type === "join") {
    leaveRoom(client);
    const roomId = String(message.room || "public").trim().slice(0, 18).toUpperCase() || "PUBLIC";
    const room = rooms.get(roomId) || createRoom(roomId);
    const player = makePlayer(client.id, message.name, false);

    client.roomId = roomId;
    client.playerId = player.id;
    room.clients.set(client.id, client);
    room.players.set(player.id, player);

    send(client, { type: "joined", id: player.id, room: roomId, mapSize: MAP_SIZE });
    return;
  }

  if (message.type === "input" && client.roomId) {
    const player = rooms.get(client.roomId)?.players.get(client.playerId);
    if (!player || !player.alive) return;
    player.input = {
      up: Boolean(message.up),
      down: Boolean(message.down),
      left: Boolean(message.left),
      right: Boolean(message.right),
      shooting: Boolean(message.shooting),
      angle: Number.isFinite(message.angle) ? message.angle : player.angle
    };
  }
}

function leaveRoom(client) {
  if (!client.roomId) return;
  const room = rooms.get(client.roomId);
  if (room) {
    room.clients.delete(client.id);
    room.players.delete(client.playerId);
    broadcast(room, { type: "feed", message: "A player left the island." });
    if (room.clients.size === 0) rooms.delete(room.id);
  }
  client.roomId = null;
  client.playerId = null;
}

function updateRooms() {
  const dt = 1 / TICK_RATE;
  for (const room of rooms.values()) {
    updateZone(room);
    updatePlayers(room, dt);
    updateBullets(room, dt);
    sendState(room);
  }
}

function updateZone(room) {
  const now = Date.now();
  if (now <= room.zone.shrinkStart) return;
  const t = clamp((now - room.zone.shrinkStart) / (room.zone.shrinkEnd - room.zone.shrinkStart), 0, 1);
  room.zone.radius = lerp(1240, room.zone.targetRadius, t);
}

function updatePlayers(room, dt) {
  const alivePlayers = [...room.players.values()].filter(player => player.alive);

  for (const player of room.players.values()) {
    if (!player.alive) continue;

    if (player.bot) updateBot(player, alivePlayers);

    const input = player.input;
    const dx = Number(input.right) - Number(input.left);
    const dy = Number(input.down) - Number(input.up);
    const len = Math.hypot(dx, dy) || 1;
    const speed = player.bot ? 210 : 250;

    player.vx = (dx / len) * speed;
    player.vy = (dy / len) * speed;
    player.x = clamp(player.x + player.vx * dt, 36, MAP_SIZE - 36);
    player.y = clamp(player.y + player.vy * dt, 36, MAP_SIZE - 36);
    player.angle = input.angle;

    if (distance(player, room.zone) > room.zone.radius) damagePlayer(room, player, 5 * dt, null);
    collectLoot(room, player);
    if (input.shooting) shoot(room, player);
  }
}

function updateBot(bot, alivePlayers) {
  const now = Date.now();
  const target = alivePlayers
    .filter(player => player.id !== bot.id)
    .sort((a, b) => distance(bot, a) - distance(bot, b))[0];

  if (now > bot.nextBotTurn || distance(bot, bot.botGoal) < 90) {
    bot.nextBotTurn = now + rand(800, 2200);
    bot.botGoal = target && distance(bot, target) < 720
      ? { x: target.x, y: target.y }
      : { x: rand(250, MAP_SIZE - 250), y: rand(250, MAP_SIZE - 250) };
  }

  const angle = Math.atan2(bot.botGoal.y - bot.y, bot.botGoal.x - bot.x);
  bot.input.left = Math.cos(angle) < -0.25;
  bot.input.right = Math.cos(angle) > 0.25;
  bot.input.up = Math.sin(angle) < -0.25;
  bot.input.down = Math.sin(angle) > 0.25;

  if (target && distance(bot, target) < 560) {
    bot.input.angle = Math.atan2(target.y - bot.y, target.x - bot.x);
    bot.input.shooting = Math.random() > 0.72;
  } else {
    bot.input.angle = angle;
    bot.input.shooting = false;
  }
}

function collectLoot(room, player) {
  for (const item of room.loot) {
    if (item.taken || distance(player, item) > 52) continue;
    item.taken = true;

    if (item.kind === "med") player.hp = Math.min(100, player.hp + 28);
    if (item.kind === "ammo") player.ammo += 22;
    if (item.kind === "boost") player.score += 1;
    if (item.kind === "shield") player.shield = Math.min(70, player.shield + 25);
  }
}

function shoot(room, player) {
  const now = Date.now();
  if (now - player.lastShot < 170 || player.ammo <= 0) return;
  player.lastShot = now;
  player.ammo -= 1;
  room.bullets.push({
    id: crypto.randomBytes(4).toString("hex"),
    owner: player.id,
    x: player.x + Math.cos(player.angle) * 36,
    y: player.y + Math.sin(player.angle) * 36,
    vx: Math.cos(player.angle) * 760,
    vy: Math.sin(player.angle) * 760,
    life: 0.75
  });
}

function updateBullets(room, dt) {
  for (const bullet of room.bullets) {
    bullet.x += bullet.vx * dt;
    bullet.y += bullet.vy * dt;
    bullet.life -= dt;

    for (const player of room.players.values()) {
      if (!player.alive || player.id === bullet.owner || distance(player, bullet) > 30) continue;
      bullet.life = 0;
      damagePlayer(room, player, 19, bullet.owner);
      break;
    }
  }

  room.bullets = room.bullets.filter(bullet => bullet.life > 0 && bullet.x > 0 && bullet.y > 0 && bullet.x < MAP_SIZE && bullet.y < MAP_SIZE);
}

function damagePlayer(room, player, amount, attackerId) {
  const shieldHit = Math.min(player.shield, amount);
  player.shield -= shieldHit;
  player.hp -= amount - shieldHit;

  if (player.hp <= 0 && player.alive) {
    player.alive = false;
    const attacker = attackerId ? room.players.get(attackerId) : null;
    if (attacker) attacker.score += 4;
    broadcast(room, { type: "feed", message: `${player.name} was eliminated${attacker ? ` by ${attacker.name}` : " by the zone"}.` });
  }
}

function sendState(room) {
  const alive = [...room.players.values()].filter(player => player.alive).length;
  const state = {
    type: "state",
    t: Date.now(),
    alive,
    zone: room.zone,
    loot: room.loot.filter(item => !item.taken),
    bullets: room.bullets.map(({ id, x, y }) => ({ id, x, y })),
    players: [...room.players.values()].map(({ id, name, bot, x, y, angle, hp, shield, ammo, score, alive }) => ({
      id, name, bot, x, y, angle, hp, shield, ammo, score, alive
    }))
  };
  broadcast(room, state);
}

function send(client, payload) {
  if (client.socket.destroyed) return;
  const data = Buffer.from(JSON.stringify(payload));
  const header = data.length < 126
    ? Buffer.from([0x81, data.length])
    : Buffer.from([0x81, 126, data.length >> 8, data.length & 255]);
  client.socket.write(Buffer.concat([header, data]));
}

function broadcast(room, payload) {
  for (const client of room.clients.values()) send(client, payload);
}

function rand(min, max) {
  return Math.random() * (max - min) + min;
}

function pick(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
