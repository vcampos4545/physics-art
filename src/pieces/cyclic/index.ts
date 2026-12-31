import { automatonPiece } from '../../automata/define';
import { BOOK } from './presets';
import { type CyclicSettings, cyclicRule } from './rule';

export const cyclicPiece = automatonPiece<CyclicSettings>({
  id: 'cyclic',
  title: 'Cyclic',
  description: 'A cyclic cellular automaton: random noise organises itself into endlessly turning spirals.',
  rule: cyclicRule(),
  book: BOOK,
  sections: [
    { prefix: 'rule', title: 'Rule', open: true },
    { prefix: 'colors', title: 'Colours' },
  ],
});
