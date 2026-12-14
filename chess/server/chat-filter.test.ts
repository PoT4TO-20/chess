import { describe, expect, it } from 'vitest';
import { cleanText, cleanWords } from './chat-filter';

describe('chat filter', () => {
  it('masks rude words, keeping the first letter', () => {
    expect(cleanWords('what the fuck')).toBe('what the f***');
    expect(cleanWords('Shitty play')).toBe('S***** play');
    expect(cleanWords('you ass')).toBe('you a**');
  });

  it('sees through repeats, look-alike characters and separators', () => {
    expect(cleanWords('fuuuuck')).toBe('f******');
    expect(cleanWords('sh1t')).toBe('s***');
    expect(cleanWords('f.u.c.k off')).toBe('f*** off');
    expect(cleanWords('@ss')).toBe('@**');
  });

  it('leaves ordinary words alone', () => {
    const fine = 'a classic assassin passed the cockpit in Scunthorpe; Dickens titled it, Sussex cucumber';
    expect(cleanWords(fine)).toBe(fine);
  });

  it('cleans control characters, spaces and length', () => {
    expect(cleanText('  hi\u0000 \n there  ', 120)).toBe('hi there');
    expect(cleanText('x'.repeat(200), 120)).toHaveLength(120);
    expect(cleanText(42, 120)).toBe('');
    expect(cleanText('   ', 120)).toBe('');
  });
});
