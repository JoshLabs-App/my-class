#!/usr/bin/env node
/**
 * 同步 iOS 安装包内置课表（`ios/Tingdao/Resources/books-final.json` 与 `albums.json`）。
 *
 * 用法：node scripts/build-ios-data.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'public/data/books-final.json');
const DST = path.join(ROOT, 'ios/Tingdao/Resources/books-final.json');

const text = fs.readFileSync(SRC, 'utf8');
const src = JSON.parse(text);

fs.writeFileSync(DST, text);
const total = src.books.reduce((n, b) => n + (b.lessons || []).length, 0);
console.log(`iOS 安装包数据：${src.books.length} 卷 / ${total} 课（全量）`);

fs.copyFileSync(path.join(ROOT, 'public/data/albums.json'), path.join(ROOT, 'ios/Tingdao/Resources/albums.json'));
