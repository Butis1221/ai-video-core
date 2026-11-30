import { describe, expect, it } from 'vitest';
import { normalizeVi, numberToWordsVi, parseLocaleNumber } from '../../src/engines/voice/normalize-vi.js';

describe('numberToWordsVi', () => {
  it.each([
    [0, 'không'],
    [15, 'mười lăm'],
    [21, 'hai mươi mốt'],
    [24, 'hai mươi tư'],
    [105, 'một trăm linh năm'],
    [1005, 'một nghìn không trăm linh năm'],
    [399000, 'ba trăm chín mươi chín nghìn'],
    [1250000, 'một triệu hai trăm năm mươi nghìn'],
    [2000000000, 'hai tỷ'],
  ])('%i -> %s', (n, words) => expect(numberToWordsVi(n)).toBe(words));
});

describe('parseLocaleNumber', () => {
  it('reads Vietnamese thousand separators and decimal commas', () => {
    expect(parseLocaleNumber('399.000')).toEqual({ int: '399000' });
    expect(parseLocaleNumber('1,5')).toEqual({ int: '1', frac: '5' });
    expect(parseLocaleNumber('1.250.000')).toEqual({ int: '1250000' });
  });
});

describe('normalizeVi', () => {
  it('reads prices without changing the value', () => {
    expect(normalizeVi('Giá chỉ 399.000 VND!')).toBe('Giá chỉ ba trăm chín mươi chín nghìn đồng!');
    expect(normalizeVi('Giá 399k')).toBe('Giá ba trăm chín mươi chín nghìn');
    expect(normalizeVi('Chỉ 1,5 triệu')).toBe('Chỉ một phẩy năm triệu');
    expect(normalizeVi('299.000đ')).toBe('hai trăm chín mươi chín nghìn đồng');
  });
  it('reads percentages, units and versions', () => {
    expect(normalizeVi('Giảm 20%')).toBe('Giảm hai mươi phần trăm');
    expect(normalizeVi('Pin 40h')).toContain('bốn mươi giờ');
    expect(normalizeVi('500mAh')).toBe('năm trăm mi li am pe giờ');
    expect(normalizeVi('Bluetooth 5.3')).toBe('bờ lu tút năm chấm ba');
  });
  it('spells model codes, acronyms and English brand words', () => {
    expect(normalizeVi('Headphone A01')).toBe('hét phôn a không một');
    expect(normalizeVi('cổng USB')).toBe('cổng iu ét bi');
    expect(normalizeVi('TP.HCM')).toBe('thành phố Hồ Chí Minh');
  });
  it('keeps Vietnamese text and punctuation intact', () => {
    expect(normalizeVi('Đệm tai mềm — êm ái.')).toBe('Đệm tai mềm, êm ái.');
  });
});
