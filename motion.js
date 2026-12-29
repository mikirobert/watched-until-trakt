// Generic effects. Each one puts the page in its final state at once and only decorates the
// way there, so with reduced motion nothing waits and nothing is missing.
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function play(node, keyframes, options) {
  if (reducedMotion.matches) return null;
  return node.animate(keyframes, { duration: 300, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'both', ...options });
}

const appear = (node, delay = 0) =>
  play(node, [{ opacity: 0, filter: 'blur(6px)' }, { opacity: 1, filter: 'blur(0)' }], { delay, duration: 220, fill: 'backwards' });

const shake = (node, delay = 0) =>
  play(node, [0, -6, 5, -3, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })), { delay, duration: 380, easing: 'ease-out', fill: 'none' });

const boxOf = ({ offsetLeft, offsetTop, offsetWidth }) => ({ offsetLeft, offsetTop, offsetWidth });

/** Shows a node that just left the page fading in its old place. The parent has to be positioned. */
function fadeAway(node, parent, box) {
  const fade = play(node, [{}, { opacity: 0, filter: 'blur(6px)' }], { duration: 180 });
  if (!fade) return;
  node.inert = true;
  Object.assign(node.style, { position: 'absolute', left: `${box.offsetLeft}px`, top: `${box.offsetTop}px`, width: `${box.offsetWidth}px` });
  parent.append(node);
  fade.onfinish = () => node.remove();
}

/** Swaps the text with a short blur. Numbers that changed pop in digit by digit. */
function swapText(node, text) {
  const old = node.dataset.text ?? node.textContent;
  if (old === text) return;
  node.dataset.text = text;
  if (reducedMotion.matches) {
    node.textContent = text;
    return;
  }
  const words = (s) => s.replace(/\d+/g, '');
  if (old && words(old) !== words(text)) {
    const ghost = node.cloneNode(true);
    ghost.removeAttribute('id');
    ghost.removeAttribute('role');
    fadeAway(ghost, node.parentNode, boxOf(node));
    appear(node);
  }
  const oldNumbers = old.match(/\d+/g) ?? [];
  const digits = [];
  const parts = text.split(/(\d+)/).map((part, i) => {
    if (i % 2 === 0 || part === oldNumbers[(i - 1) / 2]) return part;
    const split = [...part].map((digit) => el('span', { textContent: digit }));
    digits.push(...split);
    return el('span', { className: 'number' }, ...split);
  });
  if (!digits.length) {
    node.textContent = text;
    return;
  }
  // split digits would be read out one by one, so screen readers get the plain sentence
  node.replaceChildren(el('span', { className: 'read-out', textContent: text }), el('span', { ariaHidden: 'true' }, ...parts));
  digits.forEach((digit, i) => play(digit,
    [{ opacity: 0, transform: 'translateY(70%) scale(0.5)' }, { opacity: 1, transform: 'none' }],
    { delay: i * 30, duration: 340, easing: 'cubic-bezier(0.34, 1.7, 0.64, 1)' }));
}

/**
 * Runs update() and slides everything with a data-key from its old place to its new one.
 * Returns the nodes that were not there before or that replaced a skeleton.
 */
function glide(container, update) {
  if (reducedMotion.matches) {
    update();
    return [];
  }
  const measure = () => [...container.querySelectorAll('[data-key]:not([inert])')]
    .filter((node) => node.offsetParent)
    .map((node) => ({ node, parent: node.parentNode, box: boxOf(node), rect: node.getBoundingClientRect() }));
  const onScreen = ({ rect }) => rect.bottom > 0 && rect.top < innerHeight;

  const before = new Map(measure().map((item) => [item.node.dataset.key, item]));
  update();
  const after = measure();
  const keys = new Set(after.map((item) => item.node.dataset.key));
  const isSkeleton = ({ node }) => node.classList.contains('skeleton');

  for (const [key, item] of before) {
    if (!item.node.isConnected && onScreen(item) && (isSkeleton(item) || !keys.has(key))) fadeAway(item.node, item.parent, item.box);
  }
  for (const item of after) {
    const old = before.get(item.node.dataset.key);
    const distance = old ? old.rect.top - item.rect.top : 0;
    if (distance && (onScreen(old) || onScreen(item))) {
      play(item.node, [{ transform: `translateY(${distance}px)` }, { transform: 'none' }], { duration: 380, fill: 'none' });
    }
  }
  return after
    .filter((item) => {
      const old = before.get(item.node.dataset.key);
      return onScreen(item) && (!old || (old.node !== item.node && isSkeleton(old)));
    })
    .map((item) => item.node);
}

