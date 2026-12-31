import { automatonPiece } from '../../automata/define';
import { BOOK } from './presets';
import { type ElementarySettings, elementaryRule } from './rule';

export const elementaryPiece = automatonPiece<ElementarySettings>({
  id: 'elementary',
  title: 'Elementary',
  description: "Wolfram's one-dimensional rules, woven row by row into a scrolling tapestry.",
  rule: elementaryRule(),
  book: BOOK,
  sections: [
    { prefix: 'rule', title: 'Rule', open: true },
    { prefix: 'colors', title: 'Colours' },
  ],
});
