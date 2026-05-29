const canvas = document.querySelector("#game");
const ctx = canvas.getContext("2d");
const lobby = document.querySelector("#lobby");
const feed = document.querySelector("#feed");
const aliveEl = document.querySelector("#alive");
const ammoEl = document.querySelector("#ammo");
const hpEl = document.querySelector("#hp");
const shieldEl = document.querySelector("#shield");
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
const landmarks = createLandmarks();
const particles = [];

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
  if (location.protocol === "file:") {
    feed.textContent = "Open http://localhost:3000 instead of the file page to play online.";
    return;
  }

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
  drawLandmarks();
  drawZone();
  drawLoot();
  drawBullets();
  drawParticles();
  drawPlayers();
  ctx.restore();
  drawMinimap();

  if (self && !self.alive) drawDeathOverlay();
}

function drawWorld() {
  const ocean = ctx.createLinearGradient(0, 0, state.mapSize, state.mapSize);
  ocean.addColorStop(0, "#0ea5c6");
  ocean.addColorStop(0.5, "#15997f");
  ocean.addColorStop(1, "#2456c6");
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, state.mapSize, state.mapSize);

  ctx.fillStyle = "#f1c46b";
  roundedRect(132, 132, state.mapSize - 264, state.mapSize - 264, 170);
  ctx.fill();

  const island = ctx.createLinearGradient(240, 240, state.mapSize - 240, state.mapSize - 240);
  island.addColorStop(0, "#55b867");
  island.addColorStop(0.52, "#3a9a5e");
  island.addColorStop(1, "#2e8d79");
  ctx.fillStyle = island;
  roundedRect(210, 210, state.mapSize - 420, state.mapSize - 420, 130);
  ctx.fill();

  for (const patch of terrain) {
    ctx.fillStyle = patch.color;
    ctx.beginPath();
    ctx.ellipse(patch.x, patch.y, patch.rx, patch.ry, patch.angle, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = "rgba(255,255,255,0.09)";
  ctx.lineWidth = 1.5;
  for (let i = 0; i <= state.mapSize; i += 180) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, state.mapSize);
    ctx.moveTo(0, i);
    ctx.lineTo(state.mapSize, i);
    ctx.stroke();
  }

  ctx.strokeStyle = "rgba(255, 255, 255, 0.38)";
  ctx.lineWidth = 10;
  roundedRect(134, 134, state.mapSize - 268, state.mapSize - 268, 170);
  ctx.stroke();
}

