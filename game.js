const canvas = document.querySelector("#game");
const ctx = canvas.getContext("2d");
const lobby = document.querySelector("#lobby");
const feed = document.querySelector("#feed");
const aliveEl = document.querySelector("#alive");
const ammoEl = document.querySelector("#ammo");
const hpEl = document.querySelector("#hp");
const roomLabel = document.querySelector("#roomLabel");
const leaveButton = document.querySelector("#leaveButton");

const keys = new Set();
const mouse = { x: 0, y: 0, down: false };
const camera = { x: 0, y: 0 };
const state = {
  socket: null,
  playerId: null,
  mapSize: 2800,
  players: [],
  bullets: [],
  loot: [],
  zone: { x: 1400, y: 1400, radius: 1240 },
  alive: 0,
  joined: false
};

const terrain = createTerrain();

resize();
requestAnimationFrame(loop);

window.addEventListener("resize", resize);
window.addEventListener("keydown", event => {
  keys.add(event.code);
  if (event.code === "Space") event.preventDefault();
});
window.addEventListener("keyup", event => keys.delete(event.code));
canvas.addEventListener("mousemove", event => {
  const rect = canvas.getBoundingClientRect();
  mouse.x = (event.clientX - rect.left) * devicePixelRatio;
  mouse.y = (event.clientY - rect.top) * devicePixelRatio;
});
canvas.addEventListener("mousedown", () => {
  mouse.down = true;
});
window.addEventListener("mouseup", () => {
  mouse.down = false;
});

document.querySelector("#lobby").addEventListener("submit", event => {
  event.preventDefault();
  joinRoom();
});

leaveButton.addEventListener("click", () => {
  state.socket?.close();
  state.joined = false;
  lobby.classList.remove("hidden");
  roomLabel.textContent = "Offline";
});

function joinRoom() {
  const name = document.querySelector("#nameInput").value.trim() || "Player";
  const room = document.querySelector("#roomInput").value.trim() || "PUBLIC";
  const protocol = location.protocol === "https:" ? "wss" : "ws";
  const socket = new WebSocket(`${protocol}://${location.host}`);

  state.socket = socket;
  feed.textContent = "Connecting...";

  socket.addEventListener("open", () => {
    socket.send(JSON.stringify({ type: "join", name, room }));
  });

  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.type === "joined") {
      state.playerId = message.id;
      state.mapSize = message.mapSize;
      state.joined = true;
      lobby.classList.add("hidden");
      roomLabel.textContent = `Room ${message.room}`;
      feed.textContent = "Drop complete. Find loot and stay inside the ring.";
    }

    if (message.type === "state") {
      state.players = message.players;
      state.bullets = message.bullets;
      state.loot = message.loot;
      state.zone = message.zone;
      state.alive = message.alive;
      updateHud();
    }

    if (message.type === "feed") {
      feed.textContent = message.message;
    }
  });

  socket.addEventListener("close", () => {
    if (state.joined) feed.textContent = "Connection closed.";
    state.joined = false;
  });
}

function resize() {
  canvas.width = Math.floor(innerWidth * devicePixelRatio);
  canvas.height = Math.floor(innerHeight * devicePixelRatio);
}

function loop() {
  sendInput();
  draw();
  requestAnimationFrame(loop);
}

function sendInput() {
  if (!state.socket || state.socket.readyState !== WebSocket.OPEN || !state.joined) return;

  const self = getSelf();
  if (!self || !self.alive) return;

  const worldMouse = screenToWorld(mouse.x, mouse.y);
  const input = {
    type: "input",
    up: keys.has("KeyW") || keys.has("ArrowUp"),
    down: keys.has("KeyS") || keys.has("ArrowDown"),
    left: keys.has("KeyA") || keys.has("ArrowLeft"),
    right: keys.has("KeyD") || keys.has("ArrowRight"),
    shooting: mouse.down || keys.has("Space"),
    angle: Math.atan2(worldMouse.y - self.y, worldMouse.x - self.x)
  };
  state.socket.send(JSON.stringify(input));
}

