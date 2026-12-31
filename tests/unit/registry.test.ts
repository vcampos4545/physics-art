import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { pieceHref, thumbnailPath, tiles } from '../../src/landing';
import { PIECES, findPiece } from '../../src/pieces/registry';

const publicDir = fileURLToPath(new URL('../../public/', import.meta.url));

describe('registry', () => {
  test('lists the fluid, the flocking, the galaxy, the black hole, the interference, the ridges, the fractal, the morphogenesis and the cellular automata, with unique URL-safe ids', () => {
    const ids = PIECES.map((p) => p.id);
    expect(ids).toEqual(['fluid', 'flocking', 'galaxy', 'horizon', 'interference', 'ridges', 'fractal', 'morphogenesis', 'life', 'cyclic', 'brain', 'elementary']);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]*$/);
  });

  test('every piece has a title, a one-line description and a mount function', () => {
    for (const p of PIECES) {
      expect(p.title.length, p.id).toBeGreaterThan(0);
      expect(p.description.length, p.id).toBeGreaterThan(20);
      expect(p.description.length, p.id).toBeLessThan(140);
      expect(p.description, p.id).not.toMatch(/\n/);
      expect(typeof p.mount).toBe('function');
    }
  });

  test('finds pieces by id; no id or an unknown one means the landing page', () => {
    for (const p of PIECES) expect(findPiece(p.id)).toBe(p);
    expect(findPiece(null)).toBeNull();
    expect(findPiece('')).toBeNull();
    expect(findPiece('no-such-piece')).toBeNull();
  });

  test('every piece has a committed JPEG thumbnail', () => {
    for (const p of PIECES) {
      const file = `${publicDir}thumbnails/${p.id}.jpg`;
      expect(existsSync(file), file).toBe(true);
      const head = readFileSync(file).subarray(0, 3);
      expect([...head], file).toEqual([0xff, 0xd8, 0xff]);
    }
  });
});

describe('landing page tiles', () => {
  test('one tile per piece, in registry order, linking to the piece', () => {
    const t = tiles(PIECES);
    expect(t.map((x) => x.id)).toEqual(PIECES.map((p) => p.id));
    for (const [i, tile] of t.entries()) {
      expect(tile.title).toBe(PIECES[i].title);
      expect(tile.description).toBe(PIECES[i].description);
      expect(tile.href).toBe(`?piece=${PIECES[i].id}`);
      expect(tile.thumbnail).toBe(thumbnailPath(PIECES[i].id));
    }
  });

  test('links and thumbnail paths are relative to the deployed base', () => {
    expect(pieceHref('life')).toBe('?piece=life');
    expect(thumbnailPath('life', './')).toBe('./thumbnails/life.jpg');
    expect(thumbnailPath('cyclic', '/art/')).toBe('/art/thumbnails/cyclic.jpg');
  });
});
