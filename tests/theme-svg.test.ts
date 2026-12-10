import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { sanitizeSvg, SvgRejected } from '../packages/kernel/src/themes/svg.ts';

const clean = (xml: string) => sanitizeSvg(Buffer.from(xml));
const svg = (body = '', attributes = 'viewBox="0 0 100 40"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${body}</svg>`;
const rejects = (xml: string) => assert.throws(() => clean(xml), SvgRejected);

test('keeps a normal logo and its geometry', async () => {
  const input = await readFile('design/zveno-logo.svg');
  const result = sanitizeSvg(input);
  assert.equal(result.width, 273);
  assert.equal(result.height, 96);
  assert.match(result.svg, /viewBox="0 0 272.61 96"/);
  assert.match(result.svg, /stroke="#2F5BEA"/);
  assert.equal((result.svg.match(/<path /g) ?? []).length, 3);
  assert.deepEqual([...result.svg.matchAll(/\bd="([^"]*)"/g)].map((match) => match[1]), [...input.toString('utf8').matchAll(/\bd="([^"]*)"/g)].map((match) => match[1]));
  assert.match(result.svg, /<circle cx="48" cy="48" r="9"/);
});

test('removes script, foreignObject, event handlers and style', () => {
  const result = clean(svg('<script>alert(1)</script><foreignObject><path id="hidden"/></foreignObject><style>@import "evil";</style><path d="M0 0L1 1" onload="evil()" style="fill:red" data-x="x"/>', 'viewBox="0 0 100 40" onload="evil()"'));
  assert.doesNotMatch(result.svg, /script|foreignObject|hidden|style|onload|data-x|evil/);
  assert.match(result.svg, /d="M0 0L1 1"/);
});

test('removes external href and javascript: href', () => {
  for (const reference of ['https://evil.test/a.svg#x', '//evil.test/a', 'javascript:alert(1)', 'data:image/svg+xml,x', '/local.svg#x']) {
    const result = clean(svg(`<use href="${reference}"/><use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="${reference}"/>`));
    assert.doesNotMatch(result.svg, /href=/);
  }
});

test('keeps #id references in use and url(#id)', () => {
  const result = clean(svg('<defs><linearGradient id="paint" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff"/></linearGradient><clipPath id="clip"><rect width="10" height="10"/></clipPath></defs><use href="#shape"/><use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#shape"/><path id="shape" fill="url(#paint)" clip-path="url(#clip)"/>'));
  assert.match(result.svg, /href="#shape"/);
  assert.match(result.svg, /xlink:href="#shape"/);
  assert.match(result.svg, /fill="url\(#paint\)"/);
  assert.match(result.svg, /clip-path="url\(#clip\)"/);
  assert.match(result.svg, /linearGradient/);
});

test('removes external and obfuscated paint references', () => {
  for (const value of ['url(https://evil.test/a)', 'URL(https://evil.test/a)', 'url(#safe) url(https://evil.test/a)', 'u\\72l(https://evil.test/a)', 'u/**/rl(https://evil.test/a)', 'javascript:alert(1)']) {
    for (const attribute of ['fill', 'stroke', 'clip-path', 'mask']) {
      assert.doesNotMatch(clean(svg(`<path ${attribute}="${value}"/>`)).svg, new RegExp(` ${attribute}=`));
    }
  }
});

test('removes animate and set and unknown subtrees', () => {
  assert.doesNotMatch(clean(svg('<animate attributeName="href"/><set/><image href="#x"/><unknown><path id="hidden"/></unknown><path id="kept"/>')).svg, /animate|set|image|unknown|hidden/);
  assert.match(clean(svg('<path id="kept"/>')).svg, /id="kept"/);
});

test('rejects DOCTYPE and entities', () => {
  for (const input of ['<!DOCTYPE svg><svg width="1" height="1"/>', '<!DOCTYPE svg [<!ENTITY a "lol"><!ENTITY b "&a;&a;">]><svg width="1" height="1">&b;</svg>', svg('&undefined;'), '<!ENTITY x SYSTEM "file:///etc/passwd">' + svg()]) rejects(input);
});

test('rejects a file without viewBox or size', () => {
  for (const attributes of ['', 'width="10"', 'height="10"']) rejects(svg('', attributes));
});

test('rejects non-svg root and broken XML', () => {
  for (const input of ['<html/>', 'not XML', '<svg width="1" height="1"><g></svg>', '<svg width="1" height="1">', svg() + svg(), 'garbage' + svg(), svg() + 'garbage', '<svg width="1" height="1" width="2"/>', '<svg width="1" height="1"><path d=unquoted/></svg>', svg('\u0000')]) rejects(input);
});

test('rejects unknown and misleading namespaces', () => {
  for (const input of ['<svg xmlns="urn:evil" width="1" height="1"/>', svg('<g xmlns="urn:evil"><path/></g>'), svg('<evil:path xmlns:evil="urn:evil"/>'), svg('<path xmlns:evil="urn:evil" evil:fill="red"/>'), svg('<use xmlns:xlink="urn:evil" xlink:href="#x"/>'), svg('<x:path/>')]) rejects(input);
});

test('accepts a namespace-free SVG and reconstructs a namespaced document', () => {
  assert.match(clean('<svg width="1" height="1"><rect width="1" height="1"/></svg>').svg, /xmlns="http:\/\/www.w3.org\/2000\/svg"/);
});

test('uses viewBox dimensions before width and height and rounds upward', () => {
  const result = clean(svg('', 'viewBox="-5, -6, 10.1, 20.2" width="9999" height="9999"'));
  assert.equal(result.width, 11);
  assert.equal(result.height, 21);
});

test('accepts numeric and px sizes within 1 through 4096', () => {
  for (const unit of ['', 'px']) {
    const result = clean(svg('', `width="1${unit}" height="4096${unit}"`));
    assert.equal(result.width, 1);
    assert.equal(result.height, 4096);
  }
  assert.equal(clean(svg('', 'width="1.2" height="2.1px"')).height, 3);
});

test('rejects invalid, nonfinite and out-of-range sizes', () => {
  for (const value of ['0', '-1', '0.5', '4096.1', 'Infinity', 'NaN', '1e999', '10%', '10em', '']) {
    rejects(svg('', `width="${value}" height="10"`));
    rejects(svg('', `width="10" height="${value}"`));
  }
  for (const viewBox of ['0 0 0 1', '0 0 1 -1', '0 0 4097 1', '0 0 .5 1', '0 0 NaN 1', '0 0 1', '0 0 1 1 1', '0 0 1 1junk']) rejects(svg('', `viewBox="${viewBox}" width="10" height="10"`));
});

test('enforces the 256 KiB limit in bytes, including the boundary', () => {
  const base = svg();
  assert.doesNotThrow(() => clean(svg(' '.repeat(262_144 - Buffer.byteLength(base)))));
  rejects(svg(' '.repeat(262_145 - Buffer.byteLength(base))));
  rejects(svg('я'.repeat(131_072)));
});

test('reconstructs escaped text and drops processing instructions and comments', () => {
  const result = clean('<?xml version="1.0"?><?xml-stylesheet href="https://evil.test"?>' + svg('<!--evil--><text>&lt;script&gt; &amp; "hello"<![CDATA[<image/>]]></text>'));
  assert.doesNotMatch(result.svg, /<\?|<!--|<!\[CDATA\[|<image/);
  assert.match(result.svg, /&lt;script&gt;/);
  assert.equal(clean(result.svg).svg, result.svg);
});

test('rejects malformed UTF-8 rather than replacing bytes', () => {
  assert.throws(() => sanitizeSvg(Buffer.concat([Buffer.from(svg('<text>')), Buffer.from([0xff])])), SvgRejected);
});

test('rejects numeric references to invalid XML characters', () => {
  for (const value of ['&#0;', '&#x1;', '&#xD800;', '&#xFFFE;', '&#x110000;']) {
    rejects(svg(`<text>${value}</text>`));
    rejects(svg(`<path id="${value}"/>`));
  }
  assert.match(clean(svg('<text>&#x1F600; &#65; &amp;</text>')).svg, /😀 A &amp;/);
});