function draw() {
  const self = getSelf();
  if (self) {
    camera.x += (self.x - camera.x) * 0.12;
    camera.y += (self.y - camera.y) * 0.12;
  } else {
    camera.x = state.mapSize / 2;
    camera.y = state.mapSize / 2;
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(canvas.width / 2 - camera.x, canvas.height / 2 - camera.y);
  drawWorld();
  drawZone();
  drawLoot();
  drawBullets();
  drawPlayers();
  ctx.restore();
  drawMinimap();

  if (self && !self.alive) drawDeathOverlay();
}

function drawWorld() {
  ctx.fillStyle = "#2d3b2c";
  ctx.fillRect(0, 0, state.mapSize, state.mapSize);

  for (const patch of terrain) {
    ctx.fillStyle = patch.color;
    ctx.beginPath();
    ctx.ellipse(patch.x, patch.y, patch.rx, patch.ry, patch.angle, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = "rgba(255,255,255,0.07)";
  ctx.lineWidth = 2;
  for (let i = 0; i <= state.mapSize; i += 180) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, state.mapSize);
    ctx.moveTo(0, i);
    ctx.lineTo(state.mapSize, i);
    ctx.stroke();
  }

  ctx.strokeStyle = "#1b211f";
  ctx.lineWidth = 28;
  ctx.strokeRect(0, 0, state.mapSize, state.mapSize);
}

function drawZone() {
  ctx.save();
  ctx.fillStyle = "rgba(25, 91, 167, 0.28)";
  ctx.fillRect(0, 0, state.mapSize, state.mapSize);
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  ctx.arc(state.zone.x, state.zone.y, state.zone.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = "#66d9ff";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(state.zone.x, state.zone.y, state.zone.radius, 0, Math.PI * 2);
  ctx.stroke();
}

function drawLoot() {
  for (const item of state.loot) {
    ctx.save();
    ctx.translate(item.x, item.y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = {
      med: "#f45b69",
      ammo: "#f6c85f",
      boost: "#55d6be",
      shield: "#78a6ff"
    }[item.kind] || "#fff";
    ctx.fillRect(-12, -12, 24, 24);
    ctx.restore();
  }
}

function drawBullets() {
  ctx.fillStyle = "#ffe66d";
  for (const bullet of state.bullets) {
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, 5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawPlayers() {
  const players = [...state.players].sort((a, b) => Number(a.alive) - Number(b.alive));
  for (const player of players) {
    ctx.save();
    ctx.translate(player.x, player.y);
    ctx.rotate(player.angle);
    ctx.globalAlpha = player.alive ? 1 : 0.35;

    ctx.fillStyle = player.id === state.playerId ? "#f4f1de" : player.bot ? "#98c379" : "#e94f37";
    ctx.beginPath();
    ctx.arc(0, 0, 24, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#1b1d1f";
    ctx.fillRect(8, -6, 30, 12);
    ctx.restore();

    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(player.x - 28, player.y - 43, 56, 7);
    ctx.fillStyle = "#e94f37";
    ctx.fillRect(player.x - 28, player.y - 43, 56 * Math.max(player.hp, 0) / 100, 7);
    if (player.shield > 0) {
      ctx.fillStyle = "#78a6ff";
      ctx.fillRect(player.x - 28, player.y - 52, 56 * Math.min(player.shield, 70) / 70, 5);
    }

    ctx.font = "13px system-ui";
    ctx.textAlign = "center";
    ctx.fillStyle = "#fff";
    ctx.fillText(player.name, player.x, player.y - 58);
  }
}

function drawMinimap() {
  const size = Math.min(170 * devicePixelRatio, canvas.width * 0.28);
  const pad = 18 * devicePixelRatio;
  const x = canvas.width - size - pad;
  const y = canvas.height - size - pad;
  const scale = size / state.mapSize;

  ctx.save();
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = "rgba(10, 12, 14, 0.72)";
  ctx.fillRect(x, y, size, size);
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.strokeRect(x, y, size, size);

  ctx.strokeStyle = "#66d9ff";
  ctx.beginPath();
  ctx.arc(x + state.zone.x * scale, y + state.zone.y * scale, state.zone.radius * scale, 0, Math.PI * 2);
  ctx.stroke();

  for (const player of state.players) {
    if (!player.alive) continue;
    ctx.fillStyle = player.id === state.playerId ? "#fff" : "#e94f37";
    ctx.fillRect(x + player.x * scale - 2, y + player.y * scale - 2, 4, 4);
  }
  ctx.restore();
}

function drawDeathOverlay() {
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.font = `${34 * devicePixelRatio}px system-ui`;
  ctx.fillText("Eliminated", canvas.width / 2, canvas.height / 2);
}

function updateHud() {
  const self = getSelf();
  aliveEl.textContent = `Alive ${state.alive}`;
  ammoEl.textContent = `Ammo ${self?.ammo ?? 0}`;
  hpEl.textContent = `HP ${Math.max(0, Math.round(self?.hp ?? 100))}`;
}

function getSelf() {
  return state.players.find(player => player.id === state.playerId);
}

function screenToWorld(x, y) {
  return {
    x: x - canvas.width / 2 + camera.x,
    y: y - canvas.height / 2 + camera.y
  };
}

function createTerrain() {
  const colors = ["#425238", "#33492f", "#4d5837", "#243e39", "#5b5638"];
  return Array.from({ length: 95 }, (_, index) => ({
    x: (index * 263) % 2740 + 40,
    y: (index * 419) % 2700 + 70,
    rx: 36 + (index * 17) % 120,
    ry: 24 + (index * 23) % 96,
    angle: index * 0.71,
    color: colors[index % colors.length]
  }));
}
