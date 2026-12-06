import { readFileSync } from 'node:fs';
// tokens.css first, so the layout rules can use every token.
export const STYLESHEET = ['tokens.css', 'empire.css']
  .map(name => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')).join('\n');