/** Calls effect(node, position) when a node comes into view for the first time. */
function onSight(nodes, effect) {
  const observer = new IntersectionObserver((entries) => {
    entries.filter((entry) => entry.isIntersecting).forEach(({ target }, i) => {
      observer.unobserve(target);
      effect(target, i);
    });
  });
  nodes.forEach((node, i) => {
    // an observer answers after the first paint, which would flash whatever is already in view
    if (node.getBoundingClientRect().top < innerHeight) effect(node, i);
    else observer.observe(node);
  });
}

/** Gives the node --x and --y from -0.5 to 0.5 for where the mouse is over the area. CSS decides what moves. */
function trackMouse(node, area = node) {
  const set = (x, y) => {
    node.style.setProperty('--x', x);
    node.style.setProperty('--y', y);
  };
  area.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    const { left, top, width, height } = area.getBoundingClientRect();
    set((event.clientX - left) / width - 0.5, (event.clientY - top) / height - 0.5);
  });
  area.addEventListener('pointerleave', () => set(0, 0));
}

/** Empties a textarea while a copy of its words drifts off. */
function dissolve(field) {
  const { value, scrollTop } = field;
  const box = boxOf(field);
  const height = field.offsetHeight;
  field.focus();
  field.select();
  document.execCommand('delete'); // unlike setting value, this can be undone and fires input
  if (reducedMotion.matches) return;

  const words = value.split(/(\s+)/).map((part) => (part.trim() ? el('span', { textContent: part }) : part));
  const copy = el('div', { className: 'paper', ariaHidden: 'true' }, ...words);
  Object.assign(copy.style, { left: `${box.offsetLeft}px`, top: `${box.offsetTop}px`, width: `${field.clientWidth}px`, height: `${height}px` });
  field.after(copy);
  field.addEventListener('input', () => copy.remove(), { once: true }); // new text shows at once
  copy.scrollTop = scrollTop;
  words.filter((word) => word.offsetTop >= scrollTop - 40 && word.offsetTop < scrollTop + height).forEach((word) => {
    play(word, [{}, { opacity: 0, filter: 'blur(8px)', transform: `translate(${Math.random() * 24}px, ${-8 - Math.random() * 20}px) rotate(${Math.random() * 16 - 8}deg)` }],
      { delay: Math.random() * 180, duration: 420, easing: 'ease-in' });
  });
  play(copy, [{}, { opacity: 0 }], { delay: 450, duration: 200 }).onfinish = () => copy.remove();
}

/** Throws short pieces of tape out of a node. */
function confetti(from) {
  if (reducedMotion.matches) return;
  const { left, top, width } = from.getBoundingClientRect();
  const layer = el('div', { className: 'confetti', ariaHidden: 'true' });
  document.body.append(layer);
  for (let i = 0; i < 32; i++) {
    const side = Math.random() - 0.5;
    const up = 90 + Math.random() * 170;
    const turn = 200 + Math.random() * 400;
    const piece = el('i');
    piece.style.left = `${left + width * (0.5 + side * 0.8)}px`;
    piece.style.top = `${top}px`;
    piece.style.height = `${12 + Math.random() * 18}px`;
    layer.append(piece);
    play(piece, [
      { transform: 'none', easing: 'cubic-bezier(0.1, 0.7, 0.5, 1)' },
      { transform: `translate(${side * 220}px, ${-up}px) rotate3d(1, 0.4, 1, ${turn}deg)`, opacity: 1, offset: 0.4, easing: 'cubic-bezier(0.5, 0, 0.9, 0.6)' },
      { transform: `translate(${side * 380}px, ${160 - up * 0.2}px) rotate3d(1, 0.4, 1, ${turn * 2}deg)`, opacity: 0 },
    ], { duration: 850 + Math.random() * 350, easing: 'linear' });
  }
  setTimeout(() => layer.remove(), 1300);
}

let toastTimer;
function toast(text) {
  const box = document.getElementById('toast');
  box.textContent = text;
  box.classList.add('open');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('open'), 3000);
}
