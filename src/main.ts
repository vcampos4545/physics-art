import './style.css';
import { findPiece } from './pieces/registry';

const root = document.getElementById('app')!;
const params = new URLSearchParams(window.location.search);
const piece = findPiece(params.get('piece'));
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