function drawLandmarks() {
  for (const landmark of landmarks) {
    ctx.save();
    ctx.translate(landmark.x, landmark.y);
    ctx.rotate(landmark.angle);

    if (landmark.kind === "building") {
      ctx.fillStyle = "rgba(0,0,0,0.2)";
      ctx.fillRect(-landmark.w / 2 + 12, -landmark.h / 2 + 14, landmark.w, landmark.h);
      ctx.fillStyle = landmark.color;
      ctx.fillRect(-landmark.w / 2, -landmark.h / 2, landmark.w, landmark.h);
      ctx.fillStyle = "rgba(255,255,255,0.24)";
      for (let y = -landmark.h / 2 + 14; y < landmark.h / 2 - 8; y += 20) {
        ctx.fillRect(-landmark.w / 2 + 12, y, landmark.w - 24, 6);
      }
    }

    if (landmark.kind === "runway") {
      ctx.fillStyle = "#394252";
      ctx.fillRect(-landmark.w / 2, -landmark.h / 2, landmark.w, landmark.h);
      ctx.strokeStyle = "#f8fafc";
      ctx.setLineDash([34, 26]);
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-landmark.w / 2 + 28, 0);
      ctx.lineTo(landmark.w / 2 - 28, 0);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (landmark.kind === "tree") {
      ctx.fillStyle = "#6b3f22";
      ctx.fillRect(-5, -3, 10, 24);
      ctx.fillStyle = landmark.color;
      ctx.beginPath();
      ctx.arc(0, -12, landmark.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.16)";
      ctx.beginPath();
      ctx.arc(-8, -20, landmark.r * 0.38, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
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
    ctx.shadowColor = "rgba(255, 255, 255, 0.5)";
    ctx.shadowBlur = 14;
    ctx.fillStyle = {
      med: "#f45b69",
      ammo: "#f6c85f",
      boost: "#55d6be",
      shield: "#78a6ff"
    }[item.kind] || "#fff";
    ctx.fillRect(-12, -12, 24, 24);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.strokeRect(-12, -12, 24, 24);
    ctx.restore();
  }
}

function drawBullets() {
  for (const bullet of state.bullets) {
    const glow = ctx.createRadialGradient(bullet.x, bullet.y, 0, bullet.x, bullet.y, 16);
    glow.addColorStop(0, "#fff8b8");
    glow.addColorStop(0.45, "#ffb703");
    glow.addColorStop(1, "rgba(255, 183, 3, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, 16, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawParticles() {
  for (let i = particles.length - 1; i >= 0; i -= 1) {
    const particle = particles[i];
    particle.life -= 1;
    particle.x += particle.vx;
    particle.y += particle.vy;
    ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife);
    ctx.fillStyle = particle.color;
    ctx.beginPath();
    ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (particle.life <= 0) particles.splice(i, 1);
  }
}

function drawPlayers() {
  const players = [...state.players].sort((a, b) => Number(a.alive) - Number(b.alive));
  for (const player of players) {
    ctx.save();
    ctx.translate(player.x, player.y);
    ctx.rotate(player.angle);
    ctx.globalAlpha = player.alive ? 1 : 0.35;

    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.beginPath();
    ctx.ellipse(5, 10, 28, 19, 0, 0, Math.PI * 2);
    ctx.fill();

    const body = player.id === state.playerId ? "#fff3c4" : player.bot ? "#46d369" : "#ff4d6d";
    const vest = player.id === state.playerId ? "#3a86ff" : player.bot ? "#277da1" : "#ffb703";
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(0, 0, 24, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = vest;
    ctx.fillRect(-15, -8, 22, 16);
    ctx.fillStyle = "#111827";
    ctx.fillRect(7, -5, 36, 10);
    ctx.fillStyle = "#ffcf5a";
    ctx.fillRect(38, -3, 8, 6);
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
  shieldEl.textContent = `Shield ${Math.max(0, Math.round(self?.shield ?? 0))}`;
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
  const colors = ["#76c66a", "#4fb286", "#6abf69", "#37a39a", "#8cc152", "#efc36a"];
  return Array.from({ length: 120 }, (_, index) => ({
    x: (index * 263) % 2740 + 40,
    y: (index * 419) % 2700 + 70,
    rx: 36 + (index * 17) % 120,
    ry: 24 + (index * 23) % 96,
    angle: index * 0.71,
    color: colors[index % colors.length]
  }));
}

function createLandmarks() {
  const list = [
    { kind: "runway", x: 1400, y: 505, w: 820, h: 96, angle: 0.08 },
    { kind: "building", x: 690, y: 860, w: 150, h: 118, angle: 0.1, color: "#fb7185" },
    { kind: "building", x: 910, y: 1060, w: 210, h: 132, angle: -0.12, color: "#38bdf8" },
    { kind: "building", x: 1890, y: 1040, w: 180, h: 146, angle: 0.18, color: "#f59e0b" },
    { kind: "building", x: 1670, y: 1860, w: 220, h: 128, angle: -0.08, color: "#a78bfa" },
    { kind: "building", x: 1040, y: 1910, w: 170, h: 152, angle: 0.16, color: "#34d399" }
  ];

  for (let i = 0; i < 90; i += 1) {
    list.push({
      kind: "tree",
      x: (i * 317) % 2280 + 260,
      y: (i * 193) % 2220 + 280,
      r: 17 + (i * 7) % 18,
      angle: 0,
      color: i % 3 === 0 ? "#16a34a" : i % 3 === 1 ? "#22c55e" : "#0f766e"
    });
  }

  return list;
}

function roundedRect(x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}
