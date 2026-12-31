// The landing page: one tile per piece, each linking to the piece full screen.

import type { PieceDefinition } from './pieces/types';

export interface Tile {
  id: string;
  title: string;
  description: string;
  /** Link that opens the piece full screen. */
  href: string;
  /** Static preview image, committed under public/thumbnails/. */
  thumbnail: string;
}

/** Where a piece's thumbnail is served from. */
export function thumbnailPath(id: string, base = import.meta.env.BASE_URL): string {
  return `${base}thumbnails/${id}.jpg`;
}

export function pieceHref(id: string): string {
  return `?piece=${encodeURIComponent(id)}`;
}

export function tiles(pieces: readonly PieceDefinition[]): Tile[] {
  return pieces.map((p) => ({
    id: p.id,
    title: p.title,
    description: p.description,
    href: pieceHref(p.id),
    thumbnail: thumbnailPath(p.id),
  }));
}

export function renderLanding(root: HTMLElement, pieces: readonly PieceDefinition[]): void {
  const main = document.createElement('main');
  main.className = 'landing';

  const header = document.createElement('header');
  const h1 = document.createElement('h1');
  h1.textContent = 'physics-art';
  const lede = document.createElement('p');
  lede.textContent = 'Generative pieces grown from simulation and computation. Choose one to open it full screen.';
  header.append(h1, lede);

  const list = document.createElement('ul');
  list.className = 'tiles';
  for (const t of tiles(pieces)) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.className = 'tile';
    a.href = t.href;
    a.dataset.piece = t.id;
    const frame = document.createElement('div');
    frame.className = 'tile-image';
    const img = document.createElement('img');
    img.src = t.thumbnail;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    frame.appendChild(img);
    const caption = document.createElement('div');
    caption.className = 'tile-caption';
    const h2 = document.createElement('h2');
    h2.textContent = t.title;
    const p = document.createElement('p');
    p.textContent = t.description;
    caption.append(h2, p);
    a.append(frame, caption);
    li.appendChild(a);
    list.appendChild(li);
  }

  main.append(header, list);
  root.appendChild(main);
}

/**
 * A quiet link back to the landing page over a full-screen piece. It shows
 * while the pointer moves and fades after a moment of stillness. Escape also
 * goes back. When the piece was opened from the landing page, going back
 * uses the browser history, so Back and this link agree.
 */
export function addHomeLink(root: HTMLElement): () => void {
  const a = document.createElement('a');
  a.className = 'home-link';
  a.href = window.location.pathname;
  a.textContent = '← physics-art';
  a.title = 'All pieces (Esc)';
  root.appendChild(a);

  const goHome = () => {
    if (cameFromLanding()) history.back();
    else window.location.href = a.href;
  };
  a.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    goHome();
  });

  let timer = 0;
  const wake = () => {
    a.classList.add('awake');
    window.clearTimeout(timer);
    timer = window.setTimeout(() => a.classList.remove('awake'), 2500);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) goHome();
  };
  window.addEventListener('pointermove', wake);
  window.addEventListener('keydown', onKey);
  wake();
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('pointermove', wake);
    window.removeEventListener('keydown', onKey);
    a.remove();
  };
}

function cameFromLanding(): boolean {
  if (!document.referrer || history.length < 2) return false;
  try {
    const ref = new URL(document.referrer);
    return ref.origin === window.location.origin && ref.pathname === window.location.pathname && !ref.searchParams.has('piece');
  } catch {
    return false;
  }
}
