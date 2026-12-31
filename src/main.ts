import './style.css';
import { addHomeLink, renderLanding } from './landing';
import { PIECES, findPiece } from './pieces/registry';

const root = document.getElementById('app')!;
const params = new URLSearchParams(window.location.search);
const piece = findPiece(params.get('piece'));

if (!piece) {
  document.title = 'physics-art';
  document.body.classList.add('is-landing');
  renderLanding(root, PIECES);
} else {
  document.title = `physics-art · ${piece.title}`;
  try {
    piece.mount(root, params);
  } catch (err) {
    console.error(err);
    const msg = document.createElement('div');
    msg.className = 'fatal';
    msg.textContent = `This piece needs WebGL2 with floating-point render targets. (${(err as Error).message})`;
    root.appendChild(msg);
  }
  if (params.get('ui') !== '0') addHomeLink(root);
}
