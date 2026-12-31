import { automatonPiece } from '../../automata/define';
import { type LifelikeSettings, lifelikeRule } from '../../automata/rules/lifelike';
import { BOOK } from './presets';

export const lifePiece = automatonPiece<LifelikeSettings>({
  id: 'life',
  title: 'Life',
  description: "Conway's Game of Life and its Life-like cousins, as glowing cells with fading trails.",
  rule: lifelikeRule<LifelikeSettings>(),
  book: BOOK,
  sections: [
    { prefix: 'rule', title: 'Rule', open: true },
    { prefix: 'colors', title: 'Colours' },
  ],
});
