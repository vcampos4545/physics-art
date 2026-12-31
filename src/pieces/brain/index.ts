import { automatonPiece } from '../../automata/define';
import { type LifelikeSettings, lifelikeRule } from '../../automata/rules/lifelike';
import { BOOK } from './presets';

export const brainPiece = automatonPiece<LifelikeSettings>({
  id: 'brain',
  title: "Brian's Brain",
  description: 'Cells that fire, rest and recover: a restless sea of gliders, and other Generations rules.',
  rule: lifelikeRule<LifelikeSettings>(),
  book: BOOK,
  sections: [
    { prefix: 'rule', title: 'Rule', open: true },
    { prefix: 'colors', title: 'Colours' },
  ],
});
