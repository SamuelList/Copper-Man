import { describeEvent } from './messages';

describe('describeEvent', () => {
  it('warns about scrap still in the bag when the last call comes', () => {
    expect(describeEvent('shift:lastCall', { timeLeft: 39.98, carried: 0.75 })).toEqual({
      text: "40 seconds left: sell what's in the bag or lose it",
      tone: 'warn',
    });
  });

  it('only mentions the clock when the bag is empty', () => {
    expect(describeEvent('shift:lastCall', { timeLeft: 40, carried: 0 })).toEqual({
      text: '40 seconds left on the clock',
      tone: 'info',
    });
  });

  it('says nothing about events that are not news', () => {
    expect(describeEvent('noise:made', { pos: { x: 0, y: 0 } })).toBeNull();
  });
});
