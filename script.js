const stage = document.querySelector("[data-stage]");
const canvas = stage.querySelector("canvas");
const ctx = canvas.getContext("2d");
const throwButton = document.querySelector("[data-throw]");
const soundButton = document.querySelector("[data-sound]");

const COLS = 13;
const ROWS = 20;
const nodes = [];
const balls = [];
const ballImage = new Image();
ballImage.src = "./assets/football.png";
const cleanedBallImage = document.createElement("canvas");
const cleanedBallContext = cleanedBallImage.getContext("2d", { willReadFrequently: true });
let width = 0;
let height = 0;
let dpr = 1;
let grabbedNode = null;
let pointer = { x: 0, y: 0 };
let soundOn = false;
let audioContext;

ballImage.addEventListener("load", () => {
  cleanedBallImage.width = ballImage.naturalWidth;
  cleanedBallImage.height = ballImage.naturalHeight;
  cleanedBallContext.drawImage(ballImage, 0, 0);
  const pixels = cleanedBallContext.getImageData(0, 0, cleanedBallImage.width, cleanedBallImage.height);
  const { data, width: imageWidth, height: imageHeight } = pixels;
  const visited = new Uint8Array(imageWidth * imageHeight);
  const queue = [];
  const isPaper = (index) => data[index] > 205 && data[index + 1] > 205 && data[index + 2] > 205;
  const addEdgePixel = (x, y) => {
    const position = y * imageWidth + x;
    const index = position * 4;
    if (!visited[position] && isPaper(index)) {
      visited[position] = 1;
      queue.push(position);
    }
  };

  for (let x = 0; x < imageWidth; x++) {
    addEdgePixel(x, 0);
    addEdgePixel(x, imageHeight - 1);
  }
  for (let y = 0; y < imageHeight; y++) {
    addEdgePixel(0, y);
    addEdgePixel(imageWidth - 1, y);
  }

  while (queue.length) {
    const position = queue.pop();
    const x = position % imageWidth;
    const y = Math.floor(position / imageWidth);
    data[position * 4 + 3] = 0;
    [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].forEach(([nextX, nextY]) => {
      if (nextX < 0 || nextX >= imageWidth || nextY < 0 || nextY >= imageHeight) return;
      const nextPosition = nextY * imageWidth + nextX;
      if (!visited[nextPosition] && isPaper(nextPosition * 4)) {
        visited[nextPosition] = 1;
        queue.push(nextPosition);
      }
    });
  }
  cleanedBallContext.putImageData(pixels, 0, 0);
});

class Node {
  constructor(x, y, pinned = false) {
    this.x = x;
    this.y = y;
    this.px = x;
    this.py = y;
    this.pinned = pinned;
  }
}

class Ball {
  constructor(x, y, vx, vy, radius = 25) {
    this.x = x;
    this.y = y;
    this.vx = vx;
    this.vy = vy;
    this.radius = radius;
    this.dragging = false;
    this.rotation = Math.random() * Math.PI;
    this.scale = 1;
  }

  update() {
    if (this.dragging) {
      this.vx = (pointer.x - this.x) * .22;
      this.vy = (pointer.y - this.y) * .22;
      this.x += this.vx;
      this.y += this.vy;
      return;
    }

    this.vy += .07;
    this.x += this.vx;
    this.y += this.vy;
    this.vx *= .998;
    this.rotation += this.vx * .011;

    if (this.x < this.radius || this.x > width - this.radius) this.vx *= -.82;
    if (this.y < this.radius || this.y > height - this.radius) this.vy *= -.72;
    this.x = Math.max(this.radius, Math.min(width - this.radius, this.x));
    this.y = Math.max(this.radius, Math.min(height - this.radius, this.y));
    this.scale += (1 - this.scale) * .18;
  }

  draw() {
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.rotation);
    ctx.scale(this.scale, this.scale);
    const imageHeight = this.radius * 2;
    const imageWidth = imageHeight * (ballImage.naturalWidth / ballImage.naturalHeight || 1.31);
    ctx.drawImage(cleanedBallImage, -imageWidth / 2, -imageHeight / 2, imageWidth, imageHeight);
    ctx.restore();
  }
}

function nodeAt(column, row) {
  return nodes[row * COLS + column];
}

function buildNet() {
  nodes.length = 0;
  const marginX = width * .04;
  const marginY = height * .04;
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLS; column++) {
      const x = marginX + column * ((width - marginX * 2) / (COLS - 1));
      const y = marginY + row * ((height - marginY * 2) / (ROWS - 1));
      const edge = row === 0 || row === ROWS - 1 || column === 0 || column === COLS - 1;
      nodes.push(new Node(x, y, edge));
    }
  }
}

function resize() {
  const rect = canvas.getBoundingClientRect();
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  width = rect.width;
  height = rect.height;
  buildNet();
  balls.length = 0;
  balls.push(new Ball(width * .68, height * .31, .5, 0, Math.min(width, height) * .065));
  balls.push(new Ball(width * .36, height * .66, -.35, 0, Math.min(width, height) * .048));
}

function resolve(a, b, length, stiffness = 1) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.hypot(dx, dy) || 1;
  const difference = ((distance - length) / distance) * stiffness;
  const offsetX = dx * difference * .5;
  const offsetY = dy * difference * .5;
  if (!a.pinned) { a.x += offsetX; a.y += offsetY; }
  if (!b.pinned) { b.x -= offsetX; b.y -= offsetY; }
}

