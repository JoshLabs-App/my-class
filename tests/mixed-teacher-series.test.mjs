// 与配音室 canon 一致：潘立群代讲的约翰福音上10、下2 并入高路牧师系列重编号，
// 分享标题/短码日志里的课号须与目录里的第1–23课一致（上10=第10课、下2=第14课）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { appLib } from '../scripts/build-share-meta.mjs';

test('renumber：约翰福音 23 课一个顺序，代讲两课在第10、第14课', () => {
  const { mergeSameName, renumber } = appLib();
  const lessons = [];
  for (const [part, count] of [['上', 12], ['下', 11]]) {
    for (let n = 1; n <= count; n++) {
      const guest = (part === '上' && n === 10) || (part === '下' && n === 2);
      lessons.push({
        lesson: `第${n}课`,
        displayLabel: `${part}${n}`,
        teacher: guest ? '潘立群' : '高路牧师',
        date: '',
        audioUrl: `https://ochopechurch.org/wp-content/uploads/2022/01/约翰福音${part}第${n}讲.mp3`,
      });
    }
  }
  const [book] = mergeSameName([
    { title: '约翰福音', slug: '/新约/约翰福音/', category: '新约', speaker: 'gaolu', lessonCount: 23, lessons },
  ]).map(renumber);
  assert.deepEqual(
    book.lessons.map((l) => l.label),
    Array.from({ length: 23 }, (_, i) => `第${i + 1}课`),
  );
  assert.equal(book.lessons[9].teacherName, '潘立群');
  assert.equal(book.lessons[13].teacherName, '潘立群');
});
