'use strict';

const KINDS = Object.freeze({
  root2: Object.freeze({ hp: 120, m: 0.65, range: 8, max: 11, rate: 1.15, delay: 0.35, q: ['Пифагор', 10], e: ['(√2)² = 2', 9] }),
  sin: Object.freeze({ hp: 100, m: 0.66, range: 7, max: 9, rate: 0.7, delay: 0, q: ['Резонанс', 8], e: ['Сдвиг фазы', 9] }),
  sq: Object.freeze({ hp: 110, m: 0.88, range: 8, max: 12, rate: 0.9, delay: 0.55, q: ['Прыжок', 7], e: ['Вершина', 11] }),
  inv: Object.freeze({ hp: 100, m: 1.74, range: 5, max: 11, rate: 0.7, delay: 0, q: ['Разрыв', 6], e: ['Асимптота', 10] }),
  exp: Object.freeze({ hp: 100, m: 0.93, range: 7, max: 9, rate: 0.9, delay: 0, fly: 14, q: ['Зона роста', 9], e: ['Всплеск', 11] }),
  abs: Object.freeze({ hp: 115, m: 0.61, range: 8, max: 12, rate: 0.75, delay: 0, fly: 24, q: ['Модуль', 10], e: ['Излом', 6] }),
  tan: Object.freeze({ hp: 100, m: 1.31, range: 7, max: 11, rate: 1.1, delay: 0.38, q: ['Асимптоты', 12], e: ['Период', 10] })
});

function kindDescriptor(kind) {
  return Object.prototype.hasOwnProperty.call(KINDS, kind) ? KINDS[kind] : KINDS.root2;
}

module.exports = { KINDS, kindDescriptor };