function simulateNet() {
  const spacingX = (width * .92) / (COLS - 1);
  const spacingY = (height * .92) / (ROWS - 1);

  nodes.forEach((node) => {
    if (node.pinned) return;
    const velocityX = (node.x - node.px) * .975;
    const velocityY = (node.y - node.py) * .975;
    node.px = node.x;
    node.py = node.y;
    node.x += velocityX;
    node.y += velocityY + .045;
  });

  for (let pass = 0; pass < 5; pass++) {
    for (let row = 0; row < ROWS; row++) {
      for (let column = 0; column < COLS; column++) {
        const node = nodeAt(column, row);
        if (column < COLS - 1) resolve(node, nodeAt(column + 1, row), spacingX);
        if (row < ROWS - 1) resolve(node, nodeAt(column, row + 1), spacingY);
      }
    }
  }

  balls.forEach((ball) => {
    nodes.forEach((node) => {
      if (node.pinned) return;
      const dx = node.x - ball.x;
      const dy = node.y - ball.y;
      const distance = Math.hypot(dx, dy) || 1;
      const influence = ball.radius * 1.85;
      if (distance < influence) {
        const push = (influence - distance) / influence;
        node.x += (dx / distance) * push * 7.2;
        node.y += (dy / distance) * push * 7.2;
      }
    });
  });

  if (grabbedNode) {
    grabbedNode.x += (pointer.x - grabbedNode.x) * .35;
    grabbedNode.y += (pointer.y - grabbedNode.y) * .35;
  }
}

function drawNet() {
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = "#101010";
  ctx.lineWidth = 1;
  ctx.lineCap = "round";
  ctx.globalAlpha = .83;
  ctx.beginPath();
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLS; column++) {
      const node = nodeAt(column, row);
      if (column < COLS - 1) {
        const right = nodeAt(column + 1, row);
        ctx.moveTo(node.x, node.y);
        ctx.lineTo(right.x, right.y);
      }
      if (row < ROWS - 1) {
        const down = nodeAt(column, row + 1);
        ctx.moveTo(node.x, node.y);
        ctx.lineTo(down.x, down.y);
      }
    }
  }
  ctx.stroke();
  ctx.globalAlpha = 1;

  nodes.forEach((node, index) => {
    if (index % 3 !== 0) return;
    ctx.fillStyle = "#101010";
    ctx.beginPath();
    ctx.arc(node.x, node.y, 1.3, 0, Math.PI * 2);
    ctx.fill();
  });
  balls.forEach((ball) => ball.draw());
}

function resolveBallCollisions() {
  for (let i = 0; i < balls.length; i++) {
    for (let j = i + 1; j < balls.length; j++) {
      const a = balls[i];
      const b = balls[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy) || 1;
      const minimum = a.radius + b.radius;
      if (distance >= minimum) continue;
      const nx = dx / distance;
      const ny = dy / distance;
      const overlap = (minimum - distance) * .5;
      a.x -= nx * overlap;
      a.y -= ny * overlap;
      b.x += nx * overlap;
      b.y += ny * overlap;
      const impulse = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
      if (impulse < 0) {
        a.vx -= impulse * nx * .72;
        a.vy -= impulse * ny * .72;
        b.vx += impulse * nx * .72;
        b.vy += impulse * ny * .72;
      }
    }
  }
}

function animate() {
  balls.forEach((ball) => ball.update());
  simulateNet();
  drawNet();
  requestAnimationFrame(animate);
}

function getCanvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function sound() {
  if (!soundOn) return;
  audioContext ??= new AudioContext();
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.frequency.setValueAtTime(140, audioContext.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(72, audioContext.currentTime + .13);
  gain.gain.setValueAtTime(.07, audioContext.currentTime);
  gain.gain.exponentialRampToValueAtTime(.001, audioContext.currentTime + .16);
  oscillator.connect(gain).connect(audioContext.destination);
  oscillator.start();
  oscillator.stop(audioContext.currentTime + .16);
}

canvas.addEventListener("pointerdown", (event) => {
  pointer = getCanvasPoint(event);
  const ball = balls.find((item) => Math.hypot(item.x - pointer.x, item.y - pointer.y) < item.radius + 8);
  if (ball) {
    ball.dragging = true;
  } else {
    grabbedNode = nodes.reduce((nearest, node) =>
      Math.hypot(node.x - pointer.x, node.y - pointer.y) < Math.hypot(nearest.x - pointer.x, nearest.y - pointer.y) ? node : nearest
    );
  }
  canvas.setPointerCapture(event.pointerId);
  sound();
});

canvas.addEventListener("pointermove", (event) => {
  pointer = getCanvasPoint(event);
});
canvas.addEventListener("pointerup", () => {
  balls.forEach((ball) => { ball.dragging = false; });
  grabbedNode = null;
});

throwButton.addEventListener("click", () => {
  const angle = -1.75 + Math.random() * .5;
  balls.push(new Ball(width * .86, height * .8, Math.cos(angle) * 7.2, Math.sin(angle) * 7.2, Math.min(width, height) * .055));
  if (balls.length > 5) balls.shift();
  sound();
});

soundButton.addEventListener("click", () => {
  soundOn = !soundOn;
  soundButton.setAttribute("aria-pressed", soundOn);
  soundButton.lastChild.textContent = soundOn ? " SOUND ON" : " SOUND OFF";
  sound();
});

window.addEventListener("resize", resize);
resize();
animate();
